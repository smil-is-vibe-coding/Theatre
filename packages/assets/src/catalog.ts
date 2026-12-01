import type { Pack } from "@theatre/schema";
import { box, cone, corners, cylinder, sphere, type Part, type Vec3, hinged } from "./parts";
import * as r from "./recipes";

/* Every archetype in PLAN.md section 7, except characters, which use the humanoid rig. */

export type Category =
  | "animal"
  | "furniture"
  | "kitchen"
  | "handheld"
  | "outdoor"
  | "opening"
  | "light"
  | "nature"
  | "building"
  | "room"
  | "block"
  | "creature"
  | "item"
  | "build_piece"
  | "platform"
  | "vehicle"
  | "road"
  | "city"
  | "set";

export interface Archetype {
  id: string;
  category: Category;
  /** Which packs must provide it. */
  packs: "all" | readonly Pack[];
  parts: Part[];
  rig: "none" | "quadruped" | "bird" | "vehicle" | "humanoid";
  /** Named points, such as where to sit, relative to the base. */
  attach: Record<string, Vec3>;
  /** The common archetype to use in packs that don't have this one. */
  similar?: string;
}

type Entry = Part[] | { parts: Part[]; attach?: Record<string, Vec3>; similar?: string };

const { WOOD, DARK_WOOD, METAL, DARK, GLASS, LIGHT, WHITE } = r.COLORS;
const flatPart = { turn: { axis: "x" as const, angle: 90 } };

/**
 * Something to sit on. Wide seats have room for several people. Each point is where the hips
 * go, far enough forward that the feet reach the floor in front.
 */
const sit = (parts: Part[], height = 0.45, width = 0.46, depth = 0.45): Entry => {
  const count = Math.max(1, Math.floor(width / 0.62));
  const gap = Math.min(0.72, width / count);
  const seats = Array.from({ length: count }, (_, i): [string, Vec3] => [
    i === 0 ? "seat" : `seat_${i + 1}`,
    [(i - (count - 1) / 2) * gap, height, depth / 2 - 0.2],
  ]);
  return { parts, attach: Object.fromEntries(seats) };
};

/** Something with a handle or stems, held in one hand at this height. */
const grip = (height: number, parts: Part[]): Entry => gripAt([0, height, 0], parts);

/** Something whose handle isn't in the middle. It's held by whichever part is at this point. */
const gripAt = (at: Vec3, parts: Part[]): Entry => ({ parts, attach: { grip: at } });

/** A tool that lies along z, and is held near the end without the head. */
const tool = (length: number, head: Parameters<typeof r.tool>[1]): Entry =>
  gripAt([0, 0.04, length * (head === "blade" ? -0.38 : -0.28)], r.tool(length, head));

/** A building, with the named spots that every building needs. */
const house = (shape: r.HouseShape): Entry => {
  const [, h, d] = shape.size;
  return {
    parts: r.building(shape),
    attach: {
      door_front: [0, 0, d / 2 + 0.8],
      entrance_inside: [0, 0, d / 2 - 1],
      window_front: [shape.size[0] / 3, 0, d / 2 + 0.6],
      roof: [0, h, 0],
    },
  };
};

/** Something to ride on. `height` is where the rider's hips are, and `z` is how far forward. */
const ride = (parts: Part[], height: number, similar?: string, z = -0.2): Entry => ({
  parts,
  attach: { seat_driver: [0, height, z] },
  similar,
});

/** A car that people can get into. Larger ones have seats in the back as well. */
const car = (shape: r.CarShape, similar?: string): Entry => {
  const { seat, floor } = r.cabinOf(shape);
  const x = (shape.width ?? 1.8) * 0.22;
  const [front, back] = r.rowsOf(shape) as [number, number?];
  return {
    parts: r.car(shape),
    // The driver sits on the right, so cars drive on the left.
    attach: {
      floor: [0, floor, 0],
      seat_driver: [-x, seat, front],
      seat_passenger: [x, seat, front],
      ...(back !== undefined && {
        seat_back_right: [-x, seat, back],
        seat_back_left: [x, seat, back],
      }),
    },
    similar,
  };
};

/** A boat, aircraft or train. People's feet go on its floor. */
const craft = ({ parts, seats, floor }: r.Model, similar?: string): Entry => ({
  parts,
  attach: { floor: [0, floor, 0], ...seats },
  similar,
});

/** A road piece, with the points where other pieces join it. */
const joins = (parts: Part[], ends: [x: number, z: number][]): Entry => ({
  parts,
  attach: Object.fromEntries(ends.map(([x, z], i) => [`road_${i + 1}`, [x, 0, z] as Vec3])),
});

const like = (similar: string, entry: Entry): Entry =>
  Array.isArray(entry) ? { parts: entry, similar } : { ...entry, similar };

// --- Common to every pack -------------------------------------------------------------------

