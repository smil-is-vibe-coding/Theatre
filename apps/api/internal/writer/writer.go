// Package writer turns requests in plain language into scene scripts.
package writer

import (
	"bytes"
	"cmp"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"time"

	"theatre/api/internal/compiler"
	"theatre/api/internal/gemini"
)

//go:embed prompt.md
var promptTemplate string

// shortest is how much of the chosen length a video needs before we tell the user it's shorter.
const shortest = 0.92

// maxAttempts counts the first draft as well as each correction.
const maxAttempts = 4

// maxWaits is how many times to wait for Gemini for one request, including planning. It's often only busy
// for a moment, but asking more often than this would add to the problem.
const maxWaits = 3

// ErrInvalid means that the model couldn't write a script that works.
var ErrInvalid = errors.New("the AI could not write a working script")

// resolutions has the size for each format.
var resolutions = map[string][]int{"vertical": {1080, 1920}, "horizontal": {1920, 1080}}

// Generator is the part of the Gemini client that the writer needs.
type Generator interface {
	GenerateJSON(ctx context.Context, system, input string) (gemini.Reply, error)
}

// Checker is the part of the compiler that the writer needs.
type Checker interface {
	Check(script string, brief compiler.Brief) (compiler.Report, error)
}

// Writer writes new scripts and changes existing ones.
type Writer struct {
	generator Generator
	checker   Checker
	system    string
	// storySystem is the system prompt for planning a story. If it's empty, nothing is planned.
	storySystem string
	places      map[string]compiler.Place
	objects     map[string][]string
	// busyWait is how long to wait when Gemini is busy, before asking again.
	busyWait time.Duration
}

// New returns a writer. The vocabulary, examples, places and objects come from the compiler.
func New(
	generator Generator,
	checker Checker,
	vocabulary, examples string,
	places map[string]compiler.Place,
	objects map[string][]string,
) *Writer {
	fill := strings.NewReplacer("{{vocabulary}}", vocabulary, "{{examples}}", examples,
		"{{characters}}", strings.TrimSpace(charactersHelp))
	return &Writer{
		generator:   generator,
		checker:     checker,
		system:      fill.Replace(promptTemplate),
		storySystem: fill.Replace(storyTemplate),
		places:      places,
		objects:     objects,
		busyWait:    20 * time.Second,
	}
}

// Request describes the script to write.
type Request struct {
	Prompt string
	// Pack is the visual style for a new script, where "" is the default one.
	Pack string
	// Duration is how many seconds the video should last, or 0 to let the model decide.
	Duration int
	// Format is "vertical", "horizontal", or "" to let the model decide.
	Format string
	// Place is the id of the place to use, or "" to let the model decide.
	Place string
	// Current is the script to change. For a new script, it is empty.
	Current string
}

// Result is a script that can be played.
type Result struct {
	Script   json.RawMessage `json:"script"`
	Warnings []string        `json:"warnings"`
	Attempts int             `json:"attempts"`
	// Duration is the length of the video in seconds.
	Duration float64 `json:"duration"`
	Model    string  `json:"model"`
	// Logline sums up the story, if it was planned first.
	Logline string `json:"logline,omitempty"`
	// Note tells the user why the video isn't as long as they asked for.
	Note string `json:"note,omitempty"`
}

