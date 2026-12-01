import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { headAt } from "../src/camera";
import {
  CAMERA_FOV,
  compileScript,
  quietSpans,
  sampleTimeline,
  type ActorTrack,
  type Timeline,
} from "../src/index";

const EXAMPLES = new URL("../../../examples/scripts/", import.meta.url);
const WIDE = [1920, 1080];
const TALL = [1080, 1920];

const person = (id: string, x: number, z = 0, extra: object = {}) => ({
  id,
  archetype: "character",
  place: { type: "at", x, z },
  ...extra,
});
const act = (actor: string, kind: string, extra: object = {}) => ({ actor, do: kind, ...extra });
const say = (actor: string, text: string, extra: object = {}) =>
  act(actor, "say", { text, ...extra });

function compile(
  entities: object[],
  actions: object[],
  camera?: object,
  resolution = TALL,
): Timeline {
  const { timeline, issues } = compileScript({
    version: 1,
    meta: { title: "Test", resolution },
    world: { environment: "outdoor" },
    spots: [
      { id: "middle", relation: { type: "at", x: 0, z: 0 } },
      { id: "back", relation: { type: "at", x: 0, z: -4 } },
    ],
    entities,
    shots: [{ id: "s1", camera, actions }],
  });
  expect(issues.filter(({ severity }) => severity === "error")).toEqual([]);
  return timeline!;
}

/** Whether someone's face is in the picture. It doesn't use any of the camera planner's code. */
function canSee(timeline: Timeline, actor: ActorTrack, t: number): boolean {
  const { position, target } = sampleTimeline(timeline, t).camera;
  const [x, y, z] = target.map((v, i) => v - position[i]!) as [number, number, number];
  const yaw = Math.atan2(x, z);
  const pitch = Math.atan2(y, Math.hypot(x, z));
  const [dx, dy, dz] = headAt(actor, t).map((v, i) => v - position[i]!) as [number, number, number];
  // Turns everything until the camera looks straight along +z.
  const across = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  const ahead = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const depth = ahead * Math.cos(pitch) + dy * Math.sin(pitch);
  const up = dy * Math.cos(pitch) - ahead * Math.sin(pitch);
  const tan = Math.tan((CAMERA_FOV * Math.PI) / 360);
  const [width, height] = timeline.resolution;
  return (
    depth > 0 && Math.abs(across) < depth * tan * (width / height) && Math.abs(up) < depth * tan
  );
}

/** How much of some times someone can't be seen, in seconds. */
function hidden(timeline: Timeline, actor: ActorTrack, start: number, end: number): number {
  let total = 0;
  for (let t = start + 0.05; t < end; t += 0.1) if (!canSee(timeline, actor, t)) total += 0.1;
  return total;
}

const find = (timeline: Timeline, id: string) => timeline.actors.find((a) => a.id === id)!;

