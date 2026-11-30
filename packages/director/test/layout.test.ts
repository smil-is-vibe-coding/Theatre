import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { compileScript, propAt, sampleTimeline, type Timeline } from "../src/index";
import { covers, overlap } from "../src/footprint";
import { findPath, pathLength } from "../src/nav";

const script = (entities: object[], extra: object = {}) => ({
  version: 1,
  meta: { title: "Test" },
  world: { environment: "outdoor" },
  entities,
  shots: [{ id: "s1", duration: 2 }],
  ...extra,
});
const item = (id: string, archetype: string, place: object, extra: object = {}) => ({
  id,
  archetype,
  place,
  ...extra,
});
const house = item("house", "house_small", { type: "at", x: 0, z: -10 });

const messages = (input: unknown) =>
  compileScript(input).issues.map((i) => `${i.severity}: ${formatIssue(input, i)}`);

function compile(input: unknown): Timeline {
  expect(messages(input)).toEqual([]);
  return compileScript(input).timeline!;
}

function where(timeline: Timeline, id: string) {
  const prop = timeline.props.find((p) => p.id === id);
  if (!prop) {
    const { x, z, yaw } = sampleTimeline(timeline, 0).actors.find((a) => a.id === id)!;
    return { x, y: 0, z, yaw };
  }
  const place = propAt(prop, 0);
  if (place.held) throw new Error("held");
  return place;
}

describe("placement", () => {
  it("puts things on each side, as seen from the front", () => {
    const tree = (id: string, type: string) =>
      item(id, "tree_oak", { type, target: "house", distance: 1 });
    const timeline = compile(
      script([house, tree("l", "left_of"), tree("r", "right_of"), tree("b", "behind")]),
    );
    expect(where(timeline, "l").x).toBeLessThan(-3.5);
    expect(where(timeline, "r").x).toBeGreaterThan(3.5);
    expect(where(timeline, "b").z).toBeLessThan(-13);
  });

  it("follows the way the target faces", () => {
    const bench = item("bench", "bench", { type: "at", x: 0, z: 0 }, { facing: 90 });
    const bin = item("bin", "bin", { type: "in_front_of", target: "bench" });
    expect(where(compile(script([bench, bin])), "bin").x).toBeGreaterThan(0.7);
  });

  it("measures the distance between edges", () => {
    const crate = (id: string, place: object) => item(id, "crate", place);
    const timeline = compile(
      script([
        crate("a", { type: "center" }),
        crate("b", { type: "right_of", target: "a", distance: 1 }),
      ]),
    );
    expect(where(timeline, "b").x).toBeCloseTo(1.84, 1);
  });

  it("never overlaps things, even when many share a place", () => {
    const things = Array.from({ length: 7 }, (_, i) =>
      item(`crate_${i}`, "crate", { type: "near", target: "bench" }),
    );
    const bench = item("bench", "bench", { type: "at", x: 0, z: -2 });
    const { props } = compile(script([...things, bench]));
    const shapes = props.map((prop) => ({
      ...where({ props } as Timeline, prop.id),
      bounds: prop.bounds,
    }));
    shapes.forEach((a, i) => {
      for (const b of shapes.slice(i + 1)) expect(overlap(a, b)).toBe(false);
    });
  });

  it("stacks things on tables, side by side", () => {
    const table = item("table", "table", { type: "at", x: 2, z: -2 }, { facing: 45 });
    const cups = ["a", "b"].map((id) => item(id, "cup", { type: "on_top_of", target: "table" }));
    const timeline = compile(script([...cups, table]));
    const [a, b] = [where(timeline, "a"), where(timeline, "b")];
    expect(a.y).toBeCloseTo(0.75);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.1);
  });

  it("uses a building's spots, and rooms' insides", () => {
    const door = { type: "at", target: "house", spot: "door_front" };
    const timeline = compile(script([house, item("bin", "bin", door)]));
    expect(where(timeline, "bin").z).toBeCloseTo(-7.2, 1);
    expect(
      messages(script([house, item("bin", "bin", { ...door, spot: "dor_front" })]))[0],
    ).toMatch(/Did you mean "door_front"/);

    const room = item("room", "room_living", { type: "at", x: 0, z: -1 });
    const guest = item("guest", "character", { type: "inside", target: "room" });
    const inside = where(compile(script([room, guest])), "guest");
    expect(Math.abs(inside.x)).toBeLessThan(3);
    const stuck = item("guest", "character", { type: "inside", target: "house" });
    expect(messages(script([house, stuck]))[0]).toMatch(/can't see inside "house"/);
  });

  it("makes copies around things and scattered about", () => {
    const fire = item("fire", "campfire", { type: "at", x: 0, z: 0 });
    const friends = item("friend", "character", {
      type: "around",
      target: "fire",
      radius: 1.6,
      count: 4,
    });
    const trees = item("tree", "tree_pine", { type: "scatter", area: "background", count: 8 });
    const timeline = compile(script([fire, friends, trees]));
    expect(timeline.actors.map((a) => a.id)).toEqual([1, 2, 3, 4].map((n) => `friend_${n}`));
    expect(timeline.props.filter((p) => p.id.startsWith("tree_"))).toHaveLength(8);
    for (const { id } of timeline.actors) {
      const { x, z, yaw } = where(timeline, id);
      expect(Math.hypot(x, z)).toBeCloseTo(1.6);
      expect(x + Math.sin(yaw) * 1.6).toBeCloseTo(0);
    }
    const shots = [
      { id: "s1", duration: 2, actions: [{ actor: "friend", do: "play", clip: "nod" }] },
    ];
    expect(messages(script([fire, friends], { shots }))[0]).toMatch(
      /Use one of: friend_1, friend_2/,
    );
  });

  it("gives the same layout every time, and a new one for each seed", () => {
    const trees = item("tree", "tree_oak", { type: "scatter", area: "all", count: 6 });
    const layout = (seed: number) =>
      compile(script([trees], { meta: { title: "Test", seed } })).props.map((p) => p.history);
    expect(layout(1)).toEqual(layout(1));
    expect(layout(1)).not.toEqual(layout(2));
  });

  it("reports circles, and things that don't exist", () => {
    const near = (id: string, target: string) => item(id, "crate", { type: "near", target });
    expect(messages(script([near("a", "b"), near("b", "a")]))[0]).toMatch(/in a circle: a, b/);
    expect(messages(script([house, near("a", "hous")]))[0]).toMatch(/Did you mean "house"/);
    // Facing each other isn't a problem, because it doesn't change where they are.
    const pair = [
      item("a", "character", { type: "at", x: -1, z: 0 }, { facing: "b" }),
      item("b", "character", { type: "right_of", target: "a", distance: 1 }, { facing: "a" }),
    ];
    compile(script(pair));
  });
});

