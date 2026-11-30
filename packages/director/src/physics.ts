import type { Bounds, Part, Vec3 } from "@theatre/assets";
import {
  Body,
  Box,
  ContactMaterial,
  Material,
  Plane,
  Quaternion,
  Sphere,
  Vec3 as Vector,
  World,
} from "cannon-es";

/*
 * Works out how loose objects move when something hits them. This happens while a script is
 * compiled, and the result is saved in the timeline as plain numbers. Frames can then still be
 * drawn in any order, and cameras, sounds and people all know where things will go.
 *
 * It runs in the AI server's slow JavaScript engine too, so it does as little as it can: results
 * are reused, things that haven't been touched stay asleep, and it ends once everything settles.
 */

/** A rotation, as x, y, z and w. */
export type Rotation = [number, number, number, number];

/** Something that can be moved. Its position is the middle of its base, as in scripts. */
export interface Loose {
  id: string;
  bounds: Bounds;
  /** Rolls like a ball. Everything else acts like a box. */
  round: boolean;
  position: Vec3;
  rotation: Rotation;
}

/** A box that never moves, such as a wall, a table or a person. */
export interface Solid {
  /** Hits on something with an id are reported. */
  id?: string;
  /** The middle of its base. */
  position: Vec3;
  yaw: number;
  bounds: Bounds;
}

/** Sets something moving. */
export interface Launch {
  id: string;
  /** Meters per second. */
  velocity: Vec3;
  /** Radians per second, around each axis. */
  spin?: Vec3;
}

export interface Impact {
  /** Seconds from the launch. */
  time: number;
  /** The loose object. */
  id: string;
  /** What it hit, unless that was the ground or had no id. */
  hit?: string;
  /** How fast they came together, in meters per second. */
  speed: number;
}

export interface Simulation {
  /** For each thing that moved, 7 numbers every `MOTION_STEP` seconds: its position and rotation. */
  motions: { id: string; motion: number[] }[];
  impacts: Impact[];
}

export const GRAVITY = 9.81;
/** How often a motion has a sample, in seconds. */
export const MOTION_STEP = 1 / 60;
/** Everything has stopped by now. Friction grows near the end, so that it happens smoothly. */
const LONGEST = 4.5;
const SLOW_DOWN = 2.6;
/** Above this speed, in meters per second, steps are shorter. Balls could go through thin walls. */
const FAST = 5;
/** Slower than this, a hit can't be heard or felt. */
const SOFTEST = 0.5;
/** Things closer than this may be leaning on each other, so they wake up together. */
const TOUCHING = 0.06;

const middleOf = ({ min, max }: Bounds): Vec3 => [
  (min[0] + max[0]) / 2,
  (min[1] + max[1]) / 2,
  (min[2] + max[2]) / 2,
];
const halfOf = ({ min, max }: Bounds): Vec3 => [
  Math.max(0.015, (max[0] - min[0]) / 2),
  Math.max(0.015, (max[1] - min[1]) / 2),
  Math.max(0.015, (max[2] - min[2]) / 2),
];

/** Whether something is shaped like a ball. */
export function isRound(parts: readonly Part[], { min, max }: Bounds): boolean {
  const [w, h, d] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const even = Math.max(w, h, d) < Math.min(w, h, d) * 1.15;
  return even && parts.length > 0 && parts.every(({ shape }) => shape === "sphere");
}

export function fromYaw(yaw: number): Rotation {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
}

/** Which way something faces, ignoring how it's tipped. */
export function yawOf([x, y, z, w]: Rotation): number {
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
}

/** Turns a point by a rotation. */
export function turned([x, y, z]: Vec3, [qx, qy, qz, qw]: Rotation): Vec3 {
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return [
    x + qw * tx + qy * tz - qz * ty,
    y + qw * ty + qz * tx - qx * tz,
    z + qw * tz + qx * ty - qy * tx,
  ];
}

/** The velocity that takes something from one point to another in a certain time. */
export function aim(from: Vec3, to: Vec3, seconds: number): Vec3 {
  return [
    (to[0] - from[0]) / seconds,
    (to[1] - from[1]) / seconds + (GRAVITY * seconds) / 2,
    (to[2] - from[2]) / seconds,
  ];
}

const results = new Map<string, Simulation>();
const MOST_RESULTS = 60;

/** Moves everything until it settles. The same inputs always give exactly the same result. */
export function simulate(
  loose: readonly Loose[],
  solids: readonly Solid[],
  launches: readonly Launch[],
): Simulation {
  // Scripts are compiled several times, and while someone types, so most runs are repeats.
  const key = JSON.stringify([loose, solids, launches]);
  let result = results.get(key);
  if (!result) {
    result = run(loose, solids, launches);
    if (results.size >= MOST_RESULTS) results.delete(results.keys().next().value!);
    results.set(key, result);
  }
  return result;
}

