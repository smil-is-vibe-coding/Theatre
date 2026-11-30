import { smoothstep } from "./easing";
import type { Position } from "./footprint";
import { heading, pathLength, turnBetween } from "./nav";

/*
 * Works out how vehicles get around. They can't turn on the spot, so every route is made of
 * straight lines and curves that they could really steer along.
 */

export interface Pose extends Position {
  yaw: number;
}

/** One trip. A vehicle's position only depends on this and the time. */
export interface DriveSegment {
  start: number;
  end: number;
  path: Position[];
  distance: number;
  /** Its top speed, in meters per second. */
  speed: number;
  /** Already moving at its top speed when it starts, and doesn't slow down, like traffic. */
  steady?: boolean;
  flight?: Flight;
  /** Keeps facing this way, as a train does. */
  yaw?: number;
  /** Goes backward. */
  reverse?: boolean;
}

/** Flying, instead of driving along the ground. */
export interface Flight {
  /** How high it goes, in meters. */
  height: number;
  /** How long it takes to go straight up, and then straight down. Planes don't do that. */
  rise: number;
}

/** A road's middle line. */
export type RoadLine = readonly [Position, Position];

/** How quickly vehicles speed up and slow down, in meters per second squared. */
const ACCELERATION = 3.2;
/** How far apart the points of a path are, in meters. */
const SPACING = 0.2;
/** Roads that end this close together are joined. */
const JOINED = 0.9;
/** Farther from a road than this, vehicles don't use it. */
const NEARBY = 9;

// --- Speed --------------------------------------------------------------------------------

/** How long a trip takes, including speeding up and slowing down. */
export function driveTime(distance: number, speed: number): number {
  const ramp = (speed * speed) / ACCELERATION;
  return distance >= ramp
    ? distance / speed + speed / ACCELERATION
    : 2 * Math.sqrt(distance / ACCELERATION);
}

export interface VehiclePose extends Pose {
  /** How high it is. */
  y: number;
  /** How far its wheels have rolled, in meters. */
  rolled: number;
  /** How many seconds it has spent flying, which turns its rotors. */
  spun: number;
}

/** How far a vehicle has gone along its trip. */
export function drivenBy(drive: DriveSegment, t: number): number {
  const { distance, speed, steady } = drive;
  const rise = drive.flight?.rise ?? 0;
  const start = drive.start + rise;
  const elapsed = Math.min(drive.end - rise, Math.max(start, t)) - start;
  if (steady) return Math.min(distance, elapsed * speed);
  const total = driveTime(distance, speed);
  const top = Math.min(speed, (ACCELERATION * total) / 2);
  const ramp = top / ACCELERATION;
  const covered = (time: number) => (ACCELERATION * time * time) / 2;
  if (elapsed < ramp) return covered(elapsed);
  if (elapsed > total - ramp) return distance - covered(Math.max(0, total - elapsed));
  return covered(ramp) + (elapsed - ramp) * top;
}

/** How high a vehicle is. Helicopters go straight up, and planes climb as they move. */
function altitude(drive: DriveSegment, done: number, t: number): number {
  const { flight, start, end, distance } = drive;
  if (!flight) return 0;
  const { height, rise } = flight;
  if (rise > 0)
    return height * smoothstep(start, start + rise, t) * (1 - smoothstep(end - rise, end, t));
  const u = done / distance;
  return height * smoothstep(0.15, 0.48, u) * (1 - smoothstep(0.55, 0.9, u));
}

/** Where a vehicle is, which way it faces, and how far it has driven so far. */
export function vehicleAt(base: Pose, drives: readonly DriveSegment[], t: number): VehiclePose {
  const index = drives.findLastIndex(({ start }) => start <= t);
  if (index < 0) return { x: base.x, y: 0, z: base.z, yaw: base.yaw, rolled: 0, spun: 0 };
  const drive = drives[index]!;
  const done = drivenBy(drive, t);
  // Looks a little behind and ahead, so that it turns smoothly from one point to the next.
  const back = onPath(drive.path, Math.max(0, done - 0.5));
  const front = onPath(drive.path, Math.min(drive.distance, done + 0.5));
  const before = drives
    .slice(0, index)
    .reduce((sum, { distance, reverse }) => sum + (reverse ? -distance : distance), 0);
  return {
    ...onPath(drive.path, done),
    y: altitude(drive, done, t),
    // Trains can go backward, and helicopters keep facing the same way as they rise.
    yaw: drive.yaw ?? heading(back, front) ?? base.yaw,
    rolled: before + (drive.reverse ? -done : done),
    spun: drives.slice(0, index + 1).reduce((sum, { flight, start, end }) => {
      return flight ? sum + Math.min(t, end) - start : sum;
    }, 0),
  };
}