const COMMON: Partial<Record<Category, Record<string, Entry>>> = {
  vehicle: {
    boat: craft(r.boat(4, 1.6, "#c8553d", true)),
    plane: craft(r.plane(4.2, "#e8b23a")),
    helicopter: craft(r.helicopter("#3f5f86")),
    train: craft(r.train(9, "#d8dde0", "#b5483a")),
  },
  animal: {
    dog: r.quadruped({
      height: 0.5,
      length: 0.65,
      color: "#b9814a",
      accent: "#7d522c",
      ears: "down",
    }),
    cat: r.quadruped({ height: 0.3, length: 0.45, color: "#8d8f96", accent: "#6c6e75" }),
    horse: r.quadruped({ height: 1.5, length: 1.7, color: "#7a4b2b", accent: "#3b2416" }),
    cow: r.quadruped({
      height: 1.35,
      length: 1.8,
      color: "#f0ebe3",
      accent: "#4a3a33",
      ears: "down",
    }),
    pig: r.quadruped({ height: 0.65, length: 1, color: "#eaa6a6", accent: "#d98888" }),
    sheep: r.quadruped({
      height: 0.8,
      length: 0.95,
      color: "#f3efe6",
      accent: "#4b4542",
      ears: "down",
      fluffy: true,
    }),
    chicken: r.bird(0.42, "#f2eee4"),
    bird: r.bird(0.22, "#4c86c6"),
    fish: [
      sphere("#ef8b3c", [0.14, 0.24, 0.4], [0, 0.12, 0.04], { paint: true }),
      box("#ef8b3c", [0.04, 0.2, 0.14], [0, 0.12, -0.2], { paint: true }),
    ],
    wolf: r.quadruped({ height: 0.75, length: 1.05, color: "#70757d", accent: "#4d5158" }),
  },
  furniture: {
    chair: sit(r.seat(0.46, { back: 0.5 })),
    table: r.table(1.4, 0.75, 0.8),
    sofa: sit(
      r.seat(2.3, { back: 0.42, arms: true, soft: true, height: 0.42, depth: 0.85 }),
      0.42,
      1.98,
      0.85,
    ),
    bed: {
      parts: r.bed(),
      attach: { seat: [-0.36, 0.54, 0.825], seat_2: [0.36, 0.54, 0.825], lie: [0, 0.54, 0] },
    },
    desk: [
      ...r.table(1.3, 0.75, 0.65),
      box(WOOD, [0.4, 0.5, 0.55], [0.4, 0.45, 0], { paint: true }),
    ],
    shelf: [
      box(DARK_WOOD, [1, 1.8, 0.04], [0, 0.9, -0.14]),
      ...[0.03, 0.5, 0.97, 1.44, 1.78].map((y) => box(WOOD, [1, 0.04, 0.32], [0, y, 0])),
      ...[1, -1].map((s) => box(WOOD, [0.04, 1.8, 0.32], [s * 0.48, 0.9, 0])),
      box("#b0413e", [0.3, 0.26, 0.2], [-0.25, 0.65, 0]),
      box("#3f7cac", [0.36, 0.28, 0.2], [0.2, 1.13, 0]),
    ],
    wardrobe: r.cabinet(1.2, 2, 0.6, DARK_WOOD, { columns: 2, front: WOOD }),
    bench: sit(r.seat(1.6, { back: 0.4 }), 0.45, 1.6),
    stool: sit(r.seat(0.36, { height: 0.5, depth: 0.36 }), 0.5, 0.36, 0.36),
    lamp_floor: r.lamp(1.4, 0.42),
    tv: [
      box(DARK_WOOD, [1.4, 0.45, 0.4], [0, 0.225, 0]),
      box(DARK, [1.2, 0.7, 0.06], [0, 0.84, 0]),
      box("#4f90b8", [1.12, 0.62, 0.02], [0, 0.84, 0.035], { glow: true }),
    ],
    computer: {
      parts: [
        box(DARK, [0.2, 0.02, 0.16], [0, 0.01, 0]),
        box(DARK, [0.04, 0.14, 0.04], [0, 0.08, -0.02]),
        box(DARK, [0.56, 0.34, 0.04], [0, 0.31, 0]),
        box("#6fb3d9", [0.52, 0.3, 0.02], [0, 0.31, 0.015], { glow: true }),
        box(WHITE, [0.42, 0.02, 0.14], [0, 0.01, 0.22]),
      ],
      attach: { keyboard: [0, 0.02, 0.18] },
    },
  },
  kitchen: {
    fridge: r.cabinet(0.75, 1.8, 0.7, "#dfe4e8", { rows: 2, front: "#f3f6f8" }),
    stove: [
      ...r.cabinet(0.7, 0.88, 0.62, "#d7dadd", { front: DARK }),
      ...corners(cylinder(DARK, [0.2, 0.03, 0.2], [0.17, 0.895, 0.14])),
    ],
    sink: [
      ...r.cabinet(0.9, 0.85, 0.6, WOOD, { columns: 2 }),
      box(METAL, [0.5, 0.04, 0.36], [0, 0.87, 0.04]),
      box(METAL, [0.04, 0.28, 0.04], [0, 1.01, -0.2]),
      box(METAL, [0.04, 0.04, 0.2], [0, 1.13, -0.12]),
    ],
    plate: [cylinder(WHITE, [0.26, 0.025, 0.26], [0, 0.0125, 0], { paint: true })],
    cup: grip(0.055, [cylinder("#d9574c", [0.09, 0.11, 0.09], [0, 0.055, 0], { paint: true })]),
    bottle: grip(0.12, [
      cylinder("#3e8f5c", [0.09, 0.22, 0.09], [0, 0.11, 0], { paint: true }),
      cylinder("#3e8f5c", [0.035, 0.1, 0.035], [0, 0.27, 0], { paint: true }),
    ]),
    pan: [
      cylinder(DARK, [0.3, 0.06, 0.3], [0, 0.03, 0]),
      box(DARK_WOOD, [0.04, 0.03, 0.26], [0, 0.05, 0.27]),
    ],
  },
  handheld: {
    laptop: {
      parts: [
        box("#59616f", [0.35, 0.018, 0.24], [0, 0.009, 0], { paint: true }),
        box(DARK, [0.3, 0.004, 0.12], [0, 0.02, -0.03]),
        box("#59616f", [0.35, 0.235, 0.012], [0, 0.13, -0.145], {
          turn: { axis: "x", angle: -14 },
          paint: true,
        }),
        box("#9fd8ff", [0.325, 0.205, 0.006], [0, 0.131, -0.136], {
          turn: { axis: "x", angle: -14 },
          glow: true,
        }),
        box("#cfe9ff", [0.05, 0.05, 0.004], [0, 0.135, -0.153], {
          turn: { axis: "x", angle: -14 },
          glow: true,
        }),
      ],
      attach: { keyboard: [0, 0.02, -0.02] },
    },
    // The handle has a gap that fingers fit through.
    mug: gripAt(
      [0.089, 0.06, 0],
      [
        cylinder("#e9e4d8", [0.1, 0.12, 0.1], [0, 0.06, 0], { paint: true }),
        cylinder("#3b2417", [0.084, 0.004, 0.084], [0, 0.121, 0]),
        ...[0.016, 0.104].map((y) =>
          box("#e9e4d8", [0.052, 0.013, 0.02], [0.068, y, 0], { paint: true }),
        ),
        box("#e9e4d8", [0.013, 0.098, 0.02], [0.089, 0.06, 0], { paint: true }),
      ],
    ),
    marshmallow_stick: grip(0.06, [
      cylinder(WOOD, [0.018, 0.7, 0.018], [0, 0.35, 0]),
      cylinder("#fbf6ec", [0.07, 0.08, 0.07], [0, 0.69, 0]),
    ]),
    phone: [
      box(DARK, [0.08, 0.02, 0.16], [0, 0.01, 0]),
      box("#7fc4e8", [0.07, 0.005, 0.14], [0, 0.0225, 0], { glow: true }),
    ],
    book: r.book("#8c3b4a"),
    bag: grip(0.45, [
      box("#3d6b8e", [0.36, 0.42, 0.2], [0, 0.21, 0], { paint: true }),
      box(DARK, [0.16, 0.06, 0.04], [0, 0.45, 0]),
    ]),
    box_small: [
      box("#b98d5c", [0.4, 0.32, 0.4], [0, 0.16, 0], { paint: true }),
      box("#d9c39a", [0.08, 0.01, 0.4], [0, 0.325, 0]),
    ],
    ball: [sphere("#e2543f", [0.24, 0.24, 0.24], [0, 0.12, 0], { paint: true })],
    sword_generic: tool(1, "blade"),
    torch: grip(0.15, [
      cylinder(DARK_WOOD, [0.06, 0.5, 0.06], [0, 0.25, 0]),
      cone("#ffae3d", [0.14, 0.22, 0.14], [0, 0.6, 0], { glow: true, flame: true }),
    ]),
    kite: {
      parts: r.kite("#e8663c"),
      attach: { grip: [0, 0.45, 0], string: [0, 0.6, 0] },
    },
    umbrella: grip(0.1, [
      cylinder(DARK, [0.03, 0.85, 0.03], [0, 0.425, 0]),
      cone("#5a68b8", [1, 0.28, 1], [0, 0.94, 0], { paint: true }),
    ]),
    flowers: grip(
      0.07,
      r.sprigs(["#e66a8c", "#f2c14e", "#a678d8"], true).map((p) => ({
        ...p,
        at: [p.at[0] * 0.3, p.at[1], p.at[2] * 0.3],
      })),
    ),
    gift_box: [
      box("#c9485b", [0.34, 0.24, 0.34], [0, 0.12, 0], { paint: true }),
      box("#f4d36b", [0.07, 0.24, 0.35], [0, 0.12, 0]),
      box("#f4d36b", [0.35, 0.24, 0.07], [0, 0.12, 0]),
      ...hinged({ at: [0, 0.24, -0.18], axis: "x", angle: -110 }, [
        box("#c9485b", [0.37, 0.065, 0.37], [0, 0.27, 0], { paint: true }),
        box("#f4d36b", [0.07, 0.07, 0.375], [0, 0.272, 0]),
        box("#f4d36b", [0.375, 0.07, 0.07], [0, 0.272, 0]),
        sphere("#f4d36b", [0.2, 0.1, 0.12], [0, 0.35, 0]),
      ]),
    ],
    key: [
      cylinder("#d4a93c", [0.08, 0.02, 0.08], [0, 0.01, -0.06]),
      box("#d4a93c", [0.02, 0.02, 0.14], [0, 0.01, 0.04]),
      box("#d4a93c", [0.05, 0.02, 0.02], [0.02, 0.01, 0.1]),
    ],
    food_item: [
      cylinder(WHITE, [0.26, 0.02, 0.26], [0, 0.01, 0]),
      sphere("#c98a45", [0.2, 0.14, 0.16], [0, 0.09, 0], { paint: true }),
    ],
    tool_hammer: tool(0.35, "hammer"),
    tool_pickaxe: tool(0.8, "pick"),
    tool_axe: tool(0.75, "axe"),
  },
  outdoor: {
    stairs: {
      parts: r.stairs(6, 1.5, "#a68a6d"),
      attach: { bottom: [0, 0, 1.9], top: [0, 1.2, -0.7] },
    },
    fence: [
      ...[-0.9, 0, 0.9].map((x) => box(WOOD, [0.1, 1, 0.1], [x, 0.5, 0], { paint: true })),
      ...[0.35, 0.75].map((y) => box(WOOD, [2, 0.12, 0.05], [0, y, 0.06], { paint: true })),
    ],
    gate: [
      ...[1, -1].map((s) => box(DARK_WOOD, [0.16, 1.3, 0.16], [s * 0.72, 0.65, 0])),
      ...hinged({ at: [-0.64, 0, 0], axis: "y", angle: 95 }, [
        ...[0.3, 0.65, 1].map((y) => box(WOOD, [1.28, 0.12, 0.06], [0, y, 0], { paint: true })),
        ...[-0.5, 0.5].map((x) => box(WOOD, [0.1, 0.9, 0.05], [x, 0.65, 0], { paint: true })),
      ]),
    ],
    chest: [
      box(WOOD, [0.8, 0.4, 0.5], [0, 0.2, 0], { paint: true }),
      box("#3a2418", [0.7, 0.02, 0.4], [0, 0.405, 0]),
      ...[
        [-0.2, 0.03],
        [0.05, -0.07],
        [0.22, 0.06],
        [-0.02, 0.1],
      ].map(([x, z]) => sphere("#f2c14e", [0.2, 0.08, 0.18], [x!, 0.43, z!])),
      ...hinged({ at: [0, 0.4, -0.25], axis: "x", angle: -105 }, [
        ...[1, -1].map((s) => box(WOOD, [0.04, 0.2, 0.5], [s * 0.38, 0.5, 0], { paint: true })),
        ...[1, -1].map((s) => box(WOOD, [0.72, 0.2, 0.04], [0, 0.5, s * 0.23], { paint: true })),
        box(WOOD, [0.8, 0.04, 0.5], [0, 0.62, 0], { paint: true }),
        ...[1, -1].map((s) => box(METAL, [0.07, 0.245, 0.52], [s * 0.25, 0.525, 0])),
        box("#d4a93c", [0.12, 0.14, 0.03], [0, 0.45, 0.265]),
      ]),
    ],
    mailbox: r.post(
      1,
      [box("#c2453c", [0.26, 0.26, 0.46], [0, 1.12, 0.05], { paint: true })],
      WOOD,
    ),
    bin: [
      cylinder("#51705f", [0.46, 0.8, 0.46], [0, 0.4, 0], { paint: true }),
      cylinder(DARK, [0.5, 0.07, 0.5], [0, 0.835, 0]),
    ],
    street_lamp: r.lamp(3.4, 0.5),
    sign: r.signpost("#4d8a5f"),
    crate: [
      box(WOOD, [0.8, 0.8, 0.8], [0, 0.4, 0], { paint: true }),
      ...[0.06, 0.74].map((y) => box(DARK_WOOD, [0.84, 0.1, 0.84], [0, y, 0])),
    ],
    barrel: [
      cylinder(WOOD, [0.6, 0.9, 0.6], [0, 0.45, 0], { paint: true }),
      ...[0.2, 0.7].map((y) => cylinder(METAL, [0.63, 0.06, 0.63], [0, y, 0])),
    ],
    campfire: [
      ...[0, 60, 120].map((angle) =>
        box(DARK_WOOD, [0.9, 0.13, 0.13], [0, 0.07, 0], { turn: { axis: "y", angle } }),
      ),
      cone("#ff8a2b", [0.45, 0.6, 0.45], [0, 0.42, 0], { glow: true, flame: true }),
      cone("#ffd75a", [0.25, 0.4, 0.25], [0.05, 0.36, 0.12], { glow: true, flame: true }),
    ],
    tent: [
      ...[1, -1].map((s) =>
        box("#d98a3d", [2, 0.06, 2.4], [s * 0.62, 0.8, 0], {
          turn: { axis: "z", angle: -s * 52 },
          paint: true,
        }),
      ),
      box(DARK, [0.9, 1, 0.04], [0, 0.5, -0.9]),
    ],
    well: [
      cylinder("#8a8d90", [1.3, 0.8, 1.3], [0, 0.4, 0]),
      cylinder("#2f6f94", [1.05, 0.04, 1.05], [0, 0.82, 0]),
      ...[1, -1].map((s) => box(DARK_WOOD, [0.1, 1.5, 0.1], [s * 0.6, 1.45, 0])),
      cone("#8f3f35", [1.9, 0.6, 1.9], [0, 2.45, 0], { paint: true }),
    ],
    bridge_small: [
      box(WOOD, [1.8, 0.14, 3.6], [0, 0.2, 0]),
      ...corners(box(DARK_WOOD, [0.12, 1, 0.12], [0.84, 0.5, 1.6])),
      ...[1, -1].map((s) => box(DARK_WOOD, [0.08, 0.1, 3.4], [s * 0.84, 0.95, 0])),
    ],
  },
  opening: {
    door: [
      ...[1, -1].map((s) => box(DARK_WOOD, [0.1, 2.15, 0.16], [s * 0.5, 1.075, 0])),
      box(DARK_WOOD, [1.1, 0.1, 0.16], [0, 2.2, 0]),
      ...hinged({ at: [-0.45, 0, 0], axis: "y", angle: 100 }, [
        box(WOOD, [0.9, 2.14, 0.06], [0, 1.07, 0], { paint: true }),
        sphere("#d4a93c", [0.08, 0.08, 0.1], [0.34, 1.05, 0.06]),
      ]),
    ],
    window: [
      box(WHITE, [1.3, 1.3, 0.08], [0, 0.65, 0], { paint: true }),
      ...corners(box(GLASS, [0.54, 0.54, 0.1], [0.29, 0.94, 0])).slice(0, 2),
      ...[1, -1].map((s) => box(GLASS, [0.54, 0.54, 0.1], [s * 0.29, 0.36, 0])),
    ],
  },
  light: {
    lamp: r.lamp(0.35, 0.26),
    lantern: grip(0.44, [
      box(DARK, [0.24, 0.04, 0.24], [0, 0.02, 0]),
      box(LIGHT, [0.17, 0.24, 0.17], [0, 0.16, 0], { glow: true }),
      cone(DARK, [0.28, 0.12, 0.28], [0, 0.34, 0]),
      ...[1, -1].map((s) => box(DARK, [0.012, 0.1, 0.012], [s * 0.065, 0.39, 0])),
      box(DARK, [0.14, 0.016, 0.016], [0, 0.44, 0]),
    ]),
    candle: [
      cylinder(WHITE, [0.07, 0.18, 0.07], [0, 0.09, 0], { paint: true }),
      cone("#ffbe4a", [0.035, 0.08, 0.035], [0, 0.22, 0], { glow: true, flame: true }),
    ],
  },
  nature: {
    tree_oak: r.tree(4.2, "round"),
    tree_pine: r.tree(5, "pine", { leaf: "#33694a" }),
    tree_palm: r.tree(4.5, "palm", { leaf: "#5fa64a", trunk: "#9b7a52" }),
    tree_birch: r.tree(4.6, "round", { leaf: "#8fb84e", trunk: "#e6e2d8" }),
    bush: r.bush(1.2, 0.85),
    flower_patch: r.sprigs(["#e66a8c", "#f2c14e", "#f4f0e6"], true),
    grass_patch: r.sprigs([], false),
    rock_small: r.rock(0.5, 0.32),
    rock_large: r.rock(1.7, 1.2),
    log: sit(
      [cylinder("#6d4a2f", [0.42, 1.6, 0.42], [0, 0.21, 0], { turn: { axis: "z", angle: 90 } })],
      0.42,
      1.6,
      0.42,
    ),
    mushroom: [
      cylinder(WHITE, [0.1, 0.2, 0.1], [0, 0.1, 0]),
      sphere("#cf4436", [0.32, 0.2, 0.32], [0, 0.24, 0], { paint: true }),
    ],
    cactus: [
      cylinder("#4f8f57", [0.4, 1.9, 0.4], [0, 0.95, 0], { paint: true }),
      ...[1, -1].flatMap((s) => [
        box("#4f8f57", [0.5, 0.22, 0.22], [s * 0.4, 0.9 + s * 0.15, 0], { paint: true }),
        cylinder("#4f8f57", [0.22, 0.7, 0.22], [s * 0.6, 1.15 + s * 0.15, 0], { paint: true }),
      ]),
    ],
    water_plane: [box("#3f8fc4", [6, 0.03, 4], [0, 0.015, 0], { paint: true, alpha: 0.85 })],
    cloud: [
      sphere(WHITE, [2.4, 1, 1.2], [0, 6, 0]),
      sphere(WHITE, [1.5, 0.9, 1], [1.1, 5.85, 0]),
      sphere(WHITE, [1.5, 0.8, 1], [-1.1, 5.85, 0]),
    ],
  },
  building: {
    house_small: house({ size: [5, 2.8, 4], wall: "#e8d6b0", roof: "gable" }),
    house_large: house({
      size: [8, 5.4, 5.5],
      wall: "#d9c7b8",
      roof: "gable",
      roofColor: "#5d6d80",
      floors: 2,
      columns: 5,
    }),
    apartment_block: house({
      size: [10, 12, 7],
      wall: "#c98f6b",
      roof: "flat",
      roofColor: "#6b5a50",
      floors: 4,
      columns: 5,
    }),
    shop: house({ size: [6, 3.6, 5], wall: "#f0e4cd", roof: "flat", sign: "#3f8f84" }),
    school: house({
      size: [13, 6.4, 6],
      wall: "#c96f55",
      roof: "flat",
      floors: 2,
      columns: 7,
      sign: "#f4ead2",
    }),
    hospital: house({
      size: [12, 9, 7],
      wall: "#eef2f4",
      roof: "flat",
      roofColor: "#a9b5bd",
      floors: 3,
      columns: 5,
      sign: "#d94a4a",
    }),
    police_station: house({
      size: [9, 6, 6],
      wall: "#b9c3d1",
      roof: "flat",
      roofColor: "#44557a",
      floors: 2,
      columns: 5,
      sign: "#34508f",
    }),
    castle: {
      parts: [
        ...r.building({
          size: [9, 6, 7],
          wall: "#9a9ca3",
          roof: "battlements",
          floors: 2,
          columns: 5,
        }),
        ...[1, -1].flatMap((s) =>
          r.shift(
            [
              cylinder("#8b8d95", [2.4, 8, 2.4], [0, 4, 0]),
              cone("#54609a", [3, 2.6, 3], [0, 9.3, 0], { paint: true }),
            ],
            s * 4.8,
            3,
          ),
        ),
      ],
      attach: {
        door_front: [0, 0, 4.3],
        entrance_inside: [0, 0, 2.5],
        window_front: [3, 0, 4.1],
        roof: [0, 6, 0],
      },
    },
    barn: house({
      size: [7, 4, 8],
      wall: "#a93f35",
      roof: "gable",
      roofColor: "#5a4a45",
      wideDoor: true,
    }),
    tower: house({
      size: [3.2, 9, 3.2],
      wall: "#a4a39e",
      roof: "cone",
      roofColor: "#54609a",
      floors: 3,
      columns: 1,
    }),
    office_building: house({
      size: [10, 16, 8],
      wall: "#7f95a8",
      roof: "flat",
      roofColor: "#4c5a68",
      floors: 6,
      columns: 5,
    }),
    cafe: house({ size: [6, 3.4, 5], wall: "#f2dfc3", roof: "flat", sign: "#b0503c" }),
    garage: house({ size: [5, 3, 6], wall: "#b8b5ad", roof: "flat", wideDoor: true }),
  },
  room: {
    room_bedroom: r.room("#b9cfe0", WOOD, [
      ...r.shift(r.bed(), -2, -1.2),
      ...r.shift(r.cabinet(1.2, 2, 0.6, DARK_WOOD, { columns: 2, front: WOOD }), 2.6, -2),
    ]),
    room_living: r.room("#ead9bd", WOOD, [
      ...r.shift(
        r.seat(2, { back: 0.42, arms: true, soft: true, height: 0.42, depth: 0.85 }),
        -1.2,
        -1.8,
      ),
      ...r.shift(r.lamp(1.4, 0.42), 0.5, -2),
    ]),
    room_kitchen: r.room("#f0ead8", "#c9c2b5", [
      ...r.shift(r.cabinet(2.6, 0.9, 0.6, WOOD, { columns: 4 }), -1.6, -2),
      ...r.shift(r.cabinet(0.75, 1.8, 0.7, "#dfe4e8", { rows: 2 }), 2.8, -2),
    ]),
    room_classroom: r.room("#dfe3cf", WOOD, [
      box("#2f5d4a", [2.6, 1.1, 0.06], [-1.2, 1.7, -2.34]),
      ...r.shift(r.table(1.4, 0.75, 0.6), -1.2, -1.5),
    ]),
    room_office: r.room("#d3dae0", "#6f7f8c", [
      ...r.shift(r.table(1.6, 0.75, 0.7), -1.6, -1.7),
      ...r.shift(r.cabinet(0.9, 1.3, 0.5, METAL, { rows: 4 }), 2.6, -2),
    ]),
    room_shop: r.room("#efe0c8", "#c8b79c", [
      ...r.shift(r.cabinet(2, 1, 0.6, WOOD, { columns: 3 }), -1.6, -1.6),
      ...r.shift(r.cabinet(1, 1.8, 0.4, DARK_WOOD, { rows: 4, front: "#e0a94f" }), 2.7, -2.1),
    ]),
  },
};

