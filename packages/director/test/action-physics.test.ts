import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import {
  compileScript,
  fallAmount,
  propAt,
  restsAt,
  sampleTimeline,
  seatAt,
  type Timeline,
} from "../src/index";
import { headAt } from "../src/camera";

const at = (x: number, z = 0) => ({ type: "at", x, z });
const person = (id: string, x: number, z = 0, extra: object = {}) => ({
  id,
  archetype: "character",
  place: at(x, z),
  ...extra,
});
const prop = (id: string, archetype: string, place: object, extra: object = {}) => ({
  id,
  archetype,
  place,
  ...extra,
});
const heldBy = (target: string) => ({ type: "held_by", target });
const act = (actor: string, kind: string, extra: object = {}) => ({ actor, do: kind, ...extra });

function run(entities: object[], shots: object[] | object[][], extra: object = {}) {
  const list = Array.isArray(shots[0]) ? (shots as object[][]) : [shots];
  const script = {
    version: 1,
    meta: { title: "Test" },
    world: { environment: "outdoor" },
    entities,
    shots: list.map((actions, i) => ({ id: `s${i + 1}`, actions })),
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
const find = (timeline: Timeline, id: string) => timeline.props.find((p) => p.id === id)!;
const track = (timeline: Timeline, id: string) => timeline.actors.find((a) => a.id === id)!;
function placeOf(timeline: Timeline, id: string, t: number) {
  const state = propAt(find(timeline, id), t);
  if (state.held) throw new Error(`${id} is being held`);
  return state;
}

describe("the scene from the plan", () => {
  it.each([{ environment: "outdoor" }, { environment: "indoor", room: "living_room" }])(
    "picks up a ball, throws it at a wall, and it bounces off, while someone sits down: %o",
    (world) => {
      const indoors = world.environment === "indoor";
      const entities = [
        person("kid", 0, 0.6),
        person("friend", 2.4, 1.6),
        prop("ball", "ball", at(0.2, 1.6)),
        prop("bench", "bench", at(3, 0)),
        ...(indoors ? [] : [prop("wall", "fence", at(0, -2.4))]),
      ];
      const extra = { world, spots: [{ id: "back", relation: at(0, -2.4) }] };
      const actions = [
        act("kid", "pick_up", { target: "ball" }),
        act("kid", "throw", { item: "ball", at: indoors ? "back" : "wall" }),
        act("friend", "sit_on", { target: "bench" }),
      ];
      const timeline = compile(entities, actions, extra);
      const ball = find(timeline, "ball");
      const flight = ball.history.find((entry) => "motion" in entry) as { start: number };
      const end = restsAt(ball, timeline.duration + 10);
      const z: number[] = [];
      for (let t = flight.start; t <= end; t += 1 / 60) z.push(placeOf(timeline, "ball", t).z);
      const farthest = Math.min(...z);
      expect(farthest).toBeLessThan(indoors ? -2.3 : -1.9);
      expect(farthest).toBeGreaterThan(indoors ? -4 : -2.45);
      expect(z.at(-1)!).toBeGreaterThan(farthest + 0.2);
      expect(timeline.sfx.some(({ sound }) => sound === "bounce")).toBe(true);
      expect(seatAt(track(timeline, "friend"), timeline.duration - 0.1)).toBeDefined();
      expect(JSON.stringify(compile(entities, actions, extra))).toBe(JSON.stringify(timeline));
    },
  );
});

describe("throwing", () => {
  const pair = (item = "ball", extra: object[] = []) => [
    person("a", -1.6),
    person("b", 1.6),
    prop("item", item, heldBy("a")),
    ...extra,
  ];
  const throwIt = (extra: object = {}) => act("a", "throw", { item: "item", at: "b", ...extra });

  it.each(["ball", "mug", "book", "box_small", "laptop"])("lands a %s in their hands", (item) => {
    const timeline = compile(pair(item), [throwIt(), act("b", "play", { clip: "cheer" })]);
    const plan = find(timeline, "item");
    const [flight, hold] = plan.history.slice(-2) as { start: number }[] as [
      { start: number },
      { start: number },
    ];
    expect(propAt(plan, timeline.duration)).toMatchObject({ held: true, actor: "b" });

    // It never jumps, and it ends where their hands are, the right way up.
    let before = placeOf(timeline, "item", flight.start);
    expect(Math.hypot(before.x + 1.6, before.z)).toBeLessThan(0.7);
    for (let t = flight.start; t < hold.start - 1e-6; t += 1 / 60) {
      const now = placeOf(timeline, "item", t);
      const moved = Math.hypot(now.x - before.x, now.y - before.y, now.z - before.z);
      expect(moved).toBeLessThan(0.25);
      before = now;
    }
    expect(Math.abs(before.x - 1.14)).toBeLessThan(0.25);
    expect(before.y + plan.gripHeight).toBeCloseTo(1.22, 0);
    expect(Math.abs(before.rotation![0]) + Math.abs(before.rotation![2])).toBeLessThan(0.25);
    // They wait until they've caught it.
    const cheer = [...track(timeline, "b").clips, ...track(timeline, "b").gestures].find(
      ({ clip }) => clip === "cheer",
    )!;
    expect(cheer.start).toBeGreaterThan(hold.start);
  });

  it("can be passed back and forth", () => {
    const timeline = compile(pair(), [
      throwIt(),
      act("b", "throw", { item: "item", at: "a" }),
      throwIt(),
    ]);
    const holders = find(timeline, "item").history.flatMap((e) => ("actor" in e ? [e.actor] : []));
    expect(holders.slice(-3)).toEqual(["b", "a", "b"]);
  });

  it("can bounce off someone, who flinches", () => {
    const timeline = compile(pair(), [throwIt({ on_hit: "bounce" })]);
    const b = track(timeline, "b");
    expect(b.faces.map(({ face }) => face)).toEqual(["surprised", "neutral"]);
    expect(b.parts.torso!.length).toBeGreaterThan(0);
    const end = placeOf(timeline, "item", 20);
    expect(end.x).toBeLessThan(1.6);
    expect(end.y).toBeLessThan(0.1);
  });

  it("can knock someone over, who then gets up, while the thrower carries on", () => {
    const timeline = compile(pair(), [
      throwIt({ on_hit: "knock_down" }),
      act("a", "play", { clip: "laugh" }),
      act("b", "play", { clip: "shake_head" }),
    ]);
    const b = track(timeline, "b");
    const { start, end } = b.falls[0]!;
    // They turned toward the thrower, so they fall away from the ball.
    expect(Math.sin(sampleTimeline(timeline, start).actors[1]!.yaw)).toBeCloseTo(-1, 1);
    expect(headAt(b, start + 1.5)[0]).toBeGreaterThan(2.5);
    expect(fallAmount(b, start + 1.5)).toBe(1);
    expect(fallAmount(b, end)).toBe(0);
    expect(headAt(b, start + 1.5)[1]).toBeLessThan(0.4);
    expect(sampleTimeline(timeline, start + 2).actors[1]!.clips).toContainEqual(
      expect.objectContaining({ name: "lie" }),
    );
    expect(timeline.duration).toBeGreaterThan(end);
    const laugh = [...track(timeline, "a").clips, ...track(timeline, "a").gestures].find(
      ({ clip }) => clip === "laugh",
    )!;
    expect(laugh.start).toBeLessThan(end);
    const shake = [...b.clips, ...b.gestures].find(({ clip }) => clip === "shake_head")!;
    expect(shake.start).toBeGreaterThanOrEqual(end - 1e-6);
  });

  it("can be picked up again once it stops, even in the next shot", () => {
    const timeline = compile(
      [person("a", -1), prop("item", "ball", heldBy("a")), prop("tree", "crate", at(2, 0))],
      [
        [act("a", "throw", { item: "item", at: "tree" })],
        [act("a", "pick_up", { target: "item" })],
      ],
    );
    const { history } = find(timeline, "item");
    const hold = history.at(-1) as { start: number; actor: string };
    expect(hold.actor).toBe("a");
    const before = { history: history.slice(0, -1) };
    expect(hold.start).toBeGreaterThan(restsAt(before, hold.start));
  });

  it("explains what's wrong", () => {
    const problem = (entities: object[], ...actions: object[]) =>
      run(entities, actions).messages.join();
    const far = [person("a", -7), person("b", 7), prop("item", "ball", heldBy("a"))];
    expect(problem(far, throwIt())).toMatch(/more than 12 m away/);
    const near = [person("a", 0), person("b", 0.7), prop("item", "ball", heldBy("a"))];
    expect(problem(near, throwIt())).toMatch(/too close to throw/);
    const loose = [person("a", -1), person("b", 2), prop("item", "ball", at(0, 2))];
    expect(problem(loose, throwIt())).toMatch(/isn't holding "item"/);
    expect(problem(pair("ball", [prop("wall", "tent", at(0))]), throwIt())).toMatch(
      /Something is between a and b/,
    );
    expect(
      problem(pair("ball", [prop("mug", "mug", heldBy("b"))]), throwIt({ on_hit: "catch" })),
    ).toMatch(/can't catch, because they're holding "mug"/);
    expect(
      problem(
        pair("ball", [prop("c", "crate", at(0, 2))]),
        act("a", "throw", { item: "item", at: "c", on_hit: "catch" }),
      ),
    ).toMatch(/Only a character can react/);
  });
});

describe("kicking and pushing", () => {
  it("walks behind a ball and kicks it toward something", () => {
    const timeline = compile(
      [person("a", 2, 1), prop("ball", "ball", at(0, 0)), prop("goal", "crate", at(-3, 0))],
      [act("a", "kick", { item: "ball", at: "goal" })],
    );
    const path: number[] = [];
    for (let t = 0; t < timeline.duration + 4; t += 0.05) path.push(placeOf(timeline, "ball", t).x);
    expect(Math.min(...path)).toBeLessThan(-2);
    expect(track(timeline, "a").parts.right_leg!.length).toBe(3);
  });

  it("knocks over a stack of boxes by kicking a ball at it", () => {
    const timeline = compile(
      [
        person("a", -1.6, 0.4),
        prop("ball", "ball", at(-0.6)),
        prop("bottom", "box_small", at(1.6)),
        prop("top", "box_small", { type: "on_top_of", target: "bottom" }),
      ],
      [act("a", "kick", { item: "ball", at: "bottom" })],
    );
    const [before, after] = [0, 30].map((t) => placeOf(timeline, "top", t));
    expect(Math.hypot(after!.x - before!.x, after!.y - before!.y)).toBeGreaterThan(0.2);
  });

  it.each(["bottom", "top"])("is fun: a kicked ball topples big crates, aimed at the %s", (aim) => {
    const timeline = compile(
      [
        person("a", 0, 1.4),
        prop("ball", "ball", at(0, -0.5)),
        prop("bottom", "crate", at(0, -2.5)),
        prop("top", "crate", { type: "on_top_of", target: "bottom" }),
      ],
      [act("a", "kick", { item: "ball", at: aim })],
    );
    expect(placeOf(timeline, "top", 0).y).toBeCloseTo(0.8, 1);
    expect(propAt(find(timeline, "top"), 30)).toMatchObject({
      y: expect.toSatisfy((y: number) => y < 0.75) as number,
    });
  });

  it("knocks over a stack of boxes", () => {
    const box = (id: string, x: number) => prop(id, "box_small", at(x, 0));
    const timeline = compile(
      [
        person("a", -3),
        box("left", 0),
        prop("middle", "box_small", { type: "on_top_of", target: "left" }),
        prop("top", "box_small", { type: "on_top_of", target: "middle" }),
        prop("ball", "ball", heldBy("a")),
      ],
      [act("a", "throw", { item: "ball", at: "middle" })],
    );
    expect(placeOf(timeline, "top", 0).y).toBeGreaterThan(0.5);
    expect(placeOf(timeline, "top", 30).y).toBeLessThan(0.45);
  });

  it("pushes loose things, but not heavy ones or seats that are taken", () => {
    const actions = [act("a", "push", { target: "thing" })];
    const entities = (archetype: string) => [person("a", -2), prop("thing", archetype, at(0, 0))];
    for (const archetype of ["crate", "barrel", "chair", "ball"]) {
      const timeline = compile(entities(archetype), actions);
      expect(placeOf(timeline, "thing", 30).x).toBeGreaterThan(0.2);
    }
    expect(run(entities("sofa"), actions).messages.join()).toMatch(/too heavy to push/);
    const seated = {
      id: "b",
      archetype: "character",
      place: { type: "seated_on", target: "thing" },
    };
    expect(run([...entities("chair"), seated], actions).messages.join()).toMatch(
      /Someone is sitting on "thing"/,
    );
  });

  it("lets go of something, which falls and bounces", () => {
    const timeline = compile(
      [person("a", 0), prop("ball", "ball", heldBy("a"))],
      [act("a", "drop", { fall: true })],
    );
    const heights: number[] = [];
    const { start } = find(timeline, "ball").history.at(-1)!;
    for (let t = start; t < start + 3; t += 1 / 60) heights.push(placeOf(timeline, "ball", t).y);
    const low = heights.findIndex((y) => y < 0.03);
    expect(heights[0]!).toBeGreaterThan(0.9);
    expect(Math.max(...heights.slice(low))).toBeGreaterThan(0.2);
    expect(heights.at(-1)!).toBeCloseTo(0, 1);
  });
});

describe("falling over", () => {
  it("drops what they're holding", () => {
    const timeline = compile(
      [person("a", 0), prop("mug", "mug", heldBy("a"))],
      [act("a", "knock_down", { duration: 2 }), act("a", "pick_up", { target: "mug" })],
    );
    const { start, end } = track(timeline, "a").falls[0]!;
    expect(end - start).toBeGreaterThan(4.5);
    expect(placeOf(timeline, "mug", end).y).toBeLessThan(0.15);
    expect(propAt(find(timeline, "mug"), timeline.duration)).toMatchObject({ actor: "a" });
  });

  it("warns about falling onto something, and can't happen while sitting", () => {
    const { messages } = run(
      [person("a", 0), prop("table", "table", at(0, -1.2))],
      [act("a", "knock_down")],
    );
    expect(messages.join()).toMatch(/would fall onto table/);
    const seat = [
      prop("stool", "stool", at(0)),
      { id: "a", archetype: "character", place: { type: "seated_on", target: "stool" } },
    ];
    expect(run(seat, [act("a", "knock_down")]).messages.join()).toMatch(/Use "stand_up" first/);
  });

  it("stays down across a cut, instead of jumping up", () => {
    const timeline = compile([person("a", 0)], [act("a", "knock_down")], {
      shots: [
        { id: "s1", duration: 2, actions: [] },
        { id: "s2", actions: [act("a", "knock_down")] },
      ],
    });
    expect(track(timeline, "a").falls[0]!.end).toBeLessThan(timeline.duration);
  });
});

describe("doors and lids", () => {
  const door = prop("door", "door", at(0, 0));

  it("opens away from whoever opens it, so that people can walk through", () => {
    for (const z of [1.5, -1.5]) {
      const extra = { spots: [{ id: "through", relation: at(0, -z) }] };
      const actions = [
        act("a", "open", { target: "door" }),
        act("a", "walk_to", { target: "through" }),
      ];
      const timeline = compile([person("a", 0, z), door], actions, extra);
      const { swings } = find(timeline, "door");
      expect(swings.map(({ to }) => to)).toEqual([Math.sign(z)]);
      expect(propAt(find(timeline, "door"), timeline.duration).open).toBe(Math.sign(z));
      // They go straight through, instead of around the outside.
      const walk = track(timeline, "a").moves.at(-1)!;
      for (const { x } of walk.path) expect(Math.abs(x)).toBeLessThan(0.45);
    }
  });

  it.each(["chest", "gift_box", "gate", "door"])("opens and closes a %s", (archetype) => {
    const timeline = compile(
      [person("a", 1.2, 1.6), prop("thing", archetype, at(0, 0))],
      [act("a", "open", { target: "thing" }), act("a", "interact", { target: "thing" })],
    );
    const thing = find(timeline, "thing");
    const [first, second] = thing.swings as { start: number }[] as [
      { start: number },
      { start: number },
    ];
    expect(Math.abs(propAt(thing, first.start + 1).open)).toBe(1);
    expect(second.start).toBeGreaterThan(first.start + 0.9);
    expect(propAt(thing, timeline.duration).open).toBeCloseTo(0);
  });

  it("opens a present that they're holding", () => {
    const timeline = compile(
      [person("a", 0), prop("gift", "gift_box", heldBy("a"))],
      [act("a", "open", { target: "gift" })],
    );
    expect(propAt(find(timeline, "gift"), timeline.duration)).toMatchObject({
      held: true,
      open: 1,
    });
  });

  it("explains what can't be opened", () => {
    const entities = [person("a", 0, 2), door, prop("table", "table", at(2, -1))];
    const open = (target: string) => act("a", "open", { target });
    expect(run(entities, [open("table")]).messages.join()).toMatch(/"table" doesn't open/);
    expect(run(entities, [open("door"), open("door")]).messages.join()).toMatch(/already open/);
  });
});

describe("effects and weather", () => {
  it("throws loose things outward in an explosion", () => {
    const timeline = compile(
      [
        person("a", 4, 2),
        prop("barrel", "barrel", at(0, 0)),
        prop("left", "crate", at(-1.2, 0)),
        prop("right", "ball", at(1, 0)),
        prop("far", "crate", at(-6, 0)),
        prop("sofa", "sofa", at(0, -2)),
      ],
      [{ do: "effect", t: 1, type: "explosion_cartoon", target: "barrel" }],
    );
    expect(timeline.effects).toEqual([
      { start: 1, type: "explosion_cartoon", at: [0, expect.any(Number) as number, 0] },
    ]);
    expect(placeOf(timeline, "left", 30).x).toBeLessThan(-1.6);
    expect(placeOf(timeline, "right", 30).x).toBeGreaterThan(1.5);
    const top = Math.max(
      ...Array.from({ length: 40 }, (_, i) => placeOf(timeline, "barrel", 1 + i / 20).y),
    );
    expect(top).toBeGreaterThan(1);
    for (const id of ["far", "sofa"]) expect(find(timeline, id).history).toHaveLength(1);
    expect(timeline.sfx.some(({ sound }) => sound === "boom")).toBe(true);
  });

  it("warns if an explosion can't reach any of the loose things", () => {
    const boom = [{ do: "effect", t: 1, type: "explosion_cartoon", target: "a" }];
    const { messages } = run([person("a", 0), prop("box", "crate", at(3.6))], boom);
    expect(messages.join()).toMatch(/doesn't move anything.*Move box closer/);
    expect(run([person("a", 0)], boom).messages).toEqual([]);
  });

  it("puts effects where someone is at that moment", () => {
    const timeline = compile(
      [person("a", -3)],
      [
        act("a", "walk_to", { target: "there" }),
        { do: "effect", t: 4, type: "sparkle", target: "a" },
      ],
      { spots: [{ id: "there", relation: at(1) }] },
    );
    expect(timeline.effects[0]!.at[0]).toBeCloseTo(1, 1);
  });

  it("has rain and snow outdoors only", () => {
    const problems = (world: object) => run([person("a", 0)], [], { world }).messages.join();
    for (const weather of ["rain", "snow"]) {
      expect(problems({ environment: "outdoor", weather })).toBe("");
    }
    expect(problems({ environment: "indoor", room: "cafe", weather: "rain" })).toMatch(
      /Rooms have no weather/,
    );
    expect(problems({ weather: "snow" })).toMatch(/stage has no weather/);
    expect(problems({ environment: "outdoor", weather: "fog" })).toMatch(/Use none, rain, snow/);
    const { messages } = run([person("a", 0)], [{ do: "effect", type: "rain" }]);
    expect(messages.join()).toMatch(/Use "weather": "rain"/);
  });
});
