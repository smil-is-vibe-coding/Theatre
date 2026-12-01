package writer

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed story.md
var storyTemplate string

//go:embed review.md
var reviewPrompt string

// charactersHelp explains how to describe a character, for both the plan and the script.
//
//go:embed characters.md
var charactersHelp string

const (
	// planLimit leaves enough time to write and correct the script. Planning is optional.
	planLimit = 100 * time.Second
	// reviewBefore is the latest that a review can start.
	reviewBefore = 60 * time.Second
	// detailedPrompt is how many characters a request needs to count as the user's own plan.
	detailedPrompt = 900
	// defaultDuration is the length to plan for when the user doesn't choose one, in seconds.
	defaultDuration = 35
	longestLine     = 14 // words
	leastObjects    = 4
	// maxEdits is more than 1, in case a story needs something that we don't have, or is too short.
	maxEdits = 2
)

// errBadPlan means that Gemini replied, but not with a plan that can be used.
var errBadPlan = errors.New("the plan can't be used")

// Story is what happens in a video, and who it happens to, before it's turned into shots.
type Story struct {
	Title      string      `json:"title"`
	Logline    string      `json:"logline"`
	Setting    string      `json:"setting"`
	Characters []Character `json:"characters"`
	// Objects are the names of the things that the story needs.
	Objects []string `json:"objects"`
	Beats   []Beat   `json:"beats"`
}

// Character is someone in a story. The last four fields are the same as in a script.
type Character struct {
	ID          string          `json:"id"`
	Wants       string          `json:"wants"`
	Secret      string          `json:"secret,omitempty"`
	Personality string          `json:"personality"`
	Speech      string          `json:"speech"`
	Body        json.RawMessage `json:"body,omitempty"`
	Outfit      string          `json:"outfit,omitempty"`
	Look        json.RawMessage `json:"look,omitempty"`
	Voice       string          `json:"voice,omitempty"`
}

// Beat is one step of a story.
type Beat struct {
	Happens string `json:"happens"`
	Change  string `json:"change"`
	Lines   []Line `json:"lines"`
}

// Line is something that a character or the narrator says.
type Line struct {
	By   string `json:"by"`
	Text string `json:"text"`
	How  string `json:"how,omitempty"`
}

// needsPlan reports whether to plan a story first. Changes don't need it, and planning a detailed
// request could replace the user's own story.
func needsPlan(req Request) bool {
	return req.Current == "" && utf8.RuneCountInString(req.Prompt) < detailedPrompt
}

// plan writes a story and then has it edited. It returns nil if that doesn't work, because the
// script can still be written without one.
func (w *Writer) plan(ctx context.Context, req Request, brief string, waits *int) *Story {
	started := time.Now()
	ctx, cancel := context.WithTimeout(ctx, planLimit)
	defer cancel()

	brief = fmt.Sprintf("%s\n\n%s", brief, lengthAdvice(req))
	story, err := w.askForStory(ctx, w.storySystem, brief, req, waits)
	if errors.Is(err, errBadPlan) && time.Since(started) < reviewBefore {
		// Models sometimes make a mistake in the JSON, and a second try usually works.
		slog.Warn("Planning the story again", "error", err)
		story, err = w.askForStory(ctx, w.storySystem, brief, req, waits)
	}
	if err != nil {
		slog.Warn("Could not plan a story", "error", err)
		return nil
	}
	for edit := 1; edit <= maxEdits && time.Since(started) < reviewBefore; edit++ {
		edited := w.review(ctx, req, brief, story, waits)
		if edited == nil {
			break
		}
		story = edited
		if len(w.unknown(story, req)) == 0 && !story.isThin(req) {
			break // nothing else is worth another request
		}
	}
	// The script can't use these, so don't ask for them.
	if unknown := w.unknown(story, req); len(unknown) > 0 {
		slog.Warn("The story still needs objects that don't exist", "count", len(unknown))
		story.Objects = slices.DeleteFunc(story.Objects, func(object string) bool {
			return slices.Contains(unknown, object)
		})
	}
	return story
}

