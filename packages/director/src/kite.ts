import type { Vec3 } from "@theatre/assets";
import { lerp, smoothstep } from "./easing";

/*
 * Kites stay in someone's hand, by their string, while they fly. Where a kite is, compared with
 * that hand, only depends on the time. So people can walk, talk or pass on the string.
 */

/** A change that launches a kite (1) or brings it down (0). */
export interface KiteChange {
  start: number;
  to: 0 | 1;
}

/** How long a kite takes to go up or come down, in seconds. */
export const KITE_TIME = 2.2;

/** Where a kite flies, compared with the hand that holds its string. It's behind people. */
const IN_THE_AIR: Vec3 = [0.95, 2.35, -0.9];

export interface KiteState {
  /** How far up it is, from 0 (in their hand) to 1. */
  amount: number;
  offset: Vec3;
  /** How far it leans to one side in the wind, in radians. */
  roll: number;
}

/** Where a kite is, or undefined while it's in someone's hand. */
export function kiteAt(changes: readonly KiteChange[], t: number): KiteState | undefined {
  const index = changes.findLastIndex(({ start }) => start <= t);
  if (index < 0) return undefined;
  const { start, to } = changes[index]!;
  const from = changes[index - 1]?.to ?? 0;
  const amount = lerp(from, to, smoothstep(start, start + KITE_TIME, t));
  if (amount === 0) return undefined;
  // It drifts in the wind, more when it's higher.
  const drift = Math.sin(t * 0.9) + 0.4 * Math.sin(t * 2.1 + 1);
  const bob = Math.sin(t * 1.3 + 0.5);
  const [x, y, z] = IN_THE_AIR;
  return {
    amount,
    offset: [(x + 0.28 * drift) * amount, (y + 0.14 * bob) * amount, z * amount],
    roll: -0.2 * drift * amount,
  };
}
