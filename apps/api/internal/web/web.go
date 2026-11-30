// Package web serves the API, and the studio if it has been built.
package web

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log/slog"
	"mime"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"theatre/api/internal/compiler"
	"theatre/api/internal/gemini"
	"theatre/api/internal/voice"
	"theatre/api/internal/writer"
)

const (
	maxBody     = 512 << 10
	maxPrompt   = 12000 // characters, which the studio also checks
	minDuration = 5     // seconds
	maxDuration = 180
	maxScript   = 200 << 10
	maxLine     = 300 // characters, as in scripts
	maxStyle    = 100
	writeLimit  = 270 * time.Second
	maxAtOnce   = 4
	accessField = "X-Access-Code"
)

var formats = []string{"", "vertical", "horizontal"}
var packs = []string{"", "voxel", "brick", "urban", "realism", "anime"}

// ScriptWriter writes scripts.
type ScriptWriter interface {
	Write(ctx context.Context, req writer.Request) (writer.Result, error)
}

// Recorder records lines of speech.
type Recorder interface {
	Record(ctx context.Context, req voice.Request) ([]byte, error)
}

// Config sets up the server.
type Config struct {
	// Writer is nil if there is no API key. Everything except AI then still works.
	Writer ScriptWriter
	// Recorder is nil when Writer is.
	Recorder Recorder
	// Places are the ones that a request can ask for, by id.
	Places map[string]compiler.Place
	// AccessCode, if set, is needed to use AI.
	AccessCode string
	// HourlyLimit is how many AI requests all users can make in an hour, in total.
	HourlyLimit int
	// StudioDir holds the built studio. If it is empty, only the API is served.
	StudioDir string
}

type server struct {
	Config
	limiter *Limiter
	slots   chan struct{}
}

// New returns a handler for the whole site.
func New(config Config) http.Handler {
	s := &server{
		Config:  config,
		limiter: NewLimiter(config.HourlyLimit, time.Hour),
		slots:   make(chan struct{}, maxAtOnce),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/status", s.status)
	mux.HandleFunc("POST /api/scripts", s.createScript)
	mux.HandleFunc("POST /api/speech", s.recordSpeech)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		fail(w, http.StatusNotFound, "There is nothing here.")
	})
	if config.StudioDir != "" {
		mux.Handle("/", http.FileServer(http.Dir(config.StudioDir)))
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		mux.ServeHTTP(w, r)
	})
}

// status tells the studio what it can offer.
func (s *server) status(w http.ResponseWriter, _ *http.Request) {
	reply(w, http.StatusOK, map[string]bool{
		"ai":         s.Writer != nil,
		"needs_code": s.AccessCode != "",
	})
}

// accept checks who is asking, and reads the request into body. If it returns false, it has
// already replied.
func (s *server) accept(w http.ResponseWriter, r *http.Request, body any) bool {
	if s.Writer == nil {
		fail(w, http.StatusServiceUnavailable, "AI is off, because the server has no GEMINI_API_KEY.")
		return false
	}
	// Other websites can't send this type without permission, which this server never gives.
	// That stops them from using up the API key through a visitor's browser.
	if kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); kind != "application/json" {
		fail(w, http.StatusUnsupportedMediaType, "Send the request as application/json.")
		return false
	}
	code := []byte(r.Header.Get(accessField))
	if subtle.ConstantTimeCompare(code, []byte(s.AccessCode)) != 1 {
		fail(w, http.StatusUnauthorized, "That access code isn't right.")
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(body); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			fail(w, http.StatusRequestEntityTooLarge, "That script is too long.")
		} else {
			fail(w, http.StatusBadRequest, "The request isn't valid JSON.")
		}
		return false
	}
	return true
}

// recordSpeech replies with a WAV file.
func (s *server) recordSpeech(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Text  string `json:"text"`
		Voice string `json:"voice"`
		Style string `json:"style"`
	}
	if !s.accept(w, r, &body) {
		return
	}
	switch {
	case strings.TrimSpace(body.Text) == "":
		fail(w, http.StatusBadRequest, "There is nothing to say.")
		return
	case utf8.RuneCountInString(body.Text) > maxLine,
		utf8.RuneCountInString(body.Style) > maxStyle:
		fail(w, http.StatusBadRequest, "That line is too long.")
		return
	case !voice.Known(body.Voice):
		fail(w, http.StatusBadRequest, "That voice doesn't exist.")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), writeLimit)
	defer cancel()
	started := time.Now()
	audio, err := s.Recorder.Record(ctx, voice.Request(body))
	took := time.Since(started).Round(time.Millisecond)
	if err != nil {
		if r.Context().Err() != nil {
			return // the user cancelled, so nobody is waiting for a reply
		}
		slog.Error("Could not record a line", "error", err, "took", took)
		status, message := explain(err)
		fail(w, status, message)
		return
	}
	slog.Info("Sent a line", "bytes", len(audio), "took", took)
	w.Header().Set("Content-Type", "audio/wav")
	w.Header().Set("Cache-Control", "no-store")
	if _, err := w.Write(audio); err != nil {
		slog.Warn("Could not send a recording", "error", err)
	}
}

