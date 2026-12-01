import { deg, lerp, mul, rotX, rotY, rotZ, fromAxes, scale, type Quat, type Vec3 } from "./math";

/*
 * Hands. At rest, fingers point away from the body, the palm faces down and the thumb points
 * forward. Every size here is for the left hand, and is mirrored for the right.
 */

type Side = "Left" | "Right";
const sign = (side: Side) => (side === "Left" ? 1 : -1);

export const FINGERS = ["thumb", "index", "middle", "ring", "pinky"] as const;
export type Finger = (typeof FINGERS)[number];

/** Half the thickness of the palm, in meters. */
export const PALM_DEPTH = 0.022;

export interface FingerSize {
  /** Where it joins the hand, relative to the wrist. */
  base: Vec3;
  /** Which way it points when it's straight. */
  along: Vec3;
  /** How long each of its two parts is. */
  lengths: [number, number];
  radius: number;
}

export const FINGER_SIZES: Readonly<Record<Finger, FingerSize>> = {
  thumb: {
    base: [0.024, -0.006, 0.034],
    along: [0.5, -0.12, 0.8577],
    lengths: [0.036, 0.031],
    radius: 0.0145,
  },
  index: { base: [0.084, 0, 0.037], along: [1, 0, 0], lengths: [0.038, 0.035], radius: 0.0125 },
  middle: { base: [0.088, 0, 0.0125], along: [1, 0, 0], lengths: [0.041, 0.037], radius: 0.0128 },
  ring: { base: [0.084, 0, -0.012], along: [1, 0, 0], lengths: [0.038, 0.035], radius: 0.0123 },
  pinky: { base: [0.076, 0, -0.0355], along: [1, 0, 0], lengths: [0.031, 0.028], radius: 0.0112 },
};

/** The name of one of a finger's two bones, in the same style as Mixamo's. */
export const fingerBone = (side: Side, finger: Finger, joint: 1 | 2): string =>
  `${side}Hand${finger[0]!.toUpperCase()}${finger.slice(1)}${joint}`;

/** How far each joint of each finger is bent, in degrees. */
export interface HandShape extends Readonly<Record<Finger, readonly [number, number]>> {
  /** How far apart the fingers are, in degrees. */
  readonly spread: number;
  /** How far the thumb is held away from the fingers, in degrees. */
  readonly out: number;
}

const FOLDED = [88, 104] as const;
const STRAIGHT = [1, 3] as const;
const shape = (
  fingers: Partial<Record<Finger, readonly [number, number]>>,
  spread = 0,
  out = 0,
): HandShape => ({
  thumb: [48, 78],
  index: FOLDED,
  middle: FOLDED,
  ring: FOLDED,
  pinky: FOLDED,
  ...fingers,
  spread,
  out,
});

const up = (...fingers: Finger[]) => Object.fromEntries(fingers.map((name) => [name, STRAIGHT]));

export const HAND_SHAPES = {
  relaxed: shape(
    { thumb: [20, 12], index: [16, 22], middle: [22, 26], ring: [27, 29], pinky: [30, 30] },
    3,
  ),
  open: shape(up(...FINGERS), 10, 14),
  /** Fingers together, such as for clapping or a gentle touch. */
  flat: shape({ ...up(...FINGERS), thumb: [8, 4] }, 2),
  fist: shape({}),
  /** A loose fist, for running and dancing. */
  loose: shape({
    thumb: [42, 45],
    index: [58, 62],
    middle: [62, 66],
    ring: [64, 68],
    pinky: [64, 68],
  }),
  point: shape(up("index")),
  one: shape(up("index")),
  two: shape(up("index", "middle"), 11),
  three: shape(up("index", "middle", "ring"), 10),
  // The thumb folds across the palm.
  four: shape({ ...up("index", "middle", "ring", "pinky"), thumb: [62, 52] }, 9),
  five: shape(up(...FINGERS), 12, 16),
  thumbs_up: shape({ thumb: [-6, -4] }, 0, 26),
  // The tips of the thumb and first finger touch.
  ok: shape({ ...up("middle", "ring", "pinky"), thumb: [75, 15], index: [75, 60] }, 10, -5),
  /** Around someone else's hand. */
  clasp: shape({
    thumb: [34, 22],
    index: [30, 38],
    middle: [34, 42],
    ring: [36, 44],
    pinky: [36, 44],
  }),
  /** Under something flat, with the thumb over its edge. */
  support: shape({
    thumb: [58, 34],
    index: [4, 8],
    middle: [4, 8],
    ring: [6, 8],
    pinky: [8, 10],
  }),
  /** Between the thumb and first finger, such as the edge of a page. */
  pinch: shape(
    { thumb: [38, 14], index: [44, 34], middle: [50, 40], ring: [54, 44], pinky: [56, 46] },
    3,
  ),
} satisfies Record<string, HandShape>;
export type HandShapeName = keyof typeof HAND_SHAPES;

/** What a script can ask for. Curls go from 0 (straight) to 1 (folded). Others stay relaxed. */
export interface FingersGoal extends Partial<Record<Finger, number>> {
  shape?: HandShapeName;
  /** From 0 (together) to 1 (wide apart). */
  spread?: number;
}

