export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 0 before `start`, 1 after `end`, eased in between. */
export function smoothstep(start: number, end: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

/**
 * Distance covered by someone who starts at rest, reaches a steady speed, and stops again,
 * taking `ramp` seconds to speed up and the same to slow down.
 */
export function walkDistance(t: number, duration: number, ramp: number, total: number): number {
  const speed = total / (duration - ramp);
  const u = Math.min(duration, Math.max(0, t));
  if (u < ramp) return (speed * u * u) / (2 * ramp);
  if (u > duration - ramp) return total - (speed * (duration - u) ** 2) / (2 * ramp);
  return speed * (u - ramp / 2);
}
