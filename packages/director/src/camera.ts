import type { Vec3 } from "@theatre/assets";
import type { Camera } from "@theatre/schema";
import { covers, toLocal, toWorld, type Footprint, type Position } from "./footprint";
import { turnBetween } from "./nav";
import { ROOM, streetPosts } from "./places";
import { hashText } from "./random";
import {
  fallAmount,
  firstStay,
  heightAt,
  positionAt,
  propAt,
  seatAmount,
  yawAt,
  type ActorTrack,
  type CameraCut,
  type CameraKey,
  type EffectPlan,
  type PropPlan,
  type SpeechLine,
  type World,
} from "./timeline";
import { lerp } from "./easing";
import { CAVE_ROOF, columnsAt, type BlockChange } from "./voxels";

/*
 * Plans where the camera goes. Every view is built the same way: pick what has to be in the
 * picture, pick a direction to see it from, then move back until it all fits. If something is
 * in the way, it tries nearby directions.
 */

/** Vertical field of view, in degrees. The engine's camera must use the same value. */
export const CAMERA_FOV = 32;

/** How far around from the front the camera can go. Sets are only built to be seen from there. */
const MAX_ANGLE = { stage: 38, indoor: 50, outdoor: 68 };
/** Any farther back and the edges of the set would show. */
const MAX_DISTANCE = { stage: 10.5, indoor: 12, outdoor: 24 };
const MIN_DISTANCE = 1.1;
/** How far the camera stays from walls and ceilings. It also keeps them out of close focus. */
const WALL_GAP = 0.35;
/** From above this angle, the camera looks down through the ceiling, which is see-through. */
const OVERHEAD = 45;

/** How much of a person to show, measured from the middle of their head. */
const BODY = {
  full: { above: 0.3, below: 1.62, side: 0.42 },
  medium: { above: 0.3, below: 0.74, side: 0.36 },
  close: { above: 0.24, below: 0.42, side: 0.22 },
  extreme: { above: 0.16, below: 0.17, side: 0.13 },
};
type Framing = keyof typeof BODY;

/** The highest that cameras can go in a cave, below the rocks that hang from the roof. */
const CAVE_CAMERA = CAVE_ROOF - 3.2;

/** How often to work out where a moving camera is, in seconds. */
const KEY_STEP = 0.2;
/** Cuts shorter than this are hard to follow. */
const SHORTEST_CUT = 1.5;
/** On longer lines, the picture changes partway through, so it doesn't get dull. */
const LONG_LINE = 5.5;

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);

export interface CameraContext {
  actors: readonly ActorTrack[];
  props: readonly PropPlan[];
  speech: readonly SpeechLine[];
  effects: readonly EffectPlan[];
  blocks: readonly BlockChange[];
  world: World;
  resolution: [number, number];
}

interface Span {
  start: number;
  end: number;
}

interface View {
  /** The people to show. If it's empty, `points` is used instead. */
  people: readonly ActorTrack[];
  points?: readonly Vec3[];
  /** All of this has to be in the picture too, wherever it goes. */
  vehicle?: PropPlan;
  framing: Framing;
  /** Degrees around from the front, toward +X. */
  angle: number;
  /** Degrees above level. */
  height: number;
  /** Extra space, where 1 is none. */
  space?: number;
  /** Prefers directions that show the front of their face. */
  showFace?: boolean;
  /** Moves with the people, instead of showing everywhere they go. */
  track?: boolean;
}

type Move = Camera["move"];

// --- Where people are -----------------------------------------------------------------------

/** A bigger head's middle is higher above the neck. */
const headRise = ({ body }: ActorTrack) => 0.14 * (body.head - 1) * body.scale;

/** The middle of someone's head. Sitting lowers it and moves it back. */
export function headAt(actor: ActorTrack, t: number): Vec3 {
  const { x, z } = positionAt(actor, t);
  const { amount, height } = seatAmount(actor, t);
  const yaw = yawAt(actor, t);
  const back = 0.4 * amount;
  const { scale } = actor.body;
  const standing = 1.55 * scale + headRise(actor);
  const y = standing + (height + 0.82 * scale + headRise(actor) - standing) * amount;
  // Someone who has fallen over is lying on their back, with their feet where they stood.
  const fallen = fallAmount(actor, t);
  const behind = back + (1.2 * scale - back) * fallen;
  const up = heightAt(actor, t) + y + (0.3 - y) * fallen;
  return [x - Math.sin(yaw) * behind, up, z - Math.cos(yaw) * behind];
}

/** The direction someone's face points, including where they are looking. */
function facingAt(actor: ActorTrack, t: number, context: CameraContext): number {
  const yaw = yawAt(actor, t);
  const goal = actor.parts.head?.findLast((key) => key.start <= t)?.goal;
  const watching = actor.attention.findLast(({ start }) => start <= t)?.of;
  const look =
    goal && "look" in goal
      ? goal.look
      : !goal && watching
        ? ({ type: "face", of: watching } as const)
        : undefined;
  if (!look) return yaw;
  let target: Position | undefined;
  if (look.type === "world") target = { x: look.at[0], z: look.at[2] };
  else if (look.type === "face") {
    const other = context.actors.find(({ id }) => id === look.of);
    if (other) target = positionAt(other, t);
  }
  if (!target) return yaw;
  const [x, , z] = headAt(actor, t);
  const toward = Math.atan2(target.x - x, target.z - z);
  return yaw + clamp(turnBetween(yaw, toward), -rad(68), rad(68));
}

// --- Framing ----------------------------------------------------------------------------------

/** Everything that has to fit in the picture at some moments. */
function pointsToShow(
  { people, points = [], vehicle, framing }: View,
  times: readonly number[],
): Vec3[] {
  const all: Vec3[] = [...points];
  for (const t of vehicle ? times : []) {
    const state = propAt(vehicle!, t);
    if (state.held) continue;
    const { min, max } = vehicle!.bounds;
    for (const x of [min[0], max[0]]) {
      for (const z of [min[2], max[2]]) {
        const corner = toWorld(state, { x, z });
        all.push([corner.x, state.y, corner.z], [corner.x, state.y + max[1], corner.z]);
      }
    }
  }
  for (const actor of people) {
    const { scale, head } = actor.body;
    const above = BODY[framing].above * scale * head;
    const below = BODY[framing].below * scale + headRise(actor);
    const side = BODY[framing].side * scale;
    for (const t of times) {
      const [x, y, z] = headAt(actor, t);
      const bottom = Math.max(0, y - below);
      for (const dx of [-side, side]) {
        all.push([x + dx, y + above, z], [x + dx, bottom, z]);
      }
    }
  }
  return all.length > 0
    ? all
    : [
        [-1, 0, 0],
        [1, 1.8, 0],
      ];
}

interface Placement {
  position: Vec3;
  target: Vec3;
}

