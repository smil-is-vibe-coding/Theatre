import { HUMANOID_CLIPS } from "@theatre/assets";
import { bodyOf, DEFAULT_BODY, solvePeople, type BodyType, type Vec3 } from "@theatre/rig";
import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { headAt } from "../src/camera";
import { compileScript, loopsAt, sampleTimeline, type Timeline } from "../src/index";
import { CLIPS } from "../../../tools/humanoid/clips";

const SMALL: BodyType = { age: "small_kid", gender: "female" };
const KID: BodyType = { age: "kid", gender: "male" };
const TALL: BodyType = { gender: "male", height: "tall", build: "muscular" };
const HEAVY: BodyType = { gender: "female", build: "heavy", height: "short" };

const person = (id: string, x: number, z: number, body?: BodyType, extra: object = {}) => ({
  id,
  archetype: "character",
  body,
  place: { type: "at", x, z },
  ...extra,
});
const prop = (id: string, archetype: string, x: number, z = 0) => ({
  id,
  archetype,
  place: { type: "at", x, z },
});
const act = (actor: string, kind: string, extra: object = {}) => ({ actor, do: kind, ...extra });
const scene = (entities: object[], actions: object[]) => ({
  version: 1,
  meta: { title: "Test" },
  world: { environment: "outdoor" },
  entities,
  shots: [{ id: "s1", actions }],
});

function compile(script: unknown): Timeline {
  const { timeline, issues } = compileScript(script);
  expect(issues.map((issue) => formatIssue(script, issue))).toEqual([]);
  return timeline!;
}

function bodies(timeline: Timeline, t: number) {
  return solvePeople(
    sampleTimeline(timeline, t).actors.map(({ clips, ...actor }) => {
      const main = clips.reduce((a, b) => (b.weight > a.weight ? b : a));
      return { ...actor, time: t, pose: CLIPS[main.name]!.pose(main.time) };
    }),
  );
}

const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const palm = (side: "Left" | "Right"): Vec3 => [side === "Left" ? 0.055 : -0.055, 0, 0];

