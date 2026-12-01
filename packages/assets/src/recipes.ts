import { bound, box, cone, corners, cylinder, hinged, sphere, type Part, type Vec3 } from "./parts";

/* Building blocks shared by many archetypes. Each returns the parts of one model. */

const WOOD = "#8f5f3a";
const DARK_WOOD = "#5f3d26";
const METAL = "#8b9299";
const DARK = "#2a2c31";
const GLASS = "#9fd0e6";
const LIGHT = "#ffe6a3";
const LEAF = "#4f8f3c";
const WHITE = "#eeeae2";

// --- Furniture and props --------------------------------------------------------------------

export const table = (w: number, h: number, d: number, color = WOOD): Part[] => [
  box(color, [w, 0.06, d], [0, h - 0.03, 0], { paint: true }),
  ...corners(box(DARK_WOOD, [0.07, h - 0.06, 0.07], [w / 2 - 0.07, (h - 0.06) / 2, d / 2 - 0.07])),
];

/** A seat with legs, and optionally a back and arms. */
export function seat(
  w: number,
  { back = 0, arms = false, soft = false, height = 0.45, depth = 0.45 } = {},
): Part[] {
  const color = soft ? "#4b7290" : WOOD;
  const paint = { paint: true };
  const parts = soft
    ? [box(color, [w, height, depth], [0, height / 2, 0], paint)]
    : [
        box(color, [w, 0.06, depth], [0, height - 0.03, 0], paint),
        ...corners(
          box(
            DARK_WOOD,
            [0.05, height - 0.06, 0.05],
            [w / 2 - 0.04, (height - 0.06) / 2, depth / 2 - 0.04],
          ),
        ),
      ];
  const thick = soft ? 0.18 : 0.05;
  if (back) {
    const z = -depth / 2 + thick / 2;
    parts.push(box(color, [w, back, thick], [0, height + back / 2, z], paint));
  }
  if (arms) {
    for (const s of [1, -1]) {
      parts.push(box(color, [0.16, 0.2, depth], [s * (w / 2 - 0.08), height + 0.1, 0], paint));
    }
  }
  return parts;
}

export const bed = (w = 1.4, d = 2.05): Part[] => [
  box(WOOD, [w, 0.3, d], [0, 0.15, 0]),
  box(WHITE, [w - 0.08, 0.2, d - 0.08], [0, 0.4, 0]),
  box("#5b7fb5", [w - 0.04, 0.06, d * 0.6], [0, 0.51, d * 0.18], { paint: true }),
  box("#fbf8f0", [w * 0.6, 0.12, 0.36], [0, 0.55, -d / 2 + 0.28]),
  box(DARK_WOOD, [w, 0.95, 0.08], [0, 0.475, -d / 2 + 0.04]),
];

/** A cabinet with a front split into rows or doors. */
export function cabinet(
  w: number,
  h: number,
  d: number,
  color: string,
  { rows = 1, columns = 1, front = WHITE } = {},
): Part[] {
  const parts = [box(color, [w, h, d], [0, h / 2, 0], { paint: true })];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const cw = w / columns;
      const rh = h / rows;
      const at: [number, number, number] = [(c + 0.5) * cw - w / 2, (r + 0.5) * rh, d / 2 + 0.01];
      parts.push(box(front, [cw - 0.08, rh - 0.08, 0.02], at));
    }
  }
  return parts;
}

/** An upright post with something on top. */
export const post = (h: number, top: Part[], color = METAL, r = 0.08): Part[] => [
  cylinder(color, [r * 3, 0.08, r * 3], [0, 0.04, 0]),
  cylinder(color, [r, h, r], [0, h / 2, 0]),
  ...top,
];

/** A flat panel on a post, such as a road sign. */
export const signpost = (color: string, w = 0.7, h = 0.5, height = 2.1): Part[] =>
  post(height, [
    box(color, [w, h, 0.05], [0, height - h / 2, 0.06], { paint: true }),
    box(WHITE, [w * 0.6, 0.06, 0.02], [0, height - h / 2, 0.095]),
  ]);

export const lamp = (h: number, size = 0.3): Part[] =>
  post(
    h,
    [cone(LIGHT, [size, size * 0.9, size], [0, h + size * 0.3, 0], { glow: true })],
    DARK,
    0.05,
  );

/** A machine with a lit front, such as a vending machine or an ATM. */
export const machine = (color: string, w = 0.95, h = 1.85, d = 0.75): Part[] => [
  box(color, [w, h, d], [0, h / 2, 0], { paint: true }),
  box("#bfe8f2", [w * 0.72, h * 0.42, 0.03], [0, h * 0.68, d / 2 + 0.01], { glow: true }),
  box(DARK, [w * 0.6, h * 0.12, 0.03], [0, h * 0.2, d / 2 + 0.01]),
];

/**
 * A closed book on its back, with its spine at -X. Each half has a cover, its share of the pages,
 * and the text on its inside page, which can only be seen when the book is open.
 */