export function shapeOf({ shape: name = "relaxed", spread, ...curls }: FingersGoal): HandShape {
  const base = HAND_SHAPES[name];
  const fingers = Object.fromEntries(
    FINGERS.map((finger) => {
      const curl = curls[finger];
      if (curl === undefined) return [finger, base[finger]];
      const full = HAND_SHAPES.fist[finger];
      return [finger, [lerp(0, full[0], curl), lerp(0, full[1], curl)]];
    }),
  ) as Record<Finger, [number, number]>;
  return {
    ...fingers,
    spread: spread === undefined ? base.spread : spread * 14,
    out: spread === undefined ? base.out : spread * 18,
  };
}

/** How far each finger leans to the side as they spread, compared with the first finger. */
const LEAN = { index: 1, middle: 0.15, ring: -0.65, pinky: -1.4 };

/** The rotation of every bone in a hand's fingers. */
export function fingerRotations(side: Side, hand: HandShape): Record<string, Quat> {
  const s = sign(side);
  const result: Record<string, Quat> = {};
  for (const finger of FINGERS) {
    const [first, second] = hand[finger];
    if (finger === "thumb") {
      // It swings under the palm, so it bends around a different axis from the others.
      result[fingerBone(side, finger, 1)] = mul(rotX(deg(first)), rotY(-s * deg(hand.out)));
      result[fingerBone(side, finger, 2)] = rotX(deg(second));
      continue;
    }
    // Folded fingers can't spread.
    const lean = LEAN[finger] * hand.spread * Math.max(0, Math.cos(deg(first)));
    result[fingerBone(side, finger, 1)] = mul(rotY(-s * deg(lean)), rotZ(-s * deg(first)));
    result[fingerBone(side, finger, 2)] = rotZ(-s * deg(second));
  }
  return result;
}

// --- Holding things -------------------------------------------------------------------------

/** How a hand should be turned, as the directions that its fingers and palm face. */
export interface HandAim {
  fingers: Vec3;
  palm: Vec3;
}

/** The rotation that turns a hand at rest to face a certain way. The directions must be square. */
export function aimHand(side: Side, { fingers, palm }: HandAim): Quat {
  const x = scale(fingers, sign(side));
  const y = scale(palm, -1);
  const z: Vec3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  return fromAxes(x, y, z);
}

/** How far along the hand things are held. */
const HOLD_AT = 0.062;

/** The middle of a bar in someone's fist, or with no radius, a point on their palm. */
export function gripOffset(side: Side, radius: number): Vec3 {
  return [sign(side) * HOLD_AT, -PALM_DEPTH - radius, 0];
}

/** How far a point is from a line between two others. */
function distanceToLine([px, py]: number[], [ax, ay]: number[], [bx, by]: number[]): number {
  const [dx, dy] = [bx! - ax!, by! - ay!];
  const along = ((px! - ax!) * dx + (py! - ay!) * dy) / (dx * dx + dy * dy);
  const u = Math.min(1, Math.max(0, along));
  return Math.hypot(px! - ax! - dx * u, py! - ay! - dy * u);
}

const wraps = new Map<number, HandShape>();

/** Closes each finger around a bar until it touches, one joint at a time. */
export function wrapAround(radius: number): HandShape {
  const key = Math.round(radius * 1000) / 1000;
  let wrapped = wraps.get(key);
  if (!wrapped) {
    const middle = [HOLD_AT, -PALM_DEPTH - key];
    const close = (finger: Exclude<Finger, "thumb">): [number, number] => {
      const { base, lengths, radius: thickness } = FINGER_SIZES[finger];
      // Soft enough to press in a little.
      const touching = key + thickness * 0.85;
      let from: number[] = [base[0], base[1]];
      let angle = 0;
      const joint = (length: number, most: number) => {
        let bend = 0;
        let to = from;
        for (; bend <= most; bend += 1) {
          const a = deg(angle + bend);
          to = [from[0]! + Math.cos(a) * length, from[1]! - Math.sin(a) * length];
          if (distanceToLine(middle, from, to) <= touching) break;
        }
        bend = Math.min(bend, most);
        from = to;
        angle += bend;
        return bend;
      };
      return [joint(lengths[0], FOLDED[0]), joint(lengths[1], FOLDED[1])];
    };
    const thick = Math.min(1, key / 0.05);
    wrapped = {
      thumb: [lerp(46, 58, thick), lerp(74, 26, thick)],
      index: close("index"),
      middle: close("middle"),
      ring: close("ring"),
      pinky: close("pinky"),
      spread: 0,
      out: 0,
    };
    wraps.set(key, wrapped);
  }
  return wrapped;
}

/** What someone's hand is holding. Directions and distances are relative to the person. */
export interface HandHold {
  aim: Quat;
  /** The grip's shape, and its shape just before it closes. */
  shape: HandShape;
  /** From the wrist to where the object is held, before the hand turns or is scaled. */
  offset: Vec3;
  /** From there to the part that goes to their lips. */
  toLips: Vec3;
  /** From the grip, or from halfway between both hands, to the object's base. */
  toBase: Vec3;
  /** How the object is turned. */
  turn: Quat;
  /** How far it's tipped toward them to drink, in radians. */
  tip: number;
  /** How much this controls where the hand is, from 0 to 1. */
  amount: number;
  /** How far the fingers have closed, from 0 to 1. */
  closed: number;
}
export type Holds = Partial<Record<Side, HandHold>>;