func (s *server) createScript(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Prompt string `json:"prompt"`
		Pack   string `json:"pack"`
		Script string `json:"script"`
		// These are optional.
		Duration int    `json:"duration"`
		Format   string `json:"format"`
		Place    string `json:"place"`
	}
	if !s.accept(w, r, &body) {
		return
	}
	body.Prompt = strings.TrimSpace(body.Prompt)
	switch {
	case body.Prompt == "":
		fail(w, http.StatusBadRequest, "Describe what you'd like first.")
		return
	case utf8.RuneCountInString(body.Prompt) > maxPrompt:
		fail(w, http.StatusBadRequest, "That description is too long. Keep it under 12,000 characters.")
		return
	case len(body.Script) > maxScript:
		fail(w, http.StatusRequestEntityTooLarge, "That script is too long.")
		return
	case !slices.Contains(packs, body.Pack):
		fail(w, http.StatusBadRequest, "That visual style doesn't exist.")
		return
	case body.Duration != 0 && (body.Duration < minDuration || body.Duration > maxDuration):
		fail(w, http.StatusBadRequest, "Choose a length from 5 to 180 seconds.")
		return
	case !slices.Contains(formats, body.Format):
		fail(w, http.StatusBadRequest, "That format doesn't exist.")
		return
	case body.Place != "" && s.Places[body.Place].Label == "":
		fail(w, http.StatusBadRequest, "That place doesn't exist.")
		return
	}

	// Check for a free slot first, so that being turned away doesn't use up the hourly limit.
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		fail(w, http.StatusTooManyRequests, "The AI is busy with other scenes. Try again in a moment.")
		return
	}
	if !s.limiter.Allow() {
		fail(w, http.StatusTooManyRequests, "The AI has reached its hourly limit. Try again later.")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), writeLimit)
	defer cancel()
	started := time.Now()
	result, err := s.Writer.Write(ctx, writer.Request{
		Prompt:   body.Prompt,
		Pack:     body.Pack,
		Current:  body.Script,
		Duration: body.Duration,
		Format:   body.Format,
		Place:    body.Place,
	})
	took := time.Since(started).Round(time.Millisecond)
	if err != nil {
		if r.Context().Err() != nil {
			return // the user cancelled, so nobody is waiting for a reply
		}
		// Prompts are private, so they are never logged.
		slog.Error("Could not write a script", "error", err, "took", took)
		status, message := explain(err)
		fail(w, status, message)
		return
	}
	slog.Info("Wrote a script", "model", result.Model, "attempts", result.Attempts,
		"warnings", len(result.Warnings), "took", took)
	reply(w, http.StatusOK, result)
}

// explain turns an error into something to show the user. It leaves out internal details.
func explain(err error) (int, string) {
	switch {
	case errors.Is(err, gemini.ErrAuth):
		return http.StatusBadGateway, "Gemini didn't accept the API key. Check GEMINI_API_KEY on the server."
	case errors.Is(err, voice.ErrLimit):
		return http.StatusTooManyRequests, "Too many lines have been recorded this hour. Try again later."
	case errors.Is(err, gemini.ErrBusy):
		return http.StatusServiceUnavailable, "Gemini is busy, or its quota is used up. Try again in a minute."
	case errors.Is(err, context.DeadlineExceeded):
		return http.StatusGatewayTimeout, "That took too long. Try again, or ask for a simpler scene."
	case errors.Is(err, gemini.ErrNoAnswer):
		return http.StatusBadGateway, "Gemini couldn't do that. Try changing the wording."
	case errors.Is(err, writer.ErrInvalid):
		return http.StatusBadGateway, "The AI couldn't write a working scene. Try describing it differently."
	default:
		return http.StatusBadGateway, "The AI can't be reached right now. Try again in a minute."
	}
}

func fail(w http.ResponseWriter, status int, message string) {
	reply(w, status, map[string]string{"error": message})
}

func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		slog.Warn("Could not send a reply", "error", err)
	}
}
