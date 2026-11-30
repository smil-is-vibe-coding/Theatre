import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { blackoutAt, compileScript, propAt, sampleTimeline, seatAt, tipAt } from "../src/index";

const script = (actions: object[], { shot = {}, entities = [] as object[] } = {}) => ({
  version: 1,
  meta: { title: "Test" },
  world: { environment: "outdoor" },
  entities: [
    { id: "log", archetype: "log", place: { type: "center" } },
    { id: "a", archetype: "character", place: { type: "seated_on", target: "log" } },
    { id: "b", archetype: "character", place: { type: "at", x: 2, z: 1 } },
    { id: "mug", archetype: "mug", place: { type: "held_by", target: "b" } },
    { id: "laptop", archetype: "laptop", place: { type: "held_by", target: "a" } },
    ...entities,
  ],
  shots: [{ id: "s1", actions, ...shot }],
});
const compile = (...args: Parameters<typeof script>) => {
  const input = script(...args);
  const { timeline, issues } = compileScript(input);
  return { timeline: timeline!, messages: issues.map((i) => formatIssue(input, i)) };
};

describe("starting out sitting", () => {
  it("sits from the first frame, and can stand up", () => {
    const { timeline, messages } = compile([
      { actor: "a", do: "wait", duration: 1 },
      { actor: "a", do: "stand_up" },
    ]);
    expect(messages).toEqual([]);
    const track = timeline.actors[0]!;
    expect(seatAt(track, 0)).toBeDefined();
    expect(seatAt(track, timeline.duration)).toBeUndefined();
  });

  it("explains what can't be sat on", () => {
    const place = { type: "seated_on", target: "tree" };
    const { messages } = compile([], {
      entities: [
        { id: "tree", archetype: "tree_pine", place: { type: "at", x: -3, z: -3 } },
        { id: "c", archetype: "character", place },
      ],
    });
    expect(messages.join()).toMatch(/"tree" has no seats/);
  });
});

describe("using objects", () => {
  it("raises and tips a mug to drink, then lowers it", () => {
    const { timeline, messages } = compile([{ actor: "b", do: "drink", times: 2 }]);
    expect(messages).toEqual([]);
    const track = timeline.actors[1]!;
    expect(track.sips).toHaveLength(2);
    expect(tipAt(track, 1.1)).toBeGreaterThan(0.5);
    expect(tipAt(track, timeline.duration)).toBe(0);
    expect(timeline.sfx.filter(({ sound }) => sound === "sip")).toHaveLength(2);
    const parts = sampleTimeline(timeline, 1).actors[1]!.parts;
    expect(JSON.stringify(parts)).toContain("mouth");
  });

  it("puts a laptop on their lap to type, and picks it up before standing", () => {
    const { timeline, messages } = compile([
      { actor: "a", do: "type", target: "laptop", duration: 3 },
      { actor: "a", do: "say", text: "Finished!" },
      { actor: "a", do: "stand_up" },
    ]);
    expect(messages).toEqual([]);
    const laptop = timeline.props.find(({ id }) => id === "laptop")!;
    expect(propAt(laptop, 2)).toMatchObject({ actor: "a", hands: "lap" });
    expect(propAt(laptop, timeline.duration)).toMatchObject({ actor: "a", hands: "both" });
    expect(timeline.sfx.some(({ sound }) => sound === "keyboard")).toBe(true);
  });

  it("explains what is missing", () => {
    const problem = (action: object) => compile([action]).messages.join();
    expect(problem({ actor: "a", do: "type", target: "mug" })).toMatch(/no keyboard/);
    const empty = [{ id: "c", archetype: "character", place: { type: "at", x: -2, z: 1 } }];
    const drink = compile([{ actor: "c", do: "drink" }], { entities: empty });
    expect(drink.messages.join()).toMatch(/needs to be holding something to drink/);
  });
});

describe("titles and fades", () => {
  it("splits a title into parts, and makes room for it", () => {
    const { timeline } = compile([{ do: "show_text", t: 1, text: "ONE · TWO THREE", duration: 4 }]);
    expect(timeline.titles).toEqual([
      { start: 1, end: 5, lines: ["ONE", "TWO THREE"], position: "top" },
    ]);
    expect(timeline.duration).toBeGreaterThanOrEqual(5);
  });

  it("is black at the very start and end", () => {
    const { timeline } = compile([], {
      shot: { duration: 5, transition: "fade", fade_out: true },
    });
    expect(blackoutAt(timeline, 0)).toBe(1);
    expect(blackoutAt(timeline, 2.5)).toBe(0);
    expect(blackoutAt(timeline, timeline.duration - 1 / 30)).toBe(1);
  });
});
