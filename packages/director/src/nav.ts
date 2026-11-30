import { covers, crosses, outline, type Footprint, type Position } from "./footprint";

/** How much space to leave around things while walking, in meters. */
const CLEARANCE = 0.38;
/** Enough to squeeze through a narrow gap, when there's no other way. */
const SQUEEZE = 0.2;
/** Corners are rounded by up to this much, which still leaves room to pass. */
const CORNER = 0.35;

interface Obstacle {
  shape: Footprint;
  margin: number;
}

/**
 * Finds a short, smooth path around obstacles. Returns null if there isn't one.
 *
 * The shortest path around rectangles only turns at their corners, so this searches those. It
 * starts with just the obstacles in the way, and adds others as the path runs into them.
 */
export function findPath(
  from: Position,
  to: Position,
  shapes: readonly Footprint[],
): Position[] | null {
  return search(from, to, shapes, CLEARANCE) ?? search(from, to, shapes, SQUEEZE);
}

function search(
  from: Position,
  to: Position,
  shapes: readonly Footprint[],
  clearance: number,
): Position[] | null {
  const obstacles = shapes.flatMap((shape): Obstacle[] => {
    // Someone who starts or stops close to something needs less space there.
    let margin = clearance;
    while (margin > 0 && (covers(shape, from, margin) || covers(shape, to, margin))) margin -= 0.06;
    return margin > 0 ? [{ shape, margin }] : [];
  });

  const inTheWay = new Set<Obstacle>();
  let path: Position[] | null = [from, to];
  for (;;) {
    const hit = obstacles.filter(
      (obstacle) =>
        !inTheWay.has(obstacle) &&
        path!.slice(1).some((point, i) => isBlocked(obstacle, path![i]!, point)),
    );
    if (hit.length === 0) return roundCorners(path);
    for (const obstacle of hit) inTheWay.add(obstacle);
    path = shortestPath(from, to, [...inTheWay]);
    if (!path) return null;
  }
}

const isBlocked = ({ shape, margin }: Obstacle, a: Position, b: Position) =>
  crosses(shape, a, b, margin);

/** Dijkstra's algorithm, over the corners that can see each other. */
function shortestPath(
  from: Position,
  to: Position,
  obstacles: readonly Obstacle[],
): Position[] | null {
  const corners = obstacles
    .flatMap(({ shape, margin }) => outline(shape, margin + 0.01))
    .filter((corner) => !obstacles.some(({ shape, margin }) => covers(shape, corner, margin)));
  const points = [from, to, ...corners];
  const cost = points.map(() => Infinity);
  const previous = points.map(() => -1);
  const done = points.map(() => false);
  cost[0] = 0;

  for (;;) {
    let current = -1;
    for (let i = 0; i < points.length; i++) {
      if (!done[i] && cost[i]! < (current < 0 ? Infinity : cost[current]!)) current = i;
    }
    if (current < 0) return null;
    if (current === 1) break;
    done[current] = true;
    const a = points[current]!;
    for (let i = 1; i < points.length; i++) {
      if (done[i]) continue;
      const b = points[i]!;
      const total = cost[current]! + Math.hypot(b.x - a.x, b.z - a.z);
      if (total >= cost[i]! || obstacles.some((obstacle) => isBlocked(obstacle, a, b))) continue;
      cost[i] = total;
      previous[i] = current;
    }
  }

  const path: Position[] = [];
  for (let i = 1; i >= 0; i = previous[i]!) path.unshift(points[i]!);
  return path;
}

function roundCorners(path: Position[]): Position[] {
  const smooth = [path[0]!];
  for (let i = 1; i < path.length - 1; i++) {
    const corner = path[i]!;
    const toward = (end: Position): Position => {
      const length = Math.hypot(end.x - corner.x, end.z - corner.z);
      const u = Math.min(CORNER, length / 2) / Math.max(length, 1e-6);
      return { x: corner.x + (end.x - corner.x) * u, z: corner.z + (end.z - corner.z) * u };
    };
    const a = toward(path[i - 1]!);
    const b = toward(path[i + 1]!);
    for (let step = 0; step <= 6; step++) {
      const t = step / 6;
      const [p, q, r] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2];
      smooth.push({ x: p * a.x + q * corner.x + r * b.x, z: p * a.z + q * corner.z + r * b.z });
    }
  }
  smooth.push(path[path.length - 1]!);
  return smooth;
}

export function pathLength(path: readonly Position[]): number {
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    length += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.z - path[i - 1]!.z);
  }
  return length;
}

/** The point that is a given distance along a path. */
export function pointAlong(path: readonly Position[], distance: number): Position {
  let left = distance;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (left <= length) {
      const u = length > 0 ? Math.max(0, left) / length : 0;
      return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u };
    }
    left -= length;
  }
  return path[path.length - 1]!;
}

/** The direction of travel. It looks a little way each side, so that it turns smoothly. */
export function headingAlong(path: readonly Position[], distance: number): number | undefined {
  const length = pathLength(path);
  const at = Math.min(length, Math.max(0, distance));
  const behind = pointAlong(path, Math.max(0, Math.min(at, length - 0.02) - 0.15));
  const ahead = pointAlong(path, Math.min(length, Math.max(at, 0.02) + 0.15));
  return heading(behind, ahead);
}

/** The direction from one point to another. Undefined if they are in the same place. */
export function heading(from: Position, to: Position): number | undefined {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return Math.hypot(dx, dz) < 0.01 ? undefined : Math.atan2(dx, dz);
}

/** The smallest turn between two directions, from -π to π. */
export function turnBetween(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}
