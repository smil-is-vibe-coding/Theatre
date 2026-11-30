// Package writer turns requests in plain language into scene scripts.
package writer

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"theatre/api/internal/compiler"
	"theatre/api/internal/gemini"
)

//go:embed prompt.md
var promptTemplate string

// maxAttempts counts the first draft as well as each correction.
const maxAttempts = 4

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
}

// New returns a writer. Vocabulary and examples come from the compiler.
func New(generator Generator, checker Checker, vocabulary, examples string) *Writer {
	system := strings.NewReplacer("{{vocabulary}}", vocabulary, "{{examples}}", examples).
		Replace(promptTemplate)
	return &Writer{generator: generator, checker: checker, system: system}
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
}

// Write writes a script, then checks it and asks for corrections. If some warnings remain after
// the last attempt, it returns the script that had the fewest.
func (w *Writer) Write(ctx context.Context, req Request) (Result, error) {
	// The user's own edits may change the style, so it is only fixed for new scripts.
	wanted := compiler.Brief{
		Duration:   req.Duration,
		Resolution: resolutions[req.Format],
		Prompt:     req.Prompt,
		IsNew:      req.Current == "",
	}
	if wanted.IsNew {
		wanted.Pack = &req.Pack
	}
	brief := describe(req)

	var best *Result
	input := brief
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		reply, err := w.generator.GenerateJSON(ctx, w.system, input)
		if err != nil {
			// A script with warnings is better than no script.
			if best != nil && ctx.Err() == nil {
				return *best, nil
			}
			return Result{}, err
		}
		draft := trimFence(reply.Text)
		report, err := w.checker.Check(draft, wanted)
		if err != nil {
			report = compiler.Report{Errors: []string{err.Error()}}
		}

		if report.OK && (best == nil || len(report.Warnings) < len(best.Warnings)) {
			best = &Result{
				Script:   json.RawMessage(report.Script),
				Duration: report.Duration,
				Warnings: append([]string{}, report.Warnings...), // never null in JSON
				Attempts: attempt,
				Model:    reply.Model,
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
	if best != nil {
		return *best, nil
	}
	return Result{}, ErrInvalid
}

func describe(req Request) string {
	request := fmt.Sprintf("<request>\n%s\n</request>", req.Prompt)
	if size := resolutions[req.Format]; size != nil {
		request += fmt.Sprintf("\n\nSet \"resolution\" to [%d, %d].", size[0], size[1])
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
	if req.Current != "" {
		return fmt.Sprintf(
			"Change this script as requested. Keep everything else the same.\n\n%s\n\n"+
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