/** Moves the camera back until every point fits, then centres the picture on them. */
function frame(
  points: readonly Vec3[],
  angle: number,
  height: number,
  space: number,
  { resolution: [width, height_], world }: CameraContext,
): Placement {
  const tanY = Math.tan(rad(CAMERA_FOV / 2));
  const tanX = tanY * (width / height_);
  const tall = height_ > width;
  const [a, h] = [rad(angle), rad(height)];
  // The camera's own directions. `out` points from the subject back to the camera.
  const out: Vec3 = [Math.sin(a) * Math.cos(h), Math.sin(h), Math.cos(a) * Math.cos(h)];
  const right: Vec3 = [Math.cos(a), 0, -Math.sin(a)];
  const up: Vec3 = [-Math.sin(a) * Math.sin(h), Math.cos(h), -Math.cos(a) * Math.sin(h)];
  const along = (p: Vec3, axis: Vec3) => p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2];

  const xs = points.map((p) => along(p, right));
  const ys = points.map((p) => along(p, up));
  const ds = points.map((p) => along(p, out));
  const range = (values: number[]) => [Math.min(...values), Math.max(...values)] as const;
  const [left, rightEdge] = range(xs);
  const [bottom, top] = range(ys);
  const near = range(ds)[1];
  const cx = (left + rightEdge) / 2;

  // Subtitles go near the bottom, so people sit a little higher in the picture.
  const usable = tall ? 0.66 : 0.8;
  const distance = clamp(
    Math.max((rightEdge - left) / 2 / (tanX * 0.94), (top - bottom) / 2 / (tanY * usable)) * space,
    MIN_DISTANCE,
    MAX_DISTANCE[world.environment],
  );
  // When the width decides the distance, there is already plenty of room below.
  const spare = clamp((top - bottom) / (2 * distance * tanY * usable), 0, 1);
  const lift = distance * tanY * (1 - usable) * (tall ? 0.45 : 0.3) * spare ** 2;
  const centered = (bottom + top) / 2 - lift;
  // A wide group in a tall video would leave lots of empty ground, so this shows more sky.
  // A ceiling is less interesting, so there is less of that.
  const rise = world.environment === "indoor" ? 0.22 : 0.34;
  const cy = tall ? Math.max(centered, bottom + rise * distance * tanY) : centered;
  const at = (d: number): Vec3 => [
    right[0] * cx + up[0] * cy + out[0] * d,
    right[1] * cx + up[1] * cy + out[1] * d,
    right[2] * cx + up[2] * cy + out[2] * d,
  ];
  const position = at(near + distance);
  const target = at(near);
  // Never goes through the floor. Raising both ends keeps the view level.
  const raise = Math.max(0, 0.35 - position[1]);
  position[1] += raise;
  target[1] += raise * 0.5;
  return { position, target };
}

// --- Staying inside -----------------------------------------------------------------------------

/**
 * Keeps the camera inside a room. If it would go through a wall or the ceiling, it moves in along
 * its line of sight, so it still looks at the same thing.
 */
function keepInside(
  { position, target }: Placement,
  { world }: CameraContext,
  overhead = false,
): Placement {
  if (world.environment === "outdoor" && world.biome === "cave" && position[1] > CAVE_CAMERA) {
    const u = (CAVE_CAMERA - target[1]) / (position[1] - target[1]);
    return { target, position: position.map((v, i) => lerp(target[i]!, v, u)) as Vec3 };
  }
  if (world.environment !== "indoor") return { position, target };
  const min: Vec3 = [-ROOM.halfWidth + WALL_GAP, 0.2, ROOM.back + WALL_GAP];
  const max: Vec3 = [
    ROOM.halfWidth - WALL_GAP,
    overhead ? Infinity : ROOM.height - WALL_GAP,
    ROOM.front - WALL_GAP,
  ];
  const aim = target.map((v, i) => clamp(v, min[i]!, max[i]!)) as Vec3;
  let reach = 1;
  for (const i of [0, 1, 2] as const) {
    const change = position[i] - aim[i];
    if (position[i] > max[i]) reach = Math.min(reach, (max[i] - aim[i]) / change);
    if (position[i] < min[i]) reach = Math.min(reach, (min[i] - aim[i]) / change);
  }
  return { target: aim, position: aim.map((v, i) => v + (position[i]! - v) * reach) as Vec3 };
}

/** How much closer the camera had to move, from 0 (not at all) to 1. */
function squeezed(wanted: Placement, actual: Placement): number {
  const length = ({ position, target }: Placement) =>
    Math.hypot(...position.map((v, i) => v - target[i]!));
  return 1 - length(actual) / Math.max(0.01, length(wanted));
}

// --- Keeping the view clear ---------------------------------------------------------------------

/** How much of a line of sight is blocked by a box that stands on the ground. */
function passesThrough(shape: Footprint & { base: number }, from: Vec3, to: Vec3): boolean {
  const top = shape.base + shape.bounds.max[1];
  const a = toLocal(shape, { x: from[0], z: from[2] });
  const b = toLocal(shape, { x: to[0], z: to[2] });
  const { min, max } = shape.bounds;
  let enter = 0;
  let leave = 1;
  for (const [start, end, low, high] of [
    [a.x, b.x, min[0], max[0]],
    [from[1], to[1], shape.base, top],
    [a.z, b.z, min[2], max[2]],
  ] as const) {
    const change = end - start;
    if (Math.abs(change) < 1e-9) {
      if (start < low || start > high) return false;
      continue;
    }
    const [p, q] = [(low - start) / change, (high - start) / change];
    enter = Math.max(enter, Math.min(p, q));
    leave = Math.min(leave, Math.max(p, q));
  }
  return leave > enter;
}

type Shape = Footprint & { base: number };

/** Everything that can get in the way at one moment, wherever the camera is. */
interface Scenery {
  shapes: Shape[];
  posts: Shape[];
  heads: Map<ActorTrack, Vec3>;
}

/** This takes a while, and the camera tries dozens of directions for each moment. */
const scenery = new WeakMap<CameraContext, Map<number, Scenery>>();

function sceneryAt(t: number, context: CameraContext): Scenery {
  let saved = scenery.get(context);
  if (!saved) scenery.set(context, (saved = new Map()));
  let found = saved.get(t);
  if (!found) saved.set(t, (found = findScenery(t, context)));
  return found;
}

function findScenery(t: number, { actors, props, blocks, world }: CameraContext): Scenery {
  const heads = new Map(actors.map((actor) => [actor, headAt(actor, t)]));
  const columns = columnsAt(blocks, t).map(({ x, z, base, top }) => ({
    ...{ x, z, base, yaw: 0 },
    bounds: { min: [-0.5, 0, -0.5] as Vec3, max: [0.5, top - base, 0.5] as Vec3 },
  }));
  const solids = props.flatMap((prop) => {
    const state = propAt(prop, t);
    if (state.held) return [];
    const shape = { x: state.x, z: state.z, yaw: state.yaw, base: state.y, bounds: prop.bounds };
    // Someone can be inside a building or room, so then each wall counts by itself.
    const around = [...heads.values()].some(([x, y, z]) => {
      return covers(shape, { x, z }, 0) && y < shape.base + shape.bounds.max[1];
    });
    // The same goes for a car, which people can be seen through the windows of.
    const inside = prop.bounds.max[1] >= 2 || prop.turning !== undefined;
    if (!around || !inside) return [shape];
    const solid = prop.parts.filter(({ alpha = 1 }) => alpha > 0.5);
    return solid.map(({ size: [w, h, d], at: [x, y, z] }) => ({
      ...toWorld(shape, { x, z }),
      yaw: shape.yaw,
      base: shape.base + y - h / 2,
      bounds: { min: [-w / 2, 0, -d / 2] as Vec3, max: [w / 2, h, d / 2] as Vec3 },
    }));
  });
  const street = world.environment === "outdoor" ? world.street : "none";
  const posts = streetPosts(street).map(({ x, z, height }) => ({
    ...{ x, z, base: 0, yaw: 0 },
    bounds: { min: [-0.2, 0, -0.2] as Vec3, max: [0.2, height, 0.2] as Vec3 },
  }));
  return { shapes: [...columns, ...solids, ...posts], posts, heads };
}

