import type { Bounds, Part, Vec3 } from "@theatre/assets";
import {
  add,
  aimHand,
  gripOffset,
  HAND_SHAPES,
  mul,
  rotate,
  rotX,
  rotY,
  scale,
  slerp,
  wrapAround,
  type HandAim,
  type HandHold,
  type HandShape,
  type Quat,
  type Side,
} from "@theatre/rig";
import { lerp } from "./easing";

/*
 * Works out how hands hold things. Handles go in a fist, whichever way they point. Small things
 * without a handle rest on an open palm, and large things go between two hands.
 */

/** How an object is held. */
export type PropGrip =
  | {
      type: "handle";
      at: Vec3;
      /** Which way it points. */
      axis: "x" | "y" | "z";
      radius: number;
    }
  | { type: "palm" };

type Hands = "left" | "right" | "both" | "lap";
type Held = {
  grip: PropGrip;
  bounds: Bounds;
  /** Whether its front faces whoever is holding it. */
  facesHolder: boolean;
};

const THICKEST = 0.05;
/** How far tools point up, from straight ahead. */
const TOOL_ANGLE = (58 * Math.PI) / 180;

/** How far hands point down as they take something without a handle, from straight ahead. */
const REACH_ANGLE = (45 * Math.PI) / 180;

/** The same for an upright handle, which has to stay in their fist. */
const WRIST_ANGLE = (30 * Math.PI) / 180;

/** Finds the part that's at an object's grip. Its size says how to hold it. */
export function gripOf(parts: readonly Part[], at: Vec3 | undefined, isKite: boolean): PropGrip {
  if (!at) return { type: "palm" };
  // Only the string of a kite is in their hand.
  if (isKite) return { type: "handle", at, axis: "y", radius: 0.006 };
  const distance = ({ at: middle, size }: Part) =>
    Math.hypot(...at.map((v, i) => Math.max(0, Math.abs(v - middle[i]!) - size[i]! / 2)));
  const volume = ({ size: [w, h, d] }: Part) => w * h * d;
  // If several parts are there, it's the smallest, such as a handle instead of what it's joined to.
  const part = [...parts].sort((a, b) => distance(a) - distance(b) || volume(a) - volume(b))[0];
  if (!part) return { type: "palm" };
  const longest = part.size.indexOf(Math.max(...part.size));
  const others = part.size.filter((_, i) => i !== longest);
  const radius = Math.min(THICKEST, Math.max(...others) / 2);
  return { type: "handle", at, axis: (["x", "y", "z"] as const)[longest]!, radius };
}

/** How far apart to put two hands that are holding something. */
export function gripWidth({ min, max }: Bounds): number {
  return Math.min(0.4, Math.max(0.12, max[0] - min[0]));
}

const heading = ([x, , z]: Vec3) => Math.atan2(x, z);

/**
 * How a hand holds something. `settled` goes from 0, when they take it, to 1, once they're
 * carrying it. While it's 0, the object is level, so it can be picked up or put down.
 */
export function holdFor(
  { grip, bounds, facesHolder }: Held,
  side: Side,
  hands: Hands,
  bodyScale: number,
  settled = 1,
): Omit<HandHold, "tip" | "amount" | "closed"> {
  const s = side === "Left" ? 1 : -1;
  const inward: Vec3 = [-s, 0, 0];
  const { min, max } = bounds;
  const facing = rotY(facesHolder ? Math.PI : 0);
  const middle = rotate(facing, [
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  ]);
  const depth = (max[2] - min[2]) / 2;
  const both = hands === "both" || hands === "lap";

  const lowered = rotX(REACH_ANGLE * (1 - settled));

  let aim: Quat;
  let shape: HandShape;
  let turn: Quat = facing;
  /** Where the hand touches the object, and which part goes to their lips. */
  let contact: Vec3;
  let lips: Vec3 = add(middle, [0, 0, -depth]);
  let radius = 0;

  if (both) {
    aim = mul(lowered, aimHand(side, { fingers: [0, 0, 1], palm: inward }));
    shape = HAND_SHAPES.flat;
    contact = middle;
    // From this hand, rather than from halfway between them.
    lips = add(lips, [(-s * gripWidth(bounds)) / 2, 0, 0]);
  } else if (grip.type === "palm") {
    const beside = mul(lowered, aimHand(side, { fingers: [0, 0, 1], palm: inward }));
    const under = aimHand(side, { fingers: [-s * 0.28, 0, 0.96], palm: [0, 1, 0] });
    aim = slerp(beside, under, settled);
    // Flat things are held by their nearest edge, so that they don't go through the arm. Wider ones
    // leave no room for the thumb to go around them.
    const flat = max[1] - min[1] < 0.1;
    const nearer = flat ? Math.max(0, depth - 0.07) : 0;
    const wide = max[0] - min[0] > 0.11;
    shape = {
      ...HAND_SHAPES.support,
      thumb: wide ? [0, 4] : HAND_SHAPES.support.thumb,
      index: [10, 16],
      middle: [10, 16],
      ring: [12, 18],
      pinky: [14, 20],
      spread: 6,
    };
    // It's taken by the side nearest the hand, which then moves underneath.
    const half = (max[0] - min[0]) / 2;
    contact = [
      middle[0] + s * half * (1 - settled),
      lerp(middle[1], min[1], settled),
      middle[2] - nearer * settled,
    ];
  } else {
    radius = grip.radius;
    shape = wrapAround(radius / bodyScale);
    const angled: HandAim = { fingers: [-s * 0.35, 0, 0.9368], palm: [-s * 0.9368, 0, -0.35] };
    if (grip.axis === "x") {
      aim = aimHand(side, { fingers: [0, 0, 1], palm: [0, -1, 0] });
    } else if (grip.axis === "z") {
      // Taken with the fingers pointing down, and then the tool and the hand turn up together.
      const up = rotX(-TOOL_ANGLE * settled);
      aim = mul(up, aimHand(side, { fingers: [0, -1, 0], palm: inward }));
      turn = mul(up, facing);
    } else {
      // Their wrist bends a little, to reach farther down.
      aim = mul(rotX(WRIST_ANGLE * (1 - settled)), aimHand(side, angled));
      const [x, , z] = grip.at;
      // A handle on one side goes toward the palm, so the rest of it is past the fingers.
      if (Math.hypot(x, z) > 0.03) {
        turn = rotY(heading(scale(angled.palm, -1)) - heading(grip.at));
      }
    }
    contact = rotate(turn, grip.at);
    // This part is usually round, so leave out anything that sticks out, such as a handle.
    const rim = Math.min(-min[0], max[0], -min[2], max[2]);
    lips = [0, max[1], -rim];
  }

  const toBase = scale(contact, -1);
  const offset = gripOffset(side, radius / bodyScale);
  return { aim, shape, turn, offset, toBase, toLips: add(toBase, lips) };
}

/** Which way something faces while it's held, compared with whoever is holding it. */
export function heldYaw(prop: Held, hands: Hands): number {
  const { turn } = holdFor(prop, hands === "left" ? "Left" : "Right", hands, 1, 0);
  return heading(rotate(turn, [0, 0, 1]));
}

/** How far the grip is from an object's base when someone takes it or puts it down. */
export function baseToGrip(prop: Held, hands: Hands, yaw: number): Vec3 {
  const { toBase } = holdFor(prop, hands === "left" ? "Left" : "Right", hands, 1, 0);
  return rotate(rotY(yaw), scale(toBase, -1));
}