export function book(color: string): Part[] {
  const [w, h, d] = [0.19, 0.04, 0.26];
  const half = (top: boolean): Part[] => {
    // `out` goes from the middle of the book to this half's cover.
    const out = top ? 1 : -1;
    const y = (distance: number) => h / 2 + out * distance;
    const lines = Array.from({ length: 8 }, (_, i) => {
      const width = i === 7 ? 0.07 : i === 0 ? 0.11 : 0.13;
      // Lines start at the spine side of the right page, and the outer side of the left one.
      const x = top ? 0.08 - width / 2 : -0.055 + width / 2;
      return box("#8f8a80", [width, 0.0012, 0.006], [x, y(0.0006), -0.085 + i * 0.024]);
    });
    return bound(top ? "front" : "back", [
      box(color, [w, 0.006, d], [0, y(h / 2 - 0.003), 0], { paint: true }),
      box(color, [0.006, h / 2, d], [-w / 2 + 0.003, y(h / 4), 0], { paint: true }),
      box("#f6f0e0", [w - 0.014, 0.0135, d - 0.016], [-0.002, y(0.0072), 0]),
      ...lines,
      ...(top
        ? [0.06, 0.035].map((z, i) =>
            box("#e3bd5b", [i === 0 ? 0.11 : 0.07, 0.001, 0.01], [0, h, z - 0.11]),
          )
        : []),
    ]);
  };
  const page = box("#fbf6e8", [w * 0.93, 0.0015, d - 0.02], [-0.006, h / 2, 0]);
  return [...half(true), ...half(false), ...bound("page", [page])];
}

/** A long-handled tool or weapon, lying flat. */
export function tool(length: number, head: "blade" | "pick" | "axe" | "hammer" | "spade"): Part[] {
  const y = 0.04;
  if (head === "blade") {
    return [
      box("#c8d0d8", [0.06, 0.03, length * 0.75], [0, y, length * 0.125]),
      box("#c79a3a", [0.24, 0.05, 0.05], [0, y, -length * 0.25]),
      box(DARK_WOOD, [0.05, 0.05, length * 0.22], [0, y, -length * 0.38]),
    ];
  }
  const heads = {
    pick: box(METAL, [0.5, 0.06, 0.07], [0, y, length / 2]),
    axe: box(METAL, [0.24, 0.05, 0.2], [0.1, y, length / 2 - 0.06]),
    hammer: box(METAL, [0.2, 0.08, 0.08], [0, y, length / 2]),
    spade: box(METAL, [0.2, 0.03, 0.28], [0, y, length / 2 + 0.1]),
  };
  return [box(WOOD, [0.05, 0.05, length], [0, y, 0]), heads[head]];
}

// --- Nature ---------------------------------------------------------------------------------

export function tree(
  h: number,
  shape: "round" | "pine" | "palm",
  { leaf = LEAF, trunk = "#6d4a2f" } = {},
): Part[] {
  if (shape === "pine") {
    return [
      cylinder(trunk, [0.3, h * 0.25, 0.3], [0, h * 0.125, 0]),
      cone(leaf, [h * 0.5, h * 0.42, h * 0.5], [0, h * 0.4, 0], { paint: true }),
      cone(leaf, [h * 0.4, h * 0.38, h * 0.4], [0, h * 0.6, 0], { paint: true }),
      cone(leaf, [h * 0.28, h * 0.34, h * 0.28], [0, h * 0.83, 0], { paint: true }),
    ];
  }
  if (shape === "palm") {
    const fronds = [0, 60, 120].map((angle) =>
      box(leaf, [h * 0.65, 0.08, 0.42], [0, h * 0.97, 0], {
        turn: { axis: "y", angle },
        paint: true,
      }),
    );
    return [cylinder(trunk, [0.26, h * 0.95, 0.26], [0, h * 0.475, 0]), ...fronds];
  }
  const r = h * 0.5;
  const blob = (size: number, x: number, y: number, z: number) =>
    sphere(leaf, [r * size, r * size * 0.85, r * size], [x * r, h * y, z * r], { paint: true });
  return [
    cylinder(trunk, [h * 0.08, h * 0.5, h * 0.08], [0, h * 0.25, 0]),
    blob(1, 0, 0.72, 0),
    blob(0.75, 0.35, 0.6, 0.1),
    blob(0.75, -0.35, 0.62, -0.1),
  ];
}

export const bush = (w: number, h: number, color = LEAF): Part[] => [
  sphere(color, [w * 0.7, h, w * 0.7], [0, h / 2, 0], { paint: true }),
  sphere(color, [w * 0.5, h * 0.75, w * 0.5], [w * 0.25, h * 0.375, 0.05], { paint: true }),
  sphere(color, [w * 0.5, h * 0.7, w * 0.5], [-w * 0.25, h * 0.35, 0], { paint: true }),
];

export const rock = (w: number, h: number): Part[] => [
  sphere("#868789", [w, h, w * 0.8], [0, h / 2, 0], { paint: true }),
  sphere("#75767a", [w * 0.5, h * 0.6, w * 0.5], [w * 0.3, h * 0.3, w * 0.15]),
];

/** Short stems scattered over a patch, with optional flower heads. */
export function sprigs(colors: string[], flowers: boolean): Part[] {
  const spots = [
    [-0.4, -0.2],
    [0.1, -0.35],
    [0.4, 0],
    [-0.1, 0.1],
    [-0.35, 0.35],
    [0.25, 0.35],
  ] as const;
  return spots.flatMap(([x, z], i) => {
    const h = 0.22 + (i % 3) * 0.06;
    const stem = cone(LEAF, [0.1, h, 0.1], [x, h / 2, z]);
    const color = colors[i % colors.length]!;
    return flowers ? [stem, sphere(color, [0.13, 0.1, 0.13], [x, h, z], { paint: true })] : [stem];
  });
}

