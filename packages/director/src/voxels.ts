import { hashText } from "./random";

/*
 * Worlds and buildings made of blocks. Blocks are 1 m cubes on a grid. Block [x, y, z] is centred
 * on x and z, and goes from y to y + 1, so a block at y = 0 stands on the ground.
 */

export type Cell = [x: number, y: number, z: number];
export type Biome = "plains" | "forest" | "desert" | "snow" | "ocean" | "cave";
export const BIOMES: readonly Biome[] = ["plains", "forest", "desert", "snow", "ocean", "cave"];

export interface BlockLook {
  side: string;
  top?: string;
  /** 0 is invisible and 1, the default, is solid. */
  alpha?: number;
  glow?: boolean;
}

/** Every block that can be built with. Scripts can also use these names with "block_" in front. */
export const BLOCKS: Record<string, BlockLook> = {
  grass: { side: "#8a6a45", top: "#78b254" },
  dirt: { side: "#8a6a45" },
  stone: { side: "#8b8e93" },
  cobble: { side: "#74777d" },
  sand: { side: "#e2cf99" },
  gravel: { side: "#9a948d" },
  wood_log: { side: "#76543a", top: "#b48a5a" },
  planks: { side: "#c0925c" },
  leaves: { side: "#4f8b48" },
  glass: { side: "#cfeaf2", alpha: 0.38 },
  brick: { side: "#b0584a" },
  water: { side: "#4a9fce", alpha: 0.68 },
  lava: { side: "#f0712c", glow: true },
  ore_coal: { side: "#5a5c61" },
  ore_iron: { side: "#b59a86" },
  ore_gold: { side: "#d8b24a" },
  ore_gem: { side: "#58c4bd" },
  snow: { side: "#f2f6fa" },
  ice: { side: "#a9d8ee", alpha: 0.75 },
  obsidian_dark: { side: "#33293f" },
  crystal: { side: "#62dccb", glow: true },
  wool: { side: "#ebe7df" },
  wool_red: { side: "#c9483f" },
  wool_yellow: { side: "#e8bd45" },
  wool_blue: { side: "#4673b8" },
  wool_green: { side: "#5c9a50" },
};

/** The block's name without "block_", or undefined if there is no such block. */
export function blockName(name: string): string | undefined {
  const short = name.replace(/^block_/, "");
  return Object.hasOwn(BLOCKS, short) ? short : undefined;
}

export const isClear = (block: string): boolean => (BLOCKS[block]?.alpha ?? 1) < 1;

// --- Landscapes ---------------------------------------------------------------------------

/** The flat part, where everything happens. Hills only start outside it. */
export const CLEARING = { halfWidth: 12, back: -10 };
/** How far the world goes. `CHUNK` divides all of these. */
export const CHUNK = 16;
export const EXTENT = { minX: -64, maxX: 64, minZ: -80, maxZ: 32, minY: -6, maxY: 26 };
/** How high the roof of a cave is. Cameras stay below it. */
export const CAVE_ROOF = 12;
/** The top of the sea, which is just below the beach. */
const SEA_LEVEL = -2;

const SURFACE: Record<Biome, { top: string; under: string; height: number; trees: number }> = {
  plains: { top: "grass", under: "dirt", height: 5, trees: 0.05 },
  forest: { top: "grass", under: "dirt", height: 8, trees: 0.3 },
  desert: { top: "sand", under: "sand", height: 5, trees: 0 },
  snow: { top: "snow", under: "stone", height: 17, trees: 0.07 },
  ocean: { top: "sand", under: "sand", height: 0, trees: 0 },
  cave: { top: "stone", under: "stone", height: 0, trees: 0 },
};

/** Smooth random hills, from 0 to 1. */
function noise(x: number, z: number, seed: number): number {
  const corner = (cx: number, cz: number) => {
    const n = Math.imul(cx, 374761393) + Math.imul(cz, 668265263) + Math.imul(seed, 1442695041);
    const mixed = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((mixed ^ (mixed >>> 16)) >>> 0) / 0xffffffff;
  };
  const [x0, z0] = [Math.floor(x), Math.floor(z)];
  const ease = (u: number) => u * u * (3 - 2 * u);
  const [u, v] = [ease(x - x0), ease(z - z0)];
  const mix = (a: number, b: number, w: number) => a + (b - a) * w;
  return mix(
    mix(corner(x0, z0), corner(x0 + 1, z0), u),
    mix(corner(x0, z0 + 1), corner(x0 + 1, z0 + 1), u),
    v,
  );
}

