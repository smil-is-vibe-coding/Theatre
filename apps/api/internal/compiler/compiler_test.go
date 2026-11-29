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

func TestExampleIsValid(t *testing.T) {
	c := newCompiler(t)
	report, err := c.Check(c.Example, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !report.OK || len(report.Warnings) > 0 {
		t.Errorf("the example has problems: %+v", report)
	}
}

func TestVocabularyListsWhatScriptsCanUse(t *testing.T) {
	c := newCompiler(t)
	for _, word := range []string{"walk_to", "applause", "house_small", "voxel"} {
		if !strings.Contains(c.Vocabulary, word) {
			t.Errorf("the vocabulary does not mention %q", word)
		}
	}
}

func TestProblemsAreExplained(t *testing.T) {
	c := newCompiler(t)
	broken := strings.Replace(c.Example, `"do":"walk_to"`, `"do":"wlak_to"`, 1)
	for name, script := range map[string]string{
		`Did you mean "walk_to"?`: broken,
		"isn't valid JSON":        "{ nope",
	} {
		report, err := c.Check(script, nil)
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
	none, voxel := "", "voxel"
	if report, _ := c.Check(c.Example, &none); !report.OK {
		t.Errorf("the example uses no pack, but got %v", report.Errors)
	}
	if report, _ := c.Check(c.Example, &voxel); report.OK {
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
			if report, err := c.Check(c.Example, nil); err != nil || !report.OK {
				t.Errorf("got %+v, %v", report, err)
			}
		}()
	}
	wg.Wait()
}
