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
	coffee := examples(c)[1] // about 26 seconds, and vertical
	check := func(brief Brief) (Report, string) {
		t.Helper()
		report, err := c.Check(coffee, brief)
		if err != nil {
			t.Fatal(err)
		}
		return report, strings.Join(report.Warnings, "\n")
	}

	if report, warnings := check(Brief{Duration: 29}); warnings != "" ||
		report.Duration < 28 || report.Duration > 30 || report.Script == coffee {
		t.Errorf("it should be stretched to 29s, got %.1fs: %s", report.Duration, warnings)
	}
	if _, warnings := check(Brief{Duration: 90}); !strings.Contains(warnings, "Add ") {
		t.Errorf("it's too short, but got: %s", warnings)
	}
	if _, warnings := check(Brief{Duration: 10}); !strings.Contains(warnings, "Remove ") {
		t.Errorf("it's too long, but got: %s", warnings)
	}
	if _, warnings := check(Brief{Resolution: []int{1920, 1080}}); !strings.Contains(warnings, "resolution") {
		t.Errorf("the shape is wrong, but got: %s", warnings)
	}

	said := `Eli: "free? BUT i paid for mine every single day" and “Did you ever look at the menu behind you!”`
	if _, warnings := check(Brief{IsNew: true, Prompt: said}); warnings != "" {
		t.Errorf("both lines are there, but got: %s", warnings)
	}
	unsaid := `Mei says "This line is missing."`
	if _, warnings := check(Brief{IsNew: true, Prompt: unsaid}); !strings.Contains(warnings, "This line is missing.") {
		t.Errorf("a line is missing, but got: %s", warnings)
	}
}

func TestPlacesCanBeUsed(t *testing.T) {
	c := newCompiler(t)
	if len(c.Places) < 10 {
		t.Fatalf("only %d places", len(c.Places))
	}
	for id, place := range c.Places {
		script := `{"version":1,"meta":{"title":"Test"},"world":` + string(place.World) +
			`,"entities":[{"id":"a","archetype":"character","place":{"type":"center"}}],` +
			`"shots":[{"id":"s1"}]}`
		report, err := c.Check(script, Brief{Place: id})
		if err != nil {
			t.Fatal(err)
		}
		if !report.OK || len(report.Warnings) > 0 {
			t.Errorf("%s has problems: %v %v", id, report.Errors, report.Warnings)
		}
		other := "cafe"
		if id == other {
			other = "beach"
		}
		report, _ = c.Check(script, Brief{Place: other})
		if !strings.Contains(strings.Join(report.Warnings, "\n"), "The place must be") {
			t.Errorf("%s was accepted as %s", id, other)
		}
	}
}

// Models copy what they're shown, so a campfire in an example can end up in every scene.
func TestExamplesHaveDifferentPlaces(t *testing.T) {
	c := newCompiler(t)
	if strings.Contains(c.Examples, "campfire") {
		t.Error("an example has a campfire")
	}
	worlds := map[string]bool{}
	for _, example := range examples(c) {
		_, world, _ := strings.Cut(example, `"world":`)
		world, _, _ = strings.Cut(world, "}")
		worlds[world] = true
	}
	if len(worlds) != len(examples(c)) {
		t.Errorf("some examples share a place: %v", worlds)
	}
}

func TestCampfiresMustBeAskedFor(t *testing.T) {
	c := newCompiler(t)
	script := `{"version":1,"meta":{"title":"Test"},"entities":[` +
		`{"id":"a","archetype":"character","place":{"type":"center"}},` +
		`{"id":"fire","archetype":"campfire","place":{"type":"at","x":0,"z":2}}],` +
		`"shots":[{"id":"s1"}]}`
	for prompt, unwanted := range map[string]bool{
		"Three friends sit together at night and talk about their fears.": true,
		"A man is fired from his job at the campus.":                      true,
		"Friends tell stories around a campfire.":                         false,
		"Two friends go camping.":                                         false,
		"दोस्त आग के पास बैठे हैं":                                        false,
		"Dost aag ke paas baithe hain":                                    false,
	} {
		report, err := c.Check(script, Brief{IsNew: true, Prompt: prompt})
		if err != nil {
			t.Fatal(err)
		}
		warnings := strings.Join(report.Warnings, "\n")
		if strings.Contains(warnings, "mention a campfire") != unwanted {
			t.Errorf("%q: want unwanted = %v, got: %s", prompt, unwanted, warnings)
		}
	}
	// Choosing the campsite, or changing a scene that already has a fire, is asking for one.
	for _, brief := range []Brief{{IsNew: true, Place: "campsite"}, {Prompt: "Make it funnier."}} {
		report, _ := c.Check(script, brief)
		if strings.Contains(strings.Join(report.Warnings, "\n"), "mention a campfire") {
			t.Errorf("a fire was rejected for %+v", brief)
		}
	}
}