/** A landscape that's always the same for the same biome and seed. */
export class Landscape {
  private readonly heights = new Map<number, number>();
  private readonly trees = new Map<string, string>();
  private readonly seed: number;

  constructor(
    readonly biome: Biome,
    seed: number,
  ) {
    this.seed = hashText(`${biome} ${seed}`) % 100_000;
    this.growTrees();
  }

  /** How high the ground is. It's always 0 in the middle. */
  height(x: number, z: number): number {
    const key = (x + 512) * 1024 + z + 512;
    let height = this.heights.get(key);
    if (height === undefined) {
      height = this.shape(x, z);
      this.heights.set(key, height);
    }
    return height;
  }

  private shape(x: number, z: number): number {
    // The flat part gets wider toward the camera, so that nothing gets in its way.
    const side = Math.max(0, Math.abs(x) - CLEARING.halfWidth - Math.max(0, z + 4) * 0.9);
    const back = Math.max(0, CLEARING.back - z);
    if (this.biome === "ocean") {
      const shore = back - 2 - 2.5 * noise(x / 7, 3, this.seed);
      return shore <= 0 ? 0 : Math.max(EXTENT.minY + 1, -1 - Math.floor(shore / 2.5));
    }
    const away = Math.hypot(side, back);
    if (away === 0) return 0;
    if (this.biome === "cave") {
      // Steep walls, all the way up to the roof.
      const rough = noise(x / 4, z / 4, this.seed) * 5;
      return Math.min(CAVE_ROOF + 4, Math.round(away * 2.2 + rough * Math.min(1, away / 3)));
    }
    const rolling =
      0.65 * noise(x / 15, z / 15, this.seed) + 0.35 * noise(x / 6, z / 6, this.seed + 1);
    // They rise slowly, so that there isn't a wall around the flat part.
    const rise = Math.min(1, away / 26);
    const peak = this.biome === "snow" ? rolling ** 1.5 * 1.5 : rolling;
    const height = Math.round(SURFACE[this.biome].height * 1.4 * peak * rise ** 1.2);
    // Leaves room for a tree on the highest peak.
    return Math.min(EXTENT.maxY - 9, height);
  }

  /** Where the roof of a cave starts. Rocks hang down from it, but not over people. */
  private roof(x: number, z: number): number {
    const rolling = Math.round(2 * noise(x / 6, z / 6, this.seed + 3));
    const hanging = z < -5 && noise(x * 5, z * 5, this.seed + 4) > 0.82;
    const length = hanging ? 1 + Math.round(2 * noise(x * 3, z * 3, this.seed + 5)) : 0;
    return CAVE_ROOF + rolling - length;
  }

  private caveBlock(x: number, y: number, z: number): string | undefined {
    const height = this.height(x, z);
    const inside = y >= height && y < this.roof(x, z);
    if (inside || y > CAVE_ROOF + 3) return undefined;
    if (y < 0) return "stone";
    // Small clusters of ore and crystal in the walls and roof.
    const vein = noise(x / 1.7 + y * 3.1, z / 1.7 - y * 2.3, this.seed + 6);
    if (vein > 0.83) return "crystal";
    if (vein < 0.07) return "ore_gold";
    if (vein < 0.15) return "ore_coal";
    return noise(x / 3, z / 3 + y, this.seed + 7) > 0.6 ? "cobble" : "stone";
  }