/**
 * Whether someone is in front of a face. It has to clear the top of their hair by enough to show
 * all of the face, and not only its eyes.
 */
function isBetween({ body }: ActorTrack, [x, y, z]: Vec3, from: Vec3, face: Vec3): boolean {
  const top = y + 0.28 * body.scale * body.head + 0.12;
  const bounds = { min: [-0.2, 0, -0.2] as Vec3, max: [0.2, top, 0.2] as Vec3 };
  return passesThrough({ x, z, yaw: 0, base: 0, bounds }, from, face);
}

/** How bad a view is. 0 is clear, and higher numbers hide more faces. */
function blockage(
  { position }: Placement,
  people: readonly ActorTrack[],
  t: number,
  context: CameraContext,
): number {
  const { actors, resolution } = context;
  const { shapes, posts, heads } = sceneryAt(t, context);
  let bad = 0;
  for (const { x, z } of posts) {
    // Even off to one side, something this close would fill the picture.
    if (Math.hypot(x - position[0], z - position[2]) < 1.5) bad += 2;
  }
  for (const shape of shapes) {
    const inside =
      covers(shape, { x: position[0], z: position[2] }, 0.25) &&
      position[1] < shape.base + shape.bounds.max[1] + 0.2;
    if (inside) bad += 10;
  }
  // Someone closer to the camera than its subject, at the edge of the picture, is distracting.
  const [subject] = people;
  if (subject && people.length === 1) {
    const toward = (p: Vec3) => Math.atan2(p[0] - position[0], p[2] - position[2]);
    const away = (p: Vec3) => Math.hypot(p[0] - position[0], p[2] - position[2]);
    const face = heads.get(subject)!;
    const tanX = Math.tan(rad(CAMERA_FOV / 2)) * (resolution[0] / resolution[1]);
    for (const other of actors) {
      const point = heads.get(other)!;
      const distance = away(point);
      if (other === subject || distance > away(face) * 0.95) continue;
      // Their shoulders reach about this far to each side.
      const edge = Math.atan(tanX) + Math.atan(0.34 / Math.max(0.1, distance));
      if (Math.abs(turnBetween(toward(face), toward(point))) >= edge) continue;
      // The closer they are to the camera, the more of the picture they cover.
      bad += 0.3 * Math.min(10, (away(face) / Math.max(0.1, distance)) ** 2);
    }
  }
  for (const person of people) {
    const head = heads.get(person)!;
    // Stops just short of the head, so that a chair back or a hat doesn't count.
    const face: Vec3 = [0, 1, 2].map((i) => head[i]! + (position[i]! - head[i]!) * 0.06) as Vec3;
    if (shapes.some((shape) => passesThrough(shape, position, face))) bad += 3;
    for (const other of actors) {
      if (other !== person && isBetween(other, heads.get(other)!, position, face)) bad += 2;
    }
  }
  return bad;
}

/** Whether two spans overlap by more than a moment. */
function isDuring(a: Span, b: Span): boolean {
  return Math.min(a.end, b.end) - Math.max(a.start, b.start) > 0.05;
}

/** Whether anyone moves far enough for the camera to follow them. */
function travels({ people, vehicle }: View, { start, end }: Span): boolean {
  if (vehicle?.history.some((entry) => "path" in entry && isDuring(entry, { start, end }))) {
    return true;
  }
  // Checks the whole time, because someone can walk away and come back.
  const count = Math.max(2, Math.ceil((end - start) / 0.5));
  return people.some((actor) => {
    const [x, y, z] = headAt(actor, start);
    return Array.from({ length: count }, (_, i) => {
      const [a, b, c] = headAt(actor, start + ((end - 0.01 - start) * (i + 1)) / count);
      return Math.hypot(a - x, b - y, c - z);
    }).some((distance) => distance > 0.25);
  });
}

/** Finds the direction closest to the one that was asked for that has a clear view. */
function findClearAngle(view: View, span: Span, context: CameraContext): View {
  const limit = MAX_ANGLE[context.world.environment];
  // Only a shot that starts out overhead can go above the ceiling.
  const indoors = context.world.environment === "indoor";
  const highest = indoors && view.height <= OVERHEAD ? OVERHEAD : 70;
  const moves = view.track && travels(view, span);
  const count = moves ? 8 : 2;
  const times = Array.from(
    { length: count + 1 },
    (_, i) => span.start + ((span.end - 0.01 - span.start) * i) / count,
  );
  // A camera that moves with people is framed for each moment, so that's what has to be clear.
  const framings = moves
    ? times.map((t) => ({ points: pointsToShow(view, [t]), times: [t] }))
    : [{ points: pointsToShow(view, times), times }];
  const [subject] = view.people;
  const facing =
    view.showFace && subject && view.people.length === 1
      ? times.map((t) => facingAt(subject, t, context))
      : [];
  // From the side is fine. The farther behind them it gets, the worse it looks.
  const hiddenFace = (angle: number) => {
    const turned = facing.map((yaw) => (Math.abs(turnBetween(yaw, rad(angle))) * 180) / Math.PI);
    return mean(turned.map((degrees) => Math.max(0, degrees - 70))) * 2;
  };
  let best = view;
  let bestCost = Infinity;
  for (const raise of [0, 7, 15, 24]) {
    for (const turn of [0, 12, -12, 24, -24, 38, -38, 55, -55, 80, -80, 100, -100]) {
      const angle = clamp(view.angle + turn, -limit, limit);
      const height = clamp(view.height + raise, -12, highest);
      // Anything in the way can only make it worse, so if this is already too much, the slow
      // part can be skipped.
      const least = hiddenFace(angle) + Math.abs(angle - view.angle) + raise * 1.5;
      if (least >= bestCost) continue;
      const results = framings.map((framing) => {
        const wanted = frame(framing.points, angle, height, view.space ?? 1, context);
        const placement = keepInside(wanted, context, height > OVERHEAD);
        return {
          blocked: framing.times.map((t) => blockage(placement, view.people, t, context)),
          squeeze: squeezed(wanted, placement),
        };
      });
      const all = results.flatMap(({ blocked }) => blocked);
      // Even one bad moment is easy to notice, so the worst one counts as much as the average.
      const blocked = (mean(all) + Math.max(...all)) / 2;
      const squeeze = Math.max(...results.map((result) => result.squeeze));
      const cost = blocked * 100 + squeeze * 150 + least;
      if (cost < bestCost) {
        bestCost = cost;
        best = { ...view, angle, height };
      }
    }
    if (bestCost < 20) break;
  }
  return best;
}

// --- Movement -----------------------------------------------------------------------------------

/** Starts and stops gently, over the whole shot. */
const ease = (u: number) => u * u * u * (u * (u * 6 - 15) + 10);