// --- Animals --------------------------------------------------------------------------------

export interface AnimalShape {
  /** Height at the shoulder. */
  height: number;
  length: number;
  color: string;
  accent?: string;
  ears?: "up" | "down" | "none";
  fluffy?: boolean;
}

export function quadruped({
  height: h,
  length: l,
  color,
  accent = color,
  ears = "up",
  fluffy = false,
}: AnimalShape): Part[] {
  const body = h * 0.45;
  const w = body * (fluffy ? 1.25 : 0.85);
  const head = h * 0.36;
  const hz = l / 2 + head * 0.3;
  const hy = h + head * 0.15;
  const paint = { paint: true };
  const parts = [
    (fluffy ? sphere : box)(color, [w, body, l], [0, h - body / 2, 0], paint),
    box(fluffy ? accent : color, [head, head, head], [0, hy, hz], fluffy ? {} : paint),
    box(accent, [head * 0.55, head * 0.45, head * 0.5], [0, hy - head * 0.2, hz + head * 0.6]),
    ...corners(
      box(
        fluffy ? accent : color,
        [body * 0.24, h - body * 0.7, body * 0.24],
        [w * 0.32, (h - body * 0.7) / 2, l * 0.36],
        fluffy ? {} : paint,
      ),
    ),
    box(accent, [body * 0.14, body * 0.14, l * 0.28], [0, h - body * 0.15, -l * 0.6], {
      turn: { axis: "x", angle: 35 },
    }),
  ];
  for (const s of [1, -1]) {
    parts.push(
      sphere(
        DARK,
        [head * 0.16, head * 0.16, head * 0.1],
        [s * head * 0.27, hy + head * 0.15, hz + head * 0.5],
      ),
    );
    if (ears !== "none") {
      const y = hy + head * (ears === "up" ? 0.65 : 0.2);
      const x = s * head * (ears === "up" ? 0.32 : 0.58);
      parts.push(box(accent, [head * 0.2, head * 0.4, head * 0.16], [x, y, hz - head * 0.1]));
    }
  }
  return parts;
}

export const bird = (size: number, color: string, beak = "#e39a2d"): Part[] => [
  ...[1, -1].map((s) =>
    cylinder(beak, [size * 0.08, size * 0.4, size * 0.08], [s * size * 0.16, size * 0.2, 0]),
  ),
  sphere(color, [size * 0.6, size * 0.6, size * 0.9], [0, size * 0.62, 0], { paint: true }),
  sphere(color, [size * 0.4, size * 0.4, size * 0.4], [0, size, size * 0.35], { paint: true }),
  box(beak, [size * 0.12, size * 0.1, size * 0.22], [0, size * 0.97, size * 0.62]),
  ...[1, -1].map((s) =>
    box(
      WHITE,
      [size * 0.08, size * 0.3, size * 0.55],
      [s * size * 0.31, size * 0.65, -size * 0.05],
    ),
  ),
];

/** A simple two-legged creature. All of these are original designs. */
export const biped = (h: number, color: string, accent: string, width = 1): Part[] => {
  const w = h * 0.26 * width;
  return [
    ...[1, -1].map((s) => box(accent, [w * 0.4, h * 0.4, w * 0.45], [s * w * 0.27, h * 0.2, 0])),
    box(color, [w, h * 0.36, w * 0.6], [0, h * 0.57, 0], { paint: true }),
    ...[1, -1].map((s) =>
      box(color, [w * 0.3, h * 0.38, w * 0.35], [s * w * 0.68, h * 0.55, 0], { paint: true }),
    ),
    box(accent, [h * 0.22, h * 0.22, h * 0.22], [0, h * 0.87, 0]),
    ...[1, -1].map((s) =>
      box(LIGHT, [h * 0.045, h * 0.03, 0.02], [s * h * 0.05, h * 0.89, h * 0.115], { glow: true }),
    ),
  ];
};

// --- Vehicles -------------------------------------------------------------------------------

export interface CarShape {
  length: number;
  width?: number;
  /** Height of the body, without the cabin. */
  body?: number;
  /** Height of the cabin. People need at least 0.86 m, or they would stick out of the roof. */
  cabin: number;
  /** Where the cabin starts and ends, from 0 at the back to 1 at the front. */
  span: [number, number];
  color: string;
  wheel?: number;
  /** Has a windscreen, but no roof. */
  open?: boolean;
  extras?: Part[];
}

/** How far above the body someone's hips are when they sit in a car. Their head is in the cabin. */
const HIPS_ABOVE_BODY = -0.4;

/** Where the middle of a car's cabin is, and how high its body goes. */
export function cabinOf({ length, body = 0.55, span: [back, front], wheel = 0.66 }: CarShape) {
  const top = wheel * 0.45 + body;
  return {
    top,
    floor: wheel * 0.45 + 0.04,
    z: ((front + back) / 2 - 0.5) * length,
    length: (front - back) * length,
    seat: top + HIPS_ABOVE_BODY,
  };
}

/** Where each row of seats is along a car, starting at the front. */
export function rowsOf(shape: CarShape): number[] {
  const { z, length } = cabinOf(shape);
  if (length <= 1.75) return [z];
  const front = z + Math.min(length / 2 - 0.62, 4);
  return [front, front - 0.95];
}

