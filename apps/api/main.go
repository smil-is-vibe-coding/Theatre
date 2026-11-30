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

	"github.com/joho/godotenv"

	"theatre/api/internal/compiler"
	"theatre/api/internal/gemini"
	"theatre/api/internal/voice"
	"theatre/api/internal/web"
	"theatre/api/internal/writer"
)

// In each list, later models are used when earlier ones aren't available.
const (
	defaultModels       = "gemini-4-hydrogen,gemini-3.5-flash-lite"
	defaultSpeechModels = "gemini-3.8-flash-tts,gemini-3.8-flash-lite-tts"
)

func main() {
	if err := run(); err != nil {
		slog.Error("The server stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	// In development, settings come from the .env file at the top of the repo. Real environment
	// variables always win. It's fine if neither file exists.
	for _, file := range []string{".env", "../../.env"} {
		if err := godotenv.Load(file); err != nil && !errors.Is(err, os.ErrNotExist) {
			// The parser's own error can quote the file, which would put the key in the logs.
			return fmt.Errorf("%s is not a valid settings file", file)
		}
	}

	if os.Getenv("DEBUG") != "" {
		slog.SetLogLoggerLevel(slog.LevelDebug)
	}

	address := setting("ADDR", "127.0.0.1:8787")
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
		models, err := listSetting("GEMINI_MODELS", defaultModels)
		if err != nil {
			return err
		}
		speechModels, err := listSetting("SPEECH_MODELS", defaultSpeechModels)
		if err != nil {
			return err
		}
		dir := setting("SPEECH_DIR", filepath.Join(os.TempDir(), "theatre-speech"))
		recorder, err := voice.New(
			gemini.New(key, speechModels), dir, web.NewLimiter(speechLimit, time.Hour).Allow)
		if err != nil {
			return err
		}
		config.Writer = writer.New(gemini.New(key, models), check, check.Vocabulary, check.Examples,
			check.Places)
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

func setting(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

// limitSetting reads a whole number that is at least 1.
func limitSetting(name, fallback string) (int, error) {
	limit, err := strconv.Atoi(setting(name, fallback))
	if err != nil || limit < 1 {
		return 0, fmt.Errorf("%s must be a whole number, and at least 1", name)
	}
	return limit, nil
}

// listSetting reads a list separated by commas or spaces.
func listSetting(name, fallback string) ([]string, error) {
	items := strings.FieldsFunc(setting(name, fallback), func(r rune) bool {
		return r == ',' || r == ' '
	})
	if len(items) == 0 {
		return nil, fmt.Errorf("%s must name at least one model", name)
	}
	return items, nil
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