// review has a story edited. It returns nil if that doesn't work, or makes it worse.
func (w *Writer) review(
	ctx context.Context, req Request, brief string, story *Story, waits *int,
) *Story {
	plan, err := json.Marshal(story)
	if err != nil {
		return nil
	}
	input := fmt.Sprintf("%s\n\n<plan>\n%s\n</plan>\n\nThese are the only objects that exist: %s",
		brief, plan, strings.Join(w.available(req), ", "))
	notes := w.allNotes(story, req)
	if len(notes) > 0 {
		input += "\n\nThese problems were found automatically, so fix them too. Leave any lines " +
			"that the request gives as they are:\n- " + strings.Join(notes, "\n- ")
	}
	edited, err := w.askForStory(ctx, reviewPrompt, input, req, waits)
	if err != nil {
		slog.Warn("Could not review the story", "error", err)
		return nil
	}
	if w.weakness(edited, req) > w.weakness(story, req) {
		slog.Debug("The edit made the story worse")
		return nil
	}
	return edited
}

// weakness scores how much is wrong with a story. Being too short matters far more than small
// problems, because a longer story has more lines that could each have one.
func (w *Writer) weakness(story *Story, req Request) int {
	score := len(w.allNotes(story, req)) + 3*len(w.unknown(story, req))
	return score + int(60*story.shortfall(req))
}

// available lists the objects in the chosen style, in order.
func (w *Writer) available(req Request) []string {
	var names []string
	for name, packs := range w.objects {
		if req.Pack == "" || len(packs) == 0 || slices.Contains(packs, req.Pack) {
			names = append(names, name)
		}
	}
	slices.Sort(names) // maps have no fixed order
	return names
}

// unknown lists the objects in a story that can't be shown.
func (w *Writer) unknown(story *Story, req Request) []string {
	var unknown []string
	available := w.available(req)
	for _, object := range story.Objects {
		if _, found := slices.BinarySearch(available, object); !found {
			unknown = append(unknown, object)
		}
	}
	return unknown
}

// visible has things that stories often mention, but that usually can't be shown. Stories would
// only make sense if we could see them. It leaves out words with other common meanings, such as
// "ring" and "letter".
var visible = strings.Fields("poster photo photograph painting newspaper necklace bracelet diary " +
	"notebook envelope camera guitar piano violin drum microphone balloon suitcase backpack " +
	"wallet umbrella kite bicycle skateboard ladder telescope compass trophy medal crown robot " +
	"sandwich pizza cookie cupcake teddy doll puzzle crossword receipt passport ticket postcard")

// unseen lists things that a story mentions, but that aren't in its objects. The user's own
// request can mention anything.
func (w *Writer) unseen(story *Story, req Request) []string {
	var text strings.Builder
	for _, beat := range story.Beats {
		text.WriteString(" " + beat.Happens)
	}
	mentioned := " " + plainWords(text.String()+" "+strings.Join(story.lines(), " ")) + " "
	asked := " " + plainWords(req.Prompt) + " "
	objects := strings.Join(story.Objects, " ")
	var unseen []string
	for _, thing := range visible {
		in := func(text string) bool {
			return strings.Contains(text, " "+thing+" ") || strings.Contains(text, " "+thing+"s ")
		}
		if in(mentioned) && !in(asked) && !strings.Contains(objects, thing) {
			unseen = append(unseen, thing)
		}
	}
	return unseen
}

