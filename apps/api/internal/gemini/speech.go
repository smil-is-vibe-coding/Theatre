package gemini

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"time"
)

// Speech is a line to record.
type Speech struct {
	Text string
	// Voice is one of Gemini's own voice names.
	Voice string
	// Style says how to read the line. It can be empty.
	Style string
}

// defaultWait is used when Gemini is busy, but doesn't say for how long.
const defaultWait = 20 * time.Second

type speechRequest struct {
	Model            string         `json:"model"`
	Store            bool           `json:"store"` // always false: Google shouldn't keep these
	Input            []speechInput  `json:"input"`
	ResponseFormat   map[string]any `json:"response_format"`
	GenerationConfig map[string]any `json:"generation_config"`
}

type speechInput struct {
	Type    string       `json:"type"`
	Content []speechText `json:"content"`
}

type speechText struct {
	Type        string           `json:"type"`
	Text        string           `json:"text"`
	Annotations []map[string]any `json:"annotations,omitempty"`
}

// Speak records a line, and returns it as a WAV file.
//
// The free tier only allows a few lines a minute for each model. A voice sounds slightly
// different on each model, so this waits for the first one for up to maxWait. That keeps a
// character's voice the same throughout a video. It only uses another model if the wait would
// be longer than that, or the first one isn't working.
func (c *Client) Speak(ctx context.Context, speech Speech, maxWait time.Duration) ([]byte, error) {
	err := ErrUnavailable
	for _, model := range c.available() {
		var audio []byte
		audio, err = c.record(ctx, model, speech)
		for waited := time.Duration(0); errors.Is(err, ErrBusy); {
			wait := retryAfter(err)
			if waited += wait; waited > maxWait {
				break
			}
			select {
			case <-time.After(wait):
			case <-ctx.Done():
				return nil, ctx.Err()
			}
			audio, err = c.record(ctx, model, speech)
		}
		if err == nil {
			return audio, nil
		}
		if errors.Is(err, ErrAuth) || ctx.Err() != nil {
			return nil, err
		}
		slog.Warn("Gemini speech model failed", "model", model, "error", err)
		if !errors.Is(err, ErrNoAnswer) {
			c.rest(model)
		}
	}
	return nil, err
}

func (c *Client) record(ctx context.Context, model string, speech Speech) ([]byte, error) {
	text := speechText{Type: "text", Text: speech.Text}
	if speech.Style != "" {
		// Directions go here, and not in the text, or they would be read out.
		text.Annotations = []map[string]any{{"type": "speech_metadata", "style": speech.Style}}
	}
	body, err := json.Marshal(speechRequest{
		Model:          model,
		Input:          []speechInput{{Type: "user_input", Content: []speechText{text}}},
		ResponseFormat: map[string]any{"type": "audio"},
		GenerationConfig: map[string]any{
			"speech_config": []map[string]any{{"voice": speech.Voice}},
		},
	})
	if err != nil {
		return nil, err
	}
	// Speech is only available in v1beta so far.
	answer, err := c.post(ctx, "/v1beta/interactions", body)
	if err != nil {
		return nil, err
	}
	encoded := answer.join("audio", func(p part) string { return p.Data })
	audio, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(audio) < 44 || string(audio[:4]) != "RIFF" {
		return nil, fmt.Errorf("%w: no sound (status %q)", ErrNoAnswer, answer.Status)
	}
	return audio, nil
}

var retryPattern = regexp.MustCompile(`retry in (\d+(?:\.\d+)?(?:ms|s|m|h))`)

// retryAfter reads how long Gemini asks us to wait, such as "Please retry in 15s".
func retryAfter(err error) time.Duration {
	match := retryPattern.FindStringSubmatch(err.Error())
	if match == nil {
		return defaultWait
	}
	wait, parseErr := time.ParseDuration(match[1])
	if parseErr != nil {
		return defaultWait
	}
	return wait + 300*time.Millisecond // in case it was rounded down
}