/** Where each row's doors start and end. Each one is beside its seats. */
function doorsOf(shape: CarShape): [from: number, to: number][] {
  const { z, length } = cabinOf(shape);
  const half = 0.45;
  return rowsOf(shape).map((at) => [
    Math.max(z - length / 2 + 0.04, at - half),
    Math.min(z + length / 2 - 0.04, at + half),
  ]);
}

/** The parts of a range that aren't in any of the others. */
function gaps(from: number, to: number, taken: [number, number][]): [number, number][] {
  const result: [number, number][] = [];
  let start = from;
  for (const [a, b] of [...taken].sort((p, q) => p[0] - q[0])) {
    if (a - start > 0.01) result.push([start, a]);
    start = Math.max(start, b);
  }
  if (to - start > 0.01) result.push([start, to]);
  return result;
}

export function car(shape: CarShape): Part[] {
  const {
    length: l,
    width: w = 1.8,
    body = 0.55,
    cabin,
    color,
    wheel = 0.66,
    open = false,
    extras = [],
  } = shape;
  const base = wheel * 0.45;
  const { top, z, length } = cabinOf(shape);
  const inner = w * 0.9;
  const [backZ, frontZ] = [z - length / 2, z + length / 2];
  const doors = open ? [] : doorsOf(shape);
  const glass = { alpha: 0.28 };
  const pillar = (x: number, at: number) =>
    box(color, [0.07, cabin, 0.07], [x, top + cabin / 2, at], { paint: true });
  // Longer cabins have more pillars along their sides.
  const rows = Math.max(1, Math.round(length / 1.7));
  const pillars = Array.from({ length: rows + 1 }, (_, i) => backZ + (i / rows) * length);

  const roof = open
    ? [
        box(GLASS, [inner, cabin * 0.55, 0.05], [0, top + cabin * 0.27, frontZ], glass),
        box(color, [inner, 0.05, 0.06], [0, top + cabin * 0.56, frontZ], { paint: true }),
      ]
    : [
        box(color, [w * 0.94, 0.08, length + 0.08], [0, top + cabin, z], { paint: true }),
        ...pillars.flatMap((at) => [pillar(inner / 2, at), pillar(-inner / 2, at)]),
        box(GLASS, [inner - 0.06, cabin, 0.03], [0, top + cabin / 2, frontZ], glass),
        box(GLASS, [inner - 0.06, cabin, 0.03], [0, top + cabin / 2, backZ], glass),
        ...[1, -1].flatMap((side) => {
          // The gaps between these windows are filled by the doors.
          const rests = gaps(backZ, frontZ, doors);
          return rests.map(([from, to]) =>
            box(
              GLASS,
              [0.03, cabin, to - from],
              [(side * inner) / 2, top + cabin / 2, (from + to) / 2],
              glass,
            ),
          );
        }),
      ];

  const doorParts = doors.flatMap(([from, to], row) =>
    [1, -1].flatMap((side) => {
      const size = to - from;
      const middle = (from + to) / 2;
      const x = side * (w / 2 + 0.02);
      const name = row === 0 ? ["driver", "passenger"] : ["back_right", "back_left"];
      const hinge = {
        at: [x, 0, to] as Vec3,
        axis: "y" as const,
        angle: -side * 64,
        seat: name[side === -1 ? 0 : 1]!,
      };
      const low = base + 0.06;
      return [
        // Looks like the inside of the car when the door is open.
        box(
          DARK,
          [0.012, top - low, size - 0.04],
          [side * (w / 2 + 0.002), (top + low) / 2, middle],
        ),
        ...hinged(hinge, [
          box(color, [0.04, top - low, size], [x, (top + low) / 2, middle], { paint: true }),
          box(
            GLASS,
            [0.03, cabin - 0.06, size],
            [(side * inner) / 2, top + cabin / 2, middle],
            glass,
          ),
          box(METAL, [0.03, 0.04, 0.16], [x + side * 0.03, top - 0.12, from + 0.16]),
        ]),
      ];
    }),
  );

  return [
    box(color, [w, body, l], [0, base + body / 2, 0], { paint: true }),
    box(DARK, [inner - 0.1, 0.03, Math.max(0.3, length - 0.1)], [0, top + 0.01, z]),
    ...roof,
    ...doorParts,
    ...corners(
      cylinder(DARK, [wheel, 0.26, wheel], [w / 2 - 0.08, wheel / 2, l * 0.32], {
        turn: { axis: "z", angle: 90 },
        wheel: true,
      }),
    ),
    // The spokes make it easy to see the wheels turning.
    ...corners(
      box(METAL, [0.28, wheel * 0.62, 0.09], [w / 2 - 0.08, wheel / 2, l * 0.32], { wheel: true }),
    ),
    ...corners(
      box(METAL, [0.28, 0.09, wheel * 0.62], [w / 2 - 0.08, wheel / 2, l * 0.32], { wheel: true }),
    ),
    ...[1, -1].flatMap((s) => [
      box(LIGHT, [w * 0.2, 0.14, 0.04], [s * w * 0.35, top - 0.2, l / 2 + 0.01], { glow: true }),
      box("#c2352b", [w * 0.2, 0.12, 0.04], [s * w * 0.35, top - 0.2, -l / 2 - 0.01]),
    ]),
    ...extras,
  ];
}