// --- Extras for particular packs --------------------------------------------------------------

const blocks: Record<string, Entry> = {
  block_grass: r.block("#7d5a3c", "#6aa84f"),
  block_dirt: r.block("#7d5a3c"),
  block_stone: r.block("#85878a"),
  block_cobble: r.block("#74767a"),
  block_sand: r.block("#dcca92"),
  block_gravel: r.block("#8d8680"),
  block_wood_log: r.block("#6d4a2f"),
  block_planks: r.block("#b58653"),
  block_leaves: r.block("#4c8a3f"),
  block_glass: r.clearBlock("#b9e3f0"),
  block_brick: r.block("#a5523f"),
  block_water: r.clearBlock("#3f86cc"),
  block_lava: [box("#f0641e", [1, 1, 1], [0, 0.5, 0], { glow: true })],
  block_ore_coal: r.ore("#26272b"),
  block_ore_iron: r.ore("#d3a27c"),
  block_ore_gold: r.ore("#f0c63f"),
  block_ore_gem: r.ore("#b04fd0"),
  block_snow: r.block("#f2f6fa"),
  block_ice: r.clearBlock("#a4d4f2"),
  block_obsidian_dark: r.block("#2a2138"),
  block_wool: r.block("#ece8df"),
  block_crafting: r.block("#a1703f", "#d4b078"),
  block_furnace: [
    ...r.block("#6d6f74"),
    box("#f08a2e", [0.5, 0.35, 0.04], [0, 0.35, 0.5], { glow: true }),
  ],
  block_chest: like("chest", [
    box("#a86f32", [1, 0.66, 1], [0, 0.33, 0]),
    box("#3a2418", [0.86, 0.02, 0.86], [0, 0.665, 0]),
    ...hinged({ at: [0, 0.66, -0.5], axis: "x", angle: -100 }, [
      box("#8a5a28", [1, 0.34, 1], [0, 0.84, 0]),
      box("#d4b13c", [0.16, 0.22, 0.06], [0, 0.72, 0.52]),
    ]),
  ]),
  block_torch: like("torch", [
    box(DARK_WOOD, [0.14, 0.6, 0.14], [0, 0.3, 0]),
    box("#ffc04a", [0.16, 0.16, 0.16], [0, 0.68, 0], { glow: true }),
  ]),
  block_door: like(
    "door",
    hinged({ at: [-0.5, 0, 0], axis: "y", angle: 90 }, [
      box("#a1703f", [1, 2, 0.2], [0, 1, 0], { paint: true }),
    ]),
  ),
  block_bed: like("bed", [
    box(WOOD, [1, 0.3, 2], [0, 0.15, 0]),
    box("#4f7fc0", [1, 0.25, 1.4], [0, 0.42, 0.3], { paint: true }),
    box(WHITE, [1, 0.25, 0.6], [0, 0.42, -0.7]),
  ]),
  block_tnt_generic: like("barrel", [
    ...r.block("#e08a2e"),
    box(DARK, [1.02, 0.22, 1.02], [0, 0.5, 0]),
    cylinder(WHITE, [0.08, 0.25, 0.08], [0.2, 1.12, 0]),
  ]),
};

