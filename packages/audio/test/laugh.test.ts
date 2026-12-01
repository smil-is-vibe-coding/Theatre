import { HUMANOID_CLIPS, LAUGHERS } from "@theatre/assets";
import { compileScript, laughterOf, sampleTimeline, type Timeline } from "@theatre/director";
import { describe, expect, it } from "vitest";
import { mixTimeline, playLaugh } from "../src/index";
import { SAMPLE_RATE } from "../src/synth";
import { LAUGHERS as SOURCES } from "../../../tools/laughs/sources";

interface Who {
  body?: object;
  voice?: string;
}

function compile(who: Who, actions: object[], extra: object = {}): Timeline {
  const { timeline, issues } = compileScript({
    version: 1,
    meta: { title: "Test" },
    entities: [{ id: "a", archetype: "character", place: { type: "center" }, ...who }],
    shots: [{ id: "s1", actions: actions.map((action) => ({ actor: "a", ...action })) }],
    ...extra,
  });
  expect(issues).toEqual([]);
  return timeline!;
}

const LAUGH = { do: "play", clip: "laugh" };
const energy = (samples: Float32Array) => samples.reduce((sum, v) => sum + v * v, 0);
const personOf = (who: Who) => {
  const { laugh } = compile(who, [LAUGH]).actors[0]!;
  return LAUGHERS.find(({ id }) => id === laugh!.person)!;
};

describe("whose laugh people have", () => {
  it.each(["small_kid", "kid", "teen", "adult"] as const)(
    "matches a %s's age and gender",
    (age) => {
      for (const gender of ["female", "male"] as const) {
        expect(personOf({ body: { age, gender } })).toMatchObject({ age, gender });
      }
    },
  );

  it("suits elderly people, deep voices and big men", () => {
    const man = { age: "elderly", gender: "male" };
    expect(personOf({ body: man })).toMatchObject(man);
    // No older woman has been recorded, so hers is a woman's, and only slightly lower.
    const { laugh } = compile({ body: { age: "elderly", gender: "female" } }, []).actors[0]!;
    expect(personOf({ body: { age: "elderly", gender: "female" } })).toMatchObject({
      age: "adult",
      gender: "female",
    });
    expect(laugh!.rate).toBeLessThan(0.98);

    expect(personOf({ voice: "male_deep" }).deep).toBe(true);
    expect(personOf({ voice: "male_upbeat", body: { build: "heavy" } }).deep).toBe(true);
    expect(personOf({ voice: "male_friendly" }).deep).toBeUndefined();
  });

  it("comes from their voice if they don't have a gender", () => {
    expect(personOf({ voice: "female_warm" }).gender).toBe("female");
    expect(personOf({ voice: "male_upbeat" }).gender).toBe("male");
  });

  it("is different for people in the same scene, and never changed by much", () => {
    const { timeline } = compileScript({
      version: 1,
      meta: { title: "Test" },
      entities: ["ana", "bea", "cat"].map((id, i) => ({
        id,
        archetype: "character",
        body: { gender: "female" },
        place: { type: "at", x: i * 1.5 - 1.5, z: 0 },
      })),
      shots: [{ id: "s1", duration: 1 }],
    });
    expect(new Set(timeline!.actors.map(({ laugh }) => laugh!.person)).size).toBe(3);

    for (const age of ["small_kid", "kid", "teen", "adult", "elderly"]) {
      for (const gender of ["female", "male"]) {
        for (const build of ["thin", "heavy"]) {
          for (const height of ["short", "tall"]) {
            const { laugh } = compile({ body: { age, gender, build, height } }, []).actors[0]!;
            expect(Math.abs(laugh!.rate - 1)).toBeLessThanOrEqual(0.0701);
          }
        }
      }
    }
  });
});

