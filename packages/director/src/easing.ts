export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 0 before `start`, 1 after `end`, eased in between. */
export function smoothstep(start: number, end: number, x: number): number {
  if (end <= start) return x < start ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

/** Seconds spent speeding up, and again slowing down. Short walks get less. */
const walkRamp = (distance: number, speed: number): number => Math.min(0.3, distance / speed);

/** How long it takes to walk a distance from a standing start to a stop. */
export function walkDuration(distance: number, speed: number): number {
  return distance / speed + walkRamp(distance, speed);
}

/** How far someone has walked `t` seconds after setting off. */
export function walkedBy(t: number, distance: number, speed: number): number {
  const ramp = walkRamp(distance, speed);
  const duration = walkDuration(distance, speed);
  if (t <= 0) return 0;
  if (t >= duration) return distance;
  if (t < ramp) return (speed * t * t) / (2 * ramp);
  if (t > duration - ramp) return distance - (speed * (duration - t) ** 2) / (2 * ramp);
  return speed * (t - ramp / 2);
}