describe("who the camera shows", () => {
  it("follows someone who walks in, whichever camera the shot uses", () => {
    for (const camera of [
      undefined,
      { type: "medium", subject: "a" },
      { type: "close_up", subject: "a" },
      { type: "low_angle", subject: "a" },
      { type: "wide" },
    ]) {
      const timeline = compile(
        [person("a", -1), person("b", 8)],
        [say("a", "Hello there."), act("b", "walk_to", { t: 2, target: "middle" })],
        camera,
      );
      const b = find(timeline, "b");
      const walk = b.moves[0]!;
      expect(hidden(timeline, b, walk.start, walk.end)).toBeLessThan(0.15);
    }
  });

  it("shows whoever speaks, whichever camera the shot uses", () => {
    for (const camera of [
      { type: "medium", subject: "a" },
      { type: "close_up", subject: "a" },
      { type: "extreme_close_up", subject: "a" },
      { type: "over_shoulder", subject: "a", other: "c" },
      { type: "two_shot", a: "a", b: "c" },
      { type: "orbit", subject: "a" },
    ]) {
      const timeline = compile(
        [person("a", -3), person("b", 4), person("c", -1.8)],
        [say("b", "Nobody ever films me when I talk, and I really do mind.")],
        camera,
      );
      const [line] = timeline.speech;
      const shown = timeline.shots[0]!.cuts.filter(
        ({ start, end }) => Math.min(end, line!.end) - Math.max(start, line!.start) > 0.3,
      );
      for (const { people } of shown) expect(people).toContain("b");
      expect(hidden(timeline, find(timeline, "b"), line!.start, line!.end)).toBeLessThan(0.15);
    }
  });

  it("keeps the speaker in the picture for all of a long line", () => {
    const text =
      "I have been waiting for this bus since the early morning, and now you tell me that it " +
      "never even comes down this street on a Sunday, or on any other day of the week at all.";
    for (const x of [0.6, 6]) {
      const timeline = compile([person("a", -0.6), person("b", x)], [say("a", text)]);
      const [line] = timeline.speech;
      expect(hidden(timeline, find(timeline, "a"), line!.start, line!.end)).toBe(0);
      for (const { people } of timeline.shots[0]!.cuts) expect(people).toContain("a");
    }
  });

  it("shows a speaker and someone who walks in together, or the arrival first", () => {
    const line = "This is a fairly long line that carries on while someone walks over to us.";
    for (const resolution of [WIDE, TALL]) {
      const timeline = compile(
        [person("a", -1), person("b", 7)],
        [say("a", line, { t: 0 }), act("b", "walk_to", { t: 1, target: "middle" })],
        undefined,
        resolution,
      );
      const { start, end } = find(timeline, "b").moves[0]!;
      expect(hidden(timeline, find(timeline, "b"), start, Math.min(end, start + 1.4))).toBeLessThan(
        0.3,
      );
    }
  });

  it("shows someone who speaks in a parked car up close", () => {
    const car = { id: "car", archetype: "car_sedan", place: { type: "at", x: 3, z: -5 } };
    const driver = { ...person("a", 0), place: { type: "in_vehicle", target: "car" } };
    const entities = [driver, person("b", -4), { ...car, facing: 90 }];
    const parked = compile(entities, [say("a", "I'm not moving an inch until you do.")]);
    const { start, end } = parked.speech[0]!;
    const cut = parked.shots[0]!.cuts.find((c) => c.end > (start + end) / 2)!;
    expect(cut.people).toEqual(["a"]);
  });

  it("doesn't leave a speaker behind someone else", () => {
    // Someone at the front stands right between the camera and the speaker.
    for (const resolution of [WIDE, TALL]) {
      for (const camera of [{ type: "wide" }, { type: "two_shot", a: "a", b: "b" }, undefined]) {
        const timeline = compile(
          [person("a", 0, 0.5, { facing: 180, look: { hair: "spiky" } }), person("b", 0, -1)],
          [say("b", "No fine. Sit down and finish page five.")],
          camera,
          resolution,
        );
        const [line] = timeline.speech;
        const [a, b] = ["a", "b"].map((id) => find(timeline, id));
        for (let t = line!.start + 0.1; t < line!.end; t += 0.2) {
          const { position } = sampleTimeline(timeline, t).camera;
          const [face, other] = [headAt(b!, t), headAt(a!, t)];
          // Where the line of sight passes the other person, and how far to the side.
          const [dx, dz] = [face[0] - position[0], face[2] - position[2]];
          const u =
            ((other[0] - position[0]) * dx + (other[2] - position[2]) * dz) / (dx * dx + dz * dz);
          const side = Math.hypot(position[0] + dx * u - other[0], position[2] + dz * u - other[2]);
          const above = position[1] + (face[1] - position[1]) * u - other[1];
          expect(u <= 0 || u >= 1 || side > 0.19 || above > 0.35).toBe(true);
        }
      }
    }
  });

  it("leaves exact choices alone", () => {
    const entities = [person("a", -3), person("b", 4)];
    const actions = [say("b", "You can't see me at the moment.")];
    const subject = { type: "close_up", subject: "a" };
    expect(compile(entities, actions, { ...subject, hold: true }).shots[0]!.cuts).toHaveLength(1);
    const fixed = { type: "static_at", position: [-3, 1.5, 4], look_at: "a" };
    expect(compile(entities, actions, fixed).shots[0]!.cuts).toHaveLength(1);
  });

  it("never leaves a gap between cuts, or makes them too short to follow", () => {
    for (const name of readdirSync(EXAMPLES)) {
      const script = JSON.parse(readFileSync(new URL(name, EXAMPLES), "utf8")) as { meta: object };
      for (const resolution of [WIDE, TALL]) {
        const { timeline } = compileScript({ ...script, meta: { ...script.meta, resolution } });
        for (const { start, end, cuts } of timeline!.shots) {
          expect(cuts[0]!.start).toBeCloseTo(start);
          expect(cuts[cuts.length - 1]!.end).toBeCloseTo(end);
          cuts.slice(1).forEach((cut, i) => expect(cut.start).toBeCloseTo(cuts[i]!.end));
          if (end - start > 2)
            for (const cut of cuts) expect(cut.end - cut.start).toBeGreaterThan(0.5);
        }
      }
    }
  });

  it("shows the speakers and walkers in every example, in both shapes", () => {
    for (const name of readdirSync(EXAMPLES)) {
      const script = JSON.parse(readFileSync(new URL(name, EXAMPLES), "utf8")) as { meta: object };
      for (const resolution of [WIDE, TALL]) {
        const { timeline } = compileScript({ ...script, meta: { ...script.meta, resolution } });
        const { actors, speech } = timeline!;
        const walking = (t: number) =>
          actors.filter(({ moves }) => moves.some((m) => m.start <= t && t < m.end));
        for (const actor of actors) {
          for (const { start, end } of actor.moves) {
            if (end - start <= 0.5) continue;
            let missed = 0;
            for (let t = start + 0.05; t < end; t += 0.1) {
              // Two people who are far apart can't always fit in a tall picture.
              const alone =
                walking(t).length === 1 && !speech.some((l) => l.start < t && t < l.end);
              if (alone && !canSee(timeline!, actor, t)) missed += 0.1;
            }
            expect([name, resolution, actor.id, missed < 0.6]).toEqual([
              ...[name, resolution, actor.id],
              true,
            ]);
          }
        }
        for (const { actor: id, start, end } of speech) {
          const actor = actors.find((a) => a.id === id);
          if (!actor) continue;
          const missed = hidden(timeline!, actor, start, end);
          const crossing = actors.some((a) => a.moves.some((m) => m.start < end && m.end > start));
          expect([name, id, missed < (crossing ? 2 : 0.15)]).toEqual([name, id, true]);
        }
      }
    }
  });
});