// allNotes lists everything that code can find wrong with a story.
func (w *Writer) allNotes(story *Story, req Request) []string {
	notes := story.notes(req)
	for _, object := range w.unknown(story, req) {
		notes = append(notes, fmt.Sprintf("There is no object called %q, so nobody would see it. "+
			"Use one that exists and means the same to the story. If nothing does, change the "+
			"beats and lines so that they don't need it.", object))
	}
	for _, thing := range w.unseen(story, req) {
		notes = append(notes, fmt.Sprintf("The story mentions a %s, but nobody would see it. Use "+
			"something that's in \"objects\" instead, or take it out of the beats and lines.", thing))
	}
	if len(story.Objects) < leastObjects {
		notes = append(notes, fmt.Sprintf("List at least %d \"objects\": everything that the "+
			"beats mention, and others that show where this is.", leastObjects))
	}
	return notes
}

func (w *Writer) askForStory(ctx context.Context, system, input string, req Request, waits *int) (*Story, error) {
	reply, err := w.ask(ctx, system, input, waits)
	if err != nil {
		return nil, err
	}
	var story Story
	if err := json.Unmarshal([]byte(trimFence(reply.Text)), &story); err != nil {
		// The parser's message can quote the story, so it isn't kept.
		return nil, fmt.Errorf("%w: it isn't valid JSON", errBadPlan)
	}
	slog.Debug("Planned a story", "model", reply.Model, "story", reply.Text, "notes", w.allNotes(&story, req))
	if err := story.check(); err != nil {
		return nil, fmt.Errorf("%w: %w", errBadPlan, err)
	}
	return &story, nil
}

func lengthAdvice(req Request) string {
	seconds := req.Duration
	if seconds == 0 {
		return fmt.Sprintf(
			"Unless the request gives a length, plan for about %d seconds, with at most %d spoken "+
				"words in total.", defaultDuration, wordLimit(defaultDuration))
	}
	return fmt.Sprintf("Plan for %d seconds, with at most %d spoken words in total.",
		seconds, wordLimit(seconds))
}

// leastWords is how many words keep a story moving. Long ones need more, because actions alone
// can't fill the time.
func leastWords(seconds int) int {
	if seconds >= 45 {
		return seconds * 11 / 10
	}
	return seconds * 7 / 10
}

// leastBeats is how many beats a story needs to fill its time.
func leastBeats(seconds int) int { return seconds / 7 }

// wordLimit leaves time between the lines for people to move and react.
func wordLimit(seconds int) int { return seconds * 17 / 10 }

var validID = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

// check returns an error if the story can't be used.
func (s *Story) check() error {
	if len(s.Beats) < 2 {
		return errors.New("the plan needs at least two beats")
	}
	known := map[string]bool{"narrator": true}
	for _, character := range s.Characters {
		if !validID.MatchString(character.ID) || known[character.ID] {
			return errors.New("the plan has a missing, invalid or repeated character id")
		}
		known[character.ID] = true
	}
	for _, beat := range s.Beats {
		if strings.TrimSpace(beat.Happens) == "" {
			return errors.New("the plan has an empty beat")
		}
		for _, line := range beat.Lines {
			if !known[line.By] {
				return errors.New("someone who isn't in the plan has a line")
			}
		}
	}
	return nil
}

// cliches are lines that could be in any story, so they say nothing about this one.
var cliches = regexp.MustCompile(`(?i)\b(are you (okay|ok|alright|all right)|i can'?t believe|` +
	`we did it|you did it|what are you doing here|you'?ve got this|you got this|` +
	`thank you so much|let'?s do this|i'?m so (happy|sad|proud|sorry|scared|excited)|` +
	`(that'?s|it'?s) what (friends|family) (are|is) for|believe in yourself|` +
	`everything (will|is going to) be (okay|ok|fine|alright)|i have an idea|` +
	`this is amazing|best day ever|together,? we|what matters (most )?is|` +
	`i learned that|never give up|it was you all along)\b`)

