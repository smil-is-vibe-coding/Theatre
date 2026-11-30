// Command story writes one scene with AI, and prints the result as JSON. `pnpm story` uses it.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"time"

	"theatre/api/internal/compiler"
	"theatre/api/internal/gemini"
	"theatre/api/internal/settings"
	"theatre/api/internal/writer"
)

const writeLimit = 270 * time.Second

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func run() error {
	var req writer.Request
	flag.StringVar(&req.Pack, "pack", "", "visual style")
	flag.IntVar(&req.Duration, "seconds", 0, "length of the video")
	flag.StringVar(&req.Format, "format", "", "vertical or horizontal")
	flag.StringVar(&req.Place, "place", "", "id of the place")
	flag.Parse()
	req.Prompt = strings.TrimSpace(strings.Join(flag.Args(), " "))
	if req.Prompt == "" {
		return errors.New("describe the story")
	}

	if err := settings.Load(); err != nil {
		return err
	}
	if os.Getenv("DEBUG") != "" {
		slog.SetLogLoggerLevel(slog.LevelDebug)
	}
	key := strings.TrimSpace(os.Getenv("GEMINI_API_KEY"))
	if key == "" {
		return errors.New("add GEMINI_API_KEY to the .env file first")
	}
	models, err := settings.List("GEMINI_MODELS", settings.DefaultModels)
	if err != nil {
		return err
	}
	check, err := compiler.New()
	if err != nil {
		return err
	}
	if _, ok := check.Places[req.Place]; req.Place != "" && !ok {
		return fmt.Errorf("there is no place called %q", req.Place)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	ctx, cancel := context.WithTimeout(ctx, writeLimit)
	defer cancel()
	w := writer.New(gemini.New(key, models), check, check.Vocabulary, check.Examples, check.Places, check.Objects)
	result, err := w.Write(ctx, req)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(result)
}