function applyMove({ position, target }: Placement, move: Move, u: number, t: number): Placement {
  const offset = position.map((v, i) => v - target[i]!) as Vec3;
  const flat = Math.hypot(offset[0], offset[2]);
  const right: Vec3 = [offset[2] / flat, 0, -offset[0] / flat];
  const length = Math.hypot(...offset);
  const e = ease(u);
  const scaled = (k: number): Placement => ({
    target,
    position: target.map((v, i) => v + offset[i]! * k) as Vec3,
  });
  const shifted = (sideways: number, upward: number): Placement => ({
    position,
    target: [target[0] + right[0] * sideways, target[1] + upward, target[2] + right[2] * sideways],
  });

  switch (move) {
    case "none":
      return { position, target };
    case "slow_push_in":
      return scaled(1.1 - 0.22 * e);
    case "pull_out":
      return scaled(0.95 + 0.45 * e);
    case "pan_left":
      return shifted((0.5 - e) * length * 0.14, 0);
    case "pan_right":
      return shifted((e - 0.5) * length * 0.14, 0);
    case "tilt_up":
      return shifted(0, (e - 0.5) * length * 0.16);
    case "tilt_down":
      return shifted(0, (0.5 - e) * length * 0.16);
    case "orbit_slow": {
      const angle = rad((e - 0.5) * 22);
      const [x, y, z] = offset;
      return {
        target,
        position: [
          target[0] + x * Math.cos(angle) + z * Math.sin(angle),
          target[1] + y,
          target[2] - x * Math.sin(angle) + z * Math.cos(angle),
        ],
      };
    }
    case "shake": {
      const strength = length * 0.012 * (1 - u * 0.6);
      const wobble = (rate: number) => strength * Math.sin(t * rate) * Math.cos(t * rate * 0.63);
      return {
        position: [position[0] + wobble(37), position[1] + wobble(43), position[2]],
        target: [target[0] + wobble(31), target[1] + wobble(47), target[2]],
      };
    }
  }
}

/** Films one view from start to end. */
function film(view: View, move: Move, span: Span, context: CameraContext): CameraCut {
  const clear = findClearAngle(view, span, context);
  const duration = span.end - span.start;
  const sample = (from: number, to: number) => {
    const count = Math.max(2, Math.ceil((to - from) / 0.25));
    return Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);
  };
  const space = clear.space ?? 1;
  const whole = frame(
    pointsToShow(clear, sample(span.start, span.end - 0.01)),
    clear.angle,
    clear.height,
    space,
    context,
  );
  const follows = clear.track && travels(clear, span);
  const placementAt = (t: number): Placement => {
    if (!follows) return whole;
    // Averaging where they are over a second makes the camera glide instead of jerking.
    const from = Math.max(span.start, t - 0.5);
    const to = Math.min(span.end - 0.01, t + 0.5);
    const placements = sample(from, to).map((s) =>
      frame(pointsToShow(clear, [s]), clear.angle, clear.height, space, context),
    );
    const average = (key: keyof Placement) =>
      [0, 1, 2].map((i) => mean(placements.map((p) => p[key][i]!))) as Vec3;
    return { position: average("position"), target: average("target") };
  };

  const still = move === "none" && !follows;
  const step = move === "shake" ? 1 / 30 : KEY_STEP;
  const count = still ? 1 : Math.max(2, Math.ceil(duration / step));
  const keys = Array.from({ length: count + 1 }, (_, i): CameraKey => {
    const u = i / count;
    const t = span.start + duration * u;
    const placement = applyMove(placementAt(t), move, u, t);
    return { t, ...keepInside(placement, context, clear.height > OVERHEAD) };
  });
  return { ...span, people: clear.people.map(({ id }) => id), keys };
}

/** How long after something is thrown or explodes it's still worth watching, in seconds. */
const ACTION_TIME = 1.9;
/** Anything that ends up farther than this from everyone isn't followed, in meters. */
const ACTION_REACH = 4.5;

/** When things are flying through the air, or someone is falling over. */
function actionTimes({ actors, props, effects, blocks }: CameraContext): Span[] {
  return [
    ...blocks.map(({ time }) => ({ start: time - 0.5, end: time + 0.6 })),
    ...props.flatMap(({ history }) =>
      history.flatMap((entry) =>
        "motion" in entry ? [{ start: entry.start - 0.6, end: entry.start + ACTION_TIME }] : [],
      ),
    ),
    ...effects.map(({ start }) => ({ start: start - 0.5, end: start + ACTION_TIME })),
    ...actors.flatMap(({ falls }) => falls),
  ];
}

/** Where things fly and effects happen, so that the picture can include them. */
function actionPoints(
  { start, end }: Span,
  { actors, props, effects, blocks, resolution: [width, height] }: CameraContext,
): Vec3[] {
  const people = actors.map((actor) => positionAt(actor, (start + end) / 2));
  const near = ({ x, z }: Position) =>
    people.length === 0 || people.some((p) => Math.hypot(p.x - x, p.z - z) < ACTION_REACH);
  // Tall videos are narrow. Following something to the side would make everyone tiny, so things
  // can fly out of the picture there.
  const xs = people.map(({ x }) => x);
  const room = height > width ? 0.5 : Infinity;
  const fits = (x: number) =>
    xs.length === 0 || (x > Math.min(...xs) - room && x < Math.max(...xs) + room);
  const points: Vec3[] = [];
  for (const prop of props) {
    for (const entry of prop.history) {
      if (!("motion" in entry)) continue;
      const until = Math.min(end, entry.start + ACTION_TIME);
      for (let t = Math.max(start, entry.start); t < until; t += 0.1) {
        const state = propAt(prop, t);
        if (state.held) break;
        // It doesn't matter if something very high leaves the picture for a moment.
        const top = Math.min(2.6, state.y + prop.bounds.max[1]);
        if (near(state) && fits(state.x))
          points.push([state.x, Math.max(0, state.y), state.z], [state.x, top, state.z]);
      }
    }
  }
  // Kites, whenever they're in the air.
  for (const prop of props) {
    if (!prop.kite?.some(({ start: launch, to }) => to === 1 && launch < end)) continue;
    for (let t = start; t < end; t += 0.4) {
      const state = propAt(prop, t);
      const holder = state.held && actors.find(({ id }) => id === state.actor);
      if (!holder || !state.kite) continue;
      const [x, y] = headAt(holder, t);
      const [dx, dy] = state.kite.offset;
      const z = positionAt(holder, t).z + state.kite.offset[2];
      points.push([x + dx + 0.4, y + dy - 0.1, z], [x + dx - 0.4, y + dy - 0.1, z]);
    }
  }
  // Whatever is being built, including the parts that are already there.
  const building = blocks.filter(({ time }) => time > start - 0.5 && time < end);
  if (building.length > 0) {
    for (const { x, z, top } of columnsAt(blocks, end)) {
      if (near({ x, z })) points.push([x - 0.5, 0, z + 0.5], [x + 0.5, top, z + 0.5]);
    }
  }
  for (const { start: time, type, at } of effects) {
    if (time > end || time + ACTION_TIME < start || !near({ x: at[0], z: at[2] })) continue;
    const size = type === "explosion_cartoon" ? 1.3 : 0.7;
    for (const side of [-size, size]) {
      points.push([at[0] + side, 0.1, at[2]], [at[0] + side, at[1] + size, at[2]]);
    }
  }
  return points;
}

