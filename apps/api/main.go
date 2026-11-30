// Command api is Theatre's server. It writes scenes with AI, and can also serve the studio.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"theatre/api/internal/compiler"
	"theatre/api/internal/gemini"
	"theatre/api/internal/settings"
	"theatre/api/internal/voice"
	"theatre/api/internal/web"
	"theatre/api/internal/writer"
)

// Later models are used when earlier ones aren't available.
const defaultSpeechModels = "gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts"

func main() {
	if err := run(); err != nil {
		slog.Error("The server stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	if err := settings.Load(); err != nil {
		return err
	}

	if os.Getenv("DEBUG") != "" {
		slog.SetLogLoggerLevel(slog.LevelDebug)
	}

	address := settings.Get("ADDR", "127.0.0.1:8787")
	if port := os.Getenv("PORT"); port != "" { // set by hosts such as Cloud Run
		address = ":" + port
	}
	hourlyLimit, err := limitSetting("AI_HOURLY_LIMIT", "60")
	if err != nil {
		return err
	}
	speechLimit, err := limitSetting("SPEECH_HOURLY_LIMIT", "200")
	if err != nil {
		return err
	}

	config := web.Config{
		AccessCode:  os.Getenv("ACCESS_CODE"),
		HourlyLimit: hourlyLimit,
		StudioDir:   os.Getenv("STUDIO_DIR"),
	}
	if key := strings.TrimSpace(os.Getenv("GEMINI_API_KEY")); key == "" {
		slog.Warn("AI is off, because GEMINI_API_KEY is not set")
	} else {
		if config.AccessCode == "" && !isLocal(address) {
			return errors.New("set ACCESS_CODE before making the server public, " +
				"or anyone who finds it can use up your Gemini quota")
		}
		check, err := compiler.New()
		if err != nil {
			return err
		}
		models, err := settings.List("GEMINI_MODELS", settings.DefaultModels)
		if err != nil {
			return err
		}
		speechModels, err := settings.List("SPEECH_MODELS", defaultSpeechModels)
		if err != nil {
			return err
		}
		dir := settings.Get("SPEECH_DIR", filepath.Join(os.TempDir(), "theatre-speech"))
		recorder, err := voice.New(
			gemini.New(key, speechModels), dir, web.NewLimiter(speechLimit, time.Hour).Allow)
		if err != nil {
			return err
		}
		config.Writer = writer.New(gemini.New(key, models), check, check.Vocabulary, check.Examples,
			check.Places, check.Objects)
		config.Places = check.Places
		config.Recorder = recorder
		slog.Info("AI is on", "models", models, "speech", speechModels)
	}

	server := &http.Server{
		Addr:              address,
		Handler:           web.New(config),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      5 * time.Minute, // longer than the AI is allowed to take
		IdleTimeout:       time.Minute,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	failed := make(chan error, 1)
	go func() { failed <- server.ListenAndServe() }()
	slog.Info("Listening", "address", address)

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	// Give requests that are already running a moment to finish.
	slog.Info("Shutting down")
	finish, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return server.Shutdown(finish)
}

// limitSetting reads a whole number that is at least 1.
func limitSetting(name, fallback string) (int, error) {
	limit, err := strconv.Atoi(settings.Get(name, fallback))
	if err != nil || limit < 1 {
		return 0, fmt.Errorf("%s must be a whole number, and at least 1", name)
	}
	return limit, nil
}

// isLocal reports whether only this computer can connect to an address.
func isLocal(address string) bool {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return false
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
