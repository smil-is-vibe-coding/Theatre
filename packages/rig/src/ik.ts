import {
  add,
  cross,
  deg,
  dot,
  fromAxes,
  inverse,
  mul,
  normalize,
  rotX,
  rotY,
  rotZ,
  scale,
  type Quat,
  type Vec3,
} from "./math";
import { FOREARM, SHIN, THIGH, UPPER_ARM } from "./skeleton";

export type Side = "Left" | "Right";

/** Which way is outward: +1 for the left side of the body and -1 for the right. */
export const outward = (side: Side): 1 | -1 => (side === "Left" ? 1 : -1);

/** The farthest that a wrist can be from its shoulder. */
export const ARM_REACH = UPPER_ARM + FOREARM - 1e-3;

/** Rotations that put a wrist at `target`, with the elbow kept low. */
export function reachWith(side: Side, target: Vec3): { arm: Quat; foreArm: Quat } {
  const s = outward(side);
  const length = Math.max(1e-4, Math.hypot(...target));
  const dir = scale(target, 1 / length);
  const d = Math.min(ARM_REACH, Math.max(0.08, length));
  // The elbow drops straight down, as far as it can while staying square to the reach. When
  // the hand itself is straight down, that has no direction, so the elbow goes backward.
  let drop = add([0, -1, 0], scale(dir, dir[1]));
  if (Math.hypot(...drop) < 0.15) drop = add(drop, add([0, 0, -0.5], scale(dir, 0.5 * dir[2])));
  drop = normalize(add(drop, scale(dir, -dot(drop, dir))));

  const along = (UPPER_ARM ** 2 + d ** 2 - FOREARM ** 2) / (2 * d);
  const out = Math.sqrt(Math.max(1e-8, UPPER_ARM ** 2 - along ** 2));
  const elbow = add(scale(dir, along), scale(drop, out));

  const x = scale(normalize(elbow), s);
  const fore = normalize(add(scale(dir, d), scale(elbow, -1)));
  const cos = dot(fore, x);
  const z = normalize(add(fore, scale(x, -cos)));
  return {
    arm: fromAxes(x, cross(z, x), z),
    foreArm: rotY(-s * Math.acos(Math.min(1, Math.max(-1, cos * s)))),
  };
}

/**
 * An arm at given angles, in radians, from hanging at the side. `forward` swings it forward,
 * `out` lifts it away from the body, `bend` folds the elbow and `twist` turns the upper arm.
 */
export function armAt(
  side: Side,
  { forward, out, bend, twist = 0 }: { forward: number; out: number; bend: number; twist?: number },
): { arm: Quat; foreArm: Quat } {
  const s = outward(side);
  return {
    arm: mul(rotX(-forward), rotZ(-s * (Math.PI / 2 - out)), rotX(-twist)),
    foreArm: rotY(-s * bend),
  };
}

/**
 * Rotations that put an ankle at `target`, with the knee pointing forward. The target is
 * relative to the hip joint. `foot` is how the foot should be turned, relative to the hips.
 */
export function stepWith(target: Vec3, foot: Quat): { upLeg: Quat; leg: Quat; foot: Quat } {
  const [x, y, z] = target;
  const lean = Math.atan2(x, -y);
  const down = Math.hypot(x, y);
  const reach = Math.max(0.1, Math.min(Math.hypot(down, z), THIGH + SHIN - 1e-4));
  const cosHip = (THIGH ** 2 + reach ** 2 - SHIN ** 2) / (2 * THIGH * reach);
  const cosKnee = (THIGH ** 2 + SHIN ** 2 - reach ** 2) / (2 * THIGH * SHIN);
  const thigh = -(Math.atan2(z, down) + Math.acos(cosHip));
  const upLeg = mul(rotZ(lean), rotX(thigh));
  const leg = rotX(Math.PI - Math.acos(cosKnee));
  return { upLeg, leg, foot: mul(inverse(mul(upLeg, leg)), foot) };
}

/** A leg at given angles, in degrees, from standing straight. The foot stays level. */
export function legAt(
  side: Side,
  { forward = 0, out = 0, bend = 0 }: { forward?: number; out?: number; bend?: number },
): { upLeg: Quat; leg: Quat; foot: Quat } {
  const upLeg = mul(rotZ(outward(side) * deg(out)), rotX(-deg(forward)));
  const leg = rotX(deg(bend));
  return { upLeg, leg, foot: inverse(mul(upLeg, leg)) };
}