/** Everyone, any action, and any low things that they're gathered around, such as a campfire. */
function groupView(span: Span, context: CameraContext): View {
  const { start, end } = span;
  const { actors, props } = context;
  // While something is being driven, it's what matters. Showing the whole route would be too wide.
  const middle = (start + end) / 2;
  const vehicle = props.find(({ history }) =>
    history.some((entry) => "path" in entry && entry.start <= middle && entry.end >= middle),
  );
  if (vehicle) {
    const people = actors.filter(({ rides }) =>
      rides.some((ride) => {
        return ride.vehicle === vehicle.id && ride.start <= middle && ride.end >= middle;
      }),
    );
    return { people, vehicle, framing: "close", angle: 0, height: 9, space: 1.3, track: true };
  }
  const places = actors.map((actor) => positionAt(actor, (start + end) / 2));
  const x = mean(places.map((p) => p.x));
  const z = mean(places.map((p) => p.z));
  const points = props.flatMap((prop): Vec3[] => {
    const state = propAt(prop, start);
    const { min, max } = prop.bounds;
    if (state.held || actors.length < 2 || max[1] > 1.2 || max[0] - min[0] > 2.6) return [];
    if (Math.hypot(state.x - x, state.z - z) > 1.6) return [];
    const reach = Math.max(max[0], max[2]);
    return [
      [state.x - reach, 0, state.z + reach],
      [state.x + reach, 0, state.z + reach],
    ];
  });
  points.push(...actionPoints(span, context));
  return { people: actors, points, framing: "full", angle: 0, height: 4, space: 1.02 };
}

/** Films the group, with a new cut whenever someone starts or stops driving. */
function filmGroup(
  span: Span,
  move: Move,
  context: CameraContext,
  adjust: (view: View) => View = (view) => view,
): CameraCut[] {
  const times = context.props
    .flatMap(({ history }) =>
      history.flatMap((entry) => ("path" in entry ? [entry.start, entry.end] : [])),
    )
    .sort((a, b) => a - b);
  const edges = [span.start];
  for (const t of times) {
    const enough = t - edges[edges.length - 1]! >= SHORTEST_CUT * 0.8;
    if (enough && span.end - t >= SHORTEST_CUT * 0.8) edges.push(t);
  }
  return edges.map((start, i) => {
    const cut = { start, end: edges[i + 1] ?? span.end };
    return film(adjust(groupView(cut, context)), move, cut, context);
  });
}

// --- Shot types -----------------------------------------------------------------------------------

/**
 * Plans a shot. Most are one continuous cut, but `auto` can have several. Any of them can also cut
 * to people who speak or walk where they can't be seen.
 */
export function planCamera(camera: Camera, span: Span, context: CameraContext): CameraCut[] {
  const cuts = planShot(camera, span, context);
  // These are exact choices, so they stay as they are.
  const exact = camera.hold || ["static_at", "pov", "top_down"].includes(camera.type);
  return exact ? cuts : showEveryone(camera, cuts, span, context);
}

/** Films everyone, for a shot whose camera can show them all. */
function planGroup(camera: Camera, span: Span, context: CameraContext): CameraCut[] {
  return camera.type === "establishing"
    ? filmGroup(span, camera.move, context, (view) => ({ ...view, height: 15, space: 1.65 }))
    : filmGroup(span, camera.move, context);
}

function planShot(camera: Camera, span: Span, context: CameraContext): CameraCut[] {
  if (camera.type === "auto") return planAuto(camera, span, context);
  if (camera.type === "static_at") {
    const { look_at: target } = camera;
    const at = typeof target === "string" ? pointOf(target, span.start, context) : target;
    const placement = { position: camera.position, target: at ?? [0, 1, 0] };
    return [cutTo(placement, camera.move, span, context)];
  }
  if (camera.type === "over_shoulder") {
    const cut = overShoulder(camera.subject, camera.other, camera.move, span, context);
    if (cut) return [cut];
  }
  if (camera.type === "pov") {
    const actor = context.actors.find(({ id }) => id === camera.subject);
    if (actor) return [pointOfView(actor, span, context)];
  }
  if (camera.type === "medium" || camera.type === "close_up") {
    return followConversation(camera, span, context);
  }
  if (camera.type === "wide" || camera.type === "establishing") {
    return planGroup(camera, span, context);
  }
  return [film(viewFor(camera, span, context), camera.move, span, context)];
}

/**
 * Films one person. If they're having a conversation, it cuts to whoever answers, so that nobody
 * important speaks out of sight. If they only listen, it stays on them to show how they react.
 */
function followConversation(
  camera: Extract<Camera, { type: "medium" | "close_up" }>,
  span: Span,
  context: CameraContext,
): CameraCut[] {
  const lines = context.speech.filter(
    ({ start, actor }) => actor && start >= span.start - 0.01 && start < span.end,
  );
  const cuts: { start: number; subject: string }[] = [
    { start: span.start, subject: camera.subject },
  ];
  if (lines.some(({ actor }) => actor === camera.subject)) {
    for (const { actor, start } of lines) {
      const last = cuts[cuts.length - 1]!;
      if (actor === last.subject) continue;
      // Each cut comes just before the line, so you see who is about to speak.
      const at = Math.max(span.start, start - 0.25);
      if (at - last.start < SHORTEST_CUT) last.subject = actor!;
      else cuts.push({ start: at, subject: actor! });
    }
  }
  return cuts.flatMap(({ start, subject }, i) => {
    const whole = { start, end: cuts[i + 1]?.start ?? span.end };
    return cutOnArrival(subject, whole, context).map((cut) =>
      film(viewFor({ ...camera, subject }, cut, context), camera.move, cut, context),
    );
  });
}

/**
 * No single direction suits both a walk and what happens after it. If the best one changes a lot
 * when someone arrives, this cuts there. A cut to nearly the same view would look like a mistake.
 */
function cutOnArrival(subject: string, span: Span, context: CameraContext): Span[] {
  const actor = context.actors.find(({ id }) => id === subject);
  const arrival = actor?.moves.findLast(({ end }) => end > span.start && end < span.end)?.end;
  if (!actor || arrival === undefined) return [span];
  // They may still turn to face something when they get there.
  const turn = actor.turns.find(({ start }) => Math.abs(start - arrival) < 0.05);
  const at = turn ? Math.max(arrival, turn.end) : arrival;
  if (at - span.start < SHORTEST_CUT || span.end - at < SHORTEST_CUT) return [span];
  const parts = [
    { start: span.start, end: at },
    { start: at, end: span.end },
  ];
  const [before, after] = parts.map((part) => flatteringAngle(actor, part, context));
  return Math.abs(before! - after!) > 30 ? parts : [span];
}

function cutTo(
  placement: Placement,
  move: Move,
  span: Span,
  context: CameraContext,
  people: string[] = [],
): CameraCut {
  const step = move === "shake" ? 1 / 30 : KEY_STEP;
  const count = move === "none" ? 1 : Math.ceil((span.end - span.start) / step);
  const keys = Array.from({ length: count + 1 }, (_, i): CameraKey => {
    const t = span.start + ((span.end - span.start) * i) / count;
    return { t, ...keepInside(applyMove(placement, move, i / count, t), context) };
  });
  return { ...span, people, keys };
}

function pointOf(id: string, t: number, { actors, props }: CameraContext): Vec3 | undefined {
  const actor = actors.find((a) => a.id === id);
  if (actor) return headAt(actor, t);
  const prop = props.find((p) => p.id === id);
  if (!prop) return undefined;
  const { x, y, z } = firstStay(prop);
  return [x, y + prop.bounds.max[1] / 2, z];
}

