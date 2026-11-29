import { readdirSync, readFileSync } from "node:fs";
import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { compileScript, compileText, sampleTimeline, type Timeline } from "../src/index";

const at = (x: number, z = 0) => ({ type: "at", x, z });
const character = (id: string, x: number, extra: object = {}) => ({
  id,
  archetype: "character",
  place: at(x),
  ...extra,
});

/** A script with characters `a` (x = -2) and `b` (x = 2), and a spot called `mark` (x = 0). */
function scene(actions: object[], { duration = 10, ...extra }: Record<string, unknown> = {}) {
  return {
    version: 1,
    meta: { title: "Test" },
    spots: [{ id: "mark", relation: at(0) }],
    entities: [character("a", -2), character("b", 2)],
    shots: [{ id: "s1", duration, actions }],
    ...extra,
  };
}

function compile(script: unknown): Timeline {
  const { timeline, issues } = compileScript(script);
  expect(issues).toEqual([]);
  return timeline!;
}

const messages = (script: unknown) =>
  compileScript(script).issues.map((issue) => `${issue.severity}: ${formatIssue(script, issue)}`);
const actor = (timeline: Timeline, id: string, t: number) =>
  sampleTimeline(timeline, t).actors.find((state) => state.id === id)!;

describe("example scripts", () => {
  const folder = new URL("../../../examples/scripts/", import.meta.url);
  it.each(readdirSync(folder))("%s has no errors or warnings", (file) => {
    const { input, issues } = compileText(readFileSync(new URL(file, folder), "utf8"));
    expect(issues.map((issue) => formatIssue(input, issue))).toEqual([]);
  });
});

