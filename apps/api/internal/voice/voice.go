// Package voice records lines of speech, and keeps them so that each is only recorded once.
package voice

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"theatre/api/internal/gemini"
)

// voices matches the names used in scripts to Gemini's voices. Scripts don't use Gemini's names,
// so that they will still work with another provider. Keep this in step with VOICES in
// packages/schema. The tests check that nothing is missing.
var voices = map[string]string{
	"female_warm":   "Sulafat",
	"female_bright": "Leda",
	"female_breezy": "Aoede",
	"female_gentle": "Vindemiatrix",
	"male_upbeat":   "Puck",
	"male_deep":     "Charon",
	"male_friendly": "Achird",
	"male_gravelly": "Algenib",
}

// version is part of each recording's name. Change it to stop using old recordings.
const version = "1"

// maxWait is how long to wait for a model that is busy before using another one.
const maxWait = 45 * time.Second

// ErrLimit means that no more lines can be recorded for now.
var ErrLimit = errors.New("too many lines have been recorded recently")

// Speaker makes recordings.
type Speaker interface {
	Speak(ctx context.Context, speech gemini.Speech, maxWait time.Duration) ([]byte, error)
}

// Request describes a line.
type Request struct {
	Text  string
	Voice string
	Style string
}

// Recorder records lines one at a time, because the free tier only allows a few a minute.
type Recorder struct {
	speaker Speaker
	dir     string
	// Allow says whether another line can be recorded. Saved ones are always allowed.
	allow func() bool
	turn  chan struct{}
}

// New returns a recorder that keeps its recordings in dir.
func New(speaker Speaker, dir string, allow func() bool) (*Recorder, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("create the folder for recordings: %w", err)
	}
	return &Recorder{speaker: speaker, dir: dir, allow: allow, turn: make(chan struct{}, 1)}, nil
}

// Known reports whether a script can use a voice.
func Known(name string) bool {
	_, ok := voices[name]
	return ok
}

// Record returns a line as a WAV file. It uses the saved recording if there is one.
func (r *Recorder) Record(ctx context.Context, req Request) ([]byte, error) {
	file, err := r.file(req)
	if err != nil {
		return nil, err
	}
	if audio, err := os.ReadFile(file); err == nil {
		return audio, nil
	}

	select {
	case r.turn <- struct{}{}:
		defer func() { <-r.turn }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	// Someone else may have recorded it while this was waiting.
	if audio, err := os.ReadFile(file); err == nil {
		return audio, nil
	}
	if !r.allow() {
		return nil, ErrLimit
	}
	audio, err := r.speaker.Speak(ctx, gemini.Speech{
		Text:  req.Text,
		Voice: voices[req.Voice],
		Style: req.Style,
	}, maxWait)
	if err != nil {
		return nil, err
	}
	if err := save(file, audio); err != nil {
		// The recording can still be used. It just has to be made again next time.
		slog.Warn("Could not save a recording", "error", err)
	}
	return audio, nil
}

// file names a recording by a hash of everything that affects how it sounds.
func (r *Recorder) file(req Request) (string, error) {
	key, err := json.Marshal([]string{version, voices[req.Voice], req.Style, req.Text})
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(key)
	return filepath.Join(r.dir, hex.EncodeToString(sum[:])+".wav"), nil
}

// save writes a file in one step, so that nothing can read it while it's only half written.
func save(file string, data []byte) error {
	temp, err := os.CreateTemp(filepath.Dir(file), "new-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name()) // does nothing once it has been renamed
	_, err = temp.Write(data)
	if err = errors.Join(err, temp.Close()); err != nil {
		return err
	}
	return os.Rename(temp.Name(), file)
}
