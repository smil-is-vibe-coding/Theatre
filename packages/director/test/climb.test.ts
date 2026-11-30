import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { findClimb, heightAlong, reversed } from "../src/climb";
import { compileScript, heightAt, Landscape, sampleTimeline, type Timeline } from "../src/index";

const person = (id: string, x: number, z: number, extra: object = {}) => ({
  id,
  archetype: "character",
  place: { type: "at", x, z },
  ...extra,
});
const prop = (id: string, archetype: string, x: number, z: number, facing = 0) => ({
  id,
  archetype,
  place: { type: "at", x, z },
  facing,
});
const act = (actor: string, kind: string, extra: object = {}) => ({ actor, do: kind, ...extra });
const scene = (entities: object[], actions: object[], world: object = {}) => ({
  version: 1,
  meta: { title: "Test" },
  world: { environment: "outdoor", ...world },
  spots: [
    { id: "far", relation: { type: "at", x: 9, z: -5 } },
    { id: "aside", relation: { type: "at", x: 6, z: -1 } },
    { id: "near", relation: { type: "at", x: -3, z: 3 } },
  ],
  entities,
  shots: [{ id: "s1", actions }],
});
const messages = (script: unknown) =>
  compileScript(script).issues.map((issue) => formatIssue(script, issue));
function compile(script: unknown): Timeline {
  expect(messages(script)).toEqual([]);
  return compileScript(script).timeline!;
}

describe("findClimb", () => {
  // Steps up to 3 blocks high at x = 3, and then a drop.
  const top = (x: number) => (x < 1 ? 0 : x <= 3 ? x : 0);
  const solid = (x: number, y: number) => y < top(x);
  const open = (_: number, z: number) => z === 0;

  it("goes up one block at a time, and never drops too far", () => {
    const climb = findClimb({ x: -2, y: 0, z: 0 }, ([x, y]) => x === 3 && y === 3, solid, open)!;
    expect(climb.path[climb.path.length - 1]).toEqual({ x: 3, z: 0 });
    let last = 0;
    for (let at = 0; at <= 5; at += 0.02) {
      const y = heightAlong(climb.heights, at);
      expect(y).toBeGreaterThanOrEqual(last);
      // Their feet are never inside a block.
      expect(y).toBeGreaterThan(top(Math.round(-2 + at)) - 0.1);
      last = y;
    }
    expect(last).toBeCloseTo(3);
    expect(findClimb({ x: 3, y: 3, z: 0 }, ([x]) => x === 4, solid, open)).toBeUndefined();
  });

  it("can be reversed", () => {
    const climb = findClimb({ x: 0, y: 0, z: 0 }, ([, y]) => y === 2, solid, open)!;
    const back = reversed(climb);
    expect(heightAlong(back.heights, 0)).toBeCloseTo(2);
    expect(heightAlong(back.heights, 2)).toBeCloseTo(0);
  });
});

describe("climbing", () => {
  it("goes up stairs, stays there, and comes back down", () => {
    for (const facing of [0, 60, 180]) {
      const actions = [
        act("a", "climb", { target: "steps" }),
        act("a", "wait", { duration: 1 }),
        act("a", "walk_to", { target: "near" }),
      ];
      const timeline = compile(
        scene([person("a", -3, 2), prop("steps", "stairs", 1, -2, facing)], actions),
      );
      const actor = timeline.actors[0]!;
      const up = actor.moves.find(({ heights }) => heights)!;
      expect(heightAt(actor, up.end + 0.5)).toBeCloseTo(1.2);
      expect(heightAt(actor, timeline.duration)).toBe(0);
      const end = sampleTimeline(timeline, timeline.duration).actors[0]!;
      expect(Math.hypot(end.x + 3, end.z - 3)).toBeLessThan(0.1);
    }
  });

  it("climbs blocks that were built, and explains what can't be climbed", () => {
    const build = act("a", "build", { structure: "stairs", pos: [0, 0, -3] });
    const climb = act("a", "climb", { pos: [0, 2, -5] });
    const timeline = compile(scene([person("a", -4, 1)], [build, climb], { biome: "plains" }));
    expect(heightAt(timeline.actors[0]!, timeline.duration)).toBeCloseTo(3);

    const wall = act("a", "build", { structure: "wall", pos: [0, 0, -3] });
    const failing = (actions: object[]) =>
      messages(scene([person("a", -4, 1)], actions, { biome: "plains" })).join();
    expect(failing([wall, act("a", "climb", { pos: [0, 1, -3] })])).toContain("can't climb");
    expect(failing([climb])).toContain("no block");
    expect(failing([act("a", "climb")])).toContain("either");
  });
});

