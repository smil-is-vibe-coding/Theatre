import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import {
  compileScript,
  propAt,
  restsAt,
  sampleTimeline,
  seatAt,
  type Timeline,
} from "../src/index";
import { headAt } from "../src/camera";
import { toLocal } from "../src/footprint";

const at = (x: number, z = 0) => ({ type: "at", x, z });
const person = (id: string, x: number, z = 0, extra: object = {}) => ({
  id,
  archetype: "character",
  place: at(x, z),
  ...extra,
});
const prop = (id: string, archetype: string, x: number, z = 0, extra: object = {}) => ({
  id,
  archetype,
  place: at(x, z),
  ...extra,
});
const riding = (id: string, target: string, seat?: string) => ({
  id,
  archetype: "character",
  place: { type: "in_vehicle", target, ...(seat && { seat }) },
});
const act = (actor: string, kind: string, extra: object = {}) => ({ actor, do: kind, ...extra });

function run(entities: object[], actions: object[], extra: object = {}) {
  const script = {
    version: 1,
    meta: { title: "Test" },
    world: { environment: "outdoor" },
    entities,
    spots: [
      { id: "far", relation: at(7, 1) },
      { id: "back", relation: at(-6, -4) },
    ],
    shots: [{ id: "s1", actions }],
    ...extra,
  };
  const { timeline, issues } = compileScript(script);
  return { timeline: timeline!, messages: issues.map((issue) => formatIssue(script, issue)) };
}
function compile(...args: Parameters<typeof run>): Timeline {
  const { timeline, messages } = run(...args);
  expect(messages).toEqual([]);
  return timeline;
}
const track = (timeline: Timeline, id: string) => timeline.actors.find((a) => a.id === id)!;
const find = (timeline: Timeline, id: string) => timeline.props.find((p) => p.id === id)!;
function stateOf(timeline: Timeline, id: string, t: number) {
  const state = propAt(find(timeline, id), t);
  if (state.held) throw new Error(`${id} is being held`);
  return state;
}
/** Where someone's head is, relative to a vehicle. */
function headIn(timeline: Timeline, id: string, vehicle: string, t: number) {
  const [x, y, z] = headAt(track(timeline, id), t);
  return { ...toLocal(stateOf(timeline, vehicle, t), { x, z }), y };
}

const car = prop("car", "car_sedan", 0, 0, { facing: 90 });

describe("a trip", () => {
  const timeline = compile(
    [person("a", 0, 2.5), car],
    [
      act("a", "enter_vehicle", { vehicle: "car" }),
      act("a", "drive_to", { target: "far" }),
      act("a", "exit_vehicle"),
      act("a", "play", { clip: "wave" }),
    ],
  );
  const ride = track(timeline, "a").rides[0]!;
  const [drive] = ride.drives;

  it("gets in, drives there, and gets out beside the car", () => {
    expect(drive!.start).toBeGreaterThanOrEqual(ride.start + 1.3 - 1e-6);
    const end = stateOf(timeline, "car", drive!.end);
    expect(Math.hypot(end.x - 7, end.z - 1)).toBeLessThan(0.2);
    expect(ride.end).toBeGreaterThan(drive!.end);
    const { x, y, z } = sampleTimeline(timeline, timeline.duration).actors[0]!;
    expect(y).toBeCloseTo(0);
    const side = toLocal(stateOf(timeline, "car", timeline.duration), { x, z });
    expect(Math.abs(side.x)).toBeGreaterThan(1.2);
    expect(seatAt(track(timeline, "a"), timeline.duration)).toBeUndefined();
  });

  it("keeps the driver in their seat, with their head inside the cabin", () => {
    const first = headIn(timeline, "a", "car", drive!.start);
    expect(first.x).toBeLessThan(-0.2);
    // The top of their hair is about 0.35 m above the middle of their head.
    expect(first.y + 0.35).toBeLessThan(find(timeline, "car").bounds.max[1] - 0.02);
    for (let t = drive!.start; t <= drive!.end; t += 0.1) {
      const now = headIn(timeline, "a", "car", t);
      expect(Math.hypot(now.x - first.x, now.y - first.y, now.z - first.z)).toBeLessThan(0.02);
      const { actors, props } = sampleTimeline(timeline, t);
      expect(props[0]).toMatchObject({ yaw: actors[0]!.yaw });
      expect(actors[0]!.clips.some(({ name }) => name === "sit_idle")).toBe(true);
    }
  });

  it("never jumps, and its wheels turn as far as it goes", () => {
    let before = sampleTimeline(timeline, 0).actors[0]!;
    for (let t = 0; t < timeline.duration; t += 1 / 60) {
      const now = sampleTimeline(timeline, t).actors[0]!;
      expect(Math.hypot(now.x - before.x, now.y - before.y, now.z - before.z)).toBeLessThan(0.13);
      before = now;
    }
    expect(stateOf(timeline, "car", 0).rolled ?? 0).toBe(0);
    expect(stateOf(timeline, "car", 99).rolled).toBeCloseTo(drive!.distance, 3);
    expect(timeline.sfx.filter(({ sound }) => sound === "engine").length).toBeGreaterThan(1);
  });
});

