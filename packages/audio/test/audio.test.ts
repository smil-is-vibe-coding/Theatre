import { compileScript, missingSpeech, type Timeline } from "@theatre/director";
import { SFX } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { decodeSpeech, encodeWav, mixTimeline, soundEvents } from "../src/index";
import { synthesize, synthesizeAmbience, synthesizeFire } from "../src/synth";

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
    expect(peak).toBeGreaterThan(0.8);
    expect(peak).toBeLessThanOrEqual(0.9);
  });
});

describe("fire", () => {
  it("crackles for a campfire, but not for a candle", () => {
    const loudness = (archetype: string) => {
      const entities = [{ id: "x", archetype, place: { type: "center" } }];
      return energy(mixTimeline(compile([], { entities })).left);
    };
    expect(loudness("campfire")).toBeGreaterThan(1);
    expect(loudness("candle")).toBe(0);
  });

  it("is clean, has loud pops, and always sounds the same", () => {
    const fire = synthesizeFire(4, 1);
    expect(fire.every(Number.isFinite)).toBe(true);
    const average = Math.sqrt(energy(fire) / fire.length);
    expect(fire.reduce((max, v) => Math.max(max, Math.abs(v)), 0)).toBeGreaterThan(average * 5);
    expect(synthesizeFire(4, 1)).toEqual(fire);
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

describe("speech", () => {
  /** A WAV file with half a second of silence, some sound, and half a second more silence. */
  function recording(seconds: number, loudness: number, float = false): ArrayBuffer {
    const rate = 24_000;
    const bytes = float ? 4 : 2;
    const count = Math.round((seconds + 1) * rate);
    const view = new DataView(new ArrayBuffer(44 + count * bytes));
    const text = (at: number, value: string) =>
      [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, "RIFF");
    text(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, float ? 3 : 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint16(34, bytes * 8, true);
    text(36, "data");
    view.setUint32(40, count * bytes, true);
    for (let i = 0; i < count; i++) {
      const t = i / rate - 0.5;
      const on = t > 0 && t < seconds;
      const value = on ? Math.sin(t * 1400) * loudness : 0;
      if (float) view.setFloat32(44 + i * 4, value, true);
      else view.setInt16(44 + i * 2, value * 32767, true);
    }
    return view.buffer;
  }

  it("trims silence, and makes quiet and loud recordings match", () => {
    const quiet = decodeSpeech(recording(2, 0.05));
    const loud = decodeSpeech(recording(2, 0.9));
    expect(quiet.clip.duration).toBeGreaterThan(1.98);
    expect(quiet.clip.duration).toBeLessThan(2.25);
    expect(quiet.clip.levels.length).toBeCloseTo(quiet.clip.duration * 50, -1);
    expect(Math.max(...quiet.clip.levels)).toBe(1);
    expect(energy(quiet.samples) / energy(loud.samples)).toBeCloseTo(1, 1);
  });

  it("reads Kokoro's 32-bit files just like Gemini's 16-bit ones", () => {
    const small = decodeSpeech(recording(1, 0.5));
    const large = decodeSpeech(recording(1, 0.5, true));
    expect(large.clip).toEqual(small.clip);
    expect(energy(large.samples) / energy(small.samples)).toBeCloseTo(1, 2);
  });

  it("rejects files that it can't use", () => {
    expect(() => decodeSpeech(new ArrayBuffer(100))).toThrow(/isn't a WAV/);
    expect(() => decodeSpeech(recording(1, 0))).toThrow(/silent/);
  });

  it("adds recorded lines, and turns down other sounds under them", () => {
    const world = { world: { environment: "outdoor" } };
    const timeline = compile([{ t: 2, actor: "a", do: "say", text: "Hello there." }], world);
    const [line] = missingSpeech(timeline);
    const { samples } = decodeSpeech(recording(1, 0.5));
    const without = mixTimeline(timeline).left;
    const spoken = mixTimeline(timeline, new Map([[line!.key, samples]])).left;
    expect(energy(between(spoken, 2.1, 2.6))).toBeGreaterThan(
      energy(between(without, 2.1, 2.6)) * 4,
    );
    expect(energy(between(spoken, 0, 1.5))).toBeCloseTo(energy(between(without, 0, 1.5)), 5);

    const hushed = mixTimeline(timeline, new Map([[line!.key, new Float32Array(48_000)]])).left;
    expect(energy(between(hushed, 2.1, 2.5))).toBeLessThan(energy(between(without, 2.1, 2.5)) / 3);

    timeline.audio.speech = 0;
    const off = mixTimeline(timeline, new Map([[line!.key, samples]])).left;
    expect(energy(off)).toBeCloseTo(energy(without), 5);
  });
});