// Write writes a script, then checks it and asks for corrections. If some warnings remain after
// the last attempt, it returns the script that had the fewest.
func (w *Writer) Write(ctx context.Context, req Request) (Result, error) {
	// The user's own edits may change the style, so it is only fixed for new scripts.
	wanted := compiler.Brief{
		Duration:   req.Duration,
		Resolution: resolutions[req.Format],
		Place:      req.Place,
		Prompt:     req.Prompt,
		IsNew:      req.Current == "",
	}
	if wanted.IsNew {
		wanted.Pack = &req.Pack
	}
	request := w.describeRequest(req)
	waits, model := 0, ""
	var story *Story
	if w.storySystem != "" && needsPlan(req) {
		story = w.plan(ctx, req, request, &waits)
	}
	brief := w.describe(req, request)
	logline := ""
	if story != nil {
		plan, err := json.Marshal(story)
		if err != nil {
			return Result{}, fmt.Errorf("write story: %w", err)
		}
		brief += fmt.Sprintf("\n\nThis story has already been planned and edited:\n<story>\n%s\n"+
			"</story>\n\nBring it to life. Follow its beats in order, with at least one shot for "+
			"each. Use every line **word for word**, said by the right character, and don't add "+
			"any, unless you're told that the video is too short. Show what characters want, hide and feel with faces, looks, poses, pauses and "+
			"objects, not with extra words. Use its character ids, and copy each character's "+
			"\"body\", \"outfit\", \"look\" and \"voice\". Include everything in \"objects\", and "+
			"show people using what the beats mention. If part of a beat can't be shown, use "+
			"the closest thing that has the same meaning.", plan)
		wanted.Cast = story.Characters
		wanted.Lines = story.lines()
		wanted.Objects = story.Objects
		logline = story.Logline
	}

	var best *Result
	var drafts []string
	input := brief
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		reply, err := w.ask(ctx, w.system, input, &waits)
		if err != nil {
			// A script with warnings, or one that can be repaired, is better than no script.
			if ctx.Err() == nil {
				if best == nil {
					best = w.repair(drafts, wanted)
				}
				if best != nil {
					best.Model, best.Logline = cmp.Or(best.Model, model), logline
					return *best, nil
				}
			}
			return Result{}, err
		}
		draft := trimFence(reply.Text)
		drafts = append(drafts, draft)
		model = reply.Model
		report, err := w.checker.Check(draft, wanted)
		if err != nil {
			report = compiler.Report{Errors: []string{err.Error()}}
		}

		if report.OK && isBetter(report, best, req.Duration) {
			best = &Result{
				Script:   json.RawMessage(report.Script),
				Duration: report.Duration,
				Warnings: append([]string{}, report.Warnings...), // never null in JSON
				Attempts: attempt,
				Model:    reply.Model,
				Logline:  logline,
				Note:     lengthNote(report.Duration, req.Duration),
			}
			if len(report.Warnings) == 0 {
				return *best, nil
			}
		}

		// Each request is complete by itself, so any model can make the corrections.
		problems := append(report.Errors, report.Warnings...)
		// These can quote the user's scene, so they are only logged for debugging.
		slog.Debug("A draft has problems", "attempt", attempt, "problems", problems)
		input = fmt.Sprintf(
			"%s\n\nThis draft has problems:\n<draft>\n%s\n</draft>\n\nProblems:\n- %s\n\n"+
				"Fix every problem, and change as little else as possible. "+
				"Reply with the whole corrected script.",
			brief, draft, strings.Join(problems, "\n- "),
		)
	}
	if best == nil {
		best = w.repair(drafts, wanted)
	}
	if best != nil {
		best.Model, best.Logline = cmp.Or(best.Model, model), logline
		return *best, nil
	}
	return Result{}, ErrInvalid
}

// repair makes a script that works from the best draft that it can fix. It's only for when the
// model couldn't, and it returns nil if none of them can be fixed.
func (w *Writer) repair(drafts []string, wanted compiler.Brief) *Result {
	wanted.Repair = true
	var best *Result
	fewest := 0
	for i, draft := range drafts {
		report, err := w.checker.Check(draft, wanted)
		if err != nil || !report.OK {
			continue
		}
		// Later drafts have had more corrections, so they win ties.
		if best != nil && (report.Removed > fewest ||
			report.Removed == fewest && len(report.Warnings) > len(best.Warnings)) {
			continue
		}
		fewest = report.Removed
		best = &Result{
			Script:   json.RawMessage(report.Script),
			Duration: report.Duration,
			Warnings: append([]string{}, report.Warnings...), // never null in JSON
			Attempts: i + 1,
			Note:     joinNotes(removedNote(report.Removed), lengthNote(report.Duration, wanted.Duration)),
		}
	}
	if best != nil {
		slog.Warn("Repaired a script that the AI couldn't fix", "removed", fewest)
	}
	return best
}

// removedNote tells the user that a repair took something out of their video.
func removedNote(removed int) string {
	switch removed {
	case 0:
		return ""
	case 1:
		return "The AI made a mistake in one action, so it was left out. All of the script's " +
			"dialogue is still there."
	default:
		return fmt.Sprintf("The AI made mistakes in %d actions, so they were left out. All of the "+
			"script's dialogue is still there.", removed)
	}
}

func joinNotes(notes ...string) string {
	return strings.Join(slices.DeleteFunc(notes, func(note string) bool { return note == "" }), " ")
}

// ask gets a reply from Gemini, and waits if it's busy. `waits` counts how often it has waited.
func (w *Writer) ask(ctx context.Context, system, input string, waits *int) (gemini.Reply, error) {
	reply, err := w.generator.GenerateJSON(ctx, system, input)
	for errors.Is(err, gemini.ErrBusy) && *waits < maxWaits && w.wait(ctx) {
		*waits++
		reply, err = w.generator.GenerateJSON(ctx, system, input)
	}
	return reply, err
}

