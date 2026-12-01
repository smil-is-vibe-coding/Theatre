/*
 * Placeholder models, described as plain data so that any engine can build them.
 * Sizes are in meters, Y is up, and models face +Z with their base resting on y = 0.
 */

export type Vec3 = [number, number, number];
export type Shape = "box" | "cylinder" | "cone" | "sphere";

export interface Part {
  shape: Shape;
  /** Full width, height and depth, before rotation. */
  size: Vec3;
  /** Centre of the part. */
  at: Vec3;
  color: string;
  /** Rotation in degrees. Parts only ever turn about one axis. */
  turn?: { axis: "x" | "y" | "z"; angle: number };
  /** Painted parts change colour with the entity's `variant`. */
  paint?: boolean;
  /** Gives off its own light, like a lamp. */
  glow?: boolean;
  /** Moves like a flame. */
  flame?: boolean;
  /** 0 is invisible and 1, the default, is solid. */
  alpha?: number;
  /** Rolls around its own middle as the vehicle moves. */
  wheel?: boolean;
  /** Spins around a point while the engine is running, such as a rotor or propeller. */
  spin?: { at: Vec3; axis: "x" | "y" | "z" };
  /** Part of a door or lid. All of an object's hinged parts that share a hinge move together. */
  hinge?: Hinge;
  /** Part of a book. Its covers turn around the spine, and the page bends as it turns. */
  leaf?: "front" | "back" | "page";
}

export interface Hinge {
  /** A point on the line that it turns around. */
  at: Vec3;
  axis: "x" | "y" | "z";
  /** How far it opens, in degrees. */
  angle: number;
  /** The seat that a vehicle's door is for. It opens by itself when someone gets in or out. */
  seat?: string;
}

/** Makes parts into a door or lid. */
export const hinged = (hinge: Hinge, parts: readonly Part[]): Part[] =>
  parts.map((part) => ({ ...part, hinge }));

/** Makes parts into one half of a book, or into the page that turns. */
export const bound = (leaf: NonNullable<Part["leaf"]>, parts: readonly Part[]): Part[] =>
  parts.map((part) => ({ ...part, leaf }));

type Options = Pick<Part, "turn" | "paint" | "glow" | "flame" | "alpha" | "wheel" | "spin">;

const part =
  (shape: Shape) =>
  (color: string, size: Vec3, at: Vec3, options: Options = {}): Part => ({
    shape,
    size,
    at,
    color,
    ...options,
  });

export const box = part("box");
export const cylinder = part("cylinder");
export const cone = part("cone");
export const sphere = part("sphere");

/** Copies of a part at mirrored positions, such as a table's four legs. */
export function corners(source: Part): Part[] {
  const [x, y, z] = source.at;
  return [
    [x, z],
    [-x, z],
    [x, -z],
    [-x, -z],
  ].map(([px, pz]) => ({ ...source, at: [px!, y, pz!] }));
}

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

/** The smallest box around all the parts. It can be slightly loose around turned, round parts. */
export function boundsOf(parts: readonly Part[]): Bounds {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { size, at, turn } of parts) {
    const half: Vec3 = [size[0] / 2, size[1] / 2, size[2] / 2];
    if (turn) {
      const [a, b] = { x: [1, 2], y: [0, 2], z: [0, 1] }[turn.axis] as [0 | 1 | 2, 0 | 1 | 2];
      const cos = Math.abs(Math.cos((turn.angle * Math.PI) / 180));
      const sin = Math.abs(Math.sin((turn.angle * Math.PI) / 180));
      [half[a], half[b]] = [half[a] * cos + half[b] * sin, half[a] * sin + half[b] * cos];
    }
    for (const i of [0, 1, 2] as const) {
      min[i] = Math.min(min[i], at[i] - half[i]);
      max[i] = Math.max(max[i], at[i] + half[i]);
    }
  }
  const tidy = (v: Vec3) => v.map((n) => Math.round(n * 1000) / 1000 + 0) as Vec3;
  return { min: tidy(min), max: tidy(max) };
}
