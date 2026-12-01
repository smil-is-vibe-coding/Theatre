package compiler

import (
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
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

	// People can talk a little slower, but shots never get a set length, which would add pauses.
	if report, warnings := check(Brief{Duration: 29}); warnings != "" ||
		report.Duration < 26.2 || !strings.Contains(report.Script, `"pace":0.9`) ||
		strings.Contains(report.Script, `"duration":5.`) {
		t.Errorf("people should talk slower, got %.1fs: %s", report.Duration, warnings)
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

// The AI's scenes are checked several times each, and slow checks are stopped. This is more
// complicated than most real scenes, and should take much less time than it's allowed.
func TestComplicatedScenesAreFastEnough(t *testing.T) {
	c := newCompiler(t)
	var shots []string
	for i, target := range []string{"street_left", "junction", "cross_back", "street_right", "street_left"} {
		shots = append(shots, fmt.Sprintf(`{"id":"s%d","camera":{"type":"auto"},"actions":[
			{"actor":"a","do":"drive_to","target":%q},
			{"actor":"a","do":"say","t":0.5,"parallel":true,"text":"Hold on tight, because I know a shortcut through here."},
			{"actor":"b","do":"say","text":"You said exactly the same thing an hour ago, remember?"},
			{"actor":"c","do":"say","text":"I can see them from here, and they are still lost."},
			{"actor":"d","do":"play","clip":"laugh"}]}`, i, target))
	}
	script := `{"version":1,"meta":{"title":"Test","resolution":[1080,1920]},
		"world":{"environment":"outdoor","ground":"stone","backdrop":"city",
			"street":"crossroads","traffic":"busy","crowd":"busy"},
		"entities":[
			{"id":"car","archetype":"car_taxi","place":{"type":"on_street","x":16}},
			{"id":"a","archetype":"character","place":{"type":"in_vehicle","target":"car"}},
			{"id":"b","archetype":"character","place":{"type":"in_vehicle","target":"car"}},
			{"id":"c","archetype":"character","place":{"type":"at","x":-2,"z":1}},
			{"id":"d","archetype":"character","place":{"type":"at","x":-3.4,"z":1}},
			{"id":"bench","archetype":"bench","place":{"type":"at","x":-5.5,"z":0.5}},
			{"id":"tree","archetype":"tree_oak","place":{"type":"scatter","area":"all","count":10}}],
		"shots":[` + strings.Join(shots, ",") + `]}`

	started := time.Now()
	report, err := c.Check(script, Brief{Duration: 70, IsNew: true})
	took := time.Since(started)
	if err != nil {
		t.Fatalf("after %s: %v", took, err)
	}
	if !report.OK {
		t.Errorf("it should work: %v", report.Errors)
	}
	t.Logf("a %.0f second scene took %s to check", report.Duration, took.Round(time.Millisecond))
	if took > checkTimeout*9/10 {
		t.Errorf("it took %s, which is too close to the limit of %s", took, checkTimeout)
	}
}

func TestPlannedCastIsUsed(t *testing.T) {
	c := newCompiler(t)
	script := `{"version":1,"meta":{"title":"T"},"entities":[{"id":"ana","archetype":"character",` +
		`"place":{"type":"at","x":0,"z":0}}],"shots":[{"id":"s","actions":[` +
		`{"actor":"ana","do":"say","text":"That drawer bites."}]}]}`
	cast := []map[string]any{{
		"id": "ana", "body": map[string]string{"age": "elderly"}, "outfit": "dress", "voice": "nobody",
	}}
	report, err := c.Check(script, Brief{Cast: cast, Lines: []string{"That drawer bites!"}})
	if err != nil {
		t.Fatal(err)
	}
	if !report.OK || len(report.Warnings) != 0 {
		t.Errorf("got errors %v and warnings %v", report.Errors, report.Warnings)
	}
	if !strings.Contains(report.Script, `"elderly"`) || !strings.Contains(report.Script, `"dress"`) {
		t.Errorf("the script doesn't use the planned character: %s", report.Script)
	}
	if strings.Contains(report.Script, "nobody") {
		t.Error("a voice that doesn't exist was used")
	}

	cast = append(cast, map[string]any{"id": "bo"})
	report, err = c.Check(script, Brief{Cast: cast, Lines: []string{"Something else."}})
	if err != nil {
		t.Fatal(err)
	}
	warnings := strings.Join(report.Warnings, "\n")
	if !strings.Contains(warnings, "Something else.") || !strings.Contains(warnings, "ids: bo") {
		t.Errorf("got the wrong warnings: %s", warnings)
	}
}

func TestPlannedObjectsMustBeUsed(t *testing.T) {
	c := newCompiler(t)
	if packs, ok := c.Objects["kite"]; !ok || len(packs) != 0 {
		t.Errorf("every style should have a kite, but got %v", packs)
	}
	if !slices.Contains(c.Objects["car_taxi"], "urban") {
		t.Errorf("the urban style should have a taxi, but got %v", c.Objects["car_taxi"])
	}
	report, err := c.Check(examples(c)[0], Brief{Objects: []string{"kite"}})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(strings.Join(report.Warnings, " "), "add them and use them as it says: kite") {
		t.Errorf("got the wrong warnings: %v", report.Warnings)
	}
}

func TestEmptyTimeIsRemoved(t *testing.T) {
	c := newCompiler(t)
	script := `{"version":1,"meta":{"title":"T"},"entities":[{"id":"ana","archetype":"character",` +
		`"place":{"type":"at","x":0,"z":0}}],"shots":[{"id":"s","duration":30,"actions":[` +
		`{"actor":"ana","do":"say","text":"That drawer bites."},` +
		`{"actor":"ana","do":"wait","duration":6},` +
		`{"actor":"ana","do":"play","clip":"idle","times":2},` + // the same as waiting
		`{"actor":"ana","t":15,"do":"emote","face":"sad"},` +
		`{"actor":"ana","do":"say","text":"So does that one."}]}]}`
	check := func(brief Brief) Report {
		t.Helper()
		report, err := c.Check(script, brief)
		if err != nil {
			t.Fatal(err)
		}
		return report
	}
	report := check(Brief{IsNew: true, Duration: 30})
	if !report.OK || report.Duration > 9 {
		t.Errorf("got %.1fs, with errors %v", report.Duration, report.Errors)
	}
	warnings := strings.Join(report.Warnings, " ")
	if strings.Contains(warnings, "Nothing happens") || !strings.Contains(warnings, "of new story") {
		t.Errorf("it should only ask for more story, but got: %s", warnings)
	}
	for _, line := range []string{"That drawer bites.", "So does that one."} {
		if !strings.Contains(report.Script, line) {
			t.Errorf("%q was removed", line)
		}
	}
	// Someone who changes their own scene keeps its pauses.
	if report := check(Brief{}); report.Duration != 30 {
		t.Errorf("a changed scene should keep its length, but got %.1fs", report.Duration)
	}
}

func TestPuppiesAreSmall(t *testing.T) {
	c := newCompiler(t)
	script := `{"version":1,"meta":{"title":"T"},"entities":[{"id":"rex","archetype":"dog",` +
		`"place":{"type":"at","x":0,"z":0}}],"shots":[{"id":"s","duration":2,"actions":[]}]}`
	for prompt, small := range map[string]bool{
		"a kid finds a lost puppy": true,
		"एक बच्चे को पिल्ला मिलता है": true,
		"a dog guards a shop":  false,
		"a cat meets a kitten": false, // there's no cat in this scene
	} {
		report, err := c.Check(script, Brief{IsNew: true, Prompt: prompt})
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(report.Script, `"small"`) != small {
			t.Errorf("%q: got %s", prompt, report.Script)
		}
	}
}

func TestRepairKeepsEverythingThatIsSaid(t *testing.T) {
	c := newCompiler(t)
	script := `{"version":1,"meta":{"title":"T"},"entities":[` +
		`{"id":"ana","archetype":"character","place":{"type":"at","x":0,"z":0}},` +
		`{"id":"bo","archetype":"character","place":{"type":"at","x":2,"z":0}},` +
		`{"id":"sofa","archetype":"sofa","place":{"type":"at","x":0,"z":-3}}],` +
		`"shots":[{"id":"s","transition":"sparkle","actions":[` +
		`{"actor":"ana","do":"say","text":"Watch this.","item":"sofa"},` +
		`{"actor":"ana","do":"pick_up","target":"sofa"},` + // too big
		`{"actor":"ana","do":"give","item":"sofa","to":"bo"},` + // so this can't work either
		`{"actor":"bo","t":1,"do":"walk_to","target":"ana"},` +
		`{"actor":"bo","t":0.2,"do":"emote","face":"happy"},` + // in the wrong order
		`{"actor":"bo","do":"emote","face":"surprised"},` +
		`{"actor":"bo","do":"say","text":"I am still watching."},` +
		`{"actor":"ana","do":"emote","face":"shy"},{"actor":"ana","do":"relax"}]}]}`
	if report, err := c.Check(script, Brief{}); err != nil || report.OK {
		t.Fatalf("it should be broken, but got %+v, %v", report, err)
	}
	report, err := c.Check(script, Brief{Repair: true})
	if err != nil || !report.OK {
		t.Fatalf("it wasn't repaired: %v, %v", report.Errors, err)
	}
	for _, want := range []string{"Watch this.", "I am still watching.", `"walk_to"`, `"shy"`} {
		if !strings.Contains(report.Script, want) {
			t.Errorf("%s was lost", want)
		}
	}
	if strings.Contains(report.Script, `"pick_up"`) || report.Removed != 2 {
		t.Errorf("removed %d: %s", report.Removed, report.Script)
	}

	// It can't fix mistakes outside the actions, or lines that nobody can say.
	for name, change := range map[string][2]string{
		"a missing object": {`"archetype":"sofa"`, `"archetype":"dragon"`},
		"a missing person": {`"actor":"bo","do":"say"`, `"actor":"cy","do":"say"`},
	} {
		broken := strings.Replace(script, change[0], change[1], 1)
		if report, err := c.Check(broken, Brief{Repair: true}); err != nil || report.OK {
			t.Errorf("%s shouldn't be repaired, but got %s, %v", name, report.Script, err)
		}
	}
}