/** How far along its path each point is, for paths that have been used before. */
const measured = new WeakMap<readonly Position[], number[]>();

/** The same as `pointAlong`, but much faster when it's used many times for one path. */
function onPath(path: readonly Position[], distance: number): Position {
  let lengths = measured.get(path);
  if (!lengths) {
    lengths = [0];
    for (let i = 1; i < path.length; i++) {
      lengths.push(lengths[i - 1]! + gap(path[i - 1]!, path[i]!));
    }
    measured.set(path, lengths);
  }
  // Finds the first point that's at least this far along.
  let [low, high] = [1, path.length - 1];
  if (high < 1 || distance >= lengths[high]!) return path[high]!;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lengths[middle]! < distance) low = middle + 1;
    else high = middle;
  }
  const [a, b] = [path[low - 1]!, path[low]!];
  const length = lengths[low]! - lengths[low - 1]!;
  const u = length > 0 ? Math.max(0, distance - lengths[low - 1]!) / length : 0;
  return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u };
}

/** Adds points to long straight lines, to check everywhere along a path for things in the way. */
export function fillIn(path: readonly Position[]): Position[] {
  return path.flatMap((point, i) => {
    const next = path[i + 1];
    const steps = next ? Math.max(1, Math.ceil(gap(point, next) / SPACING)) : 1;
    return Array.from({ length: steps }, (_, step) => {
      const u = step / steps;
      return next && step > 0
        ? { x: point.x + (next.x - point.x) * u, z: point.z + (next.z - point.z) * u }
        : point;
    });
  });
}

// --- Curves -------------------------------------------------------------------------------

const TAU = Math.PI * 2;
/** From 0 up to a full turn. Rounding errors must not change no turn at all into a full one. */
const wrap = (angle: number) => {
  const wrapped = ((angle % TAU) + TAU) % TAU;
  return wrapped > TAU - 1e-6 ? 0 : wrapped;
};

/**
 * The shortest way to get from one pose to another without turning too sharply (a "Dubins path").
 * It's always a curve, then a straight line or another curve, and then a last curve.
 */
export function steer(from: Pose, to: Pose, radius: number): Position[] {
  // The usual formulas measure angles from +X toward +Y, so +Z is used as their X.
  const [dx, dy] = [(to.z - from.z) / radius, (to.x - from.x) / radius];
  const d = Math.hypot(dx, dy);
  const theta = d > 1e-9 ? Math.atan2(dy, dx) : 0;
  const a = wrap(from.yaw - theta);
  const b = wrap(to.yaw - theta);
  const [sa, sb, ca, cb] = [Math.sin(a), Math.sin(b), Math.cos(a), Math.cos(b)];
  const cab = Math.cos(a - b);

  type Turn = 1 | 0 | -1;
  const options: { turns: [Turn, Turn, Turn]; lengths: [number, number, number] }[] = [];
  const add = (turns: [Turn, Turn, Turn], ...lengths: [number, number, number]) => {
    if (lengths.every((length) => Number.isFinite(length))) options.push({ turns, lengths });
  };
  {
    const p = Math.sqrt(2 + d * d - 2 * cab + 2 * d * (sa - sb));
    const turn = Math.atan2(cb - ca, d + sa - sb);
    add([1, 0, 1], wrap(turn - a), p, wrap(b - turn));
  }
  {
    const p = Math.sqrt(2 + d * d - 2 * cab + 2 * d * (sb - sa));
    const turn = Math.atan2(ca - cb, d - sa + sb);
    add([-1, 0, -1], wrap(a - turn), p, wrap(turn - b));
  }
  {
    const p = Math.sqrt(-2 + d * d + 2 * cab + 2 * d * (sa + sb));
    const turn = Math.atan2(-ca - cb, d + sa + sb) - Math.atan2(-2, p);
    add([1, 0, -1], wrap(turn - a), p, wrap(turn - b));
  }
  {
    const p = Math.sqrt(-2 + d * d + 2 * cab - 2 * d * (sa + sb));
    const turn = Math.atan2(ca + cb, d - sa - sb) - Math.atan2(2, p);
    add([-1, 0, 1], wrap(a - turn), p, wrap(b - turn));
  }
  {
    const p = wrap(TAU - Math.acos((6 - d * d + 2 * cab + 2 * d * (sa - sb)) / 8));
    const t = wrap(a - Math.atan2(ca - cb, d - sa + sb) + p / 2);
    add([-1, 1, -1], t, p, wrap(a - b - t + p));
  }
  {
    const p = wrap(TAU - Math.acos((6 - d * d + 2 * cab + 2 * d * (sb - sa)) / 8));
    const t = wrap(-a - Math.atan2(ca - cb, d + sa - sb) + p / 2);
    add([1, -1, 1], t, p, wrap(wrap(b) - a - t + wrap(p)));
  }

  const trace = ({ turns, lengths }: (typeof options)[number]) => {
    const path: Position[] = [{ x: from.x, z: from.z }];
    let { x, z, yaw } = from;
    turns.forEach((turn, i) => {
      const length = lengths[i]! * radius;
      // Straight lines only need their ends.
      const steps = turn === 0 ? 1 : Math.max(1, Math.ceil(length / SPACING));
      const [x0, z0, yaw0] = [x, z, yaw];
      for (let step = 1; step <= steps; step++) {
        const s = (length * step) / steps;
        if (turn === 0) {
          x = x0 + Math.sin(yaw0) * s;
          z = z0 + Math.cos(yaw0) * s;
        } else {
          yaw = yaw0 + (turn * s) / radius;
          x = x0 - turn * radius * (Math.cos(yaw) - Math.cos(yaw0));
          z = z0 + turn * radius * (Math.sin(yaw) - Math.sin(yaw0));
        }
        if (length > 1e-6) path.push({ x, z });
      }
    });
    return path;
  };
  // Uses the shortest one that really gets there.
  const sorted = options.sort((p, q) => sum(p.lengths) - sum(q.lengths));
  for (const option of sorted) {
    const path = trace(option);
    const end = path[path.length - 1]!;
    if (Math.hypot(end.x - to.x, end.z - to.z) < 0.05) return path;
  }
  return [
    { x: from.x, z: from.z },
    { x: to.x, z: to.z },
  ];
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const gap = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.z - b.z);

