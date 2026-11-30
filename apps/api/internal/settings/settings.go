// Package settings reads the settings that Theatre's programs share.
package settings

import (
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/joho/godotenv"
)

// DefaultModels write scenes. Later ones are used when earlier ones aren't available.
const DefaultModels = "gemini-4-hydrogen,gemini-3.5-flash-lite"

// Load reads the .env file at the top of the repo, which is used in development. Real
// environment variables always win. It's fine if there isn't a file.
func Load() error {
	for _, file := range []string{".env", "../../.env"} {
		if err := godotenv.Load(file); err != nil && !errors.Is(err, os.ErrNotExist) {
			// The parser's own error can quote the file, which would put the key in the logs.
			return fmt.Errorf("%s is not a valid settings file", file)
		}
	}
	return nil
}

// Get returns a setting, or the fallback if it's empty.
func Get(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

// List reads a list separated by commas or spaces.
func List(name, fallback string) ([]string, error) {
	items := strings.FieldsFunc(Get(name, fallback), func(r rune) bool {
		return r == ',' || r == ' '
	})
	if len(items) == 0 {
		return nil, fmt.Errorf("%s must name at least one model", name)
	}
	return items, nil
}