describe("bodies", () => {
  it("leaves people alone if their body isn't described", () => {
    expect(bodyOf()).toEqual(DEFAULT_BODY);
  });

  it("makes people different sizes, and gives children bigger heads", () => {
    const order = [SMALL, KID, { age: "teen" }, {}, TALL] as BodyType[];
    const scales = order.map((type) => bodyOf(type).scale);
    expect(scales).toEqual([...scales].sort((a, b) => a - b));
    expect(bodyOf(SMALL).head).toBeGreaterThan(bodyOf(KID).head);
    expect(bodyOf(HEAVY).shoulders).toBeGreaterThan(bodyOf({ build: "thin" }).shoulders);
  });

  it("knows where everyone's head is, standing and sitting", () => {
    for (const type of [SMALL, KID, {}, TALL, HEAVY]) {
      const timeline = compile(
        scene(
          [person("a", 0, 2, type), prop("seat", "chair", 0, -1)],
          [act("a", "wait", { duration: 1 }), act("a", "sit_on", { target: "seat" })],
        ),
      );
      for (const t of [0.5, timeline.duration - 0.05]) {
        const head = bodies(timeline, t).get("a")!.locate("Head", [0, 0.135, 0]);
        expect(distance(head, headAt(timeline.actors[0]!, t))).toBeLessThan(0.1);
      }
    }
  });

  it("keeps everyone's hips on the seat, whatever their size", () => {
    for (const type of [SMALL, KID, {}, TALL]) {
      for (const [archetype, height] of [
        ["chair", 0.45],
        ["sofa", 0.42],
      ] as const) {
        const timeline = compile(
          scene(
            [person("a", 0, 2, type), prop("seat", archetype, 0, -1)],
            [act("a", "sit_on", { target: "seat" })],
          ),
        );
        const end = timeline.duration - 0.05;
        const hips = bodies(timeline, end).get("a")!.locate("Hips");
        expect(hips[1] - 0.13 * bodyOf(type).scale).toBeCloseTo(height, 1);
        expect(hips[2]).toBeCloseTo(-1, 0);
      }
    }
  });

  it("lets people of very different sizes touch each other", () => {
    for (const pair of [
      [TALL, KID],
      [{}, SMALL],
      [KID, SMALL],
      [HEAVY, TALL],
    ] as [BodyType, BodyType][]) {
      for (const [a, b] of [pair, [pair[1], pair[0]]] as [BodyType, BodyType][]) {
        const people = [person("a", -1, 0, a), person("b", 1, 0, b)];
        const shake = compile(scene(people, [act("a", "handshake", { target: "b" })]));
        let closest = Infinity;
        for (let t = 0; t < shake.duration; t += 0.05) {
          const solved = bodies(shake, t);
          const hand = (id: string) => solved.get(id)!.locate("RightHand", palm("Right"));
          closest = Math.min(closest, distance(hand("a"), hand("b")));
        }
        expect(closest).toBeLessThan(0.12);
      }
    }
  });

  it("makes the taller person bend down for a hug", () => {
    const people = [person("mum", -1, 0, { gender: "female" }), person("kid", 1, 0, SMALL)];
    const timeline = compile(scene(people, [act("kid", "hug", { target: "mum", duration: 2 })]));
    const mum = timeline.actors.find(({ id }) => id === "mum")!;
    const kid = timeline.actors.find(({ id }) => id === "kid")!;
    const lowest = (parts: typeof mum.parts) =>
      Math.max(0, ...(parts.body ?? []).map(({ goal }) => goal?.crouch ?? 0));
    expect(lowest(mum.parts)).toBeGreaterThan(0.25);
    expect(lowest(kid.parts)).toBe(0);
  });

  it("puts a thrown ball into a child's hands", () => {
    const timeline = compile(
      scene(
        [
          person("dad", -2, 0, TALL),
          person("kid", 2, 0, KID),
          { id: "ball", archetype: "ball", place: { type: "held_by", target: "dad" } },
        ],
        [act("dad", "throw", { item: "ball", at: "kid", on_hit: "catch" })],
      ),
    );
    const ball = timeline.props.find(({ id }) => id === "ball")!;
    const caught = ball.history.find((entry) => "actor" in entry && entry.actor === "kid")!;
    const solved = bodies(timeline, caught.start).get("kid")!;
    const state = sampleTimeline(timeline, caught.start - 0.02).props.find((p) => p.id === "ball")!;
    if (state.held) throw new Error("It should still be in the air");
    for (const side of ["Left", "Right"] as const) {
      const hand = solved.locate(`${side}Hand`, palm(side));
      expect(distance(hand, [state.x, state.y + ball.gripHeight, state.z])).toBeLessThan(0.35);
    }
  });

  it("makes smaller people take more steps", () => {
    const steps = (type: BodyType) => {
      const timeline = compile({
        ...scene([person("a", -3, 0, type)], [act("a", "walk_to", { target: "there" })]),
        spots: [{ id: "there", relation: { type: "at", x: 3, z: 0 } }],
      });
      const actor = timeline.actors[0]!;
      const walk = actor.clips.find(({ clip }) => HUMANOID_CLIPS[clip]!.strideLength)!;
      return loopsAt(actor, walk, walk.end);
    };
    expect(steps(SMALL) / steps({})).toBeCloseTo(1 / 0.6);
  });

  it("chooses voices that suit people, and different ones where it can", () => {
    const voices = (types: BodyType[]) => {
      const people = types.map((type, i) => person(`p${i}`, i * 1.5 - 3, 0, type));
      const actions = people.map(({ id }) => act(id, "say", { text: "Hello there." }));
      return compileScript(scene(people, actions)).timeline!.speech.map(({ voice }) => voice);
    };
    const men = voices([{ gender: "male" }, { gender: "male" }]);
    expect(men.every((voice) => voice.startsWith("male_"))).toBe(true);
    expect(new Set(men).size).toBe(2);
    for (const voice of voices([KID, SMALL, { gender: "female" }])) {
      expect(voice).toMatch(/^female_/);
    }
  });
});