// --- Routes -------------------------------------------------------------------------------

interface RouteOptions {
  roads: readonly RoadLine[];
  /** How tightly it can turn, in meters. */
  radius: number;
  /** How far to the left of a road's middle to drive. */
  lane: number;
  /** Whether a path hits anything. */
  blocked(path: readonly Position[]): boolean;
}

/**
 * Finds a way to drive somewhere. It uses roads if there are any nearby, and keeps to the left.
 * Returns null if something is always in the way.
 */
export function planRoute(from: Pose, to: Position, options: RouteOptions): Position[] | null {
  const direct = (radius: number) => {
    const ahead = heading(from, to) ?? from.yaw;
    // Any direction is fine at the end, so this tries several and uses the shortest.
    const paths = Array.from({ length: 16 }, (_, i) => {
      const yaw = ahead + (i / 16) * TAU;
      return steer(from, { x: to.x, z: to.z, yaw }, radius);
    });
    return paths
      .map((path) => ({ path, length: pathLength(path) }))
      .sort((a, b) => a.length - b.length)
      .find(({ path }) => !options.blocked(path))?.path;
  };
  const roads = (radius: number, loops: boolean) => {
    const path = alongRoads(from, to, { ...options, radius }, loops);
    return path && !options.blocked(path) ? path : undefined;
  };
  // To turn around in a narrow place, such as a street, it can turn more tightly than usual.
  const tight = options.radius * 0.6;
  return (
    roads(options.radius, false) ??
    direct(options.radius) ??
    roads(options.radius, true) ??
    roads(tight, true) ??
    direct(tight) ??
    null
  );
}

/** Follows the roads, if both ends are close to them. */
function alongRoads(
  from: Pose,
  to: Position,
  { roads, radius, lane }: RouteOptions,
  /** Whether it can go around in a loop, to turn back the way it came. */
  loops: boolean,
): Position[] | undefined {
  const start = nearestOn(roads, from);
  const goal = nearestOn(roads, to);
  if (!start || !goal || start.distance > NEARBY || goal.distance > NEARBY) return undefined;
  const nodes = shortest(roads, start.point, goal.point);
  if (!nodes || nodes.length < 2) return undefined;

  // Vehicles start and finish turning this far from the middle of a junction. Any closer, and
  // the nearer turn would be too sharp.
  const junction = lane + radius + 0.15;

  /** A point in the lane for traveling between two nodes. */
  const inLane = (a: Position, b: Position, along: number): Pose => {
    const yaw = heading(a, b)!;
    const left = { x: Math.cos(yaw), z: -Math.sin(yaw) };
    return {
      x: a.x + Math.sin(yaw) * along + left.x * lane,
      z: a.z + Math.cos(yaw) * along + left.z * lane,
      yaw,
    };
  };

  const poses: Pose[] = [from];
  const addPose = (pose: Pose) => {
    const previous = poses[poses.length - 1]!;
    // Going straight on at a junction gives the same point twice.
    if (gap(previous, pose) > 0.3) poses.push(pose);
  };
  for (let i = 0; i + 1 < nodes.length; i++) {
    const [a, b] = [nodes[i]!, nodes[i + 1]!];
    const length = gap(a, b);
    const first = i === 0;
    const last = i + 2 === nodes.length;
    const before = nodes[i - 1];
    const after = nodes[i + 2];
    const bends = (p?: Position, q?: Position, r?: Position) =>
      p && q && r && Math.abs(turnBetween(heading(p, q)!, heading(q, r)!)) > 0.1;
    // Vehicles join their lane a little way ahead, so that they don't have to turn sharply.
    const enter = first ? Math.max(0, start.distance * 1.3) : bends(before, a, b) ? junction : 0;
    const leave = last ? length : bends(a, b, after) ? length - junction : length;
    if (enter <= leave) addPose(inLane(a, b, enter));
    if (leave > enter + 0.5) addPose(inLane(a, b, leave));
  }
  // If it's beside the road, they leave their lane at the end.
  const last = poses[poses.length - 1]!;
  const beside = gap(last, to);
  if (beside > lane + 1.2) {
    poses.pop();
    poses.push({ x: to.x, z: to.z, yaw: heading(last, to) ?? last.yaw });
  }

  const path: Position[] = [{ x: from.x, z: from.z }];
  for (let i = 0; i + 1 < poses.length; i++) {
    path.push(...steer(poses[i]!, poses[i + 1]!, radius).slice(1));
  }
  // Points that are too close together can need a loop. Going straight there looks better.
  const sensible = sum(poses.slice(1).map((pose, i) => gap(pose, poses[i]!)));
  return loops || pathLength(path) < sensible * 1.6 + 3 ? path : undefined;
}