describe("the recordings", () => {
  const all = LAUGHERS.flatMap(({ laughs }) => laughs);

  it("are the ones in the list of sources", () => {
    expect(LAUGHERS.map(({ id, laughs }) => [id, ...laughs.map(({ clip }) => clip)])).toEqual(
      SOURCES.map(({ id, takes }) => [id, ...takes.map(({ clip }) => clip)]),
    );
  });

  it.each(all)("$id is clean, loud enough, and fits the animation", ({ id, duration, levels }) => {
    expect(duration).toBeGreaterThan(0.6);
    expect(duration / 0.93 + 0.18).toBeLessThanOrEqual(HUMANOID_CLIPS.laugh!.duration + 0.1);
    expect(levels.length).toBe(Math.ceil(duration * 50 - 1e-6));
    expect(Math.max(...levels)).toBe(1);

    const samples = playLaugh({ recording: id, start: 0, end: duration, rate: 1 });
    expect(samples.length).toBe(Math.round(duration * SAMPLE_RATE));
    expect(samples.every(Number.isFinite)).toBe(true);
    expect(Math.abs(samples[0]!)).toBeLessThan(0.01);
    expect(Math.abs(samples.at(-1)!)).toBeLessThan(0.01);
    const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.12);
    expect(peak).toBeLessThanOrEqual(0.56);
  });
});

describe("laughing out loud", () => {
  it("works without any recorded voices, and follows the speech volume", () => {
    const mix = (speech: number) => {
      const audio = { speech, effects: 0, ambience: 0 };
      return mixTimeline(compile({}, [LAUGH], { audio })).left;
    };
    const full = energy(mix(1));
    expect(full).toBeGreaterThan(50);
    expect(energy(mix(0.5))).toBeLessThan(full / 2);
    expect(energy(mix(0))).toBe(0);
    expect(mix(1)).toEqual(mix(1));
  });

  it("works while sitting, and changes each time", () => {
    const entities = [
      { id: "stool", archetype: "stool", place: { type: "center" } },
      { id: "a", archetype: "character", place: { type: "seated_on", target: "stool" } },
    ];
    const sitting = compile({}, [LAUGH], { entities }).actors[0]!;
    expect(sitting.gestures.some(({ clip }) => clip === "laugh")).toBe(true);
    expect(laughterOf(sitting)).toHaveLength(1);

    const girl = { body: { age: "kid", gender: "female" } };
    const plays = laughterOf(compile(girl, [{ ...LAUGH, times: 3 }]).actors[0]!);
    expect(new Set(plays.map(({ recording }) => recording)).size).toBe(3);
    plays.slice(1).forEach(({ start }, i) => expect(start).toBeGreaterThan(plays[i]!.end - 0.1));
  });

  it("stops if the laugh is cut off, and while they speak", () => {
    // The shot is too short for it, which is a warning.
    const { timeline: cut } = compileScript({
      version: 1,
      meta: { title: "Test" },
      entities: [{ id: "a", archetype: "character", place: { type: "center" } }],
      shots: [
        { id: "s1", duration: 1, actions: [{ actor: "a", ...LAUGH }] },
        { id: "s2", duration: 2 },
      ],
    });
    const [heard] = laughterOf(cut!.actors[0]!);
    expect(heard!.end).toBeLessThanOrEqual(1);

    const speaking = (t: number) => {
      const say = { do: "say", t, parallel: true, text: "Stop it!" };
      const { actors, speech } = compile({}, [LAUGH, say]);
      return { plays: laughterOf(actors[0]!), line: speech[0]! };
    };
    const { plays, line } = speaking(0.8);
    expect(plays[0]!.end).toBeLessThan(line.start);
    expect(speaking(0.1).plays).toEqual([]);
  });

  it("moves the mouth with the sound, and keeps the eyes squeezed", () => {
    const { actors, ...rest } = compile({ body: { gender: "female" } }, [
      LAUGH,
      { do: "wait", duration: 1 },
    ]);
    const timeline = { actors, ...rest };
    const face = (t: number) => sampleTimeline(timeline, t).actors[0]!.face;
    const [play] = laughterOf(actors[0]!);
    const { start, end, rate, recording } = play!;
    const { levels } = LAUGHERS.flatMap(({ laughs }) => laughs).find(({ id }) => id === recording)!;
    const at = (i: number) => start + i / 50 / rate + 1e-6;
    const loudest = levels.indexOf(1);
    expect(face(at(loudest)).speech).toBeGreaterThan(0.9);
    for (let i = 5; i < levels.length - 1; i++) {
      expect(face(at(i)).speech).toBeCloseTo(Math.sqrt(levels[i]!), 1);
      expect(face(at(i)).laugh).toBe(1);
    }
    expect(face(0)).toMatchObject({ speech: 0, laugh: 0 });
    expect(face(end + 0.3)).toMatchObject({ speech: 0, laugh: 0 });
  });
});
