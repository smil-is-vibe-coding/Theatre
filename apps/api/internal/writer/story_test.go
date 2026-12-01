package writer

import (
	"context"
	"strings"
	"testing"
)

const testStory = `{"title":"T","logline":"A baker wants her spoon back.","setting":"a kitchen",
"objects":["spoon","drawer","table","table"],"characters":[{"id":"ana","body":{"age":"elderly"},"outfit":"dress"}],
"beats":[{"happens":"ana opens a drawer","lines":[{"by":"ana","text":"Not that one."}]},
{"happens":"she closes it","lines":[]}]}`

func writeWithPlan(t *testing.T, req Request, replies ...string) (Result, *fakeGenerator, *fakeChecker) {
	t.Helper()
	generator, checker := &fakeGenerator{replies: replies}, &fakeChecker{}
	result, err := New(generator, checker, "", "", testPlaces, testObjects).Write(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	return result, generator, checker
}

func TestStoryIsPlannedThenEditedThenWritten(t *testing.T) {
	edited := strings.Replace(testStory, "Not that one.", "That drawer bites.", 1)
	result, generator, checker := writeWithPlan(t, Request{Prompt: "a baker"}, testStory, edited, `{}`)
	if len(generator.inputs) != 3 {
		t.Fatalf("asked %d times, want 3", len(generator.inputs))
	}
	if !strings.Contains(generator.inputs[1], "Not that one.") {
		t.Error("the review doesn't have the plan")
	}
	for _, want := range []string{"a baker", "That drawer bites."} {
		if !strings.Contains(generator.inputs[2], want) {
			t.Errorf("the script request is missing %q", want)
		}
	}
	brief := checker.briefs[0]
	if len(brief.Lines) != 1 || brief.Lines[0] != "That drawer bites." || brief.Cast == nil {
		t.Errorf("the story isn't checked: %+v", brief)
	}
	if result.Logline == "" {
		t.Error("the result has no logline")
	}
}

func TestNotesFindThingsThatCannotBeSeen(t *testing.T) {
	w := New(&fakeGenerator{}, &fakeChecker{}, "", "", testPlaces, testObjects)
	story := &Story{
		Objects: []string{"kite", "spoon", "table", "drawer"},
		Beats: []Beat{
			{Happens: "ana flies the kite past two posters", Lines: []Line{{By: "ana", Text: "My photo!"}}},
		},
	}
	if got := strings.Join(w.unseen(story, Request{Prompt: "hi"}), " "); got != "poster photo" {
		t.Errorf("got %q", got)
	}
	if got := w.unseen(story, Request{Prompt: "Ana finds a photo and a poster"}); len(got) != 0 {
		t.Errorf("the user asked for these, but got %v", got)
	}
}

func TestThinStoriesAreEditedAgain(t *testing.T) {
	// Two beats and three words can't fill a minute, so the story gets both edits.
	req := Request{Prompt: "a baker", Duration: 60}
	_, generator, _ := writeWithPlan(t, req, testStory, testStory, testStory, `{}`)
	if len(generator.inputs) != 4 {
		t.Errorf("asked %d times, want 4", len(generator.inputs))
	}
	for _, want := range []string{"only 2 beats", "Use at least 8", "Use at least 66"} {
		if !strings.Contains(generator.inputs[1], want) {
			t.Errorf("the edit isn't asked for %q", want)
		}
	}
}

func TestLongerStoriesBeatTidyShortOnes(t *testing.T) {
	// Every line has a stock phrase, so longer stories have many more small problems.
	line := `{"by":"ana","text":"I can't believe it, you took my very best silver spoon today"}`
	beat := `{"happens":"ana looks for it","lines":[` + line + `]},`
	story := func(beats int) string {
		return strings.Replace(testStory, `"beats":[`, `"beats":[`+strings.Repeat(beat, beats), 1)
	}
	req := Request{Prompt: "a baker", Duration: 120}
	for name, replies := range map[string][]string{
		"long enough":                       {testStory, story(17), `{}`},
		"both too short, but one is closer": {testStory, story(8), story(8), `{}`},
	} {
		t.Run(name, func(t *testing.T) {
			_, _, checker := writeWithPlan(t, req, replies...)
			if got := len(checker.briefs[0].Lines); got < 8 {
				t.Errorf("the short story was used, with %d lines", got)
			}
		})
	}
}

func TestStoriesOnlyUseObjectsThatExist(t *testing.T) {
	missing := strings.Replace(testStory, `"spoon"`, `"dragon"`, 1)
	for name, test := range map[string]struct {
		pack    string
		replies []string
		want    string
	}{
		"fixed by the edit":        {"", []string{missing, testStory, `{}`}, "spoon drawer table table"},
		"fixed by the second edit": {"", []string{missing, missing, testStory, `{}`}, "spoon drawer table table"},
		"never fixed":              {"", []string{missing, missing, missing, `{}`}, "drawer table table"},
		"only in another style": {"voxel", []string{
			strings.Replace(testStory, `"spoon"`, `"tank_toy"`, 1), testStory, `{}`,
		}, "spoon drawer table table"},
	} {
		t.Run(name, func(t *testing.T) {
			req := Request{Prompt: "hi", Pack: test.pack}
			_, generator, checker := writeWithPlan(t, req, test.replies...)
			if len(generator.inputs) != len(test.replies) {
				t.Errorf("asked %d times, want %d", len(generator.inputs), len(test.replies))
			}
			if !strings.Contains(generator.inputs[1], "no object called") {
				t.Error("the edit wasn't told about the object")
			}
			if got := strings.Join(checker.briefs[0].Objects, " "); got != test.want {
				t.Errorf("the script needs %q, want %q", got, test.want)
			}
		})
	}
}

func TestPlanningIsOptional(t *testing.T) {
	for name, test := range map[string]struct {
		req     Request
		replies []string
	}{
		"broken plan":       {Request{Prompt: "hi"}, []string{"oops", "oops", `{}`}},
		"unusable plan":     {Request{Prompt: "hi"}, []string{`{"beats":[]}`, "oops", `{}`}},
		"second plan works": {Request{Prompt: "hi"}, []string{"oops", testStory, testStory, `{}`}},
		"broken review":     {Request{Prompt: "hi"}, []string{testStory, "oops", `{}`}},
		"a change":          {Request{Prompt: "hi", Current: `{}`}, []string{`{}`}},
		"a detailed story":  {Request{Prompt: strings.Repeat("word ", 200)}, []string{`{}`}},
	} {
		t.Run(name, func(t *testing.T) {
			result, generator, _ := writeWithPlan(t, test.req, test.replies...)
			if string(result.Script) != `{}` || len(generator.inputs) != len(test.replies) {
				t.Errorf("got %s after asking %d times", result.Script, len(generator.inputs))
			}
		})
	}
}

func TestNotesFindWeakSpots(t *testing.T) {
	long := strings.Repeat("word ", 20)
	story := Story{
		Characters: []Character{{ID: "ana"}, {ID: "bo"}},
		Beats: []Beat{
			{Happens: "ana waits", Lines: []Line{{By: "ana", Text: "I can’t believe it!"}}},
			{Happens: "ana sits", Lines: []Line{{By: "ana", Text: long}}},
		},
	}
	notes := strings.Join(story.notes(Request{Prompt: "hi", Duration: 10}), "\n")
	for _, want := range []string{"stock phrase", "20 words", "only time for 17", "bo never"} {
		if !strings.Contains(notes, want) {
			t.Errorf("the notes don't mention %q:\n%s", want, notes)
		}
	}

	short := Story{Beats: []Beat{{Lines: []Line{{By: "narrator", Text: "Jackpot."}}}, {}}}
	notes = strings.Join(short.notes(Request{Prompt: "hi", Duration: 40}), "\n")
	for _, want := range []string{"only 1 spoken words", "only 2 beats"} {
		if !strings.Contains(notes, want) {
			t.Errorf("the notes don't mention %q:\n%s", want, notes)
		}
	}

	// The user's own lines are never criticised.
	notes = strings.Join(story.notes(Request{Prompt: `Ana says "I can't believe it!" and ` + long}), "\n")
	if strings.Contains(notes, "stock phrase") || strings.Contains(notes, "20 words") {
		t.Errorf("the notes criticise the user's own lines:\n%s", notes)
	}
}

func TestPromptsAreFilledIn(t *testing.T) {
	w := New(&fakeGenerator{}, &fakeChecker{}, "VOCABULARY", "EXAMPLES", testPlaces, testObjects)
	for name, prompt := range map[string]string{"script": w.system, "story": w.storySystem} {
		if strings.Contains(prompt, "{{") || !strings.Contains(prompt, "small_kid") ||
			!strings.Contains(prompt, "VOCABULARY") {
			t.Errorf("the %s prompt isn't filled in", name)
		}
	}
}
