import { solvePeople, type Vec3 } from "@theatre/rig";
import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { compileScript, propAt, sampleTimeline, seatAt, type Timeline } from "../src/index";
import { CLIPS } from "../../../tools/humanoid/clips";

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

function scene(entities: object[], actions: object[], extra: object = {}) {
  return {
    version: 1,
    meta: { title: "Test" },
    world: { environment: "outdoor" },
    entities,
    shots: [{ id: "s1", actions }],
    ...extra,
  };
}

const messages = (script: unknown) =>
  compileScript(script).issues.map((i) => `${i.severity}: ${formatIssue(script, i)}`);

function compile(script: unknown): Timeline {
  expect(messages(script)).toEqual([]);
  return compileScript(script).timeline!;
}

const act = (actor: string, kind: string, extra: object = {}) => ({ actor, do: kind, ...extra });
const state = (timeline: Timeline, id: string, t: number) =>
  sampleTimeline(timeline, t).actors.find((actor) => actor.id === id)!;

/** Solves everyone's whole body at a moment, using the main clip that each one is playing. */
function bodies(timeline: Timeline, t: number) {
  return solvePeople(
    sampleTimeline(timeline, t).actors.map(({ clips, ...actor }) => {
      const main = clips.reduce((a, b) => (b.weight > a.weight ? b : a));
      return { ...actor, time: t, pose: CLIPS[main.name]!.pose(main.time) };
    }),
  );
}

const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function palmGap(timeline: Timeline, t: number, a: [string, string], b: [string, string]) {
  const solved = bodies(timeline, t);
  const [p, q] = [a, b].map(([id, side]) =>
    solved.get(id)!.locate(`${side}Hand`, [side === "Left" ? 0.055 : -0.055, 0, 0]),
  );
  return distance(p!, q!);
}

