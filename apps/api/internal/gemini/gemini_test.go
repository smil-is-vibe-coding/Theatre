package gemini

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

const success = `{"status":"completed","steps":[
	{"type":"thought","signature":"abc"},
	{"type":"model_output","content":[{"type":"text","text":"{\"a\":"},{"type":"text","text":"1}"}]}
]}`

// fake starts a stand-in for Gemini. It records which models are asked, in order.
func fake(t *testing.T, models []string, reply func(model string) (int, string)) (*Client, *[]string) {
	t.Helper()
	var asked []string
	var mu sync.Mutex // a request that timed out can still be running during the next one
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var sent map[string]any
		if err := json.Unmarshal(body, &sent); err != nil {
			t.Errorf("sent invalid JSON: %v", err)
		}
		if sent["store"] != false {
			t.Errorf("store must be sent as false, got %v", sent["store"])
		}
		if r.Header.Get("x-goog-api-key") != "secret" || strings.Contains(r.URL.String(), "secret") {
			t.Error("the key must be sent in the header, and only there")
		}
		model := sent["model"].(string)
		mu.Lock()
		asked = append(asked, model)
		mu.Unlock()
		status, text := reply(model)
		w.WriteHeader(status)
		_, _ = io.WriteString(w, text)
	}))
	t.Cleanup(server.Close)
	client := New("secret", models)
	client.base = server.URL
	client.RetryDelay = time.Millisecond
	return client, &asked
}

func TestJoinsTheAnswerAndSkipsThoughts(t *testing.T) {
	client, _ := fake(t, []string{"one"}, func(string) (int, string) { return 200, success })
	reply, err := client.GenerateJSON(context.Background(), "system", "input")
	if err != nil || reply.Text != `{"a":1}` || reply.Model != "one" {
		t.Errorf("got %+v, %v", reply, err)
	}
}

func TestRetriesThenSwitchesModelsAndRemembers(t *testing.T) {
	client, asked := fake(t, []string{"one", "two"}, func(model string) (int, string) {
		if model == "one" {
			return 503, `{"error":{"message":"high demand","code":"service_unavailable"}}`
		}
		return 200, success
	})
	for range 2 {
		reply, err := client.GenerateJSON(context.Background(), "", "")
		if err != nil || reply.Model != "two" {
			t.Fatalf("got %+v, %v", reply, err)
		}
	}
	// The second request goes straight to the model that works.
	if got := strings.Join(*asked, " "); got != "one one two two" {
		t.Errorf("asked %s", got)
	}
}

func TestTriesEveryModelWhenAllAreResting(t *testing.T) {
	client, asked := fake(t, []string{"one"}, func(string) (int, string) { return 500, "" })
	for range 2 {
		if _, err := client.GenerateJSON(context.Background(), "", ""); !errors.Is(err, ErrBusy) {
			t.Errorf("got %v", err)
		}
	}
	if len(*asked) != 4 {
		t.Errorf("asked %d times, want 4", len(*asked))
	}
}

func TestExplainsErrors(t *testing.T) {
	for name, test := range map[string]struct {
		status int
		body   string
		want   error
		asked  int
	}{
		"invalid key, as a list": {400, `[{"error":{"code":400,"message":"API key not valid."}}]`, ErrAuth, 1},
		"key without permission": {403, `{"error":{"message":"denied","code":"forbidden"}}`, ErrAuth, 1},
		"out of quota":           {429, `{"error":{"message":"quota"}}`, ErrBusy, 4},
		"unknown model":          {404, `{"error":{"message":"not found"}}`, ErrUnavailable, 2},
		"reply that was cut off": {200, `{"status":"incomplete","steps":[]}`, ErrNoAnswer, 2},
		"reply with no text":     {200, `{"status":"completed","steps":[]}`, ErrNoAnswer, 2},
		"reply that is not JSON": {200, `oops`, ErrNoAnswer, 2},
		"error that is not JSON": {502, `<html>`, ErrBusy, 4},
	} {
		t.Run(name, func(t *testing.T) {
			client, asked := fake(t, []string{"one", "two"}, func(string) (int, string) {
				return test.status, test.body
			})
			_, err := client.GenerateJSON(context.Background(), "", "")
			if !errors.Is(err, test.want) {
				t.Errorf("got %v, want %v", err, test.want)
			}
			if len(*asked) != test.asked {
				t.Errorf("asked %d times, want %d", len(*asked), test.asked)
			}
		})
	}
}

func TestSwitchesModelsAfterATimeout(t *testing.T) {
	client, asked := fake(t, []string{"slow", "fast"}, func(model string) (int, string) {
		if model == "slow" {
			time.Sleep(200 * time.Millisecond)
		}
		return 200, success
	})
	client.Timeout = 50 * time.Millisecond
	reply, err := client.GenerateJSON(context.Background(), "", "")
	if err != nil || reply.Model != "fast" || len(*asked) != 2 {
		t.Errorf("got %+v, %v after asking %v", reply, err, *asked)
	}
}

func TestStopsWhenCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	client, asked := fake(t, []string{"one", "two"}, func(string) (int, string) {
		cancel()
		time.Sleep(20 * time.Millisecond)
		return 503, ""
	})
	if _, err := client.GenerateJSON(ctx, "", ""); !errors.Is(err, context.Canceled) {
		t.Errorf("got %v", err)
	}
	if len(*asked) != 1 {
		t.Errorf("asked %d times, want 1", len(*asked))
	}
}
