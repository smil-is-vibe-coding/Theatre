import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import {
  compileScript,
  propAt,
  sampleTimeline,
  STREET,
  streetPosts,
  type Timeline,
} from "../src/index";

const at = (x: number, z = 0) => ({ type: "at", x, z });
const person = (id: string, x: number, z = 1.5) => ({
  id,
  archetype: "character",
  place: at(x, z),
});
const onStreet = (id: string, x: number, lane = "near", archetype = "car_sedan") => ({
  id,
  archetype,
  place: { type: "on_street", x, lane },
});
const driver = (id: string, target: string) => ({
  id,
  archetype: "character",
  place: { type: "in_vehicle", target },
});
const drive = (actor: string, target: string, extra: object = {}) => ({
  actor,
  do: "drive_to",
  target,
  ...extra,
});

function run(entities: object[], actions: object[] = [], world: object = {}, extra: object = {}) {
  const script = {
    version: 1,
    meta: { title: "Test" },
    world: { environment: "outdoor", ground: "stone", street: "crossroads", ...world },
    entities,
    shots: [{ id: "s1", duration: 12, actions }],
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
function placeOf(timeline: Timeline, id: string, t: number) {
  const prop = [...timeline.props, ...timeline.extras.props].find((p) => p.id === id)!;
  const state = propAt(prop, t);
  if (state.held) throw new Error(`${id} is being held`);
  return state;
}

describe("the scene from the plan", () => {
  it.each([
    ["street_left", (x: number) => x < -14],
    ["cross_back", (_: number, z: number) => z < -20],
    ["cross_front", (_: number, z: number) => z > 3],
  ])("drives through the junction to %s, in its lane all the way", (target, arrived) => {
    const timeline = compile(
      [driver("a", "car"), onStreet("car", 17)],
      [drive("a", target)],
      {},
      { shots: [{ id: "s1", actions: [drive("a", target)] }] },
    );
    const { z, crossX, halfWidth } = STREET;
    let crossed = false;
    for (let t = 0; t <= timeline.duration; t += 0.1) {
      const car = placeOf(timeline, "car", t);
      const main = Math.abs(car.z - z) < halfWidth;
      const other = Math.abs(car.x - crossX) < halfWidth;
      const corner = Math.abs(car.z - z) < 5.6 && Math.abs(car.x - crossX) < 5.6;
      expect(main || other || corner).toBe(true);
      crossed ||= main && other;
      // It starts in the nearer lane, and stays in it until the junction.
      if (car.x > crossX + 6) expect(car.z).toBeCloseTo(z + STREET.lane, 1);
    }
    expect(crossed).toBe(true);
    const end = placeOf(timeline, "car", 99);
    expect(arrived(end.x, end.z)).toBe(true);
  });
});

describe("turning around", () => {
  it.each(["cross_back", "street_left", "street_right", "cross_front"])(
    "can drive to %s and back again, even with trees beside the road",
    (target) => {
      const actions = [drive("a", target), drive("a", "junction"), drive("a", "street_left")];
      const trees = [-1, 1].flatMap((side) =>
        [-16, -20, -24, -28].map((z, i) => ({
          id: `tree${side + 1}${i}`,
          archetype: "tree_oak",
          place: at(STREET.crossX + side * 6.6, z),
        })),
      );
      const timeline = compile(
        [driver("a", "car"), onStreet("car", -10, "far"), ...trees],
        actions.slice(0, target === "street_left" ? 2 : 3),
        {},
        { shots: [{ id: "s1", actions: actions.slice(0, target === "street_left" ? 2 : 3) }] },
      );
      for (let t = 0; t < timeline.duration; t += 0.1) {
        const car = placeOf(timeline, "car", t);
        for (const tree of trees) {
          const { x, z } = tree.place;
          expect(Math.hypot(car.x - x, car.z - z)).toBeGreaterThan(1.5);
        }
      }
    },
  );
});

describe("streets", () => {
  it("puts cars in their lanes, facing the way that traffic goes", () => {
    const timeline = compile([onStreet("near", -4), onStreet("far", 14, "far")]);
    expect(placeOf(timeline, "near", 0)).toMatchObject({ x: -4, yaw: -Math.PI / 2 });
    expect(placeOf(timeline, "far", 0).yaw).toBeCloseTo(Math.PI / 2);
    expect(placeOf(timeline, "near", 0).z).toBeGreaterThan(placeOf(timeline, "far", 0).z);
  });

  it("has places that people can walk to, unless the script uses the same name", () => {
    const walk = { actor: "a", do: "walk_to", target: "pavement" };
    const usual = compile([person("a", -3)], [walk]);
    expect(sampleTimeline(usual, 11).actors[0]!.x).toBeCloseTo(0, 1);
    const spots = [{ id: "pavement", relation: at(-1, 1) }];
    const custom = compile([person("a", -3)], [walk], {}, { spots });
    expect(sampleTimeline(custom, 11).actors[0]!.x).toBeCloseTo(-1, 1);
  });

  it("never scatters trees on the road", () => {
    const trees = {
      id: "tree",
      archetype: "tree_oak",
      place: { type: "scatter", area: "all", count: 14 },
    };
    const timeline = compile([trees]);
    for (const { id } of timeline.props) {
      const { x, z } = placeOf(timeline, id, 0);
      expect(Math.abs(z - STREET.z)).toBeGreaterThan(STREET.halfWidth);
      expect(Math.abs(x - STREET.crossX)).toBeGreaterThan(STREET.halfWidth);
    }
  });

  it("explains settings that need a street", () => {
    const problems = (world: object, entities: object[] = []) =>
      run(entities, [], world).messages.join();
    expect(problems({ street: "none", traffic: "busy" })).toMatch(/traffic: This needs a "street"/);
    expect(problems({ street: "none" }, [onStreet("car", 0)])).toMatch(/Add a "street"/);
    expect(
      problems({
        environment: "indoor",
        room: "cafe",
        ground: undefined,
        street: "straight",
      }),
    ).toMatch(/Rooms have no street/);
  });
});

describe("road pieces", () => {
  const piece = (id: string, archetype: string, place: object, extra: object = {}) => ({
    id,
    archetype,
    place,
    ...extra,
  });
  const join = (target: string, side?: string) => ({
    type: "connected_to",
    target,
    ...(side && { side }),
  });
  const pack = { meta: { title: "Test", pack: "urban" } };
  const pieces = [
    piece("middle", "road_intersection", at(0, -8)),
    piece("left", "road_straight", join("middle", "left")),
    piece("right", "road_straight", join("middle", "right")),
    piece("back", "road_straight", join("middle", "back")),
    piece("bend", "road_curve", join("back")),
    piece("end", "road_straight", join("bend")),
  ];

  it("snap together end to end, turned to fit", () => {
    const timeline = compile(pieces, [], { street: "none" }, pack);
    const place = (id: string) => placeOf(timeline, id, 0);
    expect(place("left").x).toBeCloseTo(-10, 5);
    expect(place("right").x).toBeCloseTo(10, 5);
    expect(place("left").z).toBeCloseTo(-8, 5);
    expect(Math.abs(Math.sin(place("left").yaw))).toBeCloseTo(1, 5);
    expect(place("back")).toMatchObject({ x: expect.closeTo(0, 5), z: expect.closeTo(-18, 5) });
    expect(place("bend").z).toBeCloseTo(-26, 5);
    // The bend turns a corner, so the last piece goes off to the side.
    expect(Math.abs(place("end").x)).toBeCloseTo(8, 5);
    expect(place("end").z).toBeCloseTo(-26, 5);
  });

  it("can be driven on, around corners and through junctions", () => {
    const timeline = compile(
      [
        ...pieces,
        piece("car", "car_sedan", at(-13, -8 - STREET.lane), { facing: 90 }),
        driver("a", "car"),
      ],
      [drive("a", "back")],
      { street: "none" },
      { ...pack, shots: [{ id: "s1", actions: [drive("a", "back")] }] },
    );
    const end = placeOf(timeline, "car", 99);
    expect(Math.hypot(end.x, end.z + 18)).toBeLessThan(2.2);
    for (let t = 0; t < timeline.duration; t += 0.1) {
      const { x, z } = placeOf(timeline, "car", t);
      expect(Math.abs(z + 8) < 3.2 || Math.abs(x) < 3.2 || Math.hypot(x, z + 8) < 7.2).toBe(true);
    }
  });

  it("explains what can't be joined", () => {
    const problem = (...extra: object[]) =>
      run(
        [piece("middle", "road_straight", at(0, -8)), ...extra],
        [],
        { street: "none" },
        pack,
      ).messages.join();
    expect(problem(piece("x", "bench", join("middle")))).toMatch(/Only road pieces/);
    expect(problem(piece("x", "road_straight", join("middle", "left")))).toMatch(
      /no free end to join on its left side/,
    );
    const more = ["a", "b", "c"].map((id) => piece(id, "road_straight", join("middle")));
    expect(problem(...more)).toMatch(/no free end to join/);
  });
});

describe("background traffic and people", () => {
  const busy = { traffic: "busy", crowd: "busy" };

  it("is the same every time, and different for another seed", () => {
    const extras = (seed: number) =>
      JSON.stringify(compile([], [], busy, { meta: { title: "Test", seed } }).extras);
    expect(extras(1)).toBe(extras(1));
    expect(extras(1)).not.toBe(extras(2));
  });

  it("has more cars when it's busy, and none unless there's a street", () => {
    const count = (traffic: string) => compile([], [], { traffic }).extras.props.length;
    expect(count("none")).toBe(0);
    expect(count("light")).toBeGreaterThan(1);
    expect(count("busy")).toBeGreaterThan(count("light"));
    expect(compile([], [], { street: "none" }).extras).toEqual({ props: [], actors: [] });
  });

  it("keeps cars in their lanes and apart, and they appear out of sight", () => {
    const { extras } = compile([], [], busy);
    for (let t = 0; t < 12; t += 0.5) {
      const cars = extras.props.map((prop) => ({ prop, state: propAt(prop, t) }));
      cars.forEach(({ prop: a, state: p }, i) => {
        if (p.held) throw new Error("nobody can hold a car");
        expect(Math.abs(Math.abs(p.z - STREET.z) - STREET.lane)).toBeLessThan(0.01);
        for (const { prop: b, state: q } of cars.slice(i + 1)) {
          if (q.held || Math.abs(p.z - q.z) > 1 || Math.abs(p.x) > 50 || Math.abs(q.x) > 50) {
            continue;
          }
          expect(Math.abs(p.x - q.x)).toBeGreaterThan(a.bounds.max[2] + b.bounds.max[2]);
        }
      });
    }
  });

  it("leaves out cars that would hit anyone or anything in the story", () => {
    const entities = [
      person("a", -3),
      { id: "cone", archetype: "barrel", place: at(-12, STREET.z + STREET.lane) },
    ];
    const cross = { actor: "a", do: "walk_to", target: "far_pavement" };
    const timeline = compile(entities, [cross], busy);
    expect(timeline.extras.props.length).toBeGreaterThan(0);
    for (let t = 0; t < timeline.duration; t += 0.1) {
      const walker = sampleTimeline(timeline, t).actors[0]!;
      for (const prop of timeline.extras.props) {
        const car = propAt(prop, t);
        if (car.held) continue;
        const reach = prop.bounds.max[2];
        expect(Math.abs(car.x - walker.x) > reach + 0.3 || Math.abs(car.z - walker.z) > 1.2).toBe(
          true,
        );
        expect(Math.abs(car.x + 12) > reach || Math.abs(car.z - STREET.z - STREET.lane) > 1).toBe(
          true,
        );
      }
    }
  });

  it("has people who walk along the far pavement without stopping or bumping", () => {
    const timeline = compile([person("a", 0)], [], busy);
    expect(timeline.extras.actors.length).toBe(6);
    const edge = STREET.z - STREET.halfWidth;
    for (let t = 0; t < 12; t += 1) {
      const crowd = sampleTimeline(timeline, t).actors.filter(({ id }) => id.startsWith("crowd"));
      expect(crowd).toHaveLength(6);
      expect(new Set(crowd.map(({ z }) => z.toFixed(2))).size).toBe(6);
      for (const { z, clips } of crowd) {
        expect(z).toBeLessThan(edge);
        expect(z).toBeGreaterThan(edge - STREET.pavement);
        expect(clips.some(({ name }) => name === "walk")).toBe(true);
      }
    }
    // They aren't part of the story.
    expect(timeline.actors.map(({ id }) => id)).toEqual(["a"]);
    for (const { cuts } of timeline.shots) {
      for (const { people } of cuts) expect(people).toEqual(["a"]);
    }
  });
});

describe("lamps and traffic lights", () => {
  it("never get in the way of a camera that follows a car", () => {
    for (const target of ["street_left", "cross_back", "cross_front"]) {
      for (const resolution of [
        [1080, 1920],
        [1920, 1080],
      ]) {
        const actions = [drive("a", target)];
        const timeline = compile(
          [driver("a", "car"), onStreet("car", 17)],
          actions,
          {},
          { meta: { title: "Test", resolution }, shots: [{ id: "s1", actions }] },
        );
        for (let t = 0; t < timeline.duration; t += 0.1) {
          const { position } = sampleTimeline(timeline, t).camera;
          for (const { x, z } of streetPosts("crossroads")) {
            expect(Math.hypot(x - position[0], z - position[2])).toBeGreaterThan(0.9);
          }
        }
      }
    }
  });

  it("are walked around", () => {
    const post = streetPosts("straight").find(({ x }) => x === 0)!;
    const spots = [
      { id: "from", relation: at(-2, post.z) },
      { id: "to", relation: at(2, post.z) },
    ];
    const timeline = compile(
      [{ id: "a", archetype: "character", place: { type: "at_spot", spot: "from" } }],
      [{ actor: "a", do: "walk_to", target: "to" }],
      { street: "straight" },
      { spots },
    );
    for (let t = 0; t < 6; t += 0.1) {
      const { x, z } = sampleTimeline(timeline, t).actors[0]!;
      expect(Math.hypot(x - post.x, z - post.z)).toBeGreaterThan(0.25);
    }
  });
});