/** Two coloured lights across the roof. */
export const siren = (y: number, z = 0): Part[] => [
  box("#e0433a", [0.5, 0.14, 0.24], [0.28, y, z], { glow: true }),
  box("#3f78e0", [0.5, 0.14, 0.24], [-0.28, y, z], { glow: true }),
];

export function cycle(l: number, color: string, wheel: number, motor: boolean): Part[] {
  const y = wheel / 2;
  const thick = motor ? 0.16 : 0.06;
  return [
    ...[1, -1].map((s) =>
      cylinder(DARK, [wheel, thick, wheel], [0, y, (s * (l - wheel)) / 2], {
        turn: { axis: "z", angle: 90 },
        wheel: true,
      }),
    ),
    ...[1, -1].flatMap((s) => [
      box(METAL, [thick + 0.02, wheel * 0.8, 0.04], [0, y, (s * (l - wheel)) / 2], { wheel: true }),
      box(METAL, [thick + 0.02, 0.04, wheel * 0.8], [0, y, (s * (l - wheel)) / 2], { wheel: true }),
    ]),
    box(color, [thick * 1.4, motor ? 0.34 : 0.07, l * 0.5], [0, y + 0.22, 0], { paint: true }),
    box(DARK, [0.2, 0.08, motor ? 0.6 : 0.26], [0, y + 0.52, -l * 0.14]),
    box(METAL, [0.05, 0.34, 0.05], [0, y + 0.36, -l * 0.14]),
    box(METAL, [0.05, 0.62, 0.05], [0, y + 0.36, l * 0.25]),
    box(METAL, [0.6, 0.05, 0.05], [0, y + 0.68, l * 0.25]),
  ];
}

/** Where people sit in a vehicle, by the name of the seat. The floor is under their feet. */
export interface Model {
  parts: Part[];
  seats: Record<string, Vec3>;
  floor: number;
}

/** A seat with a back. `at` is the middle of its top. */
const bench = (width: number, [x, y, z]: Vec3, floor: number, color = "#5b4a3f"): Part[] => [
  box(color, [width, y - floor, 0.4], [x, (y + floor) / 2, z]),
  box(color, [width, 0.4, 0.08], [x, y + 0.2, z - 0.23]),
];

/** A boat that's hollow, so that people can sit in it. */
export function boat(l: number, w: number, color: string, windscreen: boolean): Model {
  const floor = 0.12;
  const side = 0.62;
  const seat = floor + 0.4;
  const stern = -l / 2;
  const bow = l / 2 - w / 2;
  const length = bow - stern;
  const front = windscreen ? l * 0.02 : -l * 0.12;
  const x = windscreen ? w * 0.22 : 0;
  return {
    floor,
    seats: {
      seat_driver: [-x, seat, front],
      ...(windscreen && { seat_passenger: [x, seat, front] as Vec3 }),
    },
    parts: [
      box(color, [w, floor, length], [0, floor / 2, (bow + stern) / 2], { paint: true }),
      ...[1, -1].map((s) =>
        box(color, [0.1, side, length], [s * (w / 2 - 0.05), side / 2, (bow + stern) / 2], {
          paint: true,
        }),
      ),
      box(color, [w, side, 0.1], [0, side / 2, stern + 0.05], { paint: true }),
      // A square turned by 45 degrees makes the pointed bow.
      box(color, [w * 0.707, side, w * 0.707], [0, side / 2, bow], {
        turn: { axis: "y", angle: 45 },
        paint: true,
      }),
      box(WOOD, [w - 0.2, 0.03, length - 0.2], [0, floor + 0.015, (bow + stern) / 2]),
      ...bench(w - 0.24, [0, seat, front], floor, WOOD),
      ...(windscreen
        ? [
            box(GLASS, [w - 0.2, 0.42, 0.04], [0, side + 0.2, front + 0.95], {
              turn: { axis: "x" as const, angle: -15 },
              alpha: 0.3,
            }),
            box(DARK, [0.34, 0.5, 0.34], [0, 0.6, stern - 0.1]),
          ]
        : []),
    ],
  };
}

