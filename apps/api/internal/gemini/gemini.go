// Package gemini is a small client for Google's Gemini Interactions API.
package gemini

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	baseURL         = "https://generativelanguage.googleapis.com"
	maxOutputTokens = 32768
	maxResponseSize = 32 << 20
)

// These describe what went wrong in a way that callers can act on.
var (
	ErrAuth        = errors.New("Gemini did not accept the API key")
	ErrBusy        = errors.New("Gemini is busy or out of quota")
	ErrNoAnswer    = errors.New("Gemini did not give a complete answer")
	ErrUnavailable = errors.New("Gemini could not be reached")
)

// Client sends requests to Gemini, switching to another model when one isn't working.
type Client struct {
	// Models are tried in order.
	Models []string
	// Timeout is the longest to wait for each reply.
	Timeout time.Duration
	// RetryDelay is how long to wait before trying a busy model a second time.
	RetryDelay time.Duration
	// RestTime is how long to skip a model after it fails.
	RestTime time.Duration

	apiKey string
	base   string
	http   *http.Client

	mu      sync.Mutex
	resting map[string]time.Time
}

// New returns a client with sensible timings.
func New(apiKey string, models []string) *Client {
	return &Client{
		Models:     models,
		Timeout:    120 * time.Second,
		RetryDelay: time.Second,
		RestTime:   2 * time.Minute,
		apiKey:     apiKey,
		base:       baseURL,
		http:       &http.Client{},
		resting:    map[string]time.Time{},
	}
}

// Reply is an answer, and the model that gave it.
type Reply struct {
	Text  string
	Model string
}

// GenerateJSON asks for an answer in JSON. The answer should still be checked.
func (c *Client) GenerateJSON(ctx context.Context, system, input string) (Reply, error) {
	err := ErrUnavailable
	for _, model := range c.available() {
		var text string
		text, err = c.tryModel(ctx, model, system, input)
		if err == nil {
			return Reply{Text: text, Model: model}, nil
		}
		// Another model can't fix a rejected key or a cancelled request.
		if errors.Is(err, ErrAuth) || ctx.Err() != nil {
			return Reply{}, err
		}
		slog.Warn("Gemini model failed", "model", model, "error", err)
		if !errors.Is(err, ErrNoAnswer) {
			c.rest(model)
		}
	}
	return Reply{}, err
}

// tryModel asks one model, and asks again if it is only briefly busy.
func (c *Client) tryModel(ctx context.Context, model, system, input string) (string, error) {
	text, err := c.send(ctx, model, system, input)
	if !errors.Is(err, ErrBusy) {
		return text, err
	}
	select {
	case <-time.After(c.RetryDelay):
		return c.send(ctx, model, system, input)
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

// available leaves out models that failed recently. If they all did, it returns all of them.
func (c *Client) available() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	var ready []string
	for _, model := range c.Models {
		if time.Now().After(c.resting[model]) {
			ready = append(ready, model)
		}
	}
	if len(ready) == 0 {
		return c.Models
	}
	return ready
}

func (c *Client) rest(model string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.resting[model] = time.Now().Add(c.RestTime)
}

type request struct {
	Model             string           `json:"model"`
	SystemInstruction string           `json:"system_instruction"`
	Input             string           `json:"input"`
	Store             bool             `json:"store"` // always false: Google shouldn't keep these
	ResponseFormat    responseFormat   `json:"response_format"`
	GenerationConfig  generationConfig `json:"generation_config"`
}

type responseFormat struct {
	Type     string `json:"type"`
	MimeType string `json:"mime_type"`
}

type generationConfig struct {
	ThinkingLevel   string `json:"thinking_level"`
	MaxOutputTokens int    `json:"max_output_tokens"`
}

type response struct {
	Status string `json:"status"`
	Steps  []struct {
		Type    string `json:"type"`
		Content []part `json:"content"`
	} `json:"steps"`
}

type part struct {
	Type string `json:"type"`
	Text string `json:"text"`
	Data string `json:"data"`
}

// join puts together everything of one kind that the model replied with.
func (r response) join(kind string, read func(part) string) string {
	var all strings.Builder
	for _, step := range r.Steps {
		if step.Type != "model_output" {
			continue
		}
		for _, content := range step.Content {
			if content.Type == kind {
				all.WriteString(read(content))
			}
		}
	}
	return all.String()
}

func (c *Client) send(ctx context.Context, model, system, input string) (string, error) {
	body, err := json.Marshal(request{
		Model:             model,
		SystemInstruction: system,
		Input:             input,
		ResponseFormat:    responseFormat{Type: "text", MimeType: "application/json"},
		GenerationConfig:  generationConfig{ThinkingLevel: "medium", MaxOutputTokens: maxOutputTokens},
	})
	if err != nil {
		return "", err
	}

	answer, err := c.post(ctx, "/v1/interactions", body)
	if err != nil {
		return "", err
	}
	text := answer.join("text", func(p part) string { return p.Text })
	if answer.Status != "completed" || text == "" {
		return "", fmt.Errorf("%w (status %q)", ErrNoAnswer, answer.Status)
	}
	return text, nil
}

// post sends a request and reads the reply, with a time limit.
func (c *Client) post(ctx context.Context, path string, body []byte) (response, error) {
	attempt, cancel := context.WithTimeout(ctx, c.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(
		attempt, http.MethodPost, c.base+path, bytes.NewReader(body))
	if err != nil {
		return response{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	// A header, unlike a URL, doesn't end up in error messages or logs.
	req.Header.Set("x-goog-api-key", c.apiKey)

	failed := func(err error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	res, err := c.http.Do(req)
	if err != nil {
		return response{}, failed(err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, maxResponseSize))
	if err != nil {
		return response{}, failed(err)
	}
	if res.StatusCode != http.StatusOK {
		return response{}, readError(res.StatusCode, data)
	}
	var answer response
	if err := json.Unmarshal(data, &answer); err != nil {
		return response{}, fmt.Errorf("%w: unreadable reply: %v", ErrNoAnswer, err)
	}
	return answer, nil
}

type apiError struct {
	Error struct {
		Message string `json:"message"`
	} `json:"error"`
}

// readError explains a failed request. Gemini sends either one error object or a list of them.
func readError(status int, data []byte) error {
	var one apiError
	if json.Unmarshal(data, &one) != nil {
		var list []apiError
		if json.Unmarshal(data, &list) == nil && len(list) > 0 {
			one = list[0]
		}
	}
	message := one.Error.Message
	if message == "" {
		message = http.StatusText(status)
	}

	kind := ErrUnavailable
	switch {
	case status == http.StatusUnauthorized, status == http.StatusForbidden,
		// A key that isn't valid is reported as a bad request.
		status == http.StatusBadRequest && strings.Contains(message, "API key"):
		kind = ErrAuth
	case status == http.StatusTooManyRequests, status >= 500:
		kind = ErrBusy
	}
	return fmt.Errorf("%w: %d %s", kind, status, message)
}
