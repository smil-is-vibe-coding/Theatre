import type { Holds, Reading } from "@theatre/rig";
import { smoothstep } from "./easing";
import { holdFor } from "./grip";
import type { ActorTrack, BookReading, PropHold, PropPlan } from "./timeline";

/*
 * What each hand is holding at a moment, and how far it has got with taking it or letting go. This
 * comes from each object's history, so every action that moves things gets it without any work.
 */

/** How long before taking something a hand gets ready for it, in seconds. */
const PREPARE = 0.5;
/** How long a hand takes to go back to normal. */
const RELEASE = 0.45;
/** How long something takes to move into the right place in someone's hand. */
export const SETTLE = 0.35;
/** How long it takes to carry something properly, after picking it up. */
const CARRY = 0.6;

type HoldingActor = Pick<ActorTrack, "id" | "body">;

/** Everything in each person's hands, by their id. */
export function holdsAt(
  props: readonly PropPlan[],
  actors: readonly HoldingActor[],
  t: number,
  tipOf: (actor: string) => number,
): Map<string, Holds> {
  const result = new Map<string, Holds>();
  for (const prop of props) {
    prop.history.forEach((entry, i) => {
      if (!("actor" in entry) || entry.hands === "lap") return;
      // Something that they start with has always been in their hands.
      const start = entry.start > 0 ? entry.start : -10;
      const end = prop.history[i + 1]?.start ?? Infinity;
      if (t < start - PREPARE || t > end + RELEASE) return;
      const actor = actors.find(({ id }) => id === entry.actor);
      if (!actor) return;

      const amount =
        smoothstep(start - PREPARE, start, t) * (1 - smoothstep(end, end + RELEASE, t));
      const closed =
        smoothstep(start - 0.1, start + 0.12, t) * (1 - smoothstep(end - 0.1, end + 0.12, t));
      const settled = settledAt(entry, end, t);
      const holds = result.get(actor.id) ?? {};
      for (const side of ["Left", "Right"] as const) {
        if (entry.hands !== "both" && entry.hands !== side.toLowerCase()) continue;
        if ((holds[side]?.amount ?? 0) >= amount) continue;
        holds[side] = {
          ...holdFor(prop, side, entry.hands, actor.body.scale, settled),
          tip: t >= start && t < end ? tipOf(actor.id) : 0,
          amount,
          closed,
        };
      }
      result.set(actor.id, holds);
    });
  }
  return result;
}

function settledAt({ start }: PropHold, end: number, t: number): number {
  const taken = start > 0 ? smoothstep(start, start + CARRY, t) : 1;
  return taken * (1 - smoothstep(end - CARRY, end, t));
}

// --- Reading --------------------------------------------------------------------------------

/** How long it takes to raise a book, and then to open it. */
export const RAISE = 0.8;
export const OPEN = 1.1;
/** How long it takes to close a book, and then to lower it. */
export const CLOSE = 0.9;
export const LOWER = 0.7;
/** How long a page takes to turn. */
export const TURN = 1;
/** How long before each turn the hand goes to the page, and how long it takes to come back. */
const FETCH = 0.5;
const RETURN = 0.55;
/** How long to read before each turn, and the shortest gap between two of them. */
const FIRST_TURN = 1;
const BETWEEN_TURNS = 3;

/** When to turn the pages of a book that's open from `start` to `end`. */
export function planTurns(start: number, end: number): number[] {
  const turns: number[] = [];
  const last = end - TURN - RETURN * 0.5;
  for (let time = start + FIRST_TURN; time <= last; time += BETWEEN_TURNS) turns.push(time);
  // Even a quick look turns one page, if there's time.
  if (turns.length === 0 && last >= start + FETCH) turns.push(last);
  return turns;
}

/** What someone's book is doing, if they're reading one. */
export function readingAt(
  { history, readings = [], bounds }: PropPlan,
  t: number,
): (Reading & { actor: string }) | undefined {
  const reading = readings.findLast(({ start }) => start <= t);
  if (!reading || t >= reading.end) return undefined;
  const index = history.findLastIndex(({ start }) => start <= t + 1e-6);
  const entry = history[index];
  // They might have dropped it, such as if they were knocked over.
  if (!entry || !("actor" in entry) || entry.actor !== reading.actor) return undefined;
  const until = history[index + 1]?.start ?? Infinity;
  const kept = 1 - smoothstep(until - 0.2, until, t);

  const { start, opened, closes, turns } = reading;
  const opening = opened - OPEN;
  const closing = smoothstep(closes, closes + CLOSE, t);
  const lowers = closes + CLOSE;
  const raised = smoothstep(start, start + RAISE, t) * (1 - smoothstep(lowers, lowers + LOWER, t));
  const turn = turns.findLast((time) => time - FETCH <= t);
  const turning = turn !== undefined && t < turn + TURN + RETURN;
  return {
    actor: reading.actor,
    size: { width: bounds.max[0] - bounds.min[0], thickness: thicknessOf(bounds) },
    amount: raised * kept,
    open: smoothstep(opening, opened, t) * (1 - closing) * kept,
    page: turning ? smoothstep(turn, turn + TURN, t) : 0,
    grab: (turning ? grabAt(turn, TURN, t) : grabAt(opening, OPEN, t)) * kept,
    leaf: turning ? "page" : "cover",
  };
}

/** The covers are the lowest and highest parts, apart from the title. */
const thicknessOf = ({ min, max }: PropPlan["bounds"]) => Math.round((max[1] - min[1]) * 100) / 100;

/** Takes the edge just before it moves, and lets go once it's on its way down. */
function grabAt(start: number, length: number, t: number): number {
  const go = start + length * 0.6;
  return smoothstep(start - FETCH, start - 0.04, t) * (1 - smoothstep(go, go + RETURN, t));
}

/** The whole plan for someone to read a book for a while, starting now. */
export function planReading(actor: string, start: number, duration: number): BookReading {
  const opened = start + RAISE + OPEN;
  const closes = opened + duration;
  const turns = planTurns(opened, closes);
  return { actor, start, opened, closes, end: closes + CLOSE + LOWER, turns };
}