  private growTrees(): void {
    const { trees } = SURFACE[this.biome];
    if (trees === 0) return;
    const random = (x: number, z: number, n: number) =>
      noise(x * 7 + n * 31, z * 7 + n * 17, this.seed + 9);
    // At most one for each square of this size, so that they never grow into each other.
    const spacing = 6;
    for (let gx = EXTENT.minX + 6; gx < EXTENT.maxX - 6; gx += spacing) {
      for (let gz = EXTENT.minZ + 6; gz < EXTENT.maxZ - 6; gz += spacing) {
        if (random(gx, gz, 1) > trees * 2.2) continue;
        const x = gx + Math.floor(random(gx, gz, 2) * 2);
        const z = gz + Math.floor(random(gx, gz, 3) * 2);
        const clear =
          Math.abs(x) < CLEARING.halfWidth + 3 + Math.max(0, z + 4) && z > CLEARING.back - 3;
        if (clear || z > 8) continue;
        this.growTree(x, this.height(x, z), z, 4 + Math.round(random(gx, gz, 4) * 2));
      }
    }
  }

  private growTree(x: number, base: number, z: number, tall: number): void {
    const leaves = (y: number, reach: number) => {
      for (let dx = -reach; dx <= reach; dx++) {
        for (let dz = -reach; dz <= reach; dz++) {
          if (reach === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
          this.trees.set(String([x + dx, y, z + dz]), "leaves");
        }
      }
    };
    leaves(base + tall - 2, 2);
    leaves(base + tall - 1, 2);
    leaves(base + tall, 1);
    if (this.biome === "snow") {
      for (const [dx, dz] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        this.trees.set(String([x + dx, base + tall + 1, z + dz]), "snow");
      }
    }
    for (let y = base; y < base + tall; y++) this.trees.set(String([x, y, z]), "wood_log");
  }

  /** The block somewhere, before anyone changes it. Undefined is air. */
  block(x: number, y: number, z: number): string | undefined {
    if (this.biome === "cave") return this.caveBlock(x, y, z);
    const height = this.height(x, z);
    if (y >= height) {
      if (this.biome === "ocean" && y < SEA_LEVEL + 1) return "water";
      return this.trees.get(String([x, y, z]));
    }
    const { top, under } = SURFACE[this.biome];
    if (y === height - 1) {
      // The highest mountains are bare rock lower down, and have snow on top.
      return this.biome === "snow" && height < 1 && y < -1 ? under : top;
    }
    return y > height - 4 ? under : "stone";
  }
}

// --- Changes ------------------------------------------------------------------------------

/** A block that's placed or removed at a certain time. */
export interface BlockChange {
  time: number;
  at: Cell;
  /** Null removes it. */
  block: string | null;
}

/** What has been built by a moment, by "x,y,z". Null means that a block was removed. */
export function changesAt(changes: readonly BlockChange[], t: number): Map<string, string | null> {
  const result = new Map<string, string | null>();
  for (const { time, at, block } of changes) {
    if (time > t + 1e-6) break;
    result.set(String(at), block);
  }
  return result;
}

/** A stack of blocks, from `base` up to `top`. */
export interface Column {
  x: number;
  z: number;
  base: number;
  top: number;
}

/** Stacks that have already been worked out, by how many changes there were and are so far. */
const known = new WeakMap<readonly BlockChange[], Map<string, readonly Column[]>>();

/** The stacks of blocks that have been built by a moment. */
export function columnsAt(changes: readonly BlockChange[], t: number): readonly Column[] {
  if (changes.length === 0) return [];
  const next = changes.findIndex(({ time }) => time > t + 1e-6);
  const key = `${changes.length} ${next}`;
  let saved = known.get(changes);
  if (!saved) known.set(changes, (saved = new Map()));
  // Cameras ask about the same moment again and again, for each direction that they try.
  let columns = saved.get(key);
  if (!columns) saved.set(key, (columns = findColumns(changes, t)));
  return columns;
}

function findColumns(changes: readonly BlockChange[], t: number): Column[] {
  const stacks = new Map<string, { x: number; z: number; ys: number[] }>();
  for (const [key, block] of changesAt(changes, t)) {
    if (block === null) continue;
    const [x, y, z] = key.split(",").map(Number) as Cell;
    const stack = stacks.get(`${x},${z}`) ?? { x, z, ys: [] };
    stack.ys.push(y);
    stacks.set(`${x},${z}`, stack);
  }
  return [...stacks.values()].flatMap(({ x, z, ys }) => {
    const columns: Column[] = [];
    for (const y of ys.sort((a, b) => a - b)) {
      const last = columns[columns.length - 1];
      if (last?.top === y) last.top = y + 1;
      else columns.push({ x, z, base: y, top: y + 1 });
    }
    return columns;
  });
}

// --- Buildings ----------------------------------------------------------------------------

export const STRUCTURES = ["house", "tower", "wall", "stairs", "pyramid", "bridge"] as const;
export type Structure = (typeof STRUCTURES)[number];

/** How wide, tall and deep each one is if the script doesn't say. Roofs are extra. */
export const STRUCTURE_SIZES: Record<Structure, Cell> = {
  house: [5, 3, 4],
  tower: [3, 6, 3],
  wall: [5, 2, 1],
  stairs: [2, 3, 3],
  pyramid: [7, 4, 7],
  bridge: [7, 1, 2],
};

/** What each one is made of if the script doesn't say: its walls, and then its edges and roof. */
export const STRUCTURE_BLOCKS: Record<Structure, [block: string, trim: string]> = {
  house: ["planks", "wood_log"],
  tower: ["stone", "cobble"],
  wall: ["cobble", "stone"],
  stairs: ["stone", "cobble"],
  pyramid: ["sand", "ore_gold"],
  bridge: ["planks", "wood_log"],
};

/**
 * The blocks in a building, in the order to place them. `at` is the middle of its front edge, at
 * the bottom. Buildings face the audience.
 */
export function planStructure(
  structure: Structure,
  [cx, y0, front]: Cell,
  [width, height, depth]: Cell,
  block: string,
  trim: string,
): { at: Cell; block: string }[] {
  const left = cx - Math.floor((width - 1) / 2);
  const right = left + width - 1;
  const back = front - depth + 1;
  const placed = new Map<string, { at: Cell; block: string }>();
  const put = (x: number, y: number, z: number, name: string | null = block) => {
    const at: Cell = [x, y0 + y, z];
    if (name === null) placed.delete(String(at));
    else placed.set(String(at), { at, block: name });
  };
  const isEdge = (x: number, z: number) => x === left || x === right || z === front || z === back;
  const isCorner = (x: number, z: number) =>
    (x === left || x === right) && (z === front || z === back);
  const each = (use: (x: number, z: number) => void) => {
    for (let z = back; z <= front; z++) for (let x = left; x <= right; x++) use(x, z);
  };
  const door = Math.floor((left + right) / 2);

  switch (structure) {
    case "house": {
      for (let y = 0; y < height; y++) {
        each((x, z) => {
          if (!isEdge(x, z)) return;
          const opening = z === front && x === door && y < 2;
          const middle = z === Math.floor((front + back) / 2);
          // Wide houses have some wall between the door and the windows.
          const besideDoor = Math.abs(x - door) === (width >= 7 ? 2 : 1);
          const window = y === 1 && !isCorner(x, z) && (z === front ? besideDoor : middle);
          if (!opening) put(x, y, z, isCorner(x, z) ? trim : window ? "glass" : block);
        });
      }
      // A roof with two slopes. Its ends are filled in, and its edges stick out by one block.
      for (let step = 0; left - 1 + step <= right + 1 - step; step++) {
        const y = height + step;
        for (let z = back - 1; z <= front + 1; z++) {
          put(left - 1 + step, y, z, trim);
          put(right + 1 - step, y, z, trim);
        }
        for (let x = left + step; x <= right - step; x++) {
          put(x, y, back);
          put(x, y, front);
        }
      }
      break;
    }
    case "tower":
      for (let y = 0; y < height; y++) {
        each((x, z) => {
          if (!isEdge(x, z)) return;
          if (z === front && x === door && y < 2) return;
          put(x, y, z, isCorner(x, z) ? trim : block);
        });
      }
      // A wider top, with gaps around its edge.
      for (let z = back - 1; z <= front + 1; z++) {
        for (let x = left - 1; x <= right + 1; x++) {
          put(x, height, z, trim);
          const rim = x < left || x > right || z < back || z > front;
          if (rim && (x + z) % 2 === 0) put(x, height + 1, z);
        }
      }
      break;
    case "wall":
      for (let y = 0; y < height; y++) {
        each((x, z) => put(x, y, z, y === height - 1 ? trim : block));
      }
      break;
    case "stairs":
      // They go up toward the back.
      each((x, z) => {
        const steps = Math.min(height, front - z + 1);
        for (let y = 0; y < steps; y++) put(x, y, z, y === steps - 1 ? trim : block);
      });
      break;
    case "pyramid":
      for (let y = 0; y < height; y++) {
        each((x, z) => {
          const inside = x >= left + y && x <= right - y && z >= back + y && z <= front - y;
          // The middle can't be seen, so it's left out.
          const shell = x === left + y || x === right - y || z === back + y || z === front - y;
          if (inside && (shell || y === height - 1)) put(x, y, z, y === height - 1 ? trim : block);
        });
      }
      break;
    case "bridge":
      each((x, z) => {
        const end = x === left || x === right;
        if (end) for (let y = 0; y < height; y++) put(x, y, z, trim);
        put(x, height, z);
        if (z === front || z === back) put(x, height + 1, z, x % 2 === 0 ? trim : null);
      });
      break;
  }
  // From the bottom up, and from the back to the front, so that the work can always be seen.
  return [...placed.values()].sort(
    (a, b) => a.at[1] - b.at[1] || a.at[2] - b.at[2] || a.at[0] - b.at[0],
  );
}

// --- Meshing --------------------------------------------------------------------------------

/** A rectangle that covers the faces of one or more blocks. */
export interface Quad {
  block: string;
  /** Which way it faces: 0 is x, 1 is y and 2 is z. */
  axis: 0 | 1 | 2;
  /** 1 faces the positive direction, and -1 faces the negative one. */
  direction: 1 | -1;
  /** Its lowest corner, as a grid line. */
  corner: Cell;
  /** Its size along the next axis, and the one after that. */
  size: [number, number];
}

/**
 * Turns a box of blocks into as few rectangles as it easily can, by joining faces that are next
 * to each other and look the same ("greedy meshing"). Faces that can't be seen are left out.
 */
export function meshBlocks(
  block: (x: number, y: number, z: number) => string | undefined,
  min: Cell,
  size: Cell,
): Quad[] {
  const quads: Quad[] = [];
  for (const axis of [0, 1, 2] as const) {
    const u = ((axis + 1) % 3) as 0 | 1 | 2;
    const v = ((axis + 2) % 3) as 0 | 1 | 2;
    const [wide, tall] = [size[u], size[v]];
    for (const direction of [1, -1] as const) {
      for (let layer = 0; layer < size[axis]; layer++) {
        const faces: (string | undefined)[] = Array.from({ length: wide * tall });
        const cell: Cell = [0, 0, 0];
        cell[axis] = min[axis] + layer;
        for (let j = 0; j < tall; j++) {
          for (let i = 0; i < wide; i++) {
            cell[u] = min[u] + i;
            cell[v] = min[v] + j;
            const here = block(...cell);
            if (here === undefined) continue;
            const beside: Cell = [...cell];
            beside[axis] += direction;
            const next = block(...beside);
            // You can see through glass and water, but not from one into another.
            const hidden = next !== undefined && (!isClear(next) || next === here);
            if (!hidden) faces[j * wide + i] = here;
          }
        }
        for (let j = 0; j < tall; j++) {
          for (let i = 0; i < wide;) {
            const name = faces[j * wide + i];
            if (name === undefined) {
              i++;
              continue;
            }
            let across = 1;
            while (i + across < wide && faces[j * wide + i + across] === name) across++;
            let up = 1;
            const matches = (row: number) => {
              for (let k = 0; k < across; k++) {
                if (faces[row * wide + i + k] !== name) return false;
              }
              return true;
            };
            while (j + up < tall && matches(j + up)) up++;
            for (let row = j; row < j + up; row++) {
              for (let k = 0; k < across; k++) faces[row * wide + i + k] = undefined;
            }
            const corner: Cell = [0, 0, 0];
            corner[axis] = min[axis] + layer + (direction === 1 ? 1 : 0);
            corner[u] = min[u] + i;
            corner[v] = min[v] + j;
            quads.push({ block: name, axis, direction, corner, size: [across, up] });
            i += across;
          }
        }
      }
    }
  }
  return quads;
}