/** A direction that shows someone's face at an angle, but not from the side. */
function flatteringAngle(actor: ActorTrack, { start, end }: Span, context: CameraContext): number {
  const times = [0.2, 0.5, 0.8].map((u) => start + (end - start) * u);
  const facing = times.map((t) => facingAt(actor, t, context));
  const degrees =
    (Math.atan2(mean(facing.map(Math.sin)), mean(facing.map(Math.cos))) * 180) / Math.PI;
  // Comes a little way back toward the front. For someone facing forward, it picks a side.
  const side = Math.abs(degrees) > 8 ? Math.sign(degrees) : hashText(actor.id) % 2 === 0 ? 1 : -1;
  const angle = Math.abs(degrees) > 8 ? degrees - side * 18 : side * 14;
  const limit = MAX_ANGLE[context.world.environment];
  return clamp(angle, -limit, limit);
}

function viewFor(
  camera: Exclude<Camera, { type: "auto" | "static_at" }>,
  span: Span,
  context: CameraContext,
): View {
  const { actors, props } = context;
  if (camera.type === "two_shot") {
    const people = actors.filter(({ id }) => id === camera.a || id === camera.b);
    return { people, framing: "medium", angle: 0, height: 4, space: 1.06, track: true };
  }

  const subject = camera.subject;
  const actor = actors.find(({ id }) => id === subject);
  const prop = props.find(({ id }) => id === subject);
  const group = groupView(span, context);
  if (prop && camera.type !== "wide" && camera.type !== "establishing") {
    if (prop.turning !== undefined) {
      const riders = { people: [], framing: "close", angle: 24 } as const;
      return { ...riders, vehicle: prop, height: 9, space: 1.12, track: true };
    }
    const { x, y, z } = firstStay(prop);
    const { min, max } = prop.bounds;
    const points = [min[0], max[0]].flatMap((dx): Vec3[] => [
      [x + dx, y, z + max[2]],
      [x + dx, y + max[1], z + min[2]],
    ]);
    return { people: [], points, framing: "close", angle: 12, height: 14, space: 1.5 };
  }
  const people = actor ? [actor] : actors;
  const angle = actor ? flatteringAngle(actor, span, context) : 0;
  const single = (framing: Framing, height: number, extra: Partial<View> = {}): View => ({
    people,
    framing,
    angle,
    height,
    track: true,
    showFace: true,
    ...extra,
  });

  switch (camera.type) {
    case "wide":
      return group;
    case "establishing":
      return { ...group, height: 15, space: 1.65 };
    case "top_down":
      return { ...single("full", 68), angle: 0, space: 1.25 };
    case "medium":
    case "over_shoulder": // these two only get here if a person is missing
    case "pov":
      return single("medium", 2);
    case "close_up":
      return single("close", 1);
    case "extreme_close_up":
      return single("extreme", 0);
    case "low_angle":
      return single("medium", -9);
    case "high_angle":
      return single("medium", 26, { space: 1.1 });
    case "orbit":
      return single("medium", 5, { space: 1.1 });
    case "tracking":
      return single("full", 4, { space: 1.1 });
    case "follow": {
      const yaw = actor ? (yawAt(actor, (span.start + span.end) / 2) * 180) / Math.PI : 0;
      const turn = { behind: 180, side: 90, front: 0 }[camera.side ?? "behind"];
      return single("full", 12, { angle: yaw + turn, space: 1.15, showFace: false });
    }
  }
}

function overShoulder(
  subjectId: string,
  otherId: string,
  move: Move,
  span: Span,
  context: CameraContext,
): CameraCut | undefined {
  const subject = context.actors.find(({ id }) => id === subjectId);
  const other = context.actors.find(({ id }) => id === otherId);
  if (!subject || !other || subject === other) return undefined;
  const t = (span.start + span.end) / 2;
  const [sx, sy, sz] = headAt(subject, t);
  const [ox, oy, oz] = headAt(other, t);
  const gap = Math.max(0.3, Math.hypot(sx - ox, sz - oz));
  const [dx, dz] = [(sx - ox) / gap, (sz - oz) / gap];
  // Uses the shoulder that's nearer the audience, which keeps the set in the background.
  const side = dx >= 0 ? -1 : 1;
  const position: Vec3 = [
    ox - dx * 1.15 + dz * 0.5 * side,
    Math.max(oy, sy) + 0.16,
    oz - dz * 1.15 - dx * 0.5 * side,
  ];
  // If that would show the back of the set, a normal medium shot looks better.
  const angle = (Math.atan2(position[0] - sx, position[2] - sz) * 180) / Math.PI;
  if (Math.abs(angle) > MAX_ANGLE[context.world.environment] + 12) return undefined;
  const wanted: Placement = { position, target: [sx, sy, sz] };
  if (squeezed(wanted, keepInside(wanted, context)) > 0.01) return undefined;
  if (blockage(wanted, [], t, context) > 0) return undefined;
  return cutTo({ position, target: [sx, sy - 0.1, sz] }, move, span, context, [subject.id]);
}

function pointOfView(actor: ActorTrack, span: Span, context: CameraContext): CameraCut {
  const count = Math.max(2, Math.ceil((span.end - span.start) / KEY_STEP));
  const keys = Array.from({ length: count + 1 }, (_, i): CameraKey => {
    const t = span.start + ((span.end - span.start) * i) / count;
    const [x, y, z] = headAt(actor, t);
    const yaw = facingAt(actor, t, context);
    const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
    return {
      t,
      position: [x + dx * 0.24, y + 0.03, z + dz * 0.24],
      target: [x + dx * 3, y - 0.25, z + dz * 3],
    };
  });
  return { ...span, people: [], keys };
}

// --- Showing whoever matters ----------------------------------------------------------------------

/** How often to check who can be seen, in seconds. */
const CHECK_STEP = 0.1;
/** Walks shorter than this are only a step or two, in seconds. */
const SHORT_WALK = 0.5;
/** How long to watch someone arrive while someone else is talking, in seconds. */
const ENTRANCE = 1.8;
/** In shots of several people, each one should be at least this much of the picture's height. */
const SMALLEST = 0.22;

/**
 * Anyone who is less of the picture's height than this can't be seen properly. Tall videos are
 * mostly watched on phones, so people have to be bigger.
 */
const TOO_SMALL = { wide: 0.15, tall: 0.2 };

/** Someone who has to be seen, with who else to show. */
interface Need extends Span {
  people: readonly ActorTrack[];
  walking: boolean;
}

/** Several people together, from far enough away to see all of them. */
const together = (people: readonly ActorTrack[]): View => ({
  ...{ people, framing: "full", angle: 0, height: 4, space: 1.04, track: true },
});

/** Whether people can be in one picture, without being too small to see well. */
function fitsTogether(
  people: readonly ActorTrack[],
  { start, end }: Span,
  { resolution: [width, height], world }: CameraContext,
): boolean {
  const tan = Math.tan(rad(CAMERA_FOV / 2));
  const tallest = 1.9 * Math.max(...people.map(({ body }) => body.scale));
  const farthest = Math.min(tallest / (2 * tan * SMALLEST), MAX_DISTANCE[world.environment]);
  const room = 2 * farthest * tan * (width / height) * 0.94 - 2 * BODY.full.side;
  for (let t = start; t <= end; t += 0.3) {
    const spots = people.map((actor) => positionAt(actor, t));
    const xs = spots.map(({ x }) => x);
    if (Math.max(...xs) - Math.min(...xs) > room) return false;
  }
  return true;
}

/** People closer together than this always overlap, such as in a hug, in meters. */
const CLOSE_TOGETHER = 0.6;

