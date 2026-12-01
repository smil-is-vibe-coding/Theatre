import { formatIssue } from "@theatre/schema";
import { add, fingerBone, rotate, rotX, rotY, solvePeople, type Vec3 } from "@theatre/rig";
import { describe, expect, it } from "vitest";
import { compileScript, propAt, sampleTimeline, type Timeline } from "../src/index";
// The real clips, so that these tests cover what people actually do.
import { CLIPS } from "../../../tools/humanoid/clips";

const person = { id: "a", archetype: "character", place: { type: "center" }, facing: 0 };
const held = (archetype: string) => ({
  id: "item",
  archetype,
  place: { type: "held_by", target: "a" },
});

function compile(actions: object[], entities: object[] = [person], shots?: object[]) {
  const script = {
    version: 1,
    meta: { title: "Test" },
    world: { environment: "stage" },
    entities,
    shots: shots ?? [{ id: "s1", actions: actions.map((action) => ({ actor: "a", ...action })) }],
  };
  const { timeline, issues } = compileScript(script);
  return { timeline: timeline!, messages: issues.map((issue) => formatIssue(script, issue)) };
}

/** Someone's final pose, with the idle clip instead of whichever is playing. */
function solve(timeline: Timeline, t: number) {
  const state = sampleTimeline(timeline, t).actors.find(({ id }) => id === "a")!;
  const solved = solvePeople([{ ...state, time: t, pose: CLIPS.idle!.pose(0) }]).get("a")!;
  return { state, solved };
}

/** Which fingers are straight, starting with the thumb. */
function fingersUp(timeline: Timeline, t: number, side: "Left" | "Right"): number {
  const { rotations } = solve(timeline, t).solved.pose;
  return (["thumb", "index", "middle", "ring", "pinky"] as const).filter((finger) => {
    const [, , , w] = rotations[fingerBone(side, finger, 2)]!;
    return 2 * Math.acos(Math.min(1, Math.abs(w))) < 0.2;
  }).length;
}

