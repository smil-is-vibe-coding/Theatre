import type { HandAim } from "./hand";
import {
  add,
  clamp,
  deg,
  dot,
  lerp,
  mul,
  normalize,
  rotate,
  rotX,
  rotY,
  scale,
  smoothstep,
  subtract,
  type Quat,
  type Vec3,
} from "./math";

/*
 * An open book. Points are relative to the middle of its spine, as its reader sees it: +X is their
 * left, +Y comes up out of the pages, and +Z goes toward the top of the page. Models of books lie
 * on their back, face up, with the spine at -X, so they're turned around to face their reader.
 */

export interface BookSize {
  width: number;
  thickness: number;
}

export interface Reading {
  size: BookSize;
  /** How far it has been raised to read, from 0 to 1. */
  amount: number;
  /** How far it has opened, from 0 to 1. */
  open: number;
  /** How far the page has turned, from 0 to 1. It isn't shown at either end. */
  page: number;
  /** How much the right hand has hold of the page or the cover, from 0 to 1. */
  grab: number;
  /** Which one the right hand moves. */
  leaf: "cover" | "page";
}

/** How far each side is raised when it's open, which makes a shallow V. */
const SIDE_ANGLE = deg(13);
/** How far the top is tilted up, toward the reader. */
const TILT = deg(38);
/** A page is this many strips, so that it can bend. */
export const PAGE_STRIPS = 7;

/** How far each cover has turned around the spine, in radians. */
export function coverAngles(open: number): { front: number; back: number } {
  return { front: open * (Math.PI - SIDE_ANGLE), back: open * SIDE_ANGLE };
}

/** The angle of each strip of a page as it turns, starting at the spine. */
export function pageAngles(page: number): number[] {
  const angle = lerp(SIDE_ANGLE, Math.PI - SIDE_ANGLE, page);
  // The outer edge is pulled over first, and the rest follows.
  const bend = deg(62) * Math.sin(Math.PI * page) * (page < 0.5 ? 1 : 0.75);
  return Array.from({ length: PAGE_STRIPS }, (_, i) => {
    const out = i / (PAGE_STRIPS - 1) - 0.35;
    return clamp(angle + bend * out, SIDE_ANGLE, Math.PI - SIDE_ANGLE);
  });
}

/** The outer edge of the cover or page that's being turned. */
function edgeOf({ leaf, open, page, size }: Reading): Vec3 {
  if (leaf === "cover") {
    const angle = Math.min(coverAngles(open).front, deg(105));
    return [-Math.cos(angle) * size.width, Math.sin(angle) * size.width, 0];
  }
  // They let go once it's over the middle, so the hand doesn't follow it all the way.
  const strip = (size.width * 0.93) / PAGE_STRIPS;
  return pageAngles(Math.min(page, 0.6)).reduce<Vec3>(
    ([x, y, z], angle) => [x - Math.cos(angle) * strip, y + Math.sin(angle) * strip, z],
    [0, 0, 0],
  );
}

/** Where the spine is, and how the book is turned, relative to the middle of the chest. */
export function bookFrame(bodyScale: number): { at: Vec3; turn: Quat } {
  return { at: [0, 0.03 * bodyScale, 0.17 + 0.17 * bodyScale], turn: rotX(-TILT) };
}

/** Where a model of a book goes, relative to the middle of the chest. */
export function bookPose({ open, size }: Reading, bodyScale: number) {
  const frame = bookFrame(bodyScale);
  const turn = mul(frame.turn, rotY(Math.PI));
  // It's centred while it's closed, and its spine is in the middle once it's open.
  const middle: Vec3 = [lerp(0, -size.width / 2, open), size.thickness / 2, 0];
  return { at: subtract(frame.at, rotate(turn, middle)), turn };
}

export interface BookGrip extends HandAim {
  /** Where the hand touches it. */
  at: Vec3;
}

/** Makes the fingers' direction square to the palm's. */
function square(fingers: Vec3, palm: Vec3): HandAim {
  return { palm, fingers: normalize(subtract(fingers, scale(palm, dot(fingers, palm)))) };
}

/** Where a hand goes to support an open book from below, at its outer edge. */
export function supportGrip(side: "Left" | "Right", reading: Reading): BookGrip {
  const { size, open } = reading;
  const s = side === "Left" ? 1 : -1;
  const spine = lerp(size.width / 2, 0, open);
  const angle = coverAngles(open).back;
  // The left hand holds the back by its spine, until the front cover is there to hold instead.
  const ready = side === "Left" ? smoothstep(0.65, 1, open) : 1;
  const reach = lerp(-0.035, size.width - 0.025, ready);
  const tilt = angle * ready;
  const palm: Vec3 = [-s * Math.sin(tilt), Math.cos(tilt), 0];
  const edge: Vec3 = [
    spine + s * reach * Math.cos(angle),
    Math.abs(reach) * Math.sin(angle),
    -0.055,
  ];
  return {
    at: add(edge, scale(palm, -size.thickness / 2)),
    ...square([-s * 0.55, 0, 0.83], palm),
  };
}

/** Where the right hand goes to turn a page, or open the cover. */
export function turnGrip(reading: Reading): BookGrip {
  const [x, y] = edgeOf(reading);
  // While it opens, the spine is still moving out from the middle.
  const spine = lerp(reading.size.width / 2, 0, reading.open);
  return { at: [x + spine, y, -0.04], ...square([0.72, -0.12, 0.68], [0, -1, 0]) };
}

/** Moves a hand around the edge of the book on its way between two grips, not through it. */
export function aroundEdge(grab: number): Vec3 {
  const way = 4 * grab * (1 - grab);
  return [-0.055 * way, 0.015 * way, -0.02 * way];
}
