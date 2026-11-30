import type { Bounds } from "@theatre/assets";

export interface Position {
  x: number;
  z: number;
}

/** The area something covers on the ground: a rectangle that turns with it. */
export interface Footprint extends Position {
  yaw: number;
  bounds: Bounds;
}

/** Converts a point in the world to one relative to a footprint's centre and direction. */
export function toLocal({ x, z, yaw }: Position & { yaw: number }, point: Position): Position {
  const dx = point.x - x;
  const dz = point.z - z;
  return {
    x: dx * Math.cos(yaw) - dz * Math.sin(yaw),
    z: dx * Math.sin(yaw) + dz * Math.cos(yaw),
  };
}

/** Converts a point relative to a footprint's centre and direction to one in the world. */
export function toWorld({ x, z, yaw }: Position & { yaw: number }, local: Position): Position {
  return {
    x: x + local.x * Math.cos(yaw) + local.z * Math.sin(yaw),
    z: z - local.x * Math.sin(yaw) + local.z * Math.cos(yaw),
  };
}

/** Whether a point is inside a footprint, or within `margin` meters of it. */
export function covers(footprint: Footprint, point: Position, margin = 0): boolean {
  const { min, max } = footprint.bounds;
  const { x, z } = toLocal(footprint, point);
  return x > min[0] - margin && x < max[0] + margin && z > min[2] - margin && z < max[2] + margin;
}

/** Whether a straight line passes through a footprint, or within `margin` meters of it. */
export function crosses(footprint: Footprint, a: Position, b: Position, margin = 0): boolean {
  const { min, max } = footprint.bounds;
  const from = toLocal(footprint, a);
  const to = toLocal(footprint, b);
  // Keep only the part of the line that is between each pair of opposite sides.
  let enter = 0;
  let leave = 1;
  for (const [start, end, low, high] of [
    [from.x, to.x, min[0] - margin, max[0] + margin],
    [from.z, to.z, min[2] - margin, max[2] + margin],
  ] as const) {
    const change = end - start;
    if (Math.abs(change) < 1e-9) {
      if (start <= low || start >= high) return false;
      continue;
    }
    const first = (low - start) / change;
    const second = (high - start) / change;
    enter = Math.max(enter, Math.min(first, second));
    leave = Math.min(leave, Math.max(first, second));
  }
  return leave - enter > 1e-6;
}

/** How far from a footprint's centre someone coming from `from` should stop. */
export function stoppingDistance(footprint: Footprint, from: Position): number {
  const gap = Math.hypot(from.x - footprint.x, from.z - footprint.z);
  let distance = 0;
  while (distance < gap) {
    const u = distance / gap;
    const point = {
      x: footprint.x + (from.x - footprint.x) * u,
      z: footprint.z + (from.z - footprint.z) * u,
    };
    if (!covers(footprint, point, 0.35)) break;
    distance += 0.05;
  }
  return Math.min(distance, gap);
}

/** Whether something stands between two points. Ignores the area right around `to`. */
export function blocks(footprint: Footprint, from: Position, to: Position): boolean {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  if (length <= 0.4) return false;
  const u = 0.4 / length;
  const near = { x: to.x + (from.x - to.x) * u, z: to.z + (from.z - to.z) * u };
  return crosses(footprint, near, from);
}

/** The corners of a footprint, moved outward by `margin` meters. */
export function outline(footprint: Footprint, margin = 0): Position[] {
  const { min, max } = footprint.bounds;
  return [
    [min[0] - margin, min[2] - margin],
    [max[0] + margin, min[2] - margin],
    [max[0] + margin, max[2] + margin],
    [min[0] - margin, max[2] + margin],
  ].map(([x, z]) => toWorld(footprint, { x: x!, z: z! }));
}

/** Whether two footprints overlap. A negative `gap` allows a little overlap. */
export function overlap(a: Footprint, b: Footprint, gap = -0.05): boolean {
  const shapes = [outline(a), outline(b)] as const;
  // Two rectangles are apart if a line along one of their sides separates them.
  for (const { yaw } of [a, b]) {
    for (const angle of [yaw, yaw + Math.PI / 2]) {
      const [p, q] = shapes.map((shape) => {
        const values = shape.map((c) => c.x * Math.cos(angle) - c.z * Math.sin(angle));
        return { min: Math.min(...values), max: Math.max(...values) };
      });
      if (p!.max + gap <= q!.min || q!.max + gap <= p!.min) return false;
    }
  }
  return true;
}