// wait pauses, and returns false if there isn't enough time left to be worth it.
func (w *Writer) wait(ctx context.Context) bool {
	if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) < 3*w.busyWait {
		return false
	}
	select {
	case <-time.After(w.busyWait):
		return true
	case <-ctx.Done():
		return false
	}
}

// isBetter reports whether a script is better than the best one so far. If they have the same
// number of warnings, it's the one that's closer to the length that the user chose.
func isBetter(report compiler.Report, best *Result, seconds int) bool {
	if best == nil || len(report.Warnings) != len(best.Warnings) {
		return best == nil || len(report.Warnings) < len(best.Warnings)
	}
	away := func(duration float64) float64 { return math.Abs(duration - float64(seconds)) }
	return seconds > 0 && away(report.Duration) < away(best.Duration)
}

// lengthNote explains why a video is shorter than the user asked for. It's empty if it isn't.
func lengthNote(duration float64, seconds int) string {
	if seconds == 0 || duration >= float64(seconds)*shortest {
		return ""
	}
	return fmt.Sprintf("This video is about %.0f seconds, not %d, because there wasn't enough story "+
		"to fill the time. It's shorter instead of having empty pauses. To make it longer, add "+
		"more to your idea, such as another problem, character or twist.", duration, seconds)
}

// ideaCount is how many places to suggest when the user hasn't chosen one.
const ideaCount = 5

// ideas returns a few random places. Without them, models use the same place again and again.
// It leaves out places that only suit certain stories.
func (w *Writer) ideas() []string {
	var labels []string
	for id, place := range w.places {
		if id != "stage" && id != "campsite" && !strings.HasPrefix(id, "blocks_") {
			labels = append(labels, strings.ToLower(place.Label))
		}
	}
	slices.Sort(labels) // maps have no fixed order
	rand.Shuffle(len(labels), func(i, j int) { labels[i], labels[j] = labels[j], labels[i] })
	return labels[:min(ideaCount, len(labels))]
}

// describeRequest gives the request, along with everything that the user chose except the style.
func (w *Writer) describeRequest(req Request) string {
	request := fmt.Sprintf("<request>\n%s\n</request>", req.Prompt)
	if size := resolutions[req.Format]; size != nil {
		request += fmt.Sprintf("\n\nSet \"resolution\" to [%d, %d].", size[0], size[1])
	}
	if place, ok := w.places[req.Place]; ok {
		request += fmt.Sprintf(
			"\n\nThe user chose this place: %s. Set \"world\" to %s, and add a \"sky\" if it isn't "+
				"the stage. Good things to add: %s. If the request mentions somewhere else, "+
				"still use this place, and adapt the story to it.",
			place.Label, place.World, place.Details,
		)
	} else if ideas := w.ideas(); req.Current == "" && len(ideas) > 0 {
		request += fmt.Sprintf(
			"\n\nIf the request doesn't name or imply a place, choose the one that best suits "+
				"the story. Here are some ideas, but you can use any other place: %s.",
			strings.Join(ideas, ", "),
		)
	}
	if req.Duration > 0 {
		request += fmt.Sprintf(
			"\n\nThe whole video must last %d seconds, even if the request mentions another "+
				"length. Plan the shots to add up to that. If people talk most of the time, that "+
				"is about %d spoken words in total. If the request gives its own dialogue, use "+
				"that instead, and fit the rest of the action around it.",
			req.Duration, req.Duration*17/10,
		)
	}
	return request
}

// describe says what to write, for a request that has already been described.
func (w *Writer) describe(req Request, request string) string {
	if req.Current != "" {
		return fmt.Sprintf(
			"Change this script as requested. Keep everything that the request doesn't affect. "+
				"If it asks for a different story or place, also change the world, objects, "+
				"seats, clothes and lighting to match. Don't leave anything behind from the old "+
				"place that doesn't belong in the new one.\n\n%s\n\n"+
				"<script>\n%s\n</script>",
			request, req.Current,
		)
	}
	style := `Don't include "pack". This uses the default visual style.`
	if req.Pack != "" {
		style = fmt.Sprintf(
			"Set \"pack\" to %q. Only use objects without \"only:\", or with %q after it.",
			req.Pack, req.Pack,
		)
	}
	return fmt.Sprintf("Write a new script.\n\n%s\n\n%s", request, style)
}

// trimFence removes the Markdown code fence that models sometimes put around JSON.
func trimFence(text string) string {
	data := bytes.TrimSpace([]byte(text))
	if bytes.HasPrefix(data, []byte("```")) {
		if _, rest, found := bytes.Cut(data, []byte("\n")); found {
			data = bytes.TrimSpace(bytes.TrimSuffix(bytes.TrimSpace(rest), []byte("```")))
		}
	}
	return string(data)
}