/** Whether someone's face can be seen in a cut at a moment. */
function isShown(actor: ActorTrack, cut: CameraCut, t: number, context: CameraContext): boolean {
  const { keys } = cut;
  const next = keys.findIndex((key) => key.t >= t);
  const b = keys[next < 0 ? keys.length - 1 : next]!;
  const a = keys[Math.max(0, (next < 0 ? keys.length : next) - 1)]!;
  const u = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
  const mixed = (key: "position" | "target") =>
    a[key].map((v, i) => lerp(v, b[key][i]!, u)) as Vec3;
  const position = mixed("position");
  const target = mixed("target");

  const minus = (p: Vec3, q: Vec3) => p.map((v, i) => v - q[i]!) as Vec3;
  const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const toward = minus(target, position);
  const length = Math.hypot(...toward);
  const ahead = toward.map((v) => v / length) as Vec3;
  const flat = Math.hypot(ahead[0], ahead[2]) || 1;
  const right: Vec3 = [-ahead[2] / flat, 0, ahead[0] / flat];
  const up: Vec3 = [-ahead[1] * right[2], flat, ahead[1] * right[0]];
  const head = headAt(actor, t);
  const face = minus(head, position);
  const depth = dot(face, ahead);
  if (depth < 0.2) return false;
  const near = head.map((v, i) => v + (position[i]! - v) * 0.06) as Vec3;
  const hidden = context.actors.some((other) => {
    if (other === actor) return false;
    const place = headAt(other, t);
    const apart = Math.hypot(place[0] - head[0], place[2] - head[2]);
    return apart > CLOSE_TOGETHER && isBetween(other, place, position, near);
  });
  if (hidden) return false;
  const tan = Math.tan(rad(CAMERA_FOV / 2));
  const [width, height] = context.resolution;
  // Someone can be in the picture, but too small to notice.
  const least = height > width ? TOO_SMALL.tall : TOO_SMALL.wide;
  if (1.7 / (2 * depth * tan) < least) return false;
  // Leaves a little room at the edges, so that nobody is cut in half.
  return (
    Math.abs(dot(face, right) / depth) < tan * (width / height) * 0.9 &&
    Math.abs(dot(face, up) / depth) < tan * 0.94
  );
}

/** Lists everyone who should be seen as they speak or walk, in order of importance. */
function findNeeds(span: Span, context: CameraContext): Need[] {
  const { actors, speech } = context;
  const inside = ({ start, end }: Span): Span => ({
    start: Math.max(span.start, start),
    end: Math.min(span.end, end),
  });
  const riding = (actor: ActorTrack, t: number) =>
    actor.rides.some((ride) => t >= ride.start && t < ride.end);
  // While a vehicle is moving, the camera follows all of it.
  const isDriven = (actor: ActorTrack, line: Span) =>
    actor.rides.some(({ drives }) => drives.some((drive) => isDuring(drive, line)));
  const lines = speech.flatMap((line) => {
    const actor = actors.find(({ id }) => id === line.actor);
    if (!actor || !isDuring(line, span) || isDriven(actor, line)) return [];
    return [{ ...inside({ start: line.start - 0.25, end: line.end }), actor }];
  });
  const walks = actors.flatMap((actor) =>
    actor.moves
      .filter((move) => move.end - move.start > SHORT_WALK && isDuring(move, span))
      .filter((move) => !riding(actor, move.start))
      // Keeps watching for a moment after they arrive.
      .map((move) => ({ ...inside({ start: move.start - 0.1, end: move.end + 0.4 }), actor })),
  );

  const needs: Need[] = [];
  const entrances: Need[] = [];
  for (const { actor: speaker, ...line } of lines) {
    const passing = walks.find((walk) => walk.actor !== speaker && isDuring(walk, line));
    if (!passing) {
      needs.push({ ...line, people: [speaker], walking: false });
      continue;
    }
    const both = {
      start: Math.max(line.start, passing.start),
      end: Math.min(line.end, passing.end),
    };
    if (fitsTogether([speaker, passing.actor], both, context)) {
      entrances.push({ ...both, people: [speaker, passing.actor], walking: true });
    } else {
      // They're too far apart, so this shows the start of the walk, and then whoever is talking.
      const end = Math.min(both.end, passing.start + ENTRANCE);
      if (end > both.start) {
        entrances.push({ start: both.start, end, people: [passing.actor], walking: true });
      }
    }
    needs.push({ ...line, people: [speaker], walking: false });
  }
  walks.forEach((walk, i) => {
    for (const other of walks.slice(i + 1)) {
      if (other.actor === walk.actor || !isDuring(walk, other)) continue;
      const start = Math.max(walk.start, other.start);
      const end = Math.min(walk.end, other.end);
      const people = [walk.actor, other.actor];
      if (fitsTogether(people, { start, end }, context)) {
        needs.push({ start, end, people, walking: true });
      } else if (end - start >= SHORTEST_CUT * 1.2) {
        // They're too far apart, so this shows one of them, and then the other.
        const middle = (start + end) / 2;
        needs.push({ start, end: middle, people: [walk.actor], walking: true });
        needs.push({ start: middle, end, people: [other.actor], walking: true });
      }
    }
  });
  for (const { actor, ...walk } of walks) needs.push({ ...walk, people: [actor], walking: true });
  return [...entrances, ...needs];
}

/**
 * Cuts to anyone who speaks or walks outside the picture. Otherwise, you'd only hear a voice or
 * footsteps, which happens most in tall videos, because they're narrow.
 */
function showEveryone(
  camera: Camera,
  cuts: CameraCut[],
  span: Span,
  context: CameraContext,
): CameraCut[] {
  const needs = findNeeds(span, context);
  if (needs.length === 0) return cuts;
  const count = Math.max(1, Math.round((span.end - span.start) / CHECK_STEP));
  const step = (span.end - span.start) / count;
  const timeOf = (i: number) => span.start + i * step;

  // The whole of a line or walk is shown in the same way, so one bad moment is enough to change it.
  const covered = new Array<Need | undefined>(count).fill(undefined);
  for (const need of needs) {
    const steps = covered
      .map((_, i) => i)
      .filter((i) => timeOf(i + 0.5) >= need.start && timeOf(i + 0.5) < need.end);
    const missed = steps.filter((i) => {
      if (covered[i]) return false;
      const t = timeOf(i + 0.5);
      const cut = cuts.find(({ end }) => t < end) ?? cuts[cuts.length - 1]!;
      // A close shot of one person isn't about anyone else who happens to be in it.
      const about =
        cut.people.length === 0 || need.people.some(({ id }) => cut.people.includes(id));
      return !about || need.people.some((actor) => !isShown(actor, cut, t, context));
    });
    if (missed.length * step < 0.25) continue;
    for (const i of steps) covered[i] ??= need;
  }
  if (covered.every((need) => need === undefined)) return cuts;

  // Joins steps that show the same people.
  const sameView = (a: Need | undefined, b: Need | undefined) =>
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      a.walking === b.walking &&
      a.people.length === b.people.length &&
      a.people.every((actor) => b.people.includes(actor)));
  let parts: (Span & { need: Need | undefined })[] = [];
  covered.forEach((need, i) => {
    const last = parts[parts.length - 1];
    if (last && sameView(last.need, need)) last.end = timeOf(i + 1);
    else parts.push({ start: timeOf(i), end: timeOf(i + 1), need });
  });
  // Very short pieces would flash past. They join whichever neighbor shows someone who matters.
  for (;;) {
    const index = parts.findIndex(({ start, end }) => end - start < SHORTEST_CUT * 0.6);
    if (index < 0 || parts.length === 1) break;
    const short = parts[index]!;
    const before = parts[index - 1];
    const after = parts[index + 1];
    const into = before?.need || !after ? before! : after;
    into.start = Math.min(into.start, short.start);
    into.end = Math.max(into.end, short.end);
    if (short.need && !into.need) into.need = short.need;
    parts = parts.filter((part) => part !== short);
  }
  parts[0]!.start = span.start;
  parts[parts.length - 1]!.end = span.end;

  return parts.flatMap(({ need, ...part }): CameraCut[] => {
    if (!need) {
      // The same cameras as before, but only for this part.
      const group = ["auto", "wide", "establishing"].includes(camera.type);
      return cuts
        .filter((cut) => isDuring(cut, part))
        .flatMap((cut) => {
          const start = Math.max(cut.start, part.start);
          const end = Math.min(cut.end, part.end);
          const whole = start - cut.start < 0.05 && cut.end - end < 0.05;
          // A group shot was far enough away to show everywhere that people walked, so now that
          // some of that is shown in other ways, it can be closer.
          if (group && !whole && cut.people.length > 1)
            return planGroup(camera, { start, end }, context);
          return [{ ...cut, start, end }];
        });
    }
    if (need.people.length > 1) return [film(together(need.people), "none", part, context)];
    const [actor] = need.people;
    const pieces = need.walking ? cutOnArrival(actor!.id, part, context) : [part];
    return pieces.map((piece) =>
      film(
        {
          people: [actor!],
          framing: need.walking ? "full" : "medium",
          angle: flatteringAngle(actor!, piece, context),
          height: need.walking ? 4 : 2,
          space: need.walking ? 1.1 : 1,
          track: true,
          showFace: true,
        },
        "none",
        piece,
        context,
      ),
    );
  });
}