function run(
  loose: readonly Loose[],
  solids: readonly Solid[],
  launches: readonly Launch[],
): Simulation {
  const world = new World({ gravity: new Vector(0, -GRAVITY, 0), allowSleep: true });
  const [hard, bouncy] = [new Material("hard"), new Material("bouncy")];
  const contact = (a: Material, b: Material, friction: number, restitution: number) =>
    world.addContactMaterial(new ContactMaterial(a, b, { friction, restitution }));
  contact(hard, hard, 0.45, 0.12);
  contact(hard, bouncy, 0.4, 0.62);
  contact(bouncy, bouncy, 0.3, 0.7);

  const ground = new Body({ mass: 0, material: hard, shape: new Plane() });
  ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(ground);

  const names = new Map<Body, string>();
  for (const { id, position, yaw, bounds } of solids) {
    const body = new Body({ mass: 0, material: hard });
    body.addShape(new Box(new Vector(...halfOf(bounds))), new Vector(...middleOf(bounds)));
    body.position.set(...position);
    body.quaternion.set(...fromYaw(yaw));
    // Its edges were worked out before it was moved.
    body.updateAABB();
    world.addBody(body);
    if (id !== undefined) names.set(body, id);
  }

  const launched = new Set(launches.map(({ id }) => id));
  let time = 0;
  const impacts: Impact[] = [];
  const items = loose.map((item) => {
    const { id, bounds, round, position, rotation } = item;
    const half = halfOf(bounds);
    const middle = middleOf(bounds);
    const size = 8 * half[0] * half[1] * half[2];
    const body = new Body({
      // Much lighter than in real life, so that they fly when they're hit. Nothing is very much
      // heavier than anything else, because that would make stacks shake.
      // Anything that's thrown or kicked hits harder than its size suggests.
      mass: round ? (launched.has(id) ? 2.2 : 0.5) : Math.min(1.1, Math.max(0.25, size * 7)),
      material: round ? bouncy : hard,
      shape: round ? new Sphere(Math.max(...half)) : new Box(new Vector(...half)),
      linearDamping: round ? 0.22 : 0.04,
      angularDamping: round ? 0.3 : 0.1,
      sleepSpeedLimit: 0.16,
      sleepTimeLimit: 0.25,
    });
    const offset = turned(middle, rotation);
    body.position.set(position[0] + offset[0], position[1] + offset[1], position[2] + offset[2]);
    body.quaternion.set(...rotation);
    body.updateAABB();
    names.set(body, id);
    world.addBody(body);
    body.sleep();

    let lastImpact = -1;
    body.addEventListener(
      "collide",
      (event: { body: Body; contact: { getImpactVelocityAlongNormal(): number } }) => {
        const speed = Math.abs(event.contact.getImpactVelocityAlongNormal());
        if (speed < SOFTEST || time - lastImpact < 0.08) return;
        lastImpact = time;
        impacts.push({ time, id, hit: names.get(event.body), speed });
      },
    );
    return { id, body, middle, bounds, samples: [] as number[], moved: false };
  });

  const still: Vec3 = [0, 0, 0];
  for (const { id, velocity, spin = still } of launches) {
    const body = items.find((item) => item.id === id)?.body;
    if (!body) continue;
    body.wakeUp();
    body.velocity.set(...velocity);
    body.angularVelocity.set(...spin);
  }

  const asleep = (body: Body) => body.sleepState === Body.SLEEPING;
  /** Whatever leans on something that moves has to wake up, or it would float in the air. */
  const wakeNeighbors = () => {
    const waiting = items.filter(({ body }) => !asleep(body) && body.velocity.length() > 0.2);
    for (let item = waiting.pop(); item; item = waiting.pop()) {
      item.body.updateAABB();
      const a = item.body.aabb;
      for (const other of items) {
        if (!asleep(other.body)) continue;
        const b = other.body.aabb;
        const apart = (axis: "x" | "y" | "z") =>
          a.lowerBound[axis] > b.upperBound[axis] + TOUCHING ||
          b.lowerBound[axis] > a.upperBound[axis] + TOUCHING;
        if (apart("x") || apart("y") || apart("z")) continue;
        other.body.wakeUp();
        waiting.push(other);
      }
    }
  };

  const origin = new Vector();
  const sample = () => {
    for (const { body, middle, samples } of items) {
      const { x, y, z, w } = body.quaternion;
      new Quaternion(x, y, z, w).vmult(new Vector(...middle), origin);
      const position = body.position.vsub(origin);
      samples.push(position.x, position.y, position.z, x, y, z, w);
    }
  };

  sample();
  const steps = Math.round(LONGEST / MOTION_STEP);
  for (let step = 1; step <= steps; step++) {
    wakeNeighbors();
    const fastest = Math.max(0, ...items.map(({ body }) => body.velocity.length()));
    const parts = fastest > FAST ? 3 : fastest > 1.5 ? 2 : 1;
    for (let i = 0; i < parts; i++) {
      time = (step - 1 + (i + 1) / parts) * MOTION_STEP;
      world.step(MOTION_STEP / parts);
    }
    const late = Math.max(0, time - SLOW_DOWN) / (LONGEST - SLOW_DOWN);
    for (const item of items) {
      if (asleep(item.body)) continue;
      item.moved = true;
      // Only once it's on the ground, or it would seem to float down.
      if (late > 0 && Math.abs(item.body.velocity.y) < 0.5) {
        const keep = 1 - 0.14 * late;
        item.body.velocity.scale(keep, item.body.velocity);
        item.body.angularVelocity.scale(keep, item.body.angularVelocity);
      }
    }
    sample();
    if (items.every(({ body }) => asleep(body))) break;
  }

  return {
    impacts,
    motions: items
      .filter(({ moved }) => moved)
      .map(({ id, samples }) => ({ id, motion: trimEnd(samples.map(round)) })),
  };
}

/** Keeps timelines small, and hides tiny differences between JavaScript engines. */
const round = (value: number) => Math.round(value * 1e4) / 1e4 || 0;

/** Removes the samples after something has stopped. */
function trimEnd(samples: number[]): number[] {
  let end = samples.length;
  while (end > 14) {
    const same = Array.from(
      { length: 7 },
      (_, i) => samples[end - 7 + i] === samples[end - 14 + i],
    );
    if (same.includes(false)) break;
    end -= 7;
  }
  return samples.slice(0, end);
}
