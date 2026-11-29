import type { Position, PropPlan } from "./timeline";

/* The area a prop covers on the ground: a rectangle that turns with it. */

/** Whether a point is inside a prop's footprint, or within `margin` meters of it. */
export function covers(prop: PropPlan, point: Position, margin = 0): boolean {
  const { min, max } = prop.bounds;
  const dx = point.x - prop.x;
  const dz = point.z - prop.z;
  // Turn the point into the prop's own directions.
  const x = dx * Math.cos(prop.yaw) - dz * Math.sin(prop.yaw);
  const z = dx * Math.sin(prop.yaw) + dz * Math.cos(prop.yaw);
  return x > min[0] - margin && x < max[0] + margin && z > min[2] - margin && z < max[2] + margin;
}

/** How far from a prop's centre someone coming from `from` should stop. */
export function stoppingDistance(prop: PropPlan, from: Position): number {
  const gap = Math.hypot(from.x - prop.x, from.z - prop.z);
  let distance = 0;
  while (distance < gap) {
    const u = distance / gap;
    const point = { x: prop.x + (from.x - prop.x) * u, z: prop.z + (from.z - prop.z) * u };
    if (!covers(prop, point, 0.35)) break;
    distance += 0.05;
  }
  return Math.min(distance, gap);
}

/** Whether a prop stands between two points. Ignores the area right around `to`. */
export function blocks(prop: PropPlan, from: Position, to: Position): boolean {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  for (let d = 0.4; d < length; d += 0.2) {
    const u = d / length;
    const point = { x: to.x + (from.x - to.x) * u, z: to.z + (from.z - to.z) * u };
    if (covers(prop, point)) return true;
  }
  return false;
}

function outline({ bounds: { min, max }, x, z, yaw }: PropPlan): Position[] {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [
    [min[0], min[2]],
    [max[0], min[2]],
    [max[0], max[2]],
    [min[0], max[2]],
  ].map(([px, pz]) => ({ x: x + px! * cos + pz! * sin, z: z - px! * sin + pz! * cos }));
}

/** Whether two footprints overlap by more than a few centimeters. */
export function overlap(a: PropPlan, b: PropPlan): boolean {
  const shapes = [outline(a), outline(b)] as const;
  // Two rectangles are apart if a line along one of their sides separates them.
  for (const { yaw } of [a, b]) {
    for (const angle of [yaw, yaw + Math.PI / 2]) {
      const [p, q] = shapes.map((shape) => {
        const values = shape.map((c) => c.x * Math.cos(angle) - c.z * Math.sin(angle));
        return { min: Math.min(...values), max: Math.max(...values) };
      });
      if (p!.max < q!.min + 0.05 || q!.max < p!.min + 0.05) return false;
    }
  }
  return true;
}
