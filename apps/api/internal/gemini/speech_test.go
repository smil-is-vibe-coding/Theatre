package gemini

import (
	"context"
	"encoding/base64"
	"errors"
	"strings"
	"testing"
	"time"
)

var wav = "RIFF" + strings.Repeat("\x00", 60)

func spoken() string {
	data := base64.StdEncoding.EncodeToString([]byte(wav))
	return `{"status":"completed","steps":[{"type":"model_output","content":[
		{"type":"audio","data":"` + data + `"}]}]}`
}

const limited = `{"error":{"message":"Rate limit exceeded. Please retry in 10ms or upgrade."}}`

func TestSpeakReturnsTheRecording(t *testing.T) {
	client, _ := fake(t, []string{"one"}, func(string) (int, string) { return 200, spoken() })
	audio, err := client.Speak(context.Background(), Speech{Text: "Hi", Voice: "Kore"}, time.Second)
	if err != nil || string(audio) != wav {
		t.Errorf("got %q, %v", audio, err)
	}
}

func TestSpeakWaitsForTheSameModel(t *testing.T) {
	calls := 0
	client, asked := fake(t, []string{"one", "two"}, func(string) (int, string) {
		if calls++; calls < 3 {
			return 429, limited
		}
		return 200, spoken()
	})
	if _, err := client.Speak(context.Background(), Speech{}, 5*time.Second); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(*asked, " "); got != "one one one" {
		t.Errorf("asked %s", got)
	}
}

func TestSpeakSwitchesModelsIfTheWaitIsTooLong(t *testing.T) {
	client, asked := fake(t, []string{"one", "two"}, func(model string) (int, string) {
		if model == "one" {
			return 429, `{"error":{"message":"Please retry in 9h."}}`
		}
		return 200, spoken()
	})
	if _, err := client.Speak(context.Background(), Speech{}, time.Second); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(*asked, " "); got != "one two" {
		t.Errorf("asked %s", got)
	}
}

func TestSpeakRejectsRepliesWithoutSound(t *testing.T) {
	client, _ := fake(t, []string{"one"}, func(string) (int, string) { return 200, success })
	_, err := client.Speak(context.Background(), Speech{}, 0)
	if !errors.Is(err, ErrNoAnswer) {
		t.Errorf("got %v", err)
	}
}

func TestRetryAfter(t *testing.T) {
	for message, want := range map[string]time.Duration{
		"Please retry in 15s or upgrade": 15300 * time.Millisecond,
		"Please retry in 1.5s.":          1800 * time.Millisecond,
		"busy":                           defaultWait,
	} {
		if got := retryAfter(errors.New(message)); got != want {
			t.Errorf("%q: got %v, want %v", message, got, want)
		}
	}
}