// notes lists weak spots that code can find, for the review.
func (s *Story) notes(req Request) []string {
	var notes []string
	prompt := plainWords(req.Prompt)
	speakers, openings := map[string]int{}, map[string]int{}
	words, lines, silent := 0, 0, 0

	for _, beat := range s.Beats {
		if len(beat.Lines) == 0 {
			silent++
		}
		for _, line := range beat.Lines {
			text := plainWords(line.Text)
			count := len(strings.Fields(text))
			words += count
			lines++
			speakers[line.By]++
			// The user's own lines stay as they are.
			if text != "" && strings.Contains(" "+prompt+" ", " "+text+" ") {
				continue
			}
			if count > longestLine {
				notes = append(notes, fmt.Sprintf("This line has %d words, but the most is %d: %q",
					count, longestLine, line.Text))
			}
			if found := cliches.FindString(strings.ReplaceAll(line.Text, "’", "'")); found != "" {
				notes = append(notes, fmt.Sprintf("%q is a stock phrase. Replace this line: %q",
					found, line.Text))
			}
			if fields := strings.Fields(text); len(fields) > 1 {
				openings[fields[0]+" "+fields[1]]++
			}
		}
	}
	for opening, count := range openings {
		if count > 2 {
			notes = append(notes, fmt.Sprintf("%d lines start with %q. Vary them.", count, opening))
		}
	}

	limit := req.Duration
	if limit == 0 {
		limit = defaultDuration
	}
	// Without a chosen length, the request may ask for a longer one.
	if most := wordLimit(limit); req.Duration > 0 && words > most {
		notes = append(notes, fmt.Sprintf("There are %d spoken words, but only time for %d.",
			words, most))
	}
	// A story without any lines is probably meant to be silent.
	if least := leastWords(limit); lines > 0 && words < least && req.Duration > 0 {
		notes = append(notes, fmt.Sprintf("There are only %d spoken words, which won't fill %d "+
			"seconds. Use at least %d, by adding conflict between the characters.",
			words, limit, least))
	}
	if least := leastBeats(limit); len(s.Beats) < least {
		notes = append(notes, fmt.Sprintf("There are only %d beats, which won't fill %d seconds. "+
			"Use at least %d.", len(s.Beats), limit, least))
	}
	if lines > 0 && silent == 0 && len(s.Beats) > 3 {
		notes = append(notes, "Every beat has dialogue. Tell at least one only through actions.")
	}
	for _, character := range s.Characters {
		involved := speakers[character.ID] > 0
		for _, beat := range s.Beats {
			involved = involved ||
				strings.Contains(strings.ToLower(beat.Happens), strings.ToLower(character.ID))
		}
		if !involved {
			notes = append(notes, character.ID+" never says or does anything. "+
				"Give them something that matters, or remove them.")
		}
	}
	return notes
}

// isThin reports whether a story has too little in it to fill the length that the user chose.
func (s *Story) isThin(req Request) bool { return s.shortfall(req) > 0 }

// shortfall is how much of a story is missing, from 0 (none) to 1 (all of it). It's whichever is
// shorter, the beats or the dialogue.
func (s *Story) shortfall(req Request) float64 {
	if req.Duration == 0 {
		return 0
	}
	missing := func(have, want int) float64 { return max(0, 1-float64(have)/float64(max(1, want))) }
	beats := missing(len(s.Beats), leastBeats(req.Duration))
	lines := s.lines()
	if len(lines) == 0 {
		return beats // it's probably meant to be silent
	}
	words := len(strings.Fields(plainWords(strings.Join(lines, " "))))
	return max(beats, missing(words, leastWords(req.Duration)))
}

var notWords = regexp.MustCompile(`[^\p{L}\p{M}\p{N}]+`)

// plainWords ignores capitals, punctuation and spacing.
func plainWords(text string) string {
	text = strings.NewReplacer("'", "", "’", "").Replace(strings.ToLower(text))
	return strings.TrimSpace(notWords.ReplaceAllString(text, " "))
}

// lines returns everything that's said, in order.
func (s *Story) lines() []string {
	var all []string
	for _, beat := range s.Beats {
		for _, line := range beat.Lines {
			all = append(all, line.Text)
		}
	}
	return all
}