// --- Automatic editing ----------------------------------------------------------------------------

interface Beat extends Span {
  view: "group" | "medium" | "close" | "pair";
  actor?: ActorTrack;
  /** For a pair, the person they're talking to. */
  listener?: ActorTrack;
}

/**
 * Edits a shot like a film editor would. It shows the group, then whoever is talking. Long lines
 * also show the speaker with someone who is listening. Whenever people move around, it goes back to the group.
 */
function planAuto(
  camera: Extract<Camera, { type: "auto" }>,
  span: Span,
  context: CameraContext,
): CameraCut[] {
  const { actors } = context;
  const beats: Beat[] = [];
  const push = (beat: Beat) => {
    if (beat.end - beat.start > 0.05) beats.push(beat);
  };
  const lines = context.speech.filter(
    (line) => line.start >= span.start - 0.01 && line.start < span.end && line.actor,
  );
  const busy = actors.flatMap((actor) =>
    [...actor.moves, ...actor.clips.filter(({ clip }) => /^(sit|stand)_/.test(clip))].filter(
      ({ start, end }) => start < span.end && end > span.start && end - start > 0.5,
    ),
  );
  // Big moments need to be seen, even if they're short.
  const exciting = actionTimes(context);
  const isBusy = (a: number, b: number) =>
    exciting.some(({ start, end }) => Math.min(b, end) - Math.max(a, start) > 0.4) ||
    busy.some(({ start, end }) => Math.min(b, end) - Math.max(a, start) > (b - a) * 0.4);

  let at = span.start;
  const first = lines[0];
  // A video starts with everyone, so that it's clear where they all are.
  if (span.start === 0 && actors.length > 1 && first && first.start < 1 && first.end > 3) {
    push({ start: 0, end: 1.8, view: "group" });
    at = 1.8;
  }
  lines.forEach((line, i) => {
    const speaker = actors.find(({ id }) => id === line.actor)!;
    const next = lines[i + 1];
    // Each cut comes just before the line, so you see who is about to speak.
    const start = Math.max(at, line.start - 0.25);
    const end = next ? Math.max(line.end, next.start - 0.25) : line.end + 0.35;
    if (start - at >= SHORTEST_CUT) push({ start: at, end: start, view: "group" });
    const from = start - at >= SHORTEST_CUT ? start : at;
    const to = Math.min(span.end, end);

    if (isBusy(from, to)) {
      push({ start: from, end: to, view: "group" });
    } else if (to - from > LONG_LINE && actors.length > 1) {
      // Shows the speaker, then both of them, and ends on the speaker. They never leave the picture.
      const listener = pickListener(speaker, actors, line.start, context);
      const a = from + (to - from) * 0.46;
      const b = Math.min(a + 1.8, to - SHORTEST_CUT);
      const together = fitsTogether([speaker, listener], { start: a, end: b }, context);
      push({ start: from, end: together ? a : b, view: "medium", actor: speaker });
      if (together) push({ start: a, end: b, view: "pair", actor: speaker, listener });
      push({ start: b, end: to, view: "close", actor: speaker });
    } else {
      const view = beats.some((beat) => beat.actor === speaker) ? "close" : "medium";
      push({ start: from, end: to, view, actor: speaker });
    }
    at = to;
  });
  if (span.end - at >= SHORTEST_CUT || beats.length === 0) {
    push({ start: at, end: span.end, view: "group" });
  } else {
    beats[beats.length - 1]!.end = span.end;
  }

  return mergeBeats(beats).flatMap((beat) => {
    const cut = { start: beat.start, end: beat.end };
    if (!beat.actor) {
      // A script can choose how the group shots move. Otherwise, they drift in slowly.
      const move = camera.move === "none" ? "slow_push_in" : camera.move;
      return filmGroup(cut, isBusy(cut.start, cut.end) ? "none" : move, context);
    }
    if (beat.listener) {
      return film(together([beat.actor, beat.listener]), "none", cut, context);
    }
    const framing = beat.view === "medium" ? "medium" : "close";
    const angle = flatteringAngle(beat.actor, cut, context);
    const view: View = {
      people: [beat.actor],
      framing,
      angle,
      height: 2,
      track: true,
      showFace: true,
    };
    return film(view, "slow_push_in", cut, context);
  });
}

/** Whoever is looking at the speaker, or otherwise the nearest person. */
function pickListener(
  speaker: ActorTrack,
  actors: readonly ActorTrack[],
  t: number,
  context: CameraContext,
): ActorTrack {
  const here = positionAt(speaker, t);
  const score = (other: ActorTrack) => {
    const there = positionAt(other, t);
    const toward = Math.atan2(here.x - there.x, here.z - there.z);
    const away = Math.abs(turnBetween(facingAt(other, t, context), toward));
    return away + Math.hypot(here.x - there.x, here.z - there.z) * 0.2;
  };
  return actors
    .filter((actor) => actor !== speaker)
    .reduce((a, b) => (score(b) < score(a) ? b : a));
}

/** Joins cuts that are too short to follow to the one before, and any that look the same. */
function mergeBeats(beats: readonly Beat[]): Beat[] {
  const merged: Beat[] = [];
  for (const beat of beats) {
    const last = merged[merged.length - 1];
    const same = last && last.view === beat.view && last.actor === beat.actor;
    const tooShort = ({ start, end }: Beat) => end - start < SHORTEST_CUT * 0.6;
    if (last && (same || tooShort(beat))) last.end = beat.end;
    // Only the first one can still be too short here. It becomes part of the next.
    else if (last && tooShort(last)) merged[merged.length - 1] = { ...beat, start: last.start };
    else merged.push({ ...beat });
  }
  return merged;
}