/** A small open plane, with a propeller. */
export function plane(l: number, color: string): Model {
  const [w, floor, side] = [0.8, 0.42, 1.0];
  const seat = floor + 0.36;
  const nose = l / 2 - 0.45;
  const back = -0.75;
  const middle = (nose + back) / 2;
  const hub: Vec3 = [0, 0.8, l / 2 + 0.08];
  const spin = { at: hub, axis: "z" as const };
  return {
    floor,
    seats: { seat_driver: [0, seat, -0.3] },
    parts: [
      box(color, [w, 0.08, nose - back], [0, floor - 0.04, middle], { paint: true }),
      ...[1, -1].map((s) =>
        box(color, [0.07, side - floor, nose - back], [s * (w / 2), (side + floor) / 2, middle], {
          paint: true,
        }),
      ),
      // The engine covers everything in front of the pilot's feet.
      box(color, [w + 0.05, 0.66, 0.5], [0, 0.76, l / 2 - 0.25], { paint: true }),
      box(color, [w * 0.6, 0.45, l / 2 + back], [0, 0.8, (back - l / 2) / 2], { paint: true }),
      box(color, [0.07, 0.65, 0.4], [0, 1.2, -l / 2 + 0.2], { paint: true }),
      box(WHITE, [1.4, 0.05, 0.4], [0, 0.95, -l / 2 + 0.2]),
      ...[1, -1].map((s) =>
        box(WHITE, [l * 0.55, 0.07, 0.85], [s * (w / 2 + l * 0.275), floor + 0.1, 0.35]),
      ),
      ...bench(w - 0.15, [0, seat, -0.3], floor, DARK),
      box(GLASS, [w, 0.3, 0.03], [0, side + 0.14, nose - 0.08], { alpha: 0.3 }),
      box(METAL, [0.16, 0.16, 0.16], hub, { spin }),
      box(DARK, [0.14, 1.15, 0.05], hub, { spin }),
      ...[1, -1].map((s) => box(METAL, [0.06, 0.3, 0.06], [s * 0.45, 0.28, 0.5])),
      ...[1, -1].map((s) =>
        cylinder(DARK, [0.34, 0.12, 0.34], [s * 0.5, 0.17, 0.5], {
          turn: { axis: "z", angle: 90 },
          wheel: true,
        }),
      ),
      box(METAL, [0.05, 0.6, 0.05], [0, 0.3, -l / 2 + 0.3]),
    ],
  };
}

/** A helicopter with a glass cabin. */
export function helicopter(color: string): Model {
  const [w, floor, top] = [1.8, 0.65, 2.15];
  const seat = floor + 0.4;
  const [back, nose] = [-1.2, 1.5];
  const middle = (back + nose) / 2;
  const length = nose - back;
  const waist = floor + 0.45;
  const glass = { alpha: 0.28 };
  const mast: Vec3 = [0, top + 0.5, -0.2];
  const rotor = { at: mast, axis: "y" as const };
  const tail: Vec3 = [0.2, 2.05, -4.9];
  const tailRotor = { at: tail, axis: "x" as const };
  return {
    floor,
    seats: {
      seat_driver: [-0.42, seat, 0.35],
      seat_passenger: [0.42, seat, 0.35],
      seat_back_right: [-0.42, seat, -0.7],
      seat_back_left: [0.42, seat, -0.7],
    },
    parts: [
      box(color, [w, 0.12, length], [0, floor - 0.06, middle], { paint: true }),
      ...[1, -1].flatMap((s) => [
        box(
          color,
          [0.06, waist - floor, length],
          [s * (w / 2 - 0.03), (waist + floor) / 2, middle],
          {
            paint: true,
          },
        ),
        box(
          GLASS,
          [0.03, top - waist, length],
          [s * (w / 2 - 0.04), (top + waist) / 2, middle],
          glass,
        ),
        ...[back, 0.0, nose].map((z) =>
          box(color, [0.07, top - waist, 0.07], [s * (w / 2 - 0.04), (top + waist) / 2, z], {
            paint: true,
          }),
        ),
      ]),
      box(color, [w, waist - floor, 0.08], [0, (waist + floor) / 2, nose], { paint: true }),
      box(GLASS, [w - 0.1, top - waist, 0.03], [0, (top + waist) / 2, nose], glass),
      box(color, [w, top - floor, 0.1], [0, (top + floor) / 2, back], { paint: true }),
      box(color, [w, 0.12, length + 0.1], [0, top + 0.06, middle], { paint: true }),
      box(color, [0.9, 0.3, 1.3], [0, top + 0.24, -0.4], { paint: true }),
      ...bench(w - 0.2, [0, seat, 0.35], floor, DARK),
      ...bench(w - 0.2, [0, seat, -0.7], floor, DARK),
      box(color, [0.4, 0.4, 3.9], [0, 1.85, back - 1.9], { paint: true }),
      box(color, [0.1, 1.1, 0.6], [0, 2.35, -4.8], { paint: true }),
      box(METAL, [0.12, 0.35, 0.12], [0, top + 0.42, -0.2]),
      box(DARK, [6.4, 0.05, 0.24], mast, { spin: rotor }),
      box(DARK, [0.24, 0.05, 6.4], mast, { spin: rotor }),
      box(DARK, [0.04, 1.1, 0.12], tail, { spin: tailRotor }),
      box(DARK, [0.04, 0.12, 1.1], tail, { spin: tailRotor }),
      ...[1, -1].flatMap((s) => [
        box(METAL, [0.09, 0.09, 3.2], [s * 0.85, 0.05, 0.1]),
        ...[-0.7, 0.9].map((z) => box(METAL, [0.07, 0.55, 0.07], [s * 0.82, 0.32, z])),
      ]),
    ],
  };
}

