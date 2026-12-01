import type { Timeline } from "./timeline";

interface Span {
  start: number;
  end: number;
}

/** How long a change, such as a new expression, is worth watching, in seconds. */
const NOTICE = 1;
/** A repeated gesture is only interesting at first. */
const LOOP = 3;

/**
 * Finds times longer than `longest` seconds when nobody speaks and nothing happens. Idle movement,
 * camera movement and background traffic don't count.
 */
export function quietSpans(timeline: Timeline, longest: number): Span[] {
  const { actors, props, speech, titles, effects, blocks, duration } = timeline;
  const busy: Span[] = [...speech, ...titles];
  const add = (start: number, length: number) => busy.push({ start, end: start + length });

  for (const { start } of effects) add(start, 1.5);
  for (const { time } of blocks) add(time - 0.4, NOTICE);
  for (const actor of actors) {
    busy.push(...actor.moves, ...actor.turns, ...actor.falls, ...actor.sips);
    for (const { start, end } of [...actor.clips, ...actor.gestures]) {
      add(start, end - start > 8 ? LOOP : end - start);
    }
    for (const { start } of actor.faces) add(start, NOTICE);
    for (const keys of Object.values(actor.parts)) {
      for (const { start, duration: length } of keys ?? []) add(start, length + 0.4);
    }
    for (const ride of actor.rides) add(ride.start, 1.3);
  }
  for (const { history, swings, kite = [], readings = [] } of props) {
    busy.push(...readings);
    for (const entry of history) {
      if ("path" in entry) busy.push(entry);
      else if (entry.start > 0) add(entry.start, "motion" in entry ? 1.5 : 0.5);
    }
    for (const { start } of swings) add(start, NOTICE);
    // It's nice to watch one fly for a while.
    for (const { start } of kite) add(start, 6);
  }

  const quiet: Span[] = [];
  let at = 0;
  for (const { start, end } of busy.sort((a, b) => a.start - b.start)) {
    if (start - at > longest) quiet.push({ start: at, end: Math.min(start, duration) });
    at = Math.max(at, end);
  }
  if (duration - at > longest) quiet.push({ start: at, end: duration });
  return quiet.filter(({ start, end }) => end - start > longest);
}