function nearestOn(
  roads: readonly RoadLine[],
  { x, z }: Position,
): { point: Position; distance: number } | undefined {
  return roads
    .map(([a, b]) => {
      const [dx, dz] = [b.x - a.x, b.z - a.z];
      const u = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1);
      const clamped = Math.min(1, Math.max(0, u));
      const point = { x: a.x + dx * clamped, z: a.z + dz * clamped };
      return { point, distance: gap(point, { x, z }) };
    })
    .sort((p, q) => p.distance - q.distance)[0];
}

/** The shortest way along the roads between two points on them. */
function shortest(
  roads: readonly RoadLine[],
  start: Position,
  goal: Position,
): Position[] | undefined {
  const nodes: Position[] = [];
  const nodeAt = (point: Position) => {
    const found = nodes.findIndex((node) => gap(node, point) < JOINED);
    return found >= 0 ? found : nodes.push(point) - 1;
  };
  // These come first, so that junctions very close to them don't move them.
  const [first, last] = [nodes.push(start) - 1, nodes.push(goal) - 1];
  const links = new Map<number, Set<number>>();
  const link = (a: number, b: number) => {
    if (a === b) return;
    links.set(a, (links.get(a) ?? new Set()).add(b));
    links.set(b, (links.get(b) ?? new Set()).add(a));
  };
  const crossings = roads.flatMap((p, i) => roads.slice(i + 1).flatMap((q) => crossing(p, q)));
  for (const [a, b] of roads) {
    const length = gap(a, b);
    const on = [a, b, start, goal, ...crossings].filter((point) => {
      const near = nearestOn([[a, b]], point);
      return near !== undefined && near.distance < 0.05;
    });
    const order = [...new Set(on.sort((p, q) => gap(a, p) - gap(a, q)).map(nodeAt))];
    if (length > 0) order.slice(1).forEach((node, i) => link(order[i]!, node));
  }

  const best = new Map<number, { length: number; from?: number }>([[first, { length: 0 }]]);
  const open = new Set([first]);
  while (open.size > 0) {
    const current = [...open].reduce((a, b) => (best.get(b)!.length < best.get(a)!.length ? b : a));
    if (current === last) break;
    open.delete(current);
    for (const next of links.get(current) ?? []) {
      const length = best.get(current)!.length + gap(nodes[current]!, nodes[next]!);
      if (length >= (best.get(next)?.length ?? Infinity)) continue;
      best.set(next, { length, from: current });
      open.add(next);
    }
  }
  if (!best.has(last)) return undefined;
  const route: Position[] = [];
  for (let node: number | undefined = last; node !== undefined; node = best.get(node)!.from) {
    route.unshift(nodes[node]!);
  }
  return route;
}

/** Where two roads cross, if they do. */
function crossing([a, b]: RoadLine, [c, d]: RoadLine): Position[] {
  const [rx, rz] = [b.x - a.x, b.z - a.z];
  const [sx, sz] = [d.x - c.x, d.z - c.z];
  const cross = rx * sz - rz * sx;
  if (Math.abs(cross) < 1e-9) return [];
  const u = ((c.x - a.x) * sz - (c.z - a.z) * sx) / cross;
  const v = ((c.x - a.x) * rz - (c.z - a.z) * rx) / cross;
  if (u < 0 || u > 1 || v < 0 || v > 1) return [];
  return [{ x: a.x + rx * u, z: a.z + rz * u }];
}
