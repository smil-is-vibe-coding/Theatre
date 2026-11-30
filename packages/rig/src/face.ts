import { clamp01, lerp, type Vec3 } from "./math";

/** How one expression looks. Amounts are from 0 to 1 unless noted. */
interface FaceShape {
  /** 1 is normal. More is wider. */
  eyes: number;
  /** How far the eyebrows move up, in millimeters. */
  raise: number;
  /** How far the inner ends of the eyebrows tip up, in degrees. Negative looks angry. */
  worry: number;
  smile: number;
  flat: number;
  sad: number;
  open: number;
  /** How rosy the cheeks are. 1 is normal. */
  blush: number;
}

const NEUTRAL: FaceShape = {
  eyes: 1,
  raise: 0,
  worry: 0,
  smile: 0.75,
  flat: 0,
  sad: 0,
  open: 0,
  blush: 1,
};

const FACES = {
  neutral: NEUTRAL,
  happy: { ...NEUTRAL, eyes: 0.8, raise: 5, smile: 1.35, blush: 1.2 },
  loving: { ...NEUTRAL, eyes: 0.5, raise: 4, worry: 12, smile: 1.15, blush: 1.9 },
  shy: { ...NEUTRAL, eyes: 0.7, raise: 2, worry: 18, smile: 0.55, blush: 2.1 },
  sad: { ...NEUTRAL, eyes: 0.75, worry: 24, smile: 0, sad: 1, blush: 0.8 },
  angry: { ...NEUTRAL, eyes: 0.75, raise: -7, worry: -24, smile: 0, sad: 0.9 },
  surprised: { ...NEUTRAL, eyes: 1.35, raise: 14, smile: 0, open: 0.75 },
  scared: { ...NEUTRAL, eyes: 1.3, raise: 8, worry: 24, smile: 0, open: 0.4, blush: 0.4 },
  worried: { ...NEUTRAL, eyes: 1.05, raise: 5, worry: 20, smile: 0, sad: 0.55, blush: 0.6 },
  smirk: { ...NEUTRAL, eyes: 0.68, raise: 1, worry: -9, smile: 1.05, blush: 0.9 },
  thoughtful: { ...NEUTRAL, eyes: 0.82, raise: 6, worry: -6, smile: 0.25 },
} satisfies Record<string, FaceShape>;

export type FaceName = keyof typeof FACES;
export const FACE_NAMES = Object.keys(FACES) as FaceName[];

export interface FaceState {
  from: FaceName;
  to: FaceName;
  /** How far the change has got, from 0 to 1. */
  u: number;
  /** How far speech opens the mouth, from 0 to 1. */
  speech: number;
  /** 0 is open eyes and 1 is closed. */
  blink: number;
}

export interface FaceBone {
  /** How far to move from its usual place, in meters. */
  move: Vec3;
  /** How far to turn, in radians, about the direction the face points. */
  turn: number;
  scale: Vec3;
}

/** Works out where each part of the face goes. */
export function solveFace({ from, to, u, speech, blink }: FaceState): Record<string, FaceBone> {
  const a: FaceShape = FACES[from];
  const b: FaceShape = FACES[to];
  const get = (key: keyof FaceShape) => lerp(a[key], b[key], u);
  // A scale of exactly 0 can't be inverted, so hidden parts are just very small.
  const size = (x: number, y = x): Vec3 => [Math.max(0.001, x), Math.max(0.001, y), 1];
  const still = { move: [0, 0, 0] as Vec3, turn: 0 };

  // As the mouth opens, its closed shape shrinks away.
  const open = Math.max(get("open"), clamp01(speech));
  const closed = 1 - clamp01(open * 5);
  const eye = { ...still, scale: size(1, get("eyes") * lerp(1, 0.08, blink)) };
  const brow = (side: 1 | -1) => ({
    move: [0, get("raise") / 1000, 0] as Vec3,
    turn: (-side * get("worry") * Math.PI) / 180,
    scale: size(1),
  });
  const cheek = { ...still, scale: size(get("blush")) };
  const mouth = (amount: number) => ({
    ...still,
    scale: size(amount * closed, Math.min(1, amount) * closed),
  });

  return {
    LeftEye: eye,
    RightEye: eye,
    LeftBrow: brow(1),
    RightBrow: brow(-1),
    LeftCheek: cheek,
    RightCheek: cheek,
    MouthSmile: mouth(get("smile")),
    MouthFlat: mouth(get("flat")),
    MouthSad: mouth(get("sad")),
    MouthOpen: { ...still, scale: size(open > 0.02 ? 0.65 + 0.35 * open : 0, open) },
  };
}
