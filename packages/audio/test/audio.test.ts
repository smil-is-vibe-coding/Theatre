import { compileScript, type Timeline } from "@theatre/director";
import { SFX } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { encodeWav, mixTimeline, soundEvents } from "../src/index";
import { synthesize, synthesizeAmbience } from "../src/synth";

function compile(actions: object[], extra: object = {}): Timeline {
  const { timeline, issues } = compileScript({
    version: 1,
    meta: { title: "Test" },
    spots: [{ id: "mark", relation: { type: "at", x: 2, z: 0 } }],
    entities: [{ id: "a", archetype: "character", place: { type: "at", x: -2, z: 0 } }],
    shots: [{ id: "s1", duration: 6, actions }],
    ...extra,
  });
  expect(issues).toEqual([]);
  return timeline!;
}

const energy = (samples: Float32Array) => samples.reduce((sum, v) => sum + v * v, 0);
const between = (samples: Float32Array, from: number, to: number) =>
  samples.subarray(Math.round(from * 48_000), Math.round(to * 48_000));

describe("soundEvents", () => {
  it("plays footsteps only while walking, and more often at higher speeds", () => {
    const steps = (speed: string) => {
      const timeline = compile([{ t: 0, actor: "a", do: "walk_to", target: "mark", speed }]);
      const { start, end } = timeline.actors[0]!.clips[0]!;
      const times = soundEvents(timeline)
        .filter((event) => event.volume > 0.5)
        .map((event) => event.time);
      for (const time of times) {
        expect(time).toBeGreaterThanOrEqual(start);
        expect(time).toBeLessThanOrEqual(end);
      }
      return times;
    };
    // Four meters is nearly four strides, with two steps in each.
    expect(steps("walk").length).toBeGreaterThanOrEqual(6);
    expect(steps("walk").length).toBeLessThanOrEqual(8);
    const pace = (times: number[]) => times[3]! - times[2]!;
    expect(pace(steps("brisk"))).toBeLessThan(pace(steps("slow")));
  });

  it("moves footsteps across the speakers with the character", () => {
    const events = soundEvents(compile([{ actor: "a", do: "walk_to", target: "mark" }]));
    expect(events[0]!.pan).toBeLessThan(-0.1);
    expect(events.at(-1)!.pan).toBeGreaterThan(0.1);
  });

  it("claps once per loop, leaving out the ones that are faded", () => {
    const timeline = compile([{ t: 1, actor: "a", do: "play", clip: "clap", times: 4 }]);
    const times = soundEvents(timeline).map((event) => event.time);
    expect(times).toHaveLength(3);
    times.forEach((time, i) => expect(time).toBeCloseTo(1.5 + i * 0.5));
  });

  it("lands after jumping", () => {
    const events = soundEvents(compile([{ t: 1, actor: "a", do: "play", clip: "jump" }]));
    expect(events.map((event) => event.sound)).toEqual(["jump", "land"]);
    expect(events[1]!.time).toBeCloseTo(1.9);
  });

  it("plays the script's own sounds at their times", () => {
    const events = soundEvents(compile([{ t: 2, do: "sfx", sound: "applause", volume: 0.5 }]));
    expect(events).toEqual([{ time: 2, sound: "applause", volume: 0.5, pan: 0 }]);
  });

  it("leaves out sounds from actions that get cut off", () => {
    const { timeline } = compileScript({
      version: 1,
      meta: { title: "Test" },
      entities: [{ id: "a", archetype: "character", place: { type: "center" } }],
      shots: [
        { id: "one", duration: 0.6, actions: [{ t: 0, actor: "a", do: "play", clip: "jump" }] },
        { id: "two", duration: 3 },
      ],
    });
    expect(soundEvents(timeline!).map((event) => event.sound)).not.toContain("land");
  });
});

describe("mixTimeline", () => {
  const jump = [{ t: 1, actor: "a", do: "play", clip: "jump" }];

  it("is identical every time, and exactly as long as the video", () => {
    const first = encodeWav(mixTimeline(compile(jump)));
    const second = encodeWav(mixTimeline(compile(jump)));
    expect(Buffer.compare(first, second)).toBe(0);
    expect(first.length).toBe(44 + 6 * 48_000 * 4);
  });

  it("is silent until something happens", () => {
    const { left } = mixTimeline(compile(jump));
    expect(energy(between(left, 0, 1.4))).toBe(0);
    expect(energy(between(left, 1.9, 2.1))).toBeGreaterThan(1);
  });

  it("follows the volume settings", () => {
    const outdoor = { world: { environment: "outdoor" } };
    const mix = (effects: number, ambience: number) =>
      energy(mixTimeline(compile(jump, { ...outdoor, audio: { effects, ambience } })).left);
    expect(mix(0, 0)).toBe(0);
    expect(mix(1, 0)).toBeGreaterThan(mix(0.5, 0));
    expect(mix(0, 1)).toBeGreaterThan(0);
  });

  it("stays within range when many loud sounds overlap", () => {
    const actions = Array.from({ length: 30 }, () => ({ t: 1, do: "sfx", sound: "thud" }));
    const { left } = mixTimeline(compile(actions));
    const peak = left.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.9);
    expect(peak).toBeLessThanOrEqual(1);
  });
});

describe("synthesis", () => {
  const sounds = ["footstep", "clap", "jump", "land", "swish", ...SFX] as const;

  it.each(sounds)("%s is clean: full volume, no bad values, and fades out", (sound) => {
    const samples = synthesize(sound, 1, "grass");
    expect(samples.every(Number.isFinite)).toBe(true);
    expect(Math.max(...samples.map(Math.abs).subarray(0, 100_000))).toBeLessThanOrEqual(1);
    expect(Math.abs(samples.at(-1)!)).toBeLessThan(0.02);
    expect(Math.abs(samples[0]!)).toBeLessThan(0.05);
  });

  it("gives each surface its own footstep", () => {
    const grounds = ["wood", "grass", "dirt", "sand", "snow", "stone", "road_asphalt"] as const;
    const energies = grounds.map((ground) => energy(synthesize("footstep", 1, ground)));
    expect(new Set(energies.map((e) => e.toFixed(3))).size).toBe(grounds.length);
  });

  it("loops the background without a jump", () => {
    for (const sky of ["day_clear", "day_cloudy", "sunset", "night"] as const) {
      const loop = synthesizeAmbience(sky, 4, 1);
      let largest = 0;
      for (let i = 1; i < loop.length; i++) {
        largest = Math.max(largest, Math.abs(loop[i]! - loop[i - 1]!));
      }
      expect(Math.abs(loop[0]! - loop.at(-1)!)).toBeLessThanOrEqual(largest);
    }
  });
});