describe("sitting", () => {
  const couple = [
    person("yuki", -3, 1.5),
    person("hana", 2, 0.5),
    prop("bench", "bench", -3, -0.9),
  ];

  it("plays the scene that couldn't be shown before: sitting together, holding hands", () => {
    const timeline = compile(
      scene(couple, [
        act("yuki", "sit_on", { t: 0, target: "bench" }),
        act("hana", "sit_on", { t: 0, target: "bench" }),
        act("hana", "look_at", { target: "yuki" }),
        act("hana", "hold_hands", { target: "yuki" }),
        act("hana", "emote", { face: "loving" }),
      ]),
    );
    const end = timeline.duration - 0.05;
    const [yuki, hana] = ["yuki", "hana"].map((id) => state(timeline, id, end));
    for (const sitter of [yuki!, hana!]) {
      expect(sitter.clips[0]!.name).toBe("sit_idle");
      expect(sitter.yaw).toBeCloseTo(0);
    }
    expect(hana!.face.to).toBe("loving");

    // They're on the seat, next to each other, and really are holding hands.
    const solved = bodies(timeline, end);
    for (const id of ["yuki", "hana"]) {
      const hips = solved.get(id)!.locate("Hips");
      expect(hips[2]).toBeCloseTo(-0.875, 1);
      expect(hips[1]).toBeLessThan(0.65);
      expect(Math.abs(hips[0] + 3)).toBeLessThan(0.5);
    }
    expect(Math.abs(yuki!.x - hana!.x)).toBeCloseTo(0.72, 1);
    const [left, right] = yuki!.x > hana!.x ? ["hana", "yuki"] : ["yuki", "hana"];
    expect(palmGap(timeline, end, [left!, "Left"], [right!, "Right"])).toBeLessThan(0.1);
  });

  it("keeps the feet on the floor, at every height of seat", () => {
    for (const archetype of ["chair", "stool", "sofa", "log", "bed"]) {
      const timeline = compile(
        scene(
          [person("a", 0, 2), prop("seat", archetype, 0, -1)],
          [act("a", "sit_on", { target: "seat" })],
        ),
      );
      const solved = bodies(timeline, timeline.duration - 0.05).get("a")!;
      expect(solved.locate("LeftFoot")[1]).toBeCloseTo(0.07, 1);
      const { height } = seatAt(timeline.actors[0]!, timeline.duration - 0.1)!;
      expect(solved.locate("Hips")[1]).toBeCloseTo(height + 0.13, 1);
    }
  });

  it("turns the seat's way, whichever way the seat faces", () => {
    for (const facing of [90, 180, -45]) {
      const timeline = compile(
        scene(
          [person("a", 0, 3), prop("seat", "chair", 0, -1, { facing })],
          [act("a", "sit_on", { target: "seat" })],
        ),
      );
      const { yaw } = state(timeline, "a", timeline.duration);
      expect(Math.cos(yaw - (facing * Math.PI) / 180)).toBeCloseTo(1);
    }
  });

  it("stands up before walking away, and can gesture while sitting", () => {
    const timeline = compile(
      scene(couple, [
        act("yuki", "sit_on", { target: "bench" }),
        act("yuki", "play", { clip: "wave" }),
        act("yuki", "face", { target: "hana" }),
        act("yuki", "walk_to", { target: "hana" }),
      ]),
    );
    const track = timeline.actors[0]!;
    expect(track.gestures.map((clip) => clip.clip)).toEqual(["wave"]);
    expect(track.clips.map((clip) => clip.clip)).toEqual(["walk", "sit_down", "stand_up", "walk"]);
    expect(seatAt(track, timeline.duration)).toBeUndefined();
  });

  it("explains what's wrong", () => {
    const sit = (target: string, extra: object = {}) =>
      messages(scene(couple, [act("yuki", "sit_on", { target, ...extra })]))[0];
    expect(sit("hana")).toMatch(/needs an object/);
    expect(sit("bench", { seat: 5 })).toMatch(/only has 2 seats/);
    const tree = [...couple, prop("tree", "tree_oak", 4, -4)];
    expect(messages(scene(tree, [act("yuki", "sit_on", { target: "tree" })]))[0]).toMatch(
      /"tree" has no seats. You can sit on: bench/,
    );
    const jump = [
      act("yuki", "sit_on", { target: "bench" }),
      act("yuki", "play", { clip: "jump" }),
    ];
    expect(messages(scene(couple, jump))[0]).toMatch(/can't "jump" while sitting/);
    const three = [...couple, person("extra", 0, 2)];
    const full = three
      .slice(0, 2)
      .concat(three[3]!)
      .map((p) => act((p as { id: string }).id, "sit_on", { target: "bench" }));
    expect(messages(scene(three, full))[0]).toMatch(/Every seat on "bench" is taken/);
  });
});

describe("contact", () => {
  const pair = [person("a", -2), person("b", 2)];

  it.each(["hold_hands", "handshake", "high_five"])(
    "%s: they meet, and their hands touch",
    (kind) => {
      const timeline = compile(scene(pair, [act("a", kind, { target: "b" })]));
      const closest = (hand: string, other: string) => {
        let best = Infinity;
        for (let t = 0; t < timeline.duration; t += 1 / 30) {
          best = Math.min(best, palmGap(timeline, t, ["a", hand], ["b", other]));
        }
        return best;
      };
      const gap = kind === "hold_hands" ? closest("Left", "Right") : closest("Right", "Right");
      expect(gap).toBeLessThan(0.1);
      const [a, b] = ["a", "b"].map((id) => state(timeline, id, timeline.duration));
      expect(Math.cos(a!.yaw - b!.yaw)).toBeCloseTo(-1, 1);
    },
  );

  it("hugs closely without overlapping, then lets go", () => {
    const timeline = compile(scene(pair, [act("a", "hug", { target: "b" })]));
    const key = timeline.actors[0]!.parts.left_arm![0]!;
    const during = key.start + key.duration + 0.5;
    const [a, b] = ["a", "b"].map((id) => state(timeline, id, during));
    expect(Math.hypot(a!.x - b!.x, a!.z - b!.z)).toBeCloseTo(0.42, 1);
    const solved = bodies(timeline, during);
    const hand = solved.get("a")!.locate("LeftHand");
    expect(distance(hand, solved.get("b")!.locate("Spine2"))).toBeLessThan(0.3);
    expect(state(timeline, "a", timeline.duration).parts).toEqual({});
  });

  it("hugs with one arm while holding something in the other", () => {
    const flowers = { id: "f", archetype: "flowers", place: { type: "held_by", target: "a" } };
    const hug = act("b", "hug", { target: "a" });
    const { actors, props } = compile(scene([...pair, flowers], [hug]));
    expect(actors[0]!.parts.left_arm!.length).toBeGreaterThan(0);
    expect(actors[0]!.parts.right_arm).toHaveLength(1);
    expect(props[0]!.history).toHaveLength(2);
  });

  it("goes back to holding hands after a hug", () => {
    const bench = prop("bench", "bench", 0, -1);
    const timeline = compile(
      scene(
        [...pair, bench],
        [
          act("a", "sit_on", { t: 0, target: "bench" }),
          act("b", "sit_on", { t: 0, target: "bench" }),
          act("a", "hold_hands", { target: "b" }),
          act("a", "hug", { target: "b" }),
        ],
      ),
    );
    const end = timeline.duration - 0.05;
    const [left, right] =
      state(timeline, "a", end).x < state(timeline, "b", end).x ? ["a", "b"] : ["b", "a"];
    expect(palmGap(timeline, end, [left!, "Left"], [right!, "Right"])).toBeLessThan(0.1);
  });

  it("makes a clap when a high five lands", () => {
    const timeline = compile(scene(pair, [act("a", "high_five", { target: "b" })]));
    expect(timeline.sfx.map((sfx) => sfx.sound)).toEqual(["clap"]);
    const gap = palmGap(timeline, timeline.sfx[0]!.time, ["a", "Right"], ["b", "Right"]);
    expect(gap).toBeLessThan(0.1);
  });

  it("holds hands while walking together, and lets go when they part", () => {
    const beside = [person("a", -3), person("b", -3, 0.7)];
    const spots = [
      { id: "end_a", relation: at(2) },
      { id: "end_b", relation: at(2, 0.7) },
      { id: "far", relation: at(6, 3) },
    ];
    const timeline = compile(
      scene(
        beside.map((p) => ({ ...p, facing: 90 })),
        [
          act("a", "hold_hands", { t: 0, target: "b" }),
          act("a", "walk_to", { t: 1, target: "end_a" }),
          act("b", "walk_to", { t: 1, target: "end_b" }),
          act("b", "walk_to", { target: "far" }),
        ],
        { spots },
      ),
    );
    expect(palmGap(timeline, 3, ["a", "Right"], ["b", "Left"])).toBeLessThan(0.1);
    expect(palmGap(timeline, timeline.duration, ["a", "Right"], ["b", "Left"])).toBeGreaterThan(2);
  });

  it("waits for people who are busy, and catches ones out of reach", () => {
    const moving = scene(
      pair,
      [act("b", "walk_to", { t: 0, target: "far" }), act("a", "hug", { t: 0.5, target: "b" })],
      { spots: [{ id: "far", relation: at(6) }] },
    );
    const waited = compile(moving);
    const arrived = waited.actors[1]!.moves[0]!.end;
    expect(waited.actors[0]!.parts.left_arm![0]!.start).toBeGreaterThan(arrived);

    const apart = [...pair, prop("c1", "chair", -2, -1), prop("c2", "chair", 2, -1)];
    const seats = [
      act("a", "sit_on", { t: 0, target: "c1" }),
      act("b", "sit_on", { t: 0, target: "c2" }),
      act("a", "hold_hands", { target: "b" }),
    ];
    expect(messages(scene(apart, seats))[0]).toMatch(/aren't close enough/);

    const both = [
      act("a", "hold_hands", { t: 0, target: "b" }),
      act("b", "pose", { t: 4, right_arm: { out: 90 } }),
    ];
    expect(messages(scene([person("a", 0), person("b", 0.7)], both))).toEqual([]);
  });
});

describe("objects", () => {
  const kit = [person("a", -2), person("b", 2), prop("gift", "gift_box", 0, 0.5)];

  it("picks up, carries, gives and puts down", () => {
    const entities = [...kit, prop("table", "table", 3, -1.5)];
    const timeline = compile(
      scene(entities, [
        act("a", "pick_up", { target: "gift" }),
        act("a", "give", { item: "gift", to: "b" }),
        act("b", "place_on", { t: 12, target: "table" }),
      ]),
    );
    const gift = timeline.props.find((p) => p.id === "gift")!;
    expect(gift.history.map((h) => ("actor" in h ? h.actor : "down"))).toEqual([
      "down",
      "a",
      "b",
      "down",
    ]);
    const final = propAt(gift, timeline.duration);
    expect(final).toMatchObject({ held: false });
    if (!final.held) {
      expect(final.y).toBeCloseTo(0.75);
      expect(Math.abs(final.x - 3)).toBeLessThan(0.7);
    }
  });

  it("reaches the object before holding it", () => {
    const timeline = compile(scene(kit, [act("a", "pick_up", { target: "gift" })]));
    const gift = timeline.props.find((p) => p.id === "gift")!;
    const solved = bodies(timeline, gift.history[1]!.start).get("a")!;
    const middle: Vec3 = [0, 0.15, 0.5];
    for (const side of ["LeftHand", "RightHand"]) {
      expect(distance(solved.locate(side), middle)).toBeLessThan(0.42);
    }
  });

  it("can start out in someone's hands, and be given away", () => {
    const bouquet = {
      id: "bouquet",
      archetype: "flowers",
      place: { type: "held_by", target: "a" },
    };
    const give = act("a", "give", { item: "bouquet", to: "b" });
    const timeline = compile(scene([person("a", -1), person("b", 1), bouquet], [give]));
    const flowers = timeline.props[0]!;
    expect(propAt(flowers, 0)).toMatchObject({ held: true, actor: "a" });
    expect(propAt(flowers, timeline.duration)).toMatchObject({ held: true, actor: "b" });
    expect(state(timeline, "a", 0).parts.right_arm!.u).toBe(1);

    const sofa = { ...bouquet, archetype: "sofa" };
    expect(messages(scene([person("a", 0), sofa], []))[0]).toMatch(/too big to hold/);
    const two = [bouquet, { ...bouquet, id: "cup", archetype: "cup" }];
    expect(messages(scene([person("a", 0), ...two], []))[0]).toMatch(/already holding "bouquet"/);
  });

  it("explains what can't be done", () => {
    const first = (actions: object[], extra: object[] = []) =>
      messages(scene([...kit, ...extra], actions))[0];
    expect(first([act("a", "drop")])).toMatch(/isn't holding anything/);
    expect(first([act("a", "give", { item: "gift", to: "b" })])).toMatch(/Pick it up first/);
    const sofa = prop("sofa", "sofa", 0, -3);
    expect(first([act("a", "pick_up", { target: "sofa" })], [sofa])).toMatch(/too big/);
    const twice = ["a", "b"].map((id, i) => act(id, "pick_up", { t: i * 6, target: "gift" }));
    expect(first(twice)).toMatch(/Someone else is holding/);
    const busy = [
      act("a", "pick_up", { target: "gift" }),
      act("a", "pose", { left_arm: { out: 90 } }),
    ];
    expect(first(busy)).toMatch(/using that hand to hold "gift"/);
  });
});

describe("body control", () => {
  const solo = [person("a", 0)];

  it("adds small movements on top of walking", () => {
    const timeline = compile(
      scene(
        solo,
        [
          act("a", "walk_to", { target: "far" }),
          act("a", "play", { parallel: true, clip: "wave" }),
          act("a", "pose", { parallel: true, head: { tilt: 15 } }),
        ],
        { spots: [{ id: "far", relation: at(5) }] },
      ),
    );
    const walking = state(timeline, "a", 1.5);
    expect(walking.clips.some((clip) => clip.name === "walk")).toBe(true);
    expect(walking.gestures[0]!.name).toBe("wave");
    expect(walking.parts.head!.to).toEqual({ tilt: 15 });
  });

  it("only changes the angles it's given, until told to relax", () => {
    const timeline = compile(
      scene(solo, [
        act("a", "pose", { duration: 0.5, right_arm: { forward: 60, bend: 30 } }),
        act("a", "pose", { duration: 0.5, right_arm: { bend: 110 } }),
        act("a", "relax", { duration: 0.5 }),
      ]),
    );
    expect(state(timeline, "a", 0.95).parts.right_arm!.to).toEqual({ forward: 60, bend: 110 });
    expect(state(timeline, "a", 2).parts).toEqual({});
  });

  it("checks angles, and needs at least one part", () => {
    const pose = (extra: object) => messages(scene(solo, [act("a", "pose", extra)]))[0];
    expect(pose({ right_arm: { bend: 400 } })).toMatch(/right_arm, bend: Too big/);
    expect(pose({})).toMatch(/at least one part/);
    expect(pose({ elbow: { bend: 4 } })).toMatch(/elbow/);
  });

  it("can change expression or look around in the middle of anything", () => {
    const timeline = compile(
      scene(solo, [
        act("a", "play", { t: 0, clip: "dance" }),
        act("a", "emote", { t: 1, face: "happy" }),
        act("a", "look_at", { t: 2, target: "audience" }),
        act("a", "play", { clip: "bow" }),
      ]),
    );
    expect(timeline.actors[0]!.faces).toEqual([{ start: 1, face: "happy" }]);
    expect(timeline.actors[0]!.clips[1]!.start).toBeCloseTo(4);
  });

  it("changes faces, blinks, and looks at the audience", () => {
    const timeline = compile(
      scene(solo, [
        act("a", "emote", { face: "sad" }),
        act("a", "look_at", { target: "audience" }),
        act("a", "wait", { duration: 10 }),
      ]),
    );
    expect(state(timeline, "a", 1).face).toMatchObject({ to: "sad", u: 1 });
    const blinks = Array.from({ length: 300 }, (_, i) => state(timeline, "a", i / 30).face.blink);
    expect(Math.max(...blinks)).toBeGreaterThan(0.5);
    expect(blinks.filter((blink) => blink > 0.1).length).toBeLessThan(40);
  });
});

describe("following", () => {
  it("stays a little way behind, and stops when they do", () => {
    const actions = [
      act("b", "walk_to", { t: 0.5, target: "corner" }),
      act("b", "walk_to", { target: "far" }),
      act("a", "follow", { t: 0, target: "b", distance: 1 }),
    ];
    const timeline = compile(
      scene([person("a", -4), person("b", -2.5)], [], {
        spots: [
          { id: "corner", relation: at(2, 0) },
          { id: "far", relation: at(2, 3) },
        ],
        shots: [{ id: "s1", duration: 10, actions }],
      }),
    );
    let previous = state(timeline, "a", 0);
    for (let t = 1 / 30; t < 10; t += 1 / 30) {
      const a = state(timeline, "a", t);
      const b = state(timeline, "b", t);
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.6);
      expect(Math.hypot(a.x - previous.x, a.z - previous.z)).toBeLessThan(0.12);
      previous = a;
    }
    const last = state(timeline, "b", 10);
    expect(Math.hypot(previous.x - last.x, previous.z - last.z)).toBeCloseTo(1, 0);
    expect(previous.clips[0]!.name).toBe("idle");
  });
});

describe("waiting", () => {
  it("waits for something that someone else started, instead of failing", () => {
    const entities = [person("a", -0.6), person("b", 0.6)];
    const timeline = compile(
      scene(entities, [
        act("a", "hug", { target: "b", duration: 3 }),
        // Without a wait, this would start in the middle of the hug.
        act("b", "emote", { t: 0.5, face: "happy" }),
        act("b", "play", { clip: "wave" }),
      ]),
    );
    const wave = timeline.actors[1]!.clips.find(({ clip }) => clip === "wave");
    const gesture = timeline.actors[1]!.gestures.find(({ clip }) => clip === "wave");
    expect((wave ?? gesture)!.start).toBeGreaterThan(3);
  });
});

describe("facing the audience", () => {
  const entities = (extra: object[] = []) => [
    prop("table", "table", 0, -1),
    person("a", -0.3, 1),
    { id: "apple", archetype: "food_item", place: { type: "on_top_of", target: "table" } },
    ...extra,
  ];
  const fetch = [act("a", "pick_up", { target: "apple" }), act("a", "eat")];

  it("stands where they can reach things, and where their face can be seen", () => {
    const timeline = compile(scene(entities(), fetch));
    const { x, z, yaw } = state(timeline, "a", timeline.duration);
    // The middle of this table is out of reach from its ends, so beside it isn't close enough.
    expect(Math.hypot(x, z + 1)).toBeLessThan(0.75);
    expect(Math.cos(yaw)).toBeGreaterThan(-0.3);
  });

  it("turns to face things after getting up from a seat", () => {
    const people = [
      prop("stool", "stool", -0.7, 0, { facing: 45 }),
      { id: "a", archetype: "character", place: { type: "seated_on", target: "stool" } },
    ];
    const all = [...entities().filter((e) => "id" in e && e.id !== "a"), ...people];
    const timeline = compile(scene(all, fetch));
    const { x, z, yaw } = state(timeline, "a", timeline.duration);
    const apple = timeline.props.find(({ id }) => id === "apple")!.history[0] as {
      x: number;
      z: number;
    };
    const ahead = Math.atan2(apple.x - x, apple.z - z);
    expect(Math.cos(yaw - ahead)).toBeGreaterThan(0.98);
  });

  it("goes straight there if both sides are taken", () => {
    const others = [person("b", -1, -1), person("c", 1, -1)];
    const timeline = compile(scene(entities(others), fetch));
    expect(Math.abs(state(timeline, "a", timeline.duration).x)).toBeLessThan(0.6);
  });
});