describe("vehicles that don't use roads", () => {
  const riding = (archetype: string, actions: object[], world = {}) =>
    scene(
      [
        { id: "a", archetype: "character", place: { type: "in_vehicle", target: "v" } },
        prop("v", archetype, -9, -5, 90),
      ],
      actions,
      world,
    );
  const drive = (target = "far") => [act("a", "drive_to", { target })];

  it("takes off and lands, with everyone on board", () => {
    for (const archetype of ["plane", "helicopter"]) {
      const timeline = compile(riding(archetype, drive()));
      let highest = 0;
      for (let t = 0; t <= timeline.duration; t += 0.1) {
        const { actors, props } = sampleTimeline(timeline, t);
        const vehicle = props[0]!;
        if (vehicle.held) throw new Error("It can't be held");
        highest = Math.max(highest, vehicle.y);
        const start = sampleTimeline(timeline, 0);
        expect(actors[0]!.y - vehicle.y).toBeCloseTo(start.actors[0]!.y);
      }
      expect(highest).toBeGreaterThan(4);
      const end = sampleTimeline(timeline, timeline.duration).props[0]!;
      expect(!end.held && end.y).toBeCloseTo(0);
      expect(!end.held && end.x).toBeCloseTo(9, 1);
    }
  });

  it("keeps trains on their own line", () => {
    const timeline = compile(riding("train", drive()));
    for (let t = 0; t <= timeline.duration; t += 0.2) {
      const train = sampleTimeline(timeline, t).props[0]!;
      expect(!train.held && train.z).toBeCloseTo(-5);
      expect(!train.held && train.yaw).toBeCloseTo(Math.PI / 2);
    }
    expect(messages(riding("train", drive("aside"))).join()).toContain("straight forward");
  });

  it("only lets people be on water in a boat", () => {
    compile(riding("boat", drive(), { ground: "water" }));
    const standing = scene([person("a", 0, 0)], [], { ground: "water" });
    expect(messages(standing).join()).toContain("standing on water");
  });

  it("opens one door for each person, and shuts it before driving off", () => {
    const timeline = compile({
      ...scene(
        [person("a", -3, 2), prop("car", "car_sedan", 0, -2, 90)],
        [act("a", "enter_vehicle", { vehicle: "car" }), act("a", "drive_to", { target: "far" })],
      ),
    });
    const car = timeline.props[0]!;
    expect(car.swings.map(({ to, seat }) => [to, seat])).toEqual([
      [1, "driver"],
      [0, "driver"],
    ]);
    const trip = car.history.find((entry) => "path" in entry)!;
    const state = sampleTimeline(timeline, trip.start).props[0]!;
    expect(state.doors!.driver).toBeCloseTo(0);
    expect(state.open).toBe(0);
  });
});

describe("caves", () => {
  it("have walls and a roof, with room for people and cameras", () => {
    for (const seed of [1, 2, 3]) {
      const cave = new Landscape("cave", seed);
      for (let x = -10; x <= 10; x += 2) {
        for (let z = -9; z <= 8; z++) {
          expect(cave.block(x, -1, z)).toBeDefined();
          for (let y = 0; y < 9; y++) expect(cave.block(x, y, z)).toBeUndefined();
          // There's a roof somewhere above.
          expect([9, 10, 11, 12, 13, 14, 15].some((y) => cave.block(x, y, z))).toBe(true);
        }
      }
      for (let y = 0; y < 9; y++) expect(cave.block(0, y, -30)).toBeDefined();
    }
  });
});
