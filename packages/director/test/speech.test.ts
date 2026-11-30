import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import {
  captionAt,
  compileScript,
  LEVELS_PER_SECOND,
  missingSpeech,
  sampleTimeline,
  speechKey,
  type SpeechLibrary,
} from "../src/index";
import { splitCaptions, timeWords, visibleText } from "../src/speech";

const script = (actions: object[], extra: object = {}) => ({
  version: 1,
  meta: { title: "Test" },
  entities: [
    { id: "a", archetype: "character", place: { type: "at", x: -1, z: 0 } },
    { id: "b", archetype: "character", place: { type: "at", x: 1, z: 0 }, voice: "male_deep" },
  ],
  shots: [{ id: "s1", actions }],
  ...extra,
});
const say = (text: string, extra: object = {}) => ({ actor: "a", do: "say", text, ...extra });
const messages = (input: unknown) =>
  compileScript(input).issues.map((i) => `${i.severity}: ${formatIssue(input, i)}`);

describe("lines", () => {
  it("makes each shot long enough, and uses the real length once recorded", () => {
    const input = script([say("Hello there, my friend."), { actor: "a", do: "play", clip: "nod" }]);
    const estimated = compileScript(input).timeline!;
    expect(estimated.duration).toBeGreaterThan(estimated.actors[0]!.clips[0]!.end);

    const key = speechKey({ text: "Hello there, my friend.", voice: "female_warm", style: "" });
    expect(missingSpeech(estimated)).toEqual([
      { key, text: "Hello there, my friend.", voice: "female_warm", style: "" },
    ]);
    const levels = Array<number>(6 * LEVELS_PER_SECOND).fill(0.7);
    const library: SpeechLibrary = { [key]: { duration: 6, levels } };
    const recorded = compileScript(input, library).timeline!;
    expect(missingSpeech(recorded)).toEqual([]);
    expect(recorded.actors[0]!.clips[0]!.start).toBeCloseTo(6.25);
    expect(recorded.duration).toBeGreaterThan(7.5);
  });

  it("gives everyone a voice, and narrates lines that nobody says", () => {
    const { timeline } = compileScript(
      script(
        [say("One."), say("Two.", { actor: "b", t: 3 }), { t: 6, do: "say", text: "Three." }],
        {
          narrator: "female_gentle",
        },
      ),
    );
    expect(timeline!.speech.map(({ actor, voice }) => [actor, voice])).toEqual([
      ["a", "female_warm"],
      ["b", "male_deep"],
      [undefined, "female_gentle"],
    ]);
  });

  it("says narrator lines one after another", () => {
    const { timeline, issues } = compileScript(
      script(["First line.", "Second line."].map((text) => ({ do: "say", text }))),
    );
    expect(issues).toEqual([]);
    const [first, second] = timeline!.speech;
    expect(second!.start).toBeGreaterThan(first!.end);
  });

  it("takes turns, so that people never talk over each other", () => {
    const both = [
      say("Hello to you.", { t: 0 }),
      say("Hello to you too.", { actor: "b", t: 0 }),
      { t: 0, do: "say", text: "They said hello." },
      say("And goodbye."),
    ];
    expect(messages(script(both))).toEqual([]);
    const { speech } = compileScript(script(both)).timeline!;
    expect(speech.map((line) => line.text)).toEqual([
      "Hello to you.",
      "Hello to you too.",
      "They said hello.",
      "And goodbye.",
    ]);
    speech.slice(1).forEach((line, i) => expect(line.start).toBeGreaterThan(speech[i]!.end));
  });

  it("keeps a conversation in the order it's written", () => {
    const question = say("Why is everyone choosing Rust?");
    const input = script([
      { actor: "a", do: "wait", duration: 1 },
      question,
      { t: 4, actor: "b", do: "emote", face: "happy" },
      say("Exactly my question.", { actor: "b" }),
      { do: "say", text: "Nobody knew the answer." },
      say("Well?"),
    ]);
    expect(messages(input)).toEqual([]);
    const { speech } = compileScript(input).timeline!;
    expect(speech.map((line) => line.actor ?? "narrator")).toEqual(["a", "b", "narrator", "a"]);
  });

  it("still works if the recordings are much longer than expected", () => {
    const lines = ["Hello there.", "Nice to meet you."];
    const input = script([], {
      shots: [
        {
          id: "s1",
          duration: 5,
          actions: [
            say(lines[0]!, { t: 0 }),
            { t: 2, actor: "a", do: "play", clip: "wave" },
            say(lines[1]!, { actor: "b", t: 2.5 }),
            { t: 4.5, actor: "b", do: "play", clip: "nod" },
          ],
        },
      ],
    });
    expect(messages(input)).toEqual([]);
    const library = Object.fromEntries(
      [
        speechKey({ text: lines[0]!, voice: "female_warm", style: "" }),
        speechKey({ text: lines[1]!, voice: "male_deep", style: "" }),
      ].map((key) => [key, { duration: 9, levels: Array<number>(450).fill(1) }]),
    );
    const { timeline, issues } = compileScript(input, library);
    expect(issues).toEqual([]);
    expect(timeline!.speech.every((line) => line.end - line.start > 8.99)).toBe(true);
    expect(timeline!.actors[1]!.clips[0]!.start).toBeGreaterThan(18);
    expect(timeline!.duration).toBeGreaterThan(19.5);
  });

  it("checks voices", () => {
    expect(messages(script([say("Hi", { voice: "male_deeep" })]))[0]).toMatch(
      /Did you mean "male_deep"/,
    );
  });

  it("moves the mouth and hands while speaking, and stops afterward", () => {
    const { timeline } = compileScript(
      script([say("This is quite a long line to say."), { actor: "a", do: "wait", duration: 2 }]),
    );
    const states = Array.from(
      { length: 60 },
      (_, i) => sampleTimeline(timeline!, i / 30).actors[0]!,
    );
    expect(Math.max(...states.map((s) => s.face.speech))).toBeGreaterThan(0.5);
    expect(states[30]!.gestures[0]!.name).toBe("talk");
    const after = sampleTimeline(timeline!, timeline!.speech[0]!.end + 0.5).actors[0]!;
    expect(after.face.speech).toBe(0);
    expect(after.gestures).toEqual([]);
  });

  it("can talk while walking", () => {
    const input = script(
      [
        { actor: "a", do: "walk_to", target: "far" },
        say("I can walk and talk.", { parallel: true }),
      ],
      { spots: [{ id: "far", relation: { type: "at", x: -4, z: 1 } }] },
    );
    expect(messages(input)).toEqual([]);
  });
});