const obbyPad = (color: string, size = 2): Part[] => [
  box(color, [size, 0.3, size], [0, 0.15, 0], { paint: true }),
];

const EXTRAS: Partial<Record<Pack, Partial<Record<Category, Record<string, Entry>>>>> = {
  voxel: {
    block: Object.fromEntries(
      Object.entries(blocks).map(([id, entry]) => [
        id,
        Array.isArray(entry) ? like("crate", entry) : entry,
      ]),
    ),
    creature: {
      mob_zombie_generic: r.biped(1.8, "#5f7f96", "#8aa26b"),
      mob_skeleton_generic: r.biped(1.8, "#d8d3c4", "#eae6da", 0.7),
      mob_slime: [
        box("#8f6fd6", [1, 0.8, 1], [0, 0.4, 0], { paint: true, alpha: 0.85 }),
        ...[1, -1].map((s) => box(DARK, [0.14, 0.18, 0.04], [s * 0.22, 0.5, 0.51])),
      ],
      mob_spider_generic: [
        box("#4a4256", [0.9, 0.4, 1], [0, 0.45, -0.2], { paint: true }),
        box("#5d536c", [0.5, 0.35, 0.4], [0, 0.45, 0.5]),
        ...[1, -1].flatMap((s) =>
          [-0.5, -0.17, 0.17, 0.5].map((z) =>
            box("#332d3d", [0.9, 0.08, 0.08], [s * 0.8, 0.291, z], {
              turn: { axis: "z", angle: -s * 35 },
            }),
          ),
        ),
      ],
      mob_golem_generic: r.biped(2.6, "#8b8f7a", "#6f7363", 1.5),
    },
    item: {
      sword: like("sword_generic", tool(1, "blade")),
      pickaxe: like("tool_pickaxe", tool(0.8, "pick")),
      axe: like("tool_axe", tool(0.75, "axe")),
      shovel: like("tool_axe", tool(0.8, "spade")),
      bow: like("sword_generic", [
        ...[1, -1].map((s) =>
          box(WOOD, [0.06, 0.05, 0.55], [0.08, 0.025, s * 0.25], {
            turn: { axis: "y", angle: -s * 25 },
          }),
        ),
        box(WHITE, [0.015, 0.02, 1], [-0.04, 0.025, 0]),
      ]),
      apple: like("food_item", [
        box("#d0392e", [0.2, 0.2, 0.2], [0, 0.1, 0], { paint: true }),
        box(DARK_WOOD, [0.03, 0.08, 0.03], [0, 0.24, 0]),
      ]),
      bread: like("food_item", [box("#c98a45", [0.36, 0.14, 0.18], [0, 0.07, 0], { paint: true })]),
    },
  },
  brick: {
    build_piece: {
      brick_1x1: like("crate", r.studded(1, 1, 0.6, "#d9463b")),
      brick_2x2: like("crate", r.studded(2, 2, 0.6, "#f0b429")),
      brick_2x4: like("crate", r.studded(4, 2, 0.6, "#3c78d8")),
      plate_flat: like("crate", r.studded(4, 2, 0.2, "#5aa84f")),
      slope: like("crate", [
        box("#d9463b", [1, 0.2, 1], [0, 0.1, 0], { paint: true }),
        box("#d9463b", [1, 0.16, 1.12], [0, 0.43, 0], {
          turn: { axis: "x", angle: 28 },
          paint: true,
        }),
      ]),
      wedge: like("crate", [
        box("#9457c9", [1, 0.3, 1], [0, 0.15, 0], { paint: true }),
        box("#9457c9", [1, 0.3, 0.5], [0, 0.45, -0.25], { paint: true }),
      ]),
      cylinder: like("barrel", [cylinder("#f08a2e", [1, 1, 1], [0, 0.5, 0], { paint: true })]),
      baseplate: like("crate", r.studded(8, 8, 0.1, "#5aa84f")),
    },
    platform: {
      platform_static: obbyPad("#4f8fe0"),
      platform_moving: [...obbyPad("#8a5fd0"), box(WHITE, [1.2, 0.02, 0.2], [0, 0.31, 0])],
      kill_brick: [box("#ff5a2b", [2, 0.3, 2], [0, 0.15, 0], { glow: true })],
      checkpoint_pad: r.pad("#4b5563", 2, 2, "#5ee08a", true),
      spinner: [
        cylinder(METAL, [0.4, 1, 0.4], [0, 0.5, 0]),
        box("#e0443a", [4, 0.24, 0.24], [0, 0.8, 0], { paint: true }),
      ],
      jump_pad: r.pad("#4b5563", 1.6, 1.6, "#ffd23f", true),
      ladder: [
        ...[1, -1].map((s) => box("#f0b429", [0.1, 3, 0.1], [s * 0.35, 1.5, 0], { paint: true })),
        ...[0.3, 0.8, 1.3, 1.8, 2.3, 2.8].map((y) => box(METAL, [0.7, 0.07, 0.07], [0, y, 0])),
      ],
      conveyor: [
        box(DARK, [1.4, 0.3, 3], [0, 0.15, 0]),
        ...[-1, 0, 1].map((z) => box("#f0c63f", [1, 0.02, 0.24], [0, 0.31, z])),
      ],
      spawn_pad: r.pad("#8c96a3", 2.4, 2.4, "#6fc3ff", true),
      podium: [
        box("#f0c63f", [1, 1, 1], [0, 0.5, 0]),
        box("#c3cad1", [1, 0.7, 1], [-1, 0.35, 0]),
        box("#c98a52", [1, 0.45, 1], [1, 0.225, 0]),
      ],
      shop_counter: like("table", r.cabinet(2.2, 1, 0.8, "#3c9e8f", { columns: 3 })),
      coin: like("key", [cylinder("#f5c83a", [0.5, 0.08, 0.5], [0, 0.25, 0], flatPart)]),
      gem_pickup: like("key", [
        cone("#4fd0e0", [0.4, 0.28, 0.4], [0, 0.44, 0], { paint: true }),
        cone("#3bb4c9", [0.4, 0.3, 0.4], [0, 0.15, 0], {
          turn: { axis: "x", angle: 180 },
          paint: true,
        }),
      ]),
      trophy: like("cup", [
        box(DARK_WOOD, [0.3, 0.12, 0.3], [0, 0.06, 0]),
        cylinder("#f0c63f", [0.07, 0.2, 0.07], [0, 0.22, 0]),
        cylinder("#f0c63f", [0.3, 0.28, 0.3], [0, 0.46, 0]),
        ...[1, -1].map((s) => box("#f0c63f", [0.12, 0.05, 0.05], [s * 0.2, 0.5, 0])),
      ]),
    },
    vehicle: {
      kart: car({
        length: 1.9,
        width: 1.2,
        body: 0.28,
        cabin: 0.4,
        open: true,
        span: [0.2, 0.62],
        color: "#e0443a",
        wheel: 0.45,
      }),
      boat_toy: craft(r.boat(2.8, 1.25, "#3c78d8", false), "boat"),
      plane_toy: craft(r.plane(3.4, "#e0443a"), "plane"),
    },
  },
  urban: {
    vehicle: {
      car_sedan: car({ length: 4.4, cabin: 0.88, span: [0.2, 0.68], color: "#4c6f94" }),
      car_sports: car(
        { length: 4.3, body: 0.5, cabin: 0.75, open: true, span: [0.22, 0.6], color: "#d23c2f" },
        "car_sedan",
      ),
      car_suv: car(
        {
          length: 4.6,
          body: 0.7,
          cabin: 0.9,
          span: [0.04, 0.7],
          color: "#3f5a4a",
          wheel: 0.78,
        },
        "car_sedan",
      ),
      car_taxi: car(
        {
          length: 4.4,
          cabin: 0.88,
          span: [0.2, 0.68],
          color: "#f2b92d",
          extras: [box(WHITE, [0.5, 0.16, 0.22], [0, 1.81, -0.2], { glow: true })],
        },
        "car_sedan",
      ),
      car_police: car(
        {
          length: 4.5,
          cabin: 0.88,
          span: [0.2, 0.68],
          color: "#e9edf2",
          extras: [
            ...r.siren(1.81, -0.2),
            ...[1, -1].map((s) => box("#2b4378", [0.02, 0.3, 2.2], [s * 0.91, 0.6, 0])),
          ],
        },
        "car_sedan",
      ),
      ambulance: car(
        {
          length: 5.4,
          width: 2,
          body: 0.8,
          cabin: 1.3,
          span: [0.02, 0.78],
          color: "#f4f5f2",
          wheel: 0.76,
          extras: r.siren(2.52, 1),
        },
        "van",
      ),
      fire_truck: car(
        {
          length: 7.4,
          width: 2.3,
          body: 1.3,
          cabin: 1,
          span: [0.7, 0.98],
          color: "#cc2f26",
          wheel: 0.95,
          extras: [...r.siren(2.75, 2.5), box(METAL, [0.7, 0.14, 5], [0, 1.85, -1.1])],
        },
        "truck",
      ),
      bus: car(
        {
          length: 9.5,
          width: 2.4,
          body: 1.1,
          cabin: 1.4,
          span: [0.01, 0.99],
          color: "#3d82a8",
          wheel: 0.95,
        },
        "truck",
      ),
      truck: car({
        length: 7,
        width: 2.3,
        body: 0.7,
        cabin: 1.2,
        span: [0.74, 0.98],
        color: "#4b7a5c",
        wheel: 0.95,
        extras: [box(WHITE, [2.3, 2, 4.9], [0, 2.13, -0.95])],
      }),
      van: car({
        length: 5,
        width: 1.95,
        body: 0.8,
        cabin: 1,
        span: [0.02, 0.8],
        color: "#d8d3c8",
        wheel: 0.72,
      }),
      motorbike: ride(r.cycle(2.1, "#2f3440", 0.62, true), 0.85),
      bicycle: ride(r.cycle(1.75, "#3c8f7d", 0.68, false), 0.9),
      boat_speed: craft(r.boat(5.5, 2, "#e9ecef", true), "boat"),
    },
    road: {
      road_straight: joins(
        r.road(
          6,
          10,
          [-3.5, 0, 3.5].map((z) => [0.15, 1.8, 0, z]),
        ),
        [
          [0, 5],
          [0, -5],
        ],
      ),
      road_curve: joins(
        r.road(6, 6, [
          [0.15, 1.5, 0, 2],
          [1.5, 0.15, 2, 0],
        ]),
        [
          [0, 3],
          [3, 0],
        ],
      ),
      road_intersection: joins(
        r.road(10, 10, [
          [3, 0.3, 0, 4.2],
          [3, 0.3, 0, -4.2],
          [0.3, 3, 4.2, 0],
          [0.3, 3, -4.2, 0],
        ]),
        [
          [0, 5],
          [0, -5],
          [5, 0],
          [-5, 0],
        ],
      ),
      road_t_junction: joins(
        r.road(10, 8, [
          [3, 0.3, 0, 3.4],
          [0.3, 3, 4.2, 0],
          [0.3, 3, -4.2, 0],
        ]),
        [
          [0, 4],
          [5, 0],
          [-5, 0],
        ],
      ),
      crosswalk: joins(
        r.road(
          6,
          3,
          [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map((x) => [0.55, 2.6, x, 0]),
        ),
        [
          [0, 1.5],
          [0, -1.5],
        ],
      ),
      sidewalk: [
        box("#a9aba8", [2, 0.14, 6], [0, 0.07, 0]),
        ...[-2, 0, 2].map((z) => box("#8f918f", [2, 0.01, 0.05], [0, 0.145, z])),
      ],
      traffic_light: r.post(
        3,
        [
          box(DARK, [0.34, 1, 0.28], [0, 3.3, 0]),
          ...(
            [
              ["#e0433a", 3.6],
              ["#f0b429", 3.3],
              ["#4fc06a", 3],
            ] as const
          ).map(([color, y]) => sphere(color, [0.22, 0.22, 0.1], [0, y, 0.15], { glow: true })),
        ],
        DARK,
      ),
      stop_sign: r.post(2.1, [
        cylinder("#cf3630", [0.75, 0.06, 0.75], [0, 2, 0.08], flatPart),
        box(WHITE, [0.46, 0.12, 0.02], [0, 2, 0.12]),
      ]),
      street_sign: r.signpost("#2f6f4f", 1.1, 0.26, 2.7),
      parking_lot: r.road(
        10,
        6,
        [-4, -2, 0, 2, 4].map((x) => [0.12, 4.4, x, -0.6]),
      ),
      highway_section: r.road(
        12,
        12,
        [-4, 0, 4].flatMap((z) =>
          [-2, 2].map((x): [number, number, number, number] => [0.15, 2, x, z]),
        ),
        [1, -1].map((s) => box(METAL, [0.14, 0.7, 12], [s * 5.9, 0.35, 0])),
      ),
      bridge: r.road(
        6,
        12,
        [-4, 0, 4].map((z) => [0.15, 2, 0, z]),
        [
          ...[1, -1].map((s) => box("#a34a3c", [0.2, 1, 12], [s * 2.9, 0.5, 0])),
          ...corners(box("#a34a3c", [0.4, 5, 0.4], [2.9, 2.5, 3])),
        ],
      ),
      tunnel: r.road(
        6,
        8,
        [],
        [
          ...[1, -1].map((s) => box("#7a7d80", [0.8, 4, 8], [s * 3.2, 2, 0])),
          box("#6b6e72", [7.2, 0.8, 8], [0, 4.4, 0]),
        ],
      ),
    },
    city: {
      fire_hydrant: like("bin", [
        cylinder("#cf3630", [0.3, 0.65, 0.3], [0, 0.325, 0], { paint: true }),
        sphere("#cf3630", [0.32, 0.26, 0.32], [0, 0.68, 0], { paint: true }),
        box(METAL, [0.5, 0.14, 0.14], [0, 0.45, 0]),
      ]),
      bus_stop: like("bench", {
        parts: [
          box(GLASS, [3, 2.2, 0.06], [0, 1.1, -0.6]),
          box("#3f5a70", [3.2, 0.12, 1.5], [0, 2.4, 0], { paint: true }),
          ...[1, -1].map((s) => box(METAL, [0.08, 2.35, 0.08], [s * 1.5, 1.175, -0.6])),
          ...r.shift(r.seat(1.8), 0, -0.3),
        ],
        attach: { seat: [-0.36, 0.45, -0.275], seat_2: [0.36, 0.45, -0.275] },
      }),
      atm: r.machine("#3f6f9c", 0.85, 1.7, 0.6),
      vending_machine: r.machine("#c9403a"),
      phone_booth: [
        box(GLASS, [0.9, 2.2, 0.9], [0, 1.1, 0], { alpha: 0.5 }),
        ...corners(box("#3f7f6a", [0.1, 2.3, 0.1], [0.45, 1.15, 0.45], { paint: true })),
        box("#3f7f6a", [1.05, 0.2, 1.05], [0, 2.35, 0], { paint: true }),
        box(DARK, [0.3, 0.45, 0.14], [0, 1.3, -0.35]),
      ],
      newspaper_stand: r.cabinet(0.6, 1.1, 0.5, "#d99a2b", { front: GLASS }),
      dumpster: like("bin", [
        box("#3f6b4f", [1.9, 1.1, 1.1], [0, 0.65, 0], { paint: true }),
        box(DARK, [1.95, 0.1, 1.15], [0, 1.25, 0]),
        ...corners(box(DARK, [0.14, 0.1, 0.14], [0.8, 0.05, 0.4])),
      ]),
      cone: like("crate", [
        box("#e8672c", [0.4, 0.04, 0.4], [0, 0.02, 0]),
        cone("#e8672c", [0.3, 0.66, 0.3], [0, 0.37, 0], { paint: true }),
      ]),
      barrier: like("fence", [
        ...[1, -1].map((s) => box(METAL, [0.08, 1, 0.5], [s * 0.8, 0.5, 0])),
        box("#e8672c", [1.9, 0.28, 0.06], [0, 0.82, 0.05], { paint: true }),
        ...[-0.6, 0, 0.6].map((x) => box(WHITE, [0.24, 0.28, 0.02], [x, 0.82, 0.09])),
      ]),
      billboard: like("sign", [
        ...[1, -1].map((s) => box(METAL, [0.2, 3.4, 0.2], [s * 1.6, 1.7, 0])),
        box("#f0e6cf", [5, 2.4, 0.2], [0, 4.4, 0], { paint: true }),
        box("#e0a94f", [1.4, 1.4, 0.04], [-1.2, 4.4, 0.12]),
      ]),
      neon_sign: like(
        "sign",
        r.post(
          2.4,
          [
            box(DARK, [1.5, 0.8, 0.12], [0, 2.6, 0]),
            box("#ff4fa3", [1.2, 0.1, 0.06], [0, 2.8, 0.08], { glow: true }),
            box("#4fd8ff", [1.2, 0.1, 0.06], [0, 2.4, 0.08], { glow: true }),
          ],
          DARK,
        ),
      ),
      palm_tree_street: like("tree_palm", [
        box("#9a9c99", [1.2, 0.3, 1.2], [0, 0.15, 0]),
        ...r.shift(r.tree(5.5, "palm", { leaf: "#5fa64a", trunk: "#9b7a52" }), 0, 0),
      ]),
    },
    building: {
      skyscraper: like(
        "office_building",
        house({
          size: [10, 30, 10],
          wall: "#6f8aa3",
          roof: "flat",
          roofColor: "#465a6e",
          floors: 10,
          columns: 5,
        }),
      ),
      gas_station: like("garage", {
        parts: [
          ...r.shift(
            r.building({ size: [6, 3, 4], wall: "#e6e3da", roof: "flat", sign: "#d9534a" }),
            0,
            -4,
          ),
          box("#d9534a", [7, 0.4, 4], [0, 3.6, 1.6], { paint: true }),
          ...[1, -1].map((s) => box(METAL, [0.25, 3.4, 0.25], [s * 2.8, 1.7, 1.6])),
          ...[1, -1].map((s) => box("#f0ece2", [0.6, 1.5, 0.5], [s * 1.2, 0.75, 1.6])),
        ],
        attach: {
          door_front: [0, 0, -1.2],
          entrance_inside: [0, 0, -3],
          window_front: [2, 0, -1.4],
          roof: [0, 3, -4],
        },
      }),
      diner: like(
        "cafe",
        house({ size: [8, 3.4, 5], wall: "#d5dde2", roof: "flat", columns: 5, sign: "#d9436b" }),
      ),
      nightclub: like(
        "shop",
        house({ size: [8, 5, 7], wall: "#3a3350", roof: "flat", columns: 1, sign: "#c04fe0" }),
      ),
      bank: like("office_building", {
        parts: [
          ...r.building({ size: [9, 5.5, 6], wall: "#e3dccb", roof: "flat", roofColor: "#b5ac98" }),
          ...[-3.6, -1.6, 1.6, 3.6].map((x) => cylinder(WHITE, [0.6, 5.4, 0.6], [x, 2.7, 3.6])),
          box("#b5ac98", [9.3, 0.5, 1.6], [0, 5.65, 3.6]),
        ],
        attach: {
          door_front: [0, 0, 4.8],
          entrance_inside: [0, 0, 2],
          window_front: [3, 0, 4.6],
          roof: [0, 5.5, 0],
        },
      }),
      warehouse: like(
        "barn",
        house({ size: [12, 6, 9], wall: "#8d9aa3", roof: "flat", columns: 1, wideDoor: true }),
      ),
      motel: like(
        "apartment_block",
        house({
          size: [13, 5.6, 5],
          wall: "#e0b48c",
          roof: "flat",
          floors: 2,
          columns: 7,
          sign: "#4f9fb0",
        }),
      ),
      beach_house: like(
        "house_small",
        house({ size: [6, 3, 5], wall: "#a9d6d9", roof: "gable", roofColor: "#e8ddc4" }),
      ),
    },
  },
  realism: {
    vehicle: {
      car_sedan: car({ length: 4.4, cabin: 0.88, span: [0.2, 0.68], color: "#4c6f94" }),
    },
    set: {
      office_interior: like(
        "room_office",
        r.room("#dfe4e8", "#5f6f7c", [
          ...[-2, 0.2].flatMap((x) => r.shift(r.table(1.5, 0.75, 0.7), x, -1.6)),
          ...r.shift(r.cabinet(0.9, 1.3, 0.5, METAL, { rows: 4 }), 2.8, -2),
        ]),
      ),
      kitchen_modern: like(
        "room_kitchen",
        r.room("#eef0f1", "#8c8f92", [
          ...r.shift(
            r.cabinet(3.4, 0.9, 0.6, "#2f3942", { columns: 5, front: "#3d4954" }),
            -1.2,
            -2,
          ),
          ...r.shift(r.cabinet(1.8, 0.95, 0.8, "#2f3942", { columns: 2, front: "#e9e7e1" }), -1, 0),
          ...r.shift(r.cabinet(0.85, 1.9, 0.7, "#a5adb3", { rows: 2, front: "#b9c0c5" }), 2.8, -2),
        ]),
      ),
      forest_dense: like("tree_pine", [
        ...r.shift(r.tree(6, "pine", { leaf: "#2f5f43" }), -2.6, -0.6),
        ...r.shift(r.tree(5, "round"), 0, 0.5),
        ...r.shift(r.tree(6.5, "pine", { leaf: "#2b573d" }), 2.4, -0.4),
        ...r.shift(r.tree(5.4, "pine", { leaf: "#33694a" }), 0.8, -2.2),
      ]),
      mountain_terrain: like("rock_large", [
        cone("#7d8287", [18, 10, 12], [0, 5, 0], { paint: true }),
        cone("#f1f4f7", [5.4, 3, 3.6], [0, 8.55, 0]),
        cone("#6e7378", [11, 6, 9], [7, 3, 1]),
      ]),
    },
  },
  anime: {
    building: {
      school_building_jp: like(
        "school",
        house({
          size: [14, 8.4, 6],
          wall: "#f3efe2",
          roof: "flat",
          roofColor: "#b9c4c9",
          floors: 3,
          columns: 7,
        }),
      ),
      shrine_small: like("house_small", {
        parts: [
          box("#8d8f8c", [4, 0.4, 3.6], [0, 0.2, 0]),
          ...r.shift(
            r.building({
              size: [2.8, 2.4, 2.4],
              wall: "#e9dcc3",
              roof: "gable",
              roofColor: "#4f6b62",
            }),
            0,
            -0.3,
            0.4,
          ),
        ],
        attach: {
          door_front: [0, 0, 2.6],
          entrance_inside: [0, 0.4, 0],
          window_front: [1.2, 0, 2.6],
          roof: [0, 2.8, 0],
        },
      }),
      convenience_store: like(
        "shop",
        house({ size: [9, 3.6, 6], wall: "#f5f6f4", roof: "flat", columns: 5, sign: "#4fa9a0" }),
      ),
      ramen_stall: like("cafe", {
        parts: [
          ...r.cabinet(2.4, 1, 0.8, "#a8693f", { columns: 3 }),
          ...corners(box(DARK_WOOD, [0.1, 2.4, 0.1], [1.15, 1.2, 0.7])),
          box("#b9382f", [2.9, 0.12, 2], [0, 2.45, 0], { paint: true }),
          ...[-0.8, 0, 0.8].map((x) => box("#c9473c", [0.7, 0.4, 0.04], [x, 2.15, 0.95])),
        ],
        attach: {
          door_front: [0, 0, 1.6],
          entrance_inside: [0, 0, -0.8],
          window_front: [0.8, 0, 1.5],
          roof: [0, 2.5, 0],
        },
      }),
    },
    set: {
      classroom_jp: like(
        "room_classroom",
        r.room("#f0ead6", "#c99a64", [
          box("#33614d", [3, 1.2, 0.06], [-1, 1.7, -2.34]),
          ...[-2.2, -0.6].flatMap((x) => r.shift(r.table(0.7, 0.72, 0.5, "#d9ad74"), x, -0.8)),
        ]),
      ),
      school_rooftop: like("fence", [
        box("#b9bfc2", [8, 0.1, 6], [0, 0.05, 0]),
        ...[-4, -2, 0, 2, 4].map((x) => box("#5f9c86", [0.08, 2, 0.08], [x * 0.98, 1, -2.9])),
        ...[0.5, 1, 1.5, 1.95].map((y) => box("#5f9c86", [7.9, 0.04, 0.04], [0, y, -2.9])),
      ]),
      shoe_lockers: like(
        "shelf",
        r.cabinet(2, 1.6, 0.4, "#c99a64", { rows: 4, columns: 5, front: "#e6d3b3" }),
      ),
      train_platform: like("bench", [
        box("#a7aaad", [10, 0.7, 3], [0, 0.35, 0]),
        box("#f0c63f", [10, 0.02, 0.3], [0, 0.71, 1.1]),
        ...[1, -1].map((s) => box("#4f7f8f", [0.16, 3, 0.16], [s * 3.5, 2.2, -0.8])),
        box("#d5dde0", [9, 0.14, 2.6], [0, 3.75, -0.4]),
      ]),
      shrine_gate: like("gate", [
        ...[1, -1].map((s) =>
          cylinder("#d2452f", [0.36, 4, 0.36], [s * 1.6, 2, 0], { paint: true }),
        ),
        box("#d2452f", [3.8, 0.26, 0.26], [0, 3.1, 0], { paint: true }),
        box("#d2452f", [4.8, 0.3, 0.42], [0, 4, 0], { paint: true }),
        box(DARK, [5.1, 0.14, 0.5], [0, 4.22, 0]),
      ]),
      power_lines: like("street_lamp", [
        ...[1, -1].flatMap((s) => [
          cylinder("#8c8a85", [0.24, 7, 0.24], [s * 4, 3.5, 0]),
          box("#6b6862", [0.1, 0.1, 1.8], [s * 4, 6.5, 0]),
        ]),
        ...[-0.8, 0, 0.8].map((z) => box(DARK, [8, 0.03, 0.03], [0, 6.58, z])),
      ]),
    },
    nature: {
      cherry_blossom_tree: like(
        "tree_oak",
        r.tree(4.4, "round", { leaf: "#f5b5cb", trunk: "#5f4438" }),
      ),
    },
    city: {
      vending_machine_jp: r.machine("#e9edf0", 1, 1.85, 0.7),
    },
    vehicle: {
      train_car: craft(r.train(12, "#e8ecee", "#4f9c7a"), "train"),
      bicycle_city: ride(r.cycle(1.75, "#5b86b8", 0.68, false), 0.9, "bicycle"),
    },
  },
};

// --- Registry ---------------------------------------------------------------------------------

const BIRDS = new Set(["chicken", "bird"]);

function rigFor(id: string, category: Category): Archetype["rig"] {
  if (category === "vehicle") return "vehicle";
  if (category !== "animal" || id === "fish") return "none";
  return BIRDS.has(id) ? "bird" : "quadruped";
}

function buildCatalog(): Map<string, Archetype> {
  const catalog = new Map<string, Archetype>();
  const add = (
    packs: Archetype["packs"],
    groups: Partial<Record<Category, Record<string, Entry>>>,
  ) => {
    for (const [category, entries] of Object.entries(groups) as [
      Category,
      Record<string, Entry>,
    ][]) {
      for (const [id, entry] of Object.entries(entries)) {
        const existing = catalog.get(id);
        if (existing) {
          // Two packs can ask for the same extra, such as `car_sedan`.
          if (existing.packs === "all" || packs === "all") throw new Error(`Duplicate: ${id}`);
          existing.packs = [...existing.packs, ...packs];
          continue;
        }
        const { parts, attach = {}, similar } = Array.isArray(entry) ? { parts: entry } : entry;
        catalog.set(id, {
          id,
          category,
          packs,
          parts,
          rig: rigFor(id, category),
          attach,
          similar,
        } as Archetype);
      }
    }
  };
  add("all", COMMON);
  for (const [pack, groups] of Object.entries(EXTRAS)) add([pack as Pack], groups ?? {});
  return catalog;
}

/** Every archetype that can be placed, by id. */
export const CATALOG: ReadonlyMap<string, Archetype> = buildCatalog();
