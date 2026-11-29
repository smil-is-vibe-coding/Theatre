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
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/joho/godotenv"

	"theatre/api/internal/compiler"
	"theatre/api/internal/gemini"
	"theatre/api/internal/web"
	"theatre/api/internal/writer"
)

// The second model is used when the first one is busy.
const defaultModels = "gemini-4-hydrogen,gemini-3.5-flash-lite"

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

	address := setting("ADDR", "127.0.0.1:8787")
	if port := os.Getenv("PORT"); port != "" { // set by hosts such as Cloud Run
		address = ":" + port
	}
	hourlyLimit, err := strconv.Atoi(setting("AI_HOURLY_LIMIT", "60"))
	if err != nil || hourlyLimit < 1 {
		return errors.New("AI_HOURLY_LIMIT must be a whole number, and at least 1")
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
		models := strings.FieldsFunc(setting("GEMINI_MODELS", defaultModels), func(r rune) bool {
			return r == ',' || r == ' '
		})
		if len(models) == 0 {
			return errors.New("GEMINI_MODELS must name at least one model")
		}
		config.Writer = writer.New(gemini.New(key, models), check, check.Vocabulary, check.Example)
		slog.Info("AI is on", "models", models)
	}

	server := &http.Server{
		Addr:              address,
		Handler:           web.New(config),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      3 * time.Minute, // longer than the AI is allowed to take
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