describe("timeWords", () => {
  it("gives every word a turn, in order, using the whole line", () => {
    const words = timeWords("One, two three four.", 4);
    expect(words.map((word) => word.text)).toEqual(["One,", "two", "three", "four."]);
    expect(words[0]!.start).toBeCloseTo(0);
    expect(words.at(-1)!.end).toBeCloseTo(4);
    words.slice(1).forEach((word, i) => expect(word.start).toBeCloseTo(words[i]!.end));
  });

  it("skips silence in the recording", () => {
    // One second of sound, two of silence, then one more of sound.
    const levels = [1, 0, 0, 1].flatMap((level) => Array<number>(LEVELS_PER_SECOND).fill(level));
    const words = timeWords("word word", 4, levels);
    expect(words[1]!.end - words[1]!.start).toBeLessThan(3.2);
    expect(words[1]!.end).toBeCloseTo(4, 1);
    const inSilence = words.filter((word) => word.start > 1.3 && word.start < 2.7);
    expect(inSilence.length).toBeLessThanOrEqual(1);
  });

  it("works for other languages", () => {
    const words = timeWords("मैं तुमसे बहुत प्यार करती हूँ।", 3);
    expect(words).toHaveLength(6);
    expect(words.every((word) => word.end > word.start)).toBe(true);
  });
});

describe("subtitles", () => {
  it("hides voice directions", () => {
    expect(visibleText("Oh <gasp> no! <short pause> Wait.")).toBe("Oh no! Wait.");
  });

  it("splits at punctuation, and keeps to its limits", () => {
    const words = timeWords("Hello there. I have been waiting for you all day long", 5);
    const pieces = splitCaptions(words, { maxWords: 4, maxLetters: 18 });
    expect(pieces[0]!.map((word) => word.text)).toEqual(["Hello", "there."]);
    for (const piece of pieces) {
      expect(piece.length).toBeLessThanOrEqual(4);
      expect(piece.map((word) => word.text).join(" ").length).toBeLessThanOrEqual(18);
    }
  });

  it("shows one at a time, or none at all", () => {
    const lines = [say("Here is a first line."), say("And here is a second one.")];
    const { timeline } = compileScript(script(lines));
    const { captions } = timeline!;
    captions.slice(1).forEach((caption, i) => {
      expect(caption.start).toBeGreaterThanOrEqual(captions[i]!.end - 1e-6);
    });
    expect(captionAt(timeline!, 0.3)!.words[0]!.text).toBe("Here");
    expect(timeline!.subtitles.highlight).toMatch(/^#/);
    const none = compileScript(script(lines, { subtitles: { style: "none" } })).timeline!;
    expect(none.captions).toEqual([]);
  });
});