/** A train carriage with a driver at the front, and windows that show everyone inside. */
export function train(l: number, color: string, stripe: string): Model {
  const [w, floor, top] = [2.6, 0.75, 3.05];
  const seat = floor + 0.45;
  const waist = floor + 0.8;
  const glass = { alpha: 0.28 };
  const pillars = Math.round(l / 1.8);
  const seats: Record<string, Vec3> = {
    seat_driver: [-0.6, seat, l / 2 - 1.1],
    seat_passenger: [0.6, seat, l / 2 - 1.1],
    seat_back_right: [-0.75, seat, l / 2 - 3],
    seat_back_left: [0.75, seat, l / 2 - 3],
  };
  return {
    floor,
    seats,
    parts: [
      box(color, [w, 0.14, l], [0, floor - 0.07, 0], { paint: true }),
      box(color, [w, 0.16, l], [0, top + 0.08, 0], { paint: true }),
      ...[1, -1].flatMap((s) => [
        box(color, [0.08, waist - floor, l], [s * (w / 2 - 0.04), (waist + floor) / 2, 0], {
          paint: true,
        }),
        box(stripe, [0.02, 0.2, l], [s * (w / 2 + 0.01), waist - 0.2, 0]),
        box(GLASS, [0.03, top - waist, l], [s * (w / 2 - 0.05), (top + waist) / 2, 0], glass),
        ...Array.from({ length: pillars + 1 }, (_, i) =>
          box(
            color,
            [0.1, top - waist, 0.14],
            [s * (w / 2 - 0.05), (top + waist) / 2, (i / pillars - 0.5) * (l - 0.14)],
            { paint: true },
          ),
        ),
      ]),
      ...[1, -1].flatMap((s) => [
        box(color, [w, waist - floor, 0.08], [0, (waist + floor) / 2, s * (l / 2 - 0.04)], {
          paint: true,
        }),
        box(GLASS, [w - 0.1, top - waist, 0.03], [0, (top + waist) / 2, s * (l / 2 - 0.04)], glass),
        box(LIGHT, [0.3, 0.18, 0.04], [s * 0.85, floor + 0.35, l / 2 + 0.01], { glow: true }),
      ]),
      ...Object.values(seats).flatMap((at) => bench(0.6, at, floor, "#3f6f8f")),
      box(DARK, [1.9, 0.36, l - 1.6], [0, 0.5, 0]),
      ...[-l / 2 + 1.5, l / 2 - 1.5].flatMap((z) =>
        [1, -1].map((s) =>
          cylinder(DARK, [0.64, 0.14, 0.64], [s * 0.75, 0.32, z], {
            turn: { axis: "z", angle: 90 },
            wheel: true,
          }),
        ),
      ),
    ],
  };
}

/** A diamond-shaped kite with a tail. It's held, and tied to its string, near the bottom. */
export function kite(color: string): Part[] {
  const middle = 0.72;
  const bows = ["#e0443a", "#3c78d8", "#4fae5a"];
  return [
    box(color, [0.42, 0.42, 0.015], [0, middle, 0], {
      turn: { axis: "z", angle: 45 },
      paint: true,
    }),
    box("#f4d36b", [0.2, 0.2, 0.02], [0, middle, 0], { turn: { axis: "z", angle: 45 } }),
    box(WOOD, [0.015, 0.6, 0.03], [0, middle, -0.005]),
    box(WOOD, [0.6, 0.015, 0.03], [0, middle, -0.005]),
    box("#f3eee4", [0.012, 0.4, 0.012], [0, 0.22, 0]),
    ...bows.map((bow, i) => box(bow, [0.1, 0.045, 0.02], [0, 0.07 + i * 0.12, 0])),
  ];
}

/** The size of each step, and how far in front of the middle of the stairs they start. */
export const STAIR = { rise: 0.2, run: 0.3, start: 1.4 };

/** Stairs up to a platform. They go up toward the back. */
export function stairs(steps: number, w: number, color: string): Part[] {
  const { rise, run, start } = STAIR;
  const flight = Array.from({ length: steps }, (_, i) => {
    const last = i === steps - 1;
    // The last step is also the platform at the top.
    const depth = last ? 2 * start - i * run : run;
    const height = (i + 1) * rise;
    return box(color, [w, height, depth], [0, height / 2, start - i * run - depth / 2], {
      paint: true,
    });
  });
  return [
    ...flight,
    ...Array.from({ length: steps }, (_, i) =>
      box(WHITE, [w, 0.02, 0.05], [0, (i + 1) * rise + 0.005, start - i * run - 0.025]),
    ),
  ];
}

// --- Buildings ------------------------------------------------------------------------------

export interface HouseShape {
  size: [number, number, number];
  wall: string;
  roof: "gable" | "flat" | "cone" | "battlements";
  roofColor?: string;
  floors?: number;
  columns?: number;
  /** Colour of a sign or awning above the door. */
  sign?: string;
  /** A wide door for vehicles or animals. */
  wideDoor?: boolean;
}

