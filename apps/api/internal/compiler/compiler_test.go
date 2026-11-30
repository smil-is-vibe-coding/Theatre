package compiler

import (
	"strings"
	"sync"
	"testing"
)

func newCompiler(t *testing.T) *Compiler {
	t.Helper()
	c, err := New()
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// examples returns each of the example scripts. The first one uses the anime style.
func examples(c *Compiler) []string { return strings.Split(c.Examples, "\n\n") }

func TestExamplesAreValid(t *testing.T) {
	c := newCompiler(t)
	for _, example := range examples(c) {
		report, err := c.Check(example, Brief{})
		if err != nil {
			t.Fatal(err)
		}
		if !report.OK || len(report.Warnings) > 0 {
			t.Errorf("an example has problems: %v %v", report.Errors, report.Warnings)
		}
	}
}

func TestVocabularyListsWhatScriptsCanUse(t *testing.T) {
	c := newCompiler(t)
	for _, word := range []string{"hold_hands", "female_warm", "loving", "seats:2", "voxel"} {
		if !strings.Contains(c.Vocabulary, word) {
			t.Errorf("the vocabulary does not mention %q", word)
		}
	}
}

func TestProblemsAreExplained(t *testing.T) {
	c := newCompiler(t)
	broken := strings.Replace(examples(c)[0], `"do":"sit_on"`, `"do":"sti_on"`, 1)
	for name, script := range map[string]string{
		`Did you mean "sit_on"?`: broken,
		"isn't valid JSON":       "{ nope",
	} {
		report, err := c.Check(script, Brief{})
		if err != nil {
			t.Fatal(err)
		}
		if report.OK || !strings.Contains(strings.Join(report.Errors, "\n"), name) {
			t.Errorf("want an error containing %q, got %+v", name, report)
		}
	}
}

func TestPackMustMatch(t *testing.T) {
	c := newCompiler(t)
	anime, voxel := "anime", "voxel"
	if report, _ := c.Check(examples(c)[0], Brief{Pack: &anime}); !report.OK {
		t.Errorf("the example uses anime, but got %v", report.Errors)
	}
	if report, _ := c.Check(examples(c)[0], Brief{Pack: &voxel}); report.OK {
		t.Error("the example should fail when voxel is required")
	}
}

func TestChecksCanOverlap(t *testing.T) {
	c := newCompiler(t)
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if report, err := c.Check(examples(c)[0], Brief{}); err != nil || !report.OK {
				t.Errorf("got %+v, %v", report, err)
			}
		}()
	}
	wg.Wait()
}

func TestBriefIsChecked(t *testing.T) {
	c := newCompiler(t)
	campfire := examples(c)[1] // about 35 seconds, and vertical
	check := func(brief Brief) (Report, string) {
		t.Helper()
		report, err := c.Check(campfire, brief)
		if err != nil {
			t.Fatal(err)
		}
		return report, strings.Join(report.Warnings, "\n")
	}

	if report, warnings := check(Brief{Duration: 38}); warnings != "" ||
		report.Duration < 37 || report.Duration > 39 || report.Script == campfire {
		t.Errorf("it should be stretched to 38s, got %.1fs: %s", report.Duration, warnings)
	}
	if _, warnings := check(Brief{Duration: 90}); !strings.Contains(warnings, "Add ") {
		t.Errorf("it's too short, but got: %s", warnings)
	}
	if _, warnings := check(Brief{Duration: 15}); !strings.Contains(warnings, "Remove ") {
		t.Errorf("it's too long, but got: %s", warnings)
	}
	if _, warnings := check(Brief{Resolution: []int{1920, 1080}}); !strings.Contains(warnings, "resolution") {
		t.Errorf("the shape is wrong, but got: %s", warnings)
	}

	said := `Mei: "sam, THAT is brilliant" and “Easy. Give the cave a back door!”`
	if _, warnings := check(Brief{IsNew: true, Prompt: said}); warnings != "" {
		t.Errorf("both lines are there, but got: %s", warnings)
	}
	unsaid := `Mei says "This line is missing."`
	if _, warnings := check(Brief{IsNew: true, Prompt: unsaid}); !strings.Contains(warnings, "This line is missing.") {
		t.Errorf("a line is missing, but got: %s", warnings)
	}
}
