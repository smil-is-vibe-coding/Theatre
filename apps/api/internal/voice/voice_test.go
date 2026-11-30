package voice

import (
	"context"
	"errors"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"theatre/api/internal/gemini"
)

type fakeSpeaker struct {
	mu    sync.Mutex
	calls []gemini.Speech
	err   error
}

func (f *fakeSpeaker) Speak(
	_ context.Context, speech gemini.Speech, _ time.Duration,
) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, speech)
	return []byte("audio for " + speech.Text), f.err
}

func newRecorder(t *testing.T, speaker Speaker, allow bool) *Recorder {
	t.Helper()
	r, err := New(speaker, t.TempDir(), func() bool { return allow })
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestRecordsEachLineOnce(t *testing.T) {
	speaker := &fakeSpeaker{}
	r := newRecorder(t, speaker, true)
	line := Request{Text: "Hello", Voice: "female_warm", Style: "softly"}
	var wg sync.WaitGroup
	for range 5 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			audio, err := r.Record(context.Background(), line)
			if err != nil || string(audio) != "audio for Hello" {
				t.Errorf("got %q, %v", audio, err)
			}
		}()
	}
	wg.Wait()
	if len(speaker.calls) != 1 || speaker.calls[0].Voice != "Sulafat" {
		t.Errorf("recorded %+v", speaker.calls)
	}

	// Anything that changes how it sounds needs a new recording.
	for _, other := range []Request{
		{Text: "Hello!", Voice: line.Voice, Style: line.Style},
		{Text: line.Text, Voice: "male_deep", Style: line.Style},
		{Text: line.Text, Voice: line.Voice, Style: "loudly"},
	} {
		if _, err := r.Record(context.Background(), other); err != nil {
			t.Error(err)
		}
	}
	if len(speaker.calls) != 4 {
		t.Errorf("recorded %d lines, want 4", len(speaker.calls))
	}
}

func TestLimitOnlyAppliesToNewLines(t *testing.T) {
	speaker := &fakeSpeaker{}
	r := newRecorder(t, speaker, true)
	line := Request{Text: "Hello", Voice: "male_deep"}
	if _, err := r.Record(context.Background(), line); err != nil {
		t.Fatal(err)
	}
	r.allow = func() bool { return false }
	if _, err := r.Record(context.Background(), line); err != nil {
		t.Errorf("a saved line should still work: %v", err)
	}
	line.Text = "Something new"
	if _, err := r.Record(context.Background(), line); !errors.Is(err, ErrLimit) {
		t.Errorf("got %v", err)
	}
}

func TestFailuresAreNotSaved(t *testing.T) {
	speaker := &fakeSpeaker{err: gemini.ErrBusy}
	r := newRecorder(t, speaker, true)
	for range 2 {
		_, err := r.Record(context.Background(), Request{Text: "Hi", Voice: "male_deep"})
		if !errors.Is(err, gemini.ErrBusy) {
			t.Errorf("got %v", err)
		}
	}
	if len(speaker.calls) != 2 {
		t.Errorf("tried %d times, want 2", len(speaker.calls))
	}
}

func TestEveryScriptVoiceIsKnown(t *testing.T) {
	source, err := os.ReadFile("../../../../packages/schema/src/script.ts")
	if err != nil {
		t.Skip("the schema isn't here")
	}
	_, rest, _ := strings.Cut(string(source), "export const VOICES = {")
	block, _, _ := strings.Cut(rest, "}")
	names := regexp.MustCompile(`(?m)^\s*(\w+):`).FindAllStringSubmatch(block, -1)
	if len(names) != len(voices) {
		t.Errorf("scripts have %d voices, but the server has %d", len(names), len(voices))
	}
	for _, name := range names {
		if !Known(name[1]) {
			t.Errorf("the server has no voice for %s", name[1])
		}
	}
}