describe("findPath", () => {
  const block = (x: number, z: number, w: number, d: number, yaw = 0) => ({
    x,
    z,
    yaw,
    bounds: {
      min: [-w / 2, 0, -d / 2] as [number, number, number],
      max: [w / 2, 1, d / 2] as [number, number, number],
    },
  });
  const clearOf = (path: { x: number; z: number }[], shapes: ReturnType<typeof block>[]) => {
    for (let i = 1; i < path.length; i++) {
      for (let u = 0; u <= 1; u += 0.05) {
        const [a, b] = [path[i - 1]!, path[i]!];
        const point = { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u };
        for (const shape of shapes) expect(covers(shape, point, 0.15)).toBe(false);
      }
    }
  };
  const [from, to] = [
    { x: -4, z: 0 },
    { x: 4, z: 0 },
  ];

  it("goes straight when nothing is in the way", () => {
    expect(findPath(from, to, [block(0, 5, 2, 2)])).toEqual([from, to]);
  });

  it("takes a short way around, keeping clear of turned and grouped obstacles", () => {
    for (const shapes of [
      [block(0, 0.2, 1, 2)],
      [block(0, 0, 3, 1, 0.7)],
      [block(-1, 0, 1, 3), block(1.5, 1, 1, 4), block(0, -3, 2, 1, 0.3)],
    ]) {
      const path = findPath(from, to, shapes)!;
      clearOf(path, shapes);
      expect(pathLength(path)).toBeLessThan(14);
    }
  });

  it("can start and finish right next to things", () => {
    const shapes = [block(-4.6, 0, 1, 1), block(4.6, 0, 1, 1), block(0, 0, 1, 3)];
    expect(findPath(from, to, shapes)).not.toBeNull();
  });

  it("knows when there's no way through", () => {
    const walls = [
      block(4, 2, 6, 0.5),
      block(4, -2, 6, 0.5),
      block(1.2, 0, 0.5, 4.4),
      block(6.8, 0, 0.5, 4.4),
    ];
    expect(findPath(from, to, walls)).toBeNull();
  });
});

describe("walking", () => {
  it("goes around furniture and people who are standing still", () => {
    const timeline = compile(
      script(
        [
          item("a", "character", { type: "at", x: -4, z: 0 }),
          item("b", "character", { type: "at", x: 1.5, z: 0 }),
          item("sofa", "sofa", { type: "at", x: -1.2, z: 0.1 }),
        ],
        {
          spots: [{ id: "far", relation: { type: "at", x: 4, z: 0 } }],
          shots: [{ id: "s1", actions: [{ actor: "a", do: "walk_to", target: "far" }] }],
        },
      ),
    );
    expect(sampleTimeline(timeline, timeline.duration).actors[0]!.x).toBeCloseTo(4);
    // It turns smoothly, without spinning.
    let previous = sampleTimeline(timeline, 0.8).actors[0]!;
    for (let t = 0.8; t < timeline.duration; t += 1 / 30) {
      const current = sampleTimeline(timeline, t).actors[0]!;
      const turn = Math.atan2(
        Math.sin(current.yaw - previous.yaw),
        Math.cos(current.yaw - previous.yaw),
      );
      expect(Math.abs(turn)).toBeLessThan(0.45);
      previous = current;
    }
  });
});