describe("cheating out", () => {
  const yawOf = (timeline: Timeline, id: string, t: number) => {
    const { yaw } = sampleTimeline(timeline, t).actors.find((a) => a.id === id)!;
    return Math.abs((Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 180) / Math.PI);
  };
  const facingAtLine = (actions: object[], extra: object = {}) => {
    const timeline = compile([person("a", 0, 1, extra), person("b", 1.5, -4)], actions);
    const line = timeline.speech[0]!;
    return yawOf(timeline, "a", Math.max(line.start + 0.7, line.end - 0.1));
  };

  it("turns people around before they speak, if they walked away from the audience", () => {
    const walk = act("a", "walk_to", { target: "back" });
    expect(facingAtLine([walk, say("a", "It's colder back here.")])).toBeLessThan(75);
  });

  it("doesn't turn people whose direction was chosen, or who are busy", () => {
    const away = act("a", "face", { angle: 180 });
    expect(facingAtLine([away, say("a", "I don't want to look.")])).toBeGreaterThan(170);
    expect(facingAtLine([say("a", "I started like this.")], { facing: 180 })).toBeGreaterThan(170);
    const touch = [
      act("a", "walk_to", { target: "b" }),
      act("a", "reach", { target: "b", point: "left_shoulder" }),
      say("a", "There you are."),
    ];
    expect(facingAtLine(touch)).toBeGreaterThan(95);
  });
});

describe("quiet times", () => {
  it("finds gaps, but not speech or movement", () => {
    const timeline = compile(
      [person("a", 0)],
      [
        say("a", "Hello."),
        act("a", "emote", { t: 8, face: "happy" }),
        act("a", "walk_to", { t: 9, target: "back" }),
      ],
    );
    const quiet = quietSpans(timeline, 2);
    expect(quiet).toHaveLength(1);
    expect(quiet[0]!.start).toBeCloseTo(timeline.speech[0]!.end);
    expect(quiet[0]!.end).toBeCloseTo(8);
  });
});

describe("sharing a place", () => {
  it("stops people beside each other, instead of in the same spot", () => {
    const table = { id: "table", archetype: "table", place: { type: "at", x: 0, z: -2 } };
    for (const target of ["middle", "table"]) {
      const { timeline, issues } = compileScript({
        version: 1,
        meta: { title: "Test" },
        world: { environment: "outdoor" },
        spots: [{ id: "middle", relation: { type: "at", x: 0, z: 0 } }],
        entities: [person("a", -1, 2), person("b", -0.4, 2.8), table],
        shots: [
          {
            id: "s1",
            actions: [act("a", "walk_to", { target }), act("b", "walk_to", { target, t: 0.5 })],
          },
        ],
      });
      expect(issues).toEqual([]);
      const [a, b] = sampleTimeline(timeline!, timeline!.duration).actors;
      const apart = Math.hypot(a!.x - b!.x, a!.z - b!.z);
      expect(apart).toBeGreaterThan(0.6);
      expect(apart).toBeLessThan(1.6);
    }
  });
});