describe("vehicles", () => {
  it("takes passengers along, who wait for it to stop before they get out", () => {
    const timeline = compile(
      [riding("pat", "car", "passenger"), riding("dee", "car"), riding("kim", "car"), car],
      [
        act("dee", "drive_to", { target: "far" }),
        act("pat", "exit_vehicle", { t: 1 }),
        act("pat", "play", { clip: "cheer" }),
      ],
    );
    const seats = timeline.actors.map(({ rides }) => rides[0]!.seat.join());
    expect(new Set(seats).size).toBe(3);
    expect(track(timeline, "dee").rides[0]!.seat[0]).toBeLessThan(0);
    const stopped = restsAt(find(timeline, "car"), 99);
    for (const id of ["pat", "kim"]) {
      const there = headIn(timeline, id, "car", 0);
      const later = headIn(timeline, id, "car", stopped);
      expect(Math.hypot(there.x - later.x, there.z - later.z)).toBeLessThan(0.02);
    }
    expect(track(timeline, "pat").rides[0]!.end - 1.3).toBeGreaterThanOrEqual(stopped - 1e-6);
    expect(track(timeline, "kim").rides[0]!.to).toBeUndefined();
  });

  it("waits for passengers to get in, and can go on more than one trip", () => {
    const timeline = compile(
      [riding("dee", "car"), person("pat", 0, 2.6), car],
      [
        act("pat", "enter_vehicle", { vehicle: "car", seat: "passenger" }),
        act("dee", "drive_to", { target: "far", t: 4 }),
        act("dee", "drive_to", { target: "back", speed: "run" }),
      ],
    );
    const [dee, pat] = ["dee", "pat"].map((id) => track(timeline, id).rides[0]!);
    expect(dee!.drives).toHaveLength(2);
    expect(pat!.drives).toEqual(dee!.drives);
    expect(dee!.drives[0]!.start).toBeGreaterThanOrEqual(pat!.start + 1.3 - 1e-6);
    const end = stateOf(timeline, "car", 99);
    expect(Math.hypot(end.x + 6, end.z + 4)).toBeLessThan(0.2);
  });

  it.each(["bicycle", "motorbike", "kart", "car_suv", "bus", "truck", "van", "car_sports"])(
    "can drive a %s",
    (archetype) => {
      const timeline = compile(
        [riding("a", "ride"), prop("ride", archetype, -6, -1, { facing: 90 })],
        [act("a", "drive_to", { target: "far" })],
      );
      const { end } = track(timeline, "a").rides[0]!.drives[0]!;
      const { x, z } = stateOf(timeline, "ride", end);
      expect(Math.hypot(x - 7, z - 1)).toBeLessThan(0.2);
      expect(timeline.sfx.some(({ sound }) => sound === "engine")).toBe(archetype !== "bicycle");
      expect(track(timeline, "a").parts.left_arm![0]!.goal).toMatchObject({
        reach: { type: "lap" },
      });
    },
  );

  it.each(["car_sedan", "car_suv", "car_taxi", "car_police", "van", "ambulance", "bus"])(
    "fits everyone's heads inside a %s",
    (archetype) => {
      const seats = ["driver", "passenger", "back_right", "back_left"];
      const people = seats.map((seat) => riding(seat, "car", seat));
      const timeline = compile([...people, prop("car", archetype, 0)], []);
      const { bounds } = find(timeline, "car");
      for (const seat of seats) {
        const { x, y, z } = headIn(timeline, seat, "car", 1);
        expect(Math.abs(x) + 0.2).toBeLessThan(bounds.max[0]);
        expect(y + 0.33).toBeLessThan(bounds.max[1]);
        expect(Math.abs(z) + 0.3).toBeLessThan(bounds.max[2]);
      }
    },
  );

  it("gets out by itself before doing something that needs legs", () => {
    const timeline = compile([riding("a", "car"), car], [act("a", "walk_to", { target: "far" })]);
    expect(track(timeline, "a").rides[0]!.to).toBeDefined();
    const { x, y, z } = sampleTimeline(timeline, timeline.duration).actors[0]!;
    expect(Math.hypot(x - 7, z - 1)).toBeLessThan(0.1);
    expect(y).toBe(0);
  });

  it("drives around things, and stops before it hits its target", () => {
    const timeline = compile(
      [riding("a", "car"), person("b", 7, 0), prop("car", "car_sedan", -6, 0, { facing: 90 })],
      [act("a", "drive_to", { target: "b" })],
    );
    const end = stateOf(timeline, "car", 99);
    expect(end.x).toBeLessThan(4.6);
    expect(end.x).toBeGreaterThan(2);
  });

  it("explains what's wrong", () => {
    const problem = (entities: object[], ...actions: object[]) =>
      run(entities, actions).messages.join();
    const drive = act("a", "drive_to", { target: "far" });
    expect(problem([person("a", 0, 3), car], drive)).toMatch(/a isn't in a vehicle/);
    expect(problem([riding("a", "car", "passenger"), car], drive)).toMatch(
      /isn't in the driver's seat/,
    );
    expect(problem([riding("a", "boat"), prop("boat", "boat_speed", 0)], drive)).toMatch(
      /"boat" can't be driven/,
    );
    const wall = [-3, -1, 1, 3, 5].map((z, i) => prop(`wall${i}`, "house_small", 5, z * 2));
    expect(problem([riding("a", "car"), car, ...wall], drive)).toMatch(/is in the way/);
    const enter = act("a", "enter_vehicle", { vehicle: "thing" });
    expect(problem([person("a", 3, 3), prop("thing", "sofa", 0)], enter)).toMatch(
      /isn't a vehicle/,
    );
    const full = [riding("b", "thing"), person("a", 2, 2), prop("thing", "bicycle", 0)];
    expect(problem(full, enter)).toMatch(/Every seat in "thing" is taken/);
    expect(problem([person("a", 0, 3), car], act("a", "exit_vehicle"))).toMatch(/isn't in a/);
    expect(problem([riding("a", "car", "roof"), car])).toMatch(/driver, passenger, back_right/);
  });
});