describe("counting", () => {
  it("raises one more finger as each number is said", () => {
    const { timeline, messages } = compile([{ do: "count", to: 5 }]);
    expect(messages).toEqual([]);
    const { text } = timeline.speech[0]!;
    expect(text).toBe("One. Two. Three. Four. Five.");
    const words = timeline.captions.flatMap((caption) => caption.words);
    words.forEach((word, i) => {
      // The next finger only starts to move just before the next word.
      const next = words[i + 1]?.start ?? timeline.speech[0]!.end;
      expect(fingersUp(timeline, Math.min(word.start + 0.2, next - 0.07), "Right")).toBe(i + 1);
    });
    expect(fingersUp(timeline, timeline.duration, "Right")).toBeLessThan(5);
  });

  it("uses the other hand after five, and can start partway or be silent", () => {
    const { timeline } = compile([{ do: "count", from: 4, to: 8, aloud: false }]);
    expect(timeline.speech).toEqual([]);
    const at = (n: number) => 0.5 + (n - 4) * 0.8 + 0.5;
    expect(fingersUp(timeline, at(4), "Right")).toBe(4);
    expect(fingersUp(timeline, at(8), "Right")).toBe(5);
    expect(fingersUp(timeline, at(8), "Left")).toBe(3);
  });

  it("uses a free hand, and explains what it can't do", () => {
    const { timeline, messages } = compile([{ do: "count", to: 2 }], [person, held("mug")]);
    expect(messages).toEqual([]);
    expect(timeline.actors[0]!.parts.left_fingers).toBeDefined();
    expect(timeline.actors[0]!.parts.right_fingers).toBeUndefined();

    const problem = (action: object, entities?: object[]) =>
      compile([action], entities).messages.join();
    expect(problem({ do: "count", to: 7 }, [person, held("mug")])).toMatch(/to hold "item"/);
    expect(problem({ do: "count", from: 5, to: 2 })).toMatch(/can't be more than/);
    expect(problem({ do: "count", to: 3, text: "एक दो" })).toMatch(/2 words.*which is 3/);
    expect(problem({ do: "count", to: 3, text: "एक, दो, तीन!" })).toBe("");
  });

  it("takes turns with other people's lines", () => {
    const other = { ...person, id: "b", place: { type: "at", x: 1.5, z: 0 } };
    const actions = [
      { actor: "b", do: "say", text: "Ready? Go!" },
      { actor: "a", do: "count", to: 3 },
      { actor: "b", do: "say", text: "Well done!" },
    ];
    const { timeline } = compile([], [person, other], [{ id: "s1", actions }]);
    const lines = timeline.speech;
    expect(lines.map(({ actor }) => actor)).toEqual(["b", "a", "b"]);
    lines.slice(1).forEach((line, i) => expect(line.start).toBeGreaterThan(lines[i]!.end));
  });
});

it("makes hand signs, and can curl each finger", () => {
  const sign = compile([{ do: "hand_sign", sign: "two" }]).timeline;
  expect(fingersUp(sign, 1, "Right")).toBe(2);
  const right_fingers = { thumb: 1, index: 0, middle: 1, ring: 1, pinky: 0 };
  const { timeline, messages } = compile([{ do: "pose", right_fingers }]);
  expect(messages).toEqual([]);
  expect(fingersUp(timeline, timeline.duration, "Right")).toBe(2);
});

describe("holding things", () => {
  /** How far the object would jump as someone takes it or lets go of it, in meters. */
  function jump(timeline: Timeline, entry: number): number {
    const { history } = timeline.props.find(({ id }) => id === "item")!;
    const taking = entry === 1;
    const place = history[taking ? 0 : entry] as { x: number; y: number; z: number };
    const { state, solved } = solve(timeline, history[entry]!.start + (taking ? 1e-4 : -1e-4));
    const holds = Object.entries(state.holds!) as ["Left" | "Right", { offset: Vec3 }][];
    const points = holds.map(([side, { offset }]) => solved.locate(`${side}Hand`, offset));
    const grip = [0, 1, 2].map(
      (i) => points.reduce((sum, point) => sum + point[i]!, 0) / points.length,
    ) as Vec3;
    const { toBase } = Object.values(state.holds!)[0]!;
    const base = add(grip, rotate(rotY(state.yaw), toBase));
    return Math.hypot(base[0] - place.x, base[1] - place.y, base[2] - place.z);
  }

  it.each(["mug", "bottle", "book", "phone", "laptop", "box_small"])(
    "reaches all the way to a %s on a table, and puts it down",
    (archetype) => {
      const entities = [
        // Going straight there would stop at a corner of the table, where it's out of reach.
        { ...person, place: { type: "at", x: -1.2, z: 0.6 } },
        { id: "table", archetype: "table", place: { type: "center" } },
        { id: "item", archetype, place: { type: "on_top_of", target: "table" } },
      ];
      const actions = [
        { do: "pick_up", target: "item" },
        { do: "wait", duration: 1 },
        { do: "place_on", target: "table" },
      ];
      const { timeline, messages } = compile(actions, entities);
      expect(messages).toEqual([]);
      expect(jump(timeline, 1)).toBeLessThan(0.03);
      expect(jump(timeline, 2)).toBeLessThan(0.03);
    },
  );

  it.each(["ball", "box_small", "bag"])("reaches a %s on the floor", (archetype) => {
    const item = { id: "item", archetype, place: { type: "at", x: 1, z: 0 } };
    const { timeline } = compile([{ do: "pick_up", target: "item" }], [person, item]);
    expect(jump(timeline, 1)).toBeLessThan(0.03);
  });

  it("moves things smoothly into and out of hands", () => {
    const item = { id: "item", archetype: "mug", place: { type: "at", x: 1, z: 0 } };
    const actions = [{ do: "pick_up", target: "item" }, { do: "drop" }];
    const { timeline } = compile(actions, [person, item]);
    const prop = timeline.props[0]!;
    const [, taken, dropped] = prop.history;
    expect(propAt(prop, taken!.start)).toMatchObject({ handover: { amount: 1 } });
    expect(propAt(prop, taken!.start + 0.5)).not.toHaveProperty("handover");
    const late = propAt(prop, dropped!.start - 0.01);
    expect(late.held && late.handover!.amount).toBeGreaterThan(0.99);
  });

  it.each(["adult", "kid", "small_kid"])("brings the rim of a mug to the lips of a %s", (age) => {
    const entities = [{ ...person, body: { age } }, held("mug")];
    const { timeline, messages } = compile([{ do: "drink" }], entities);
    expect(messages).toEqual([]);
    const { state, solved } = solve(timeline, 1.4);
    const hold = state.holds!.Right!;
    expect(hold.tip).toBeGreaterThan(0.5);
    const grip = solved.locate("RightHand", hold.offset);
    const rim = add(grip, rotate(rotX(-hold.tip), hold.toLips));
    const lips = solved.locate("Head", [0, 0.07, 0.15]);
    expect(Math.hypot(...rim.map((v, i) => v - lips[i]!))).toBeLessThan(0.02);
  });

  it("closes the fingers farther around thinner handles", () => {
    const bend = (archetype: string) => {
      const { timeline } = compile([{ do: "wait", duration: 1 }], [person, held(archetype)]);
      const hold = sampleTimeline(timeline, 0).actors[0]!.holds!.Right!;
      expect(hold).toMatchObject({ amount: 1, closed: 1 });
      return hold.shape.middle[0] + hold.shape.middle[1];
    };
    expect(bend("mug")).toBeGreaterThan(bend("bottle") + 15);
  });
});

describe("reading", () => {
  const read = (duration?: number, entities: object[] = [person, held("book")]) =>
    compile([{ do: "read", duration }], entities);
  const readingAt = (timeline: Timeline, t: number) =>
    sampleTimeline(timeline, t).actors[0]!.reading;

  it("opens a book, turns its pages, and closes it again", () => {
    const { timeline, messages } = read(8);
    expect(messages).toEqual([]);
    const [reading] = timeline.props[0]!.readings!;
    const { opened, closes, turns } = reading!;
    expect(turns.length).toBeGreaterThanOrEqual(2);
    expect(readingAt(timeline, opened)!.open).toBe(1);
    expect(readingAt(timeline, turns[0]! + 0.5)!.page).toBeCloseTo(0.5);
    for (const turn of turns) expect(turn + 1).toBeLessThan(closes);
    expect(readingAt(timeline, closes + 0.9)!.open).toBeCloseTo(0);
    expect(readingAt(timeline, timeline.duration)).toBeUndefined();
    const sounds = timeline.sfx.filter(({ sound }) => sound === "page_turn");
    expect(sounds).toHaveLength(turns.length + 1);
  });

  it("turns a page even in a short read", () => {
    expect(read(2.5).timeline.props[0]!.readings![0]!.turns).toHaveLength(1);
  });

  it.each(["adult", "kid", "small_kid"])("moves the hands of a %s smoothly", (age) => {
    const { timeline } = read(5, [{ ...person, body: { age } }, held("book")]);
    let before = solve(timeline, 0).solved;
    for (let t = 1 / 60; t < timeline.duration; t += 1 / 60) {
      const { solved } = solve(timeline, t);
      for (const hand of ["LeftHand", "RightHand"]) {
        const [a, b] = [solved.locate(hand), before.locate(hand)];
        expect(Math.hypot(...a.map((v, i) => v - b[i]!))).toBeLessThan(0.045);
      }
      before = solved;
    }
  });

  it("still works for things that don't open", () => {
    const { timeline, messages } = read(3, [person, held("phone")]);
    expect(messages).toEqual([]);
    expect(timeline.props[0]!.readings).toBeUndefined();
  });
});