export function building({
  size: [w, h, d],
  wall,
  roof,
  roofColor = "#8f3f35",
  floors = 1,
  columns = 3,
  sign,
  wideDoor = false,
}: HouseShape): Part[] {
  const parts = [box(wall, [w, h, d], [0, h / 2, 0], { paint: true })];
  const front = d / 2 + 0.03;
  const doorWidth = wideDoor ? w * 0.5 : 1.1;
  parts.push(box(DARK_WOOD, [doorWidth, 2.2, 0.1], [0, 1.1, front]));

  const floorHeight = h / floors;
  for (let floor = 0; floor < floors; floor++) {
    for (let c = 0; c < columns; c++) {
      const x = ((c + 0.5) / columns - 0.5) * w;
      const size = Math.min(1.1, (w / columns) * 0.55);
      if (floor === 0 && Math.abs(x) < (doorWidth + size) / 2 + 0.1) continue;
      const y = (floor + 0.55) * floorHeight;
      const height = Math.min(1.2, floorHeight * 0.45);
      parts.push(box(GLASS, [size, height, 0.08], [x, y, front]));
    }
  }
  if (sign) {
    parts.push(box(sign, [w * 0.8, 0.5, 0.3], [0, Math.min(2.75, h - 0.3), d / 2 + 0.15]));
  }

  if (roof === "gable") {
    const rise = w * 0.3;
    const slope = Math.hypot(w / 2 + 0.3, rise);
    const angle = (Math.atan2(rise, w / 2 + 0.3) * 180) / Math.PI;
    for (const s of [1, -1]) {
      parts.push(
        box(roofColor, [slope, 0.16, d + 0.6], [(s * (w / 2 + 0.3)) / 2, h + rise / 2, 0], {
          turn: { axis: "z", angle: -s * angle },
        }),
      );
    }
    // Fills in the end walls under the roof, in thin layers that follow its slope.
    const layers = 14;
    for (let i = 0; i < layers; i++) {
      const width = (1 - (i + 0.6) / layers) * (w + 0.4);
      const y = h + ((i + 0.5) / layers) * rise;
      parts.push(
        box(wall, [Math.min(w, width), rise / layers, d * 0.98], [0, y, 0], { paint: true }),
      );
    }
  } else if (roof === "flat") {
    parts.push(box(roofColor, [w + 0.3, 0.25, d + 0.3], [0, h + 0.125, 0]));
  } else if (roof === "cone") {
    parts.push(cone(roofColor, [w * 1.25, w * 0.8, d * 1.25], [0, h + w * 0.4, 0]));
  } else {
    for (let i = 0; i < 5; i++) {
      for (const z of [1, -1]) {
        const x = ((i + 0.5) / 5 - 0.5) * w;
        parts.push(box(wall, [w / 10, 0.6, 0.4], [x, h + 0.3, z * (d / 2 - 0.2)], { paint: true }));
      }
    }
  }
  return parts;
}

/** A floor with a back wall and two side walls, open toward the audience. */
export const room = (wall: string, floor: string, furniture: Part[], w = 7, d = 5): Part[] => [
  box(floor, [w, 0.02, d], [0, 0.01, 0]),
  box(wall, [w, 3, 0.12], [0, 1.5, -d / 2 + 0.06], { paint: true }),
  ...[1, -1].map((s) => box(wall, [0.12, 3, d], [s * (w / 2 - 0.06), 1.5, 0], { paint: true })),
  box(GLASS, [1.5, 1.1, 0.06], [w * 0.22, 1.75, -d / 2 + 0.14]),
  ...furniture,
];

/** Moves a whole model, for placing it inside another. */
export const shift = (parts: Part[], x: number, z: number, y = 0): Part[] =>
  parts.map((p) => ({ ...p, at: [p.at[0] + x, p.at[1] + y, p.at[2] + z] }));

// --- Ground pieces and blocks ---------------------------------------------------------------

export const block = (color: string, accent?: string): Part[] =>
  accent
    ? [box(color, [1, 0.8, 1], [0, 0.4, 0], { paint: true }), box(accent, [1, 0.2, 1], [0, 0.9, 0])]
    : [box(color, [1, 1, 1], [0, 0.5, 0], { paint: true })];

/** A see-through block, such as glass or water. */
export const clearBlock = (color: string): Part[] => [
  box(color, [1, 1, 1], [0, 0.5, 0], { alpha: 0.55 }),
];

/** A stone block with specks of something in it. */
export const ore = (color: string): Part[] => [
  ...block("#85878a"),
  ...(
    [
      [0.2, 0.7],
      [-0.25, 0.35],
      [0.1, 0.2],
      [-0.2, 0.8],
    ] as const
  ).map(([x, y]) => box(color, [0.18, 0.18, 1.02], [x, y, 0])),
];

/** A building piece with round studs on top. */
export function studded(columns: number, rows: number, h: number, color: string): Part[] {
  const unit = 0.5;
  const parts = [box(color, [columns * unit, h, rows * unit], [0, h / 2, 0], { paint: true })];
  for (let c = 0; c < columns; c++) {
    for (let r = 0; r < rows; r++) {
      const x = (c + 0.5 - columns / 2) * unit;
      const z = (r + 0.5 - rows / 2) * unit;
      parts.push(cylinder(color, [0.28, 0.1, 0.28], [x, h + 0.05, z], { paint: true }));
    }
  }
  return parts;
}

/** A flat pad on the ground, with an optional raised centre. */
export const pad = (color: string, w = 2, d = 2, center?: string, glow = false): Part[] => [
  box(color, [w, 0.12, d], [0, 0.06, 0], { paint: true }),
  ...(center ? [cylinder(center, [w * 0.5, 0.1, d * 0.5], [0, 0.16, 0], { glow })] : []),
];

/** A stretch of road along Z. `lines` are painted on it, as [width, depth, x, z]. */
export const road = (
  w: number,
  d: number,
  lines: [number, number, number, number][],
  extras: Part[] = [],
): Part[] => [
  box("#43464b", [w, 0.04, d], [0, 0.02, 0]),
  ...lines.map(([lw, ld, x, z]) => box("#e9e4d2", [lw, 0.02, ld], [x, 0.045, z])),
  ...extras,
];

export const COLORS = { WOOD, DARK_WOOD, METAL, DARK, GLASS, LIGHT, LEAF, WHITE };
