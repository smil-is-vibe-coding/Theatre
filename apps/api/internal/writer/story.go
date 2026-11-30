package writer

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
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
)

// errBadPlan means that Gemini replied, but not with a plan that can be used.
var errBadPlan = errors.New("the plan can't be used")

// Story is what happens in a video, and who it happens to, before it's turned into shots.
type Story struct {
	Title      string      `json:"title"`
	Logline    string      `json:"logline"`
	Setting    string      `json:"setting"`
	Characters []Character `json:"characters"`
	Beats      []Beat      `json:"beats"`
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
	if time.Since(started) > reviewBefore {
		return story
	}

	plan, err := json.Marshal(story)
	if err != nil {
		return story
	}
	input := fmt.Sprintf("%s\n\n<plan>\n%s\n</plan>", brief, plan)
	if notes := story.notes(req); len(notes) > 0 {
		input += "\n\nThese problems were found automatically, so fix them too. Leave any lines " +
			"that the request gives as they are:\n- " + strings.Join(notes, "\n- ")
	}
	edited, err := w.askForStory(ctx, reviewPrompt, input, req, waits)
	if err != nil {
		slog.Warn("Could not review the story", "error", err)
		return story
	}
	if len(edited.notes(req)) > len(story.notes(req)) {
		return story // the review made it worse
	}
	return edited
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
	slog.Debug("Planned a story", "model", reply.Model, "story", reply.Text, "notes", story.notes(req))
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
	if least := limit * 7 / 10; lines > 0 && words < least && req.Duration > 0 {
		notes = append(notes, fmt.Sprintf("There are only %d spoken words, which won't fill %d "+
			"seconds. Use at least %d, by adding conflict between the characters.",
			words, limit, least))
	}
	if least := limit / 8; len(s.Beats) < least {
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