describe("timing", () => {
  it("runs actions without a time one after another", () => {
    const walk = { actor: "a", do: "walk_to", target: "mark" };
    const wave = { actor: "a", do: "play", clip: "wave" };
    const waveStart = (speed: string) => {
      const track = compile(scene([{ ...walk, speed }, wave])).actors[0]!;
      expect(track.clips.map((clip) => clip.clip)).toEqual(["walk", "wave"]);
      expect(track.clips[1]!.start).toBeCloseTo(track.clips[0]!.end);
      return track.clips[1]!.start;
    };
    // Slowing the walk pushes back everything after it.
    expect(waveStart("slow")).toBeGreaterThan(waveStart("brisk") + 1);
  });

  it("rejects overlapping actions", () => {
    const script = scene([
      { t: 0, actor: "a", do: "play", clip: "wave" },
      { t: 1, actor: "a", do: "play", clip: "nod" },
    ]);
    expect(messages(script)).toEqual([
      "error: shot s1, action 2, t: This starts at 1s, but a is busy with action 1 until 2.1s. " +
        'Remove "t" to start right after it, or use a later time.',
    ]);
  });

  it("lets different characters act at the same time", () => {
    compile(scene(["a", "b"].map((id) => ({ t: 0, actor: id, do: "play", clip: "wave" }))));
  });

  it("runs parallel actions together unless they clash", () => {
    const turn = { actor: "a", do: "face", angle: 90, parallel: true };
    const timeline = compile(scene([{ t: 1, actor: "a", do: "play", clip: "wave" }, turn]));
    expect(timeline.actors[0]!.turns[0]!.start).toBe(1);

    const walk = { t: 1, actor: "a", do: "walk_to", target: "mark" };
    expect(messages(scene([walk, turn]))[0]).toMatch(/can't run at the same time as action 1/);
  });

  it("separates actions that are cut off from ones that never start", () => {
    const wave = { actor: "a", do: "play", clip: "wave" };
    expect(messages(scene([{ t: 1, ...wave }], { duration: 2 }))).toEqual([
      "warning: shot s1, action 1: This needs until 3.1s, but the shot ends at 2s, " +
        "so it gets cut off.",
    ]);
    expect(messages(scene([{ t: 5, ...wave }], { duration: 2 }))[0]).toMatch(/^error.*start at 5s/);
  });

  it("loops until the next timed action", () => {
    const dance = { t: 0, actor: "a", do: "play", clip: "dance", loop: true };
    const wave = { actor: "a", do: "play", clip: "wave" };
    expect(compile(scene([dance])).actors[0]!.clips[0]!.end).toBe(10);
    expect(compile(scene([dance, { t: 5, ...wave }])).actors[0]!.clips[0]!.end).toBe(5);
    expect(messages(scene([dance, wave]))[0]).toMatch(/never starts, because action 1 loops/);
  });
});

describe("movement", () => {
  it("walks to spots, and stops short of characters", () => {
    const to = (target: string, extra = {}) =>
      actor(compile(scene([{ actor: "a", do: "walk_to", target, ...extra }])), "a", 9).x;
    expect(to("mark")).toBeCloseTo(0);
    expect(to("b")).toBeCloseTo(1.2);
    expect(to("b", { stop_distance: 2 })).toBeCloseTo(0);
  });

  it("heads for where another character has moved to", () => {
    const timeline = compile(
      scene([
        { t: 5, actor: "a", do: "walk_to", target: "b" },
        { t: 0, actor: "b", do: "walk_to", target: "mark" },
      ]),
    );
    expect(actor(timeline, "a", 9.9).x).toBeCloseTo(-0.8);
  });

  it("turns the shorter way round", () => {
    const script = scene([{ t: 0, actor: "a", do: "face", angle: -170 }], {
      entities: [character("a", 0, { facing: 170 })],
    });
    expect(compile(script).actors[0]!.turns[0]!.by).toBeCloseTo((20 * Math.PI) / 180);
  });

  it("starts out facing a target", () => {
    const script = scene([], { entities: [character("a", -2, { facing: "mark" })] });
    expect(actor(compile(script), "a", 0).yaw).toBeCloseTo(Math.PI / 2);
  });

  it("carries positions from one shot to the next", () => {
    const script = scene([], {
      shots: [
        {
          id: "one",
          duration: 5,
          actions: [{ actor: "a", do: "walk_to", target: "mark" }],
        },
        { id: "two", duration: 2 },
      ],
    });
    const timeline = compile(script);
    expect(timeline.duration).toBe(7);
    expect(sampleTimeline(timeline, 4.99).shot).toBe("one");
    expect(sampleTimeline(timeline, 5)).toMatchObject({ shot: "two" });
    expect(actor(timeline, "a", 6).x).toBeCloseTo(0);
  });

  it("stops a walk that is cut off", () => {
    const script = scene([{ actor: "a", do: "walk_to", target: "b", speed: "slow" }], {
      shots: [
        { id: "one", duration: 2, actions: [{ actor: "a", do: "walk_to", target: "mark" }] },
        { id: "two", duration: 2 },
      ],
    });
    const { timeline } = compileScript(script);
    expect(actor(timeline!, "a", 2).x).toBeLessThan(0);
    expect(actor(timeline!, "a", 3.5).x).toBe(actor(timeline!, "a", 2).x);
  });

  it("never teleports, and always blends to a full pose", () => {
    const folder = new URL("../../../examples/scripts/", import.meta.url);
    for (const file of readdirSync(folder)) {
      const { timeline } = compileText(readFileSync(new URL(file, folder), "utf8"));
      const { duration } = timeline!;
      let previous = sampleTimeline(timeline!, 0);
      for (let t = 1 / 30; t < duration; t += 1 / 30) {
        const current = sampleTimeline(timeline!, t);
        current.actors.forEach((state, i) => {
          const before = previous.actors[i]!;
          expect(Math.hypot(state.x - before.x, state.z - before.z)).toBeLessThan(0.07);
          expect(state.clips.reduce((sum, clip) => sum + clip.weight, 0)).toBeCloseTo(1);
        });
        previous = current;
      }
    }
  });
});

describe("checks", () => {
  it("catches unknown names", () => {
    const script = scene(
      [
        { actor: "c", do: "play", clip: "wave" },
        { actor: "a", do: "play", clip: "wavee" },
        { actor: "a", do: "walk_to", target: "marc" },
      ],
      { entities: [character("a", 0)] },
    );
    const [actorError, clipError, targetError] = messages(script);
    expect(actorError).toMatch(/action 1, actor: There is no character called "c"/);
    expect(clipError).toMatch(/action 2, clip: Unknown clip "wavee"\. Did you mean "wave"/);
    expect(targetError).toMatch(/action 3, target: .*"marc"\. Did you mean "mark"/);
  });

  it.each(["constructor", "toString", "__proto__"])("does not treat %s as a clip", (clip) => {
    expect(messages(scene([{ actor: "a", do: "play", clip }]))[0]).toMatch(/Unknown clip/);
  });

  it("catches duplicate ids, even between spots and characters", () => {
    const script = scene([], { entities: [character("mark", 0), character("a", 1)] });
    expect(messages(script)).toEqual(['error: entity mark, id: The id "mark" is already in use']);
  });

  it("catches characters that target themselves", () => {
    expect(messages(scene([{ actor: "a", do: "face", target: "a" }]))[0]).toMatch(/own target/);
  });

  it("rejects speeds the walk clip can't match", () => {
    const run = { actor: "a", do: "walk_to", target: "mark", speed: "run" };
    expect(messages(scene([run]))[0]).toMatch(/^error: .*speed: Walking works from 0.3 to 2/);
  });

  it("rejects features that aren't ready, rather than leaving them out", () => {
    const entities = [
      character("a", 0, { body: "kid" }),
      { id: "tree", archetype: "tree_oak", place: { type: "near", target: "a" } },
    ];
    const script = {
      ...scene([{ actor: "a", do: "say", text: "Hi" }], { entities }),
      meta: { title: "Test", pack: "voxel" },
      world: { environment: "village", sky: "sunset" },
    };
    const found = messages(script);
    for (const place of ["pack", "environment", "sky", "body", "archetype", "do"]) {
      expect(found.some((m) => m.startsWith("error") && m.includes(`${place}: `))).toBe(true);
    }
  });

  it("only warns about cameras, transitions and faces", () => {
    const script = scene([], {
      shots: [
        {
          id: "s1",
          duration: 2,
          transition: "fade",
          camera: { type: "close_up", subject: "a", move: "shake" },
          actions: [{ actor: "a", do: "emote", face: "happy" }],
        },
      ],
    });
    const { timeline, issues } = compileScript(script);
    expect(timeline).toBeDefined();
    expect(issues.map((issue) => issue.severity)).toEqual(Array(4).fill("warning"));
  });

  it("warns about collisions and leaving the stage", () => {
    const script = scene([], {
      entities: [character("a", 0), character("b", 0.1), character("c", 9)],
    });
    expect(messages(script)).toEqual([
      expect.stringMatching(/^warning: entity b: b bumps into a/),
      expect.stringMatching(/^warning: entity c: c is off the stage/),
    ]);
  });

  it("explains invalid JSON", () => {
    expect(compileText("{ nope").issues[0]!.message).toMatch(/isn't valid JSON/);
  });
});

describe("camera", () => {
  const cameraAt = (t: number, move: string, resolution = [1920, 1080]) => {
    const script = scene([], {
      meta: { title: "Test", resolution },
      shots: [{ id: "s1", duration: 5, camera: { type: "wide", subject: "b", move } }],
    });
    return sampleTimeline(compile(script), t).camera;
  };

  it("stays still by default, and pushes in on its subject when asked", () => {
    expect(cameraAt(4.9, "none")).toEqual(cameraAt(0, "none"));
    const end = cameraAt(4.9, "slow_push_in");
    expect(end.position[2]).toBeLessThan(cameraAt(0, "slow_push_in").position[2]);
    expect(end.target[0]).toBeCloseTo(2);
  });

  it("backs up to fit everyone into a vertical video", () => {
    const z = (resolution: number[]) => cameraAt(0, "none", resolution).position[2];
    expect(z([1080, 1920])).toBeGreaterThan(z([1920, 1080]));
  });
});
