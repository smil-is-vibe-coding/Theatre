import { box, cone, corners, cylinder, sphere, type Part } from "./parts";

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
        ...[1, -1].map((side) =>
          box(GLASS, [0.03, cabin, length], [(side * inner) / 2, top + cabin / 2, z], glass),
        ),
      ];

  return [
    box(color, [w, body, l], [0, base + body / 2, 0], { paint: true }),
    box(DARK, [inner - 0.1, 0.03, Math.max(0.3, length - 0.1)], [0, top + 0.01, z]),
    ...roof,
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

export const boat = (l: number, w: number, color: string, cabin: boolean): Part[] => [
  box(color, [w, w * 0.35, l * 0.75], [0, w * 0.175, -l * 0.125], { paint: true }),
  box(color, [w * 0.62, w * 0.35, w * 0.62], [0, w * 0.175, l * 0.25], {
    turn: { axis: "y", angle: 45 },
    paint: true,
  }),
  box(WOOD, [w * 0.8, 0.06, l * 0.65], [0, w * 0.36, -l * 0.12]),
  ...(cabin
    ? [
        box(GLASS, [w * 0.7, w * 0.35, 0.08], [0, w * 0.53, l * 0.08], {
          turn: { axis: "x" as const, angle: -20 },
        }),
      ]
    : []),
];

/** A fuselage along Z with a tail, and wings if there are any. */
export function aircraft(l: number, color: string, wings: boolean): Part[] {
  const r = l * 0.2;
  const y = r * 0.9;
  return [
    sphere(color, [r, r, l * 0.75], [0, y, l * 0.1], { paint: true }),
    box(color, [r * 0.25, r * 0.25, l * 0.5], [0, y + r * 0.1, -l * 0.3], { paint: true }),
    box(color, [0.06, r * 0.8, l * 0.12], [0, y + r * 0.45, -l * 0.48], { paint: true }),
    sphere(GLASS, [r * 0.8, r * 0.7, l * 0.25], [0, y + r * 0.2, l * 0.3]),
    ...(wings
      ? [box(WHITE, [l * 1.05, 0.06, l * 0.2], [0, y, l * 0.1])]
      : [
          cylinder(DARK, [0.1, r * 0.4, 0.1], [0, y + r * 0.65, l * 0.1]),
          box(DARK, [l * 1.1, 0.04, 0.2], [0, y + r * 0.85, l * 0.1]),
          box(DARK, [0.2, 0.04, l * 1.1], [0, y + r * 0.85, l * 0.1]),
        ]),
    ...[1, -1].flatMap((s) => [
      box(METAL, [0.08, 0.08, l * 0.45], [s * r * 0.5, 0.04, l * 0.1]),
      box(METAL, [0.06, y * 0.7, 0.06], [s * r * 0.45, y * 0.35, l * 0.1]),
    ]),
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
