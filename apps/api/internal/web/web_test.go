package web

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"theatre/api/internal/gemini"
	"theatre/api/internal/writer"
)

type fakeWriter struct {
	err  error
	last writer.Request
}

func (f *fakeWriter) Write(_ context.Context, req writer.Request) (writer.Result, error) {
	f.last = req
	return writer.Result{Script: json.RawMessage(`{"version":1}`), Warnings: []string{}}, f.err
}

func post(h http.Handler, body string, headers ...string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/scripts", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestCreateScript(t *testing.T) {
	fake := &fakeWriter{}
	h := New(Config{Writer: fake, HourlyLimit: 10})
	rec := post(h, `{"prompt":" a dance ","pack":"anime","script":"{}"}`)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"script":{"version":1}`) {
		t.Errorf("got %d %s", rec.Code, rec.Body)
	}
	if want := (writer.Request{Prompt: "a dance", Pack: "anime", Current: "{}"}); fake.last != want {
		t.Errorf("wrote %+v, want %+v", fake.last, want)
	}
}

func TestRejectsBadRequests(t *testing.T) {
	h := New(Config{Writer: &fakeWriter{}, HourlyLimit: 10})
	for name, test := range map[string]struct {
		body    string
		headers []string
		want    int
	}{
		"not JSON":          {`nope`, nil, 400},
		"unknown field":     {`{"prompt":"hi","model":"expensive"}`, nil, 400},
		"no prompt":         {`{"prompt":"  "}`, nil, 400},
		"long prompt":       {`{"prompt":"` + strings.Repeat("é", maxPrompt+1) + `"}`, nil, 400},
		"unknown style":     {`{"prompt":"hi","pack":"other"}`, nil, 400},
		"huge body":         {`{"prompt":"` + strings.Repeat("a", maxBody) + `"}`, nil, 413},
		"from another site": {`{"prompt":"hi"}`, []string{"Content-Type", "text/plain"}, 415},
	} {
		t.Run(name, func(t *testing.T) {
			if rec := post(h, test.body, test.headers...); rec.Code != test.want {
				t.Errorf("got %d %s, want %d", rec.Code, rec.Body, test.want)
			}
		})
	}
}

func TestAccessCode(t *testing.T) {
	h := New(Config{Writer: &fakeWriter{}, AccessCode: "open sesame", HourlyLimit: 10})
	for code, want := range map[string]int{"": 401, "wrong": 401, "open sesame": 200} {
		if rec := post(h, `{"prompt":"hi"}`, accessField, code); rec.Code != want {
			t.Errorf("code %q: got %d, want %d", code, rec.Code, want)
		}
	}
}

func TestHourlyLimit(t *testing.T) {
	h := New(Config{Writer: &fakeWriter{}, HourlyLimit: 2})
	for _, want := range []int{200, 200, 429} {
		if rec := post(h, `{"prompt":"hi"}`); rec.Code != want {
			t.Errorf("got %d, want %d", rec.Code, want)
		}
	}
}

func TestLimiterForgetsOldRequests(t *testing.T) {
	now := time.Now()
	l := newLimiter(1, time.Hour)
	l.now = func() time.Time { return now }
	first, second := l.allow(), l.allow()
	now = now.Add(time.Hour)
	if third := l.allow(); !first || second || !third {
		t.Errorf("got %v, %v, %v", first, second, third)
	}
}

func TestErrorsHideDetails(t *testing.T) {
	for err, want := range map[error]int{
		gemini.ErrAuth:           502,
		gemini.ErrBusy:           503,
		writer.ErrInvalid:        502,
		context.DeadlineExceeded: 504,
		errors.New("other"):      502,
	} {
		secret := errors.Join(err, errors.New("internal detail"))
		rec := post(New(Config{Writer: &fakeWriter{err: secret}, HourlyLimit: 1}), `{"prompt":"hi"}`)
		if rec.Code != want || strings.Contains(rec.Body.String(), "internal detail") {
			t.Errorf("%v: got %d %s", err, rec.Code, rec.Body)
		}
	}
}

func TestWorksWithoutAI(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("the studio"), 0o600); err != nil {
		t.Fatal(err)
	}
	h := New(Config{StudioDir: dir})
	if rec := post(h, `{"prompt":"hi"}`); rec.Code != 503 {
		t.Errorf("got %d, want 503", rec.Code)
	}
	for path, want := range map[string]string{
		"/":            "the studio",
		"/api/status":  `"ai":false`,
		"/api/unknown": "error",
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if !strings.Contains(rec.Body.String(), want) {
			t.Errorf("%s: got %s, want %s", path, rec.Body, want)
		}
	}
}
