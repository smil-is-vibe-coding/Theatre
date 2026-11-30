package writer

import (
	"context"
	"errors"
	"strings"
	"testing"

	"theatre/api/internal/compiler"
	"theatre/api/internal/gemini"
)

// fakeGenerator gives each of its replies in turn, then fails. It keeps what it was sent.
type fakeGenerator struct {
	replies []string
	inputs  []string
}

func (f *fakeGenerator) GenerateJSON(_ context.Context, _, input string) (gemini.Reply, error) {
	f.inputs = append(f.inputs, input)
	if len(f.inputs) > len(f.replies) {
		return gemini.Reply{}, gemini.ErrBusy
	}
	return gemini.Reply{Text: f.replies[len(f.inputs)-1], Model: "test"}, nil
}

// fakeChecker finds an error for each "E" in a script, and a warning for each "W".
type fakeChecker struct{ briefs []compiler.Brief }

func (f *fakeChecker) Check(script string, brief compiler.Brief) (compiler.Report, error) {
	f.briefs = append(f.briefs, brief)
	report := compiler.Report{Script: script, OK: !strings.Contains(script, "E")}
	for range strings.Count(script, "E") {
		report.Errors = append(report.Errors, "an error")
	}
	for range strings.Count(script, "W") {
		report.Warnings = append(report.Warnings, "a warning")
	}
	return report, nil
}

var testPlaces = map[string]compiler.Place{
	"beach":    {Label: "Beach", World: []byte(`{"backdrop":"sea"}`), Details: "palm trees"},
	"campsite": {Label: "Campsite", World: []byte(`{}`)},
	"stage":    {Label: "Theatre stage", World: []byte(`{}`)},
}

var testObjects = map[string][]string{
	"spoon": {}, "drawer": {}, "table": {}, "tank_toy": {"brick"},
}

func write(t *testing.T, req Request, replies ...string) (Result, error, *fakeGenerator, *fakeChecker) {
	t.Helper()
	generator, checker := &fakeGenerator{replies: replies}, &fakeChecker{}
	writer := New(generator, checker, "", "", testPlaces, testObjects)
	writer.storySystem = "" // story_test.go covers planning
	writer.busyWait = 0
	result, err := writer.Write(context.Background(), req)
	return result, err, generator, checker
}

func TestWrite(t *testing.T) {
	for name, test := range map[string]struct {
		replies  []string
		script   string
		attempts int
		err      error
	}{
		"first try":                      {[]string{`{}`}, `{}`, 1, nil},
		"code fence":                     {[]string{"```json\n{}\n```"}, `{}`, 1, nil},
		"fixed after an error":           {[]string{`"E"`, `"good"`}, `"good"`, 2, nil},
		"fixed after a warning":          {[]string{`"W"`, `"good"`}, `"good"`, 2, nil},
		"keeps the fewest warnings":      {[]string{`"W"`, `"WW"`, `"E"`, `"WW"`}, `"W"`, 1, nil},
		"keeps a script if Gemini fails": {[]string{`"W"`}, `"W"`, 1, nil},
		"never works":                    {[]string{`"E"`, `"E"`, `"E"`, `"E"`, `"good"`}, "", 0, ErrInvalid},
		"Gemini fails":                   {nil, "", 0, gemini.ErrBusy},
	} {
		t.Run(name, func(t *testing.T) {
			result, err, _, _ := write(t, Request{Prompt: "hi"}, test.replies...)
			if !errors.Is(err, test.err) {
				t.Fatalf("got error %v, want %v", err, test.err)
			}
			if string(result.Script) != test.script || result.Attempts != test.attempts {
				t.Errorf("got %s after %d attempts", result.Script, result.Attempts)
			}
		})
	}
}

// busyGenerator is busy a few times before each of its replies.
type busyGenerator struct {
	fakeGenerator
	busy int
}

func (b *busyGenerator) GenerateJSON(ctx context.Context, system, input string) (gemini.Reply, error) {
	if b.busy > 0 {
		b.busy--
		return gemini.Reply{}, gemini.ErrBusy
	}
	return b.fakeGenerator.GenerateJSON(ctx, system, input)
}

func TestWaitsBrieflyWhenGeminiIsBusy(t *testing.T) {
	for busy, want := range map[int]error{1: nil, 3: nil, 4: gemini.ErrBusy} {
		generator := &busyGenerator{fakeGenerator{replies: []string{`{}`}}, busy}
		writer := New(generator, &fakeChecker{}, "", "", testPlaces, testObjects)
		writer.storySystem, writer.busyWait = "", 0
		if _, err := writer.Write(context.Background(), Request{Prompt: "hi"}); !errors.Is(err, want) {
			t.Errorf("after being busy %d times, got %v, want %v", busy, err, want)
		}
	}
}

func TestCorrectionsIncludeEverything(t *testing.T) {
	_, _, generator, _ := write(t, Request{Prompt: "a dancing chef"}, `"E"`, `{}`)
	for _, want := range []string{"a dancing chef", `"E"`, "an error"} {
		if !strings.Contains(generator.inputs[1], want) {
			t.Errorf("the correction is missing %q", want)
		}
	}
}

func TestStyleIsFixedOnlyForNewScripts(t *testing.T) {
	_, _, generator, checker := write(t, Request{Prompt: "hi", Pack: "anime"}, `{}`)
	if checker.briefs[0].Pack == nil || *checker.briefs[0].Pack != "anime" {
		t.Error("a new script must use the chosen style")
	}
	if !strings.Contains(generator.inputs[0], `"anime"`) {
		t.Error("the request doesn't mention the style")
	}

	_, _, generator, checker = write(t, Request{Prompt: "hi", Current: `{"old":1}`}, `{}`)
	if checker.briefs[0].Pack != nil || checker.briefs[0].IsNew {
		t.Error("a changed script can use any style")
	}
	if !strings.Contains(generator.inputs[0], `{"old":1}`) {
		t.Error("the request doesn't include the current script")
	}
}

func TestLengthAndFormat(t *testing.T) {
	_, _, generator, checker := write(t, Request{Prompt: "hi", Duration: 60, Format: "vertical"}, `{}`)
	for _, want := range []string{"60 seconds", "[1080, 1920]"} {
		if !strings.Contains(generator.inputs[0], want) {
			t.Errorf("the request is missing %q", want)
		}
	}
	if brief := checker.briefs[0]; brief.Duration != 60 || len(brief.Resolution) != 2 || !brief.IsNew {
		t.Errorf("got the wrong brief: %+v", brief)
	}
}

func TestPlaces(t *testing.T) {
	_, _, generator, checker := write(t, Request{Prompt: "hi", Place: "beach"}, `{}`)
	for _, want := range []string{"Beach", `{"backdrop":"sea"}`, "palm trees"} {
		if !strings.Contains(generator.inputs[0], want) {
			t.Errorf("the request is missing %q", want)
		}
	}
	if checker.briefs[0].Place != "beach" {
		t.Error("the place isn't checked")
	}

	// Without a choice, it suggests places, but not ones that only suit certain stories.
	_, _, generator, _ = write(t, Request{Prompt: "hi"}, `{}`)
	input := generator.inputs[0]
	if !strings.Contains(input, "beach") || strings.Contains(input, "campsite") ||
		strings.Contains(input, "theatre stage") {
		t.Errorf("got the wrong ideas: %s", input)
	}

	// A change should keep its place, unless the request says otherwise.
	_, _, generator, _ = write(t, Request{Prompt: "hi", Current: `{}`}, `{}`)
	if strings.Contains(generator.inputs[0], "beach") {
		t.Error("a change shouldn't get ideas for places")
	}
}
