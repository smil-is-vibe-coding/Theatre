import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { compileScript, KITE_TIME, kiteAt, sampleTimeline, type Timeline } from "../src/index";

const person = (id: string, x: number, extra: object = {}) => ({
  id,
  archetype: "character",
  place: { type: "at", x, z: 0 },
  ...extra,
});
const kite = { id: "kite", archetype: "kite", place: { type: "held_by", target: "a" } };
const act = (actor: string, kind: string, extra: object = {}) => ({ actor, do: kind, ...extra });
const scene = (shots: object[][], world: object = {}, entities: object[] = []) => ({
  version: 1,
  meta: { title: "Test" },
  world: { environment: "outdoor", ...world },
  spots: [{ id: "there", relation: { type: "at", x: 4, z: 1 } }],
  entities: [person("a", -1), person("b", 1, { body: { age: "small_kid" } }), kite, ...entities],
  shots: shots.map((actions, i) => ({ id: `s${i}`, actions })),
});
const messages = (script: unknown) =>
  compileScript(script).issues.map((issue) => formatIssue(script, issue));
function compile(script: unknown): Timeline {
  expect(messages(script)).toEqual([]);
  return compileScript(script).timeline!;
}
function stateAt(timeline: Timeline, t: number) {
  const state = sampleTimeline(timeline, t).props.find(({ id }) => id === "kite")!;
  return state.held ? { holder: state.actor, up: state.kite?.amount ?? 0 } : { holder: "", up: 0 };
}

describe("kites", () => {
  it("move smoothly, and come back to the same place", () => {
    const changes = [
      { start: 1, to: 1 as const },
      { start: 8, to: 0 as const },
    ];
    expect(kiteAt(changes, 0.9)).toBeUndefined();
    expect(kiteAt(changes, 8 + KITE_TIME)).toBeUndefined();
    let last = [0, 0, 0];
    for (let t = 1; t < 11; t += 1 / 60) {
      const offset = kiteAt(changes, t)?.offset ?? [0, 0, 0];
      expect(Math.hypot(...offset.map((v, i) => v - last[i]!))).toBeLessThan(0.06);
      last = offset;
    }
  });

  it("stay up while people walk, and when the string is passed on", () => {
    const timeline = compile(
      scene([
        [act("a", "fly_kite"), act("a", "give", { item: "kite", to: "b" })],
        [act("b", "walk_to", { target: "there" })],
      ]),
    );
    expect(stateAt(timeline, 0)).toEqual({ holder: "a", up: 0 });
    let holder = "a";
    for (let t = KITE_TIME + 0.1; t <= timeline.duration; t += 0.1) {
      const state = stateAt(timeline, t);
      expect(state.up).toBe(1);
      if (holder === "b") expect(state.holder).toBe("b");
      holder = state.holder;
    }
    expect(holder).toBe("b");
  });

  it("come down after a time, or before someone puts them down or throws them", () => {
    const timed = compile(scene([[act("a", "fly_kite", { duration: 2 })]]));
    expect(stateAt(timed, KITE_TIME + 1).up).toBe(1);
    expect(stateAt(timed, timed.duration)).toEqual({ holder: "a", up: 0 });

    for (const action of [act("a", "drop"), act("a", "throw", { item: "kite", at: "there" })]) {
      const timeline = compile(scene([[act("a", "fly_kite"), action]]));
      let before = { holder: "a", up: 1 };
      for (let t = KITE_TIME; t <= timeline.duration; t += 1 / 30) {
        const state = stateAt(timeline, t);
        // It's back in their hand before they let go of it.
        if (state.holder === "" && before.holder === "a") expect(before.up).toBe(0);
        before = state;
      }
      expect(before.holder).toBe("");
    }
  });

  it("stay in someone's hand if they fall over", () => {
    const timeline = compile(scene([[act("a", "fly_kite"), act("a", "knock_down")]]));
    expect(stateAt(timeline, timeline.duration)).toEqual({ holder: "a", up: 1 });
  });

  it("stay in the picture", () => {
    for (const resolution of [
      [1920, 1080],
      [1080, 1920],
    ]) {
      const script = scene([[act("a", "fly_kite", { duration: 3 })]]);
      const timeline = compile({ ...script, meta: { title: "Test", resolution } });
      const { camera, actors, props } = sampleTimeline(timeline, KITE_TIME + 1);
      const state = props.find(({ id }) => id === "kite")!;
      if (!state.held || !state.kite) throw new Error("It should be flying");
      const holder = actors.find(({ id }) => id === "a")!;
      const [dx, dy, dz] = state.kite.offset;
      const point = [holder.x + dx, 1.3 + dy, holder.z + dz];
      const toward = camera.target.map((v, i) => v - camera.position[i]!);
      const there = point.map((v, i) => v - camera.position[i]!);
      const dot = toward.reduce((sum, v, i) => sum + v * there[i]!, 0);
      const angle = Math.acos(dot / Math.hypot(...toward) / Math.hypot(...there));
      expect((angle * 180) / Math.PI).toBeLessThan(26);
    }
  });

  it("explains when they can't fly", () => {
    const fly = [act("a", "fly_kite")];
    expect(messages(scene([fly], { biome: "cave" })).join()).toContain("only fly outdoors");
    expect(messages(scene([[act("b", "fly_kite")]])).join()).toContain(
      'needs to be holding a "kite"',
    );
  });
});
