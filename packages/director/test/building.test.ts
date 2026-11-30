import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { compileScript, propAt, sampleTimeline, type Timeline } from "../src/index";
import { changesAt, columnsAt, STRUCTURES } from "../src/voxels";

const at = (x: number, z = 0) => ({ type: "at", x, z });
const person = (id: string, x: number, z = 1.5, extra: object = {}) => ({
  id,
  archetype: "character",
  place: at(x, z),
  ...extra,
});
const act = (actor: string, kind: string, extra: object = {}) => ({ actor, do: kind, ...extra });
const house = act("a", "build", { structure: "house", pos: [0, 0, -2] });

function run(entities: object[], actions: object[], world: object = {}, extra: object = {}) {
  const script = {
    version: 1,
    meta: { title: "Test", pack: "voxel" },
    world: { environment: "outdoor", biome: "plains", ...world },
    entities,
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
const count = (timeline: Timeline, t: number) => changesAt(timeline.blocks, t).size;

describe("the scene from the plan", () => {
  const timeline = compile([person("a", -1)], [house, act("a", "play", { clip: "cheer" })]);
  const { blocks } = timeline;
  const [first, last] = [blocks[0]!.time, blocks.at(-1)!.time];

  it("builds a small house one block at a time, from the ground up", () => {
    expect(blocks.length).toBeGreaterThan(50);
    expect(count(timeline, first - 0.1)).toBe(0);
    const middle = count(timeline, (first + last) / 2);
    expect(middle).toBeGreaterThan(blocks.length * 0.25);
    expect(middle).toBeLessThan(blocks.length * 0.75);
    expect(count(timeline, last)).toBe(blocks.length);
    blocks.slice(1).forEach(({ time, at: [, y] }, i) => {
      expect(time).toBeGreaterThanOrEqual(blocks[i]!.time);
      expect(y).toBeGreaterThanOrEqual(blocks[i]!.at[1]);
    });
    expect(timeline.sfx.some(({ sound }) => sound === "block_place")).toBe(true);
  });

  it("works from both front corners without walking through it, and can be seen", () => {
    const xs: number[] = [];
    for (let t = first; t < last; t += 0.25) {
      const { x, z, yaw } = sampleTimeline(timeline, t).actors[0]!;
      xs.push(x);
      // Never with their back to the audience.
      if (Math.abs(x) > 3.4) expect(Math.cos(yaw)).toBeGreaterThan(-0.8);
      for (const column of columnsAt(blocks, t)) {
        if (column.base < 1.6) {
          expect(Math.hypot(column.x - x, column.z - z)).toBeGreaterThan(0.6);
        }
      }
    }
    expect(Math.min(...xs)).toBeLessThan(-2.5);
    expect(Math.max(...xs)).toBeGreaterThan(2.5);
    const [cheer] = [...timeline.actors[0]!.clips, ...timeline.actors[0]!.gestures].filter(
      ({ clip }) => clip === "cheer",
    );
    expect(cheer!.start).toBeGreaterThan(last);
  });

  it("is always the same", () => {
    const again = compile([person("a", -1)], [house, act("a", "play", { clip: "cheer" })]);
    expect(JSON.stringify(again.blocks)).toBe(JSON.stringify(blocks));
  });
});

describe("building", () => {
  it.each(STRUCTURES)("can build a %s", (structure) => {
    const timeline = compile(
      [person("a", 4)],
      [act("a", "build", { structure, pos: [0, 0, -3], block: "block_brick", trim: "stone" })],
    );
    const names = new Set(timeline.blocks.map(({ block }) => block));
    expect(names.has("brick")).toBe(true);
    for (const name of names) expect(["brick", "stone", "glass"]).toContain(name);
  });

  it("uses suitable materials if the script doesn't choose any", () => {
    const made = (structure: string) => {
      const build = act("a", "build", { structure, pos: [0, 0, -3] });
      return new Set(compile([person("a", 4)], [build]).blocks.map(({ block }) => block));
    };
    expect(made("house").has("planks")).toBe(true);
    expect(made("tower")).toEqual(new Set(["stone", "cobble"]));
  });

  it("takes as long as it's asked to", () => {
    const time = (duration: number) => {
      const { blocks } = compile([person("a", -4)], [{ ...house, duration }]);
      return blocks.at(-1)!.time - blocks[0]!.time;
    };
    expect(time(12) - time(6)).toBeGreaterThan(5);
  });

  it("lets people walk in through the door afterward, but not through walls", () => {
    const spots = [{ id: "inside", relation: at(0, -3.4) }];
    const walk = act("a", "walk_to", { target: "inside" });
    const timeline = compile([person("a", -1)], [house, walk], {}, { spots });
    const path = timeline.actors[0]!.moves.at(-1)!.path;
    expect(path.at(-1)!.z).toBeCloseTo(-3.4, 1);
    for (const { x, z } of path) {
      if (z < -1.4 && z > -2.6) expect(Math.abs(x)).toBeLessThan(0.35);
    }
  });

  it("works on the stage too, but not in rooms", () => {
    const build = (world: object) =>
      run([person("a", -2, 2)], [{ ...house, pos: [0, 0, 0], structure: "wall" }], world);
    const stage = { environment: "stage", biome: undefined };
    expect(build(stage).messages).toEqual([]);
    const room = { environment: "indoor", room: "cafe", biome: undefined };
    expect(build(room).messages.join()).toMatch(/can't be used in a room/);
  });
});

describe("single blocks", () => {
  const place = (pos: number[], block = "stone") => act("a", "place_block", { pos, block });
  const smash = (pos: number[]) => act("a", "break_block", { pos });

  it("walks beside each one, and faces it", () => {
    const timeline = compile([person("a", -3)], [place([0, 0, 0]), place([0, 1, 0])]);
    for (const { time, at: cell } of timeline.blocks) {
      const { x, z, yaw } = sampleTimeline(timeline, time).actors[0]!;
      expect(Math.hypot(x - cell[0], z - cell[2])).toBeLessThan(1.4);
      expect(Math.cos(yaw - Math.atan2(cell[0] - x, cell[2] - z))).toBeGreaterThan(0.95);
      expect(Math.cos(yaw)).toBeGreaterThan(-0.5);
    }
  });

  it("breaks blocks that were placed, and the ground", () => {
    const timeline = compile(
      [person("a", -3)],
      [place([0, 0, 0]), smash([0, 0, 0]), smash([2, -1, 0])],
    );
    const now = changesAt(timeline.blocks, timeline.duration);
    expect(now.get("0,0,0")).toBeNull();
    expect(now.get("2,-1,0")).toBeNull();
    expect(timeline.sfx.filter(({ sound }) => sound === "block_break")).toHaveLength(2);
  });

  it("can happen by themselves, at any time", () => {
    const timeline = compile(
      [person("a", -3)],
      [
        { do: "place_block", t: 2, pos: [0, 0, 0], block: "wool_red" },
        { do: "place_block", t: 1, pos: [1, 0, 0], block: "lava" },
      ],
    );
    expect(timeline.blocks.map(({ time }) => time)).toEqual([1, 2]);
  });

  it("stops things that are thrown at them", () => {
    const timeline = compile(
      [
        person("a", 0, 2),
        {
          id: "ball",
          archetype: "ball",
          place: { type: "held_by", target: "a" },
        },
      ],
      [
        ...[-1, 0, 1].flatMap((x) =>
          [0, 1, 2].map((y) => ({ do: "place_block", t: 0, pos: [x, y, -2], block: "brick" })),
        ),
        act("a", "throw", { item: "ball", at: "far", t: 0.5 }),
      ],
      {},
      { spots: [{ id: "far", relation: at(0, -5) }] },
    );
    const ball = propAt(timeline.props[0]!, 99);
    if (ball.held) throw new Error("it should have been thrown");
    expect(ball.z).toBeGreaterThan(-1.6);
  });

  it("explains what's wrong", () => {
    const problem = (...actions: object[]) =>
      run([person("a", -3), person("b", 0, 0)], actions).messages.join();
    expect(problem(place([2, 0, 0], "cheese"))).toMatch(/no block called "cheese"/);
    expect(problem(place([2, 0, 0], "plank"))).toMatch(/Did you mean "planks"/);
    expect(problem(place([2, 0, 0]), place([2, 0, 0]))).toMatch(/already a block at \[2, 0, 0\]/);
    expect(problem(place([0, 0, 0]))).toMatch(/b is standing at \[0, 0, 0\]/);
    expect(problem(place([30, 0, 0]))).toMatch(/too far away/);
    expect(problem(smash([2, 3, 0]))).toMatch(/no block at \[2, 3, 0\] to break/);
    expect(problem({ ...house, size: [20, 3, 4] })).toMatch(/up to 13 wide/);
    expect(problem({ ...house, size: [2, 3, 4] })).toMatch(/at least 3 in each direction/);
    const worlds = run([], [], { ground: "sand" }).messages.join();
    expect(worlds).toMatch(/Block worlds have their own ground/);
  });
});
