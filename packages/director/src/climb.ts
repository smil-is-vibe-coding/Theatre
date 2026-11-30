import { smoothstep } from "./easing";
import type { Position } from "./footprint";
import type { Cell } from "./voxels";

/* Finds ways up, over and down blocks. People climb up 1 block at a time, and down 1 or 2. */

/** How high someone's feet are at points along a path: pairs of distance and height, in meters. */
export type Heights = [distance: number, y: number][];

export interface Climb {
  path: Position[];
  heights: Heights;
}

/** Where someone can stand: the middle of a block, and the height of its top. */
type Step = Cell;

const MOST_UP = 1;
const MOST_DOWN = 2;
/** Stops a search that has nowhere to go. */
const MOST_STEPS = 4000;

/** How high someone is after going some way along a path. */
export function heightAlong(heights: Heights, distance: number): number {
  const next = heights.findIndex(([at]) => at > distance);
  if (next < 0) return heights[heights.length - 1]?.[1] ?? 0;
  if (next === 0) return heights[0]![1];
  const [[a, from], [b, to]] = [heights[next - 1]!, heights[next]!];
  return from + (to - from) * smoothstep(a, b, distance);
}

/**
 * The shortest way from someone's position to a step that `isGoal` accepts. `solid` says whether
 * there's a block somewhere, and `open` says whether anything else is in the way.
 */
export function findClimb(
  from: Position & { y: number },
  isGoal: (step: Step) => boolean,
  solid: (x: number, y: number, z: number) => boolean,
  open: (x: number, z: number, y: number) => boolean,
): Climb | undefined {
  const start: Step = [Math.round(from.x), Math.round(from.y), Math.round(from.z)];
  const before = new Map<string, Step | undefined>([[String(start), undefined]]);
  const queue: Step[] = [start];
  for (let i = 0; i < queue.length && i < MOST_STEPS; i++) {
    const step = queue[i]!;
    const [x, y, z] = step;
    if (isGoal(step)) return follow(from, trace(step, before));
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const [nx, nz] = [x + dx, z + dz];
      for (let ny = y + MOST_UP; ny >= y - MOST_DOWN; ny--) {
        if (!solid(nx, ny - 1, nz)) continue;
        // They need to fit, both where they land and as they go over the edge.
        const top = Math.max(y, ny) + 1;
        let fits = open(nx, nz, ny);
        for (let h = ny; h <= top; h++) fits &&= !solid(nx, h, nz);
        for (let h = y; h <= top; h++) fits &&= !solid(x, h, z);
        const next: Step = [nx, ny, nz];
        if (fits && !before.has(String(next))) {
          before.set(String(next), step);
          queue.push(next);
        }
        break; // anything lower is under this block
      }
    }
  }
  return undefined;
}

function trace(goal: Step, before: ReadonlyMap<string, Step | undefined>): Step[] {
  const steps: Step[] = [];
  for (let step: Step | undefined = goal; step; step = before.get(String(step))) {
    steps.unshift(step);
  }
  return steps;
}

function follow(from: Position & { y: number }, steps: Step[]): Climb {
  const path: Position[] = [{ x: from.x, z: from.z }];
  const heights: Heights = [[0, from.y]];
  let distance = 0;
  steps.forEach(([x, y, z], i) => {
    const last = path[path.length - 1]!;
    const length = Math.hypot(x - last.x, z - last.z);
    const before = steps[i - 1]?.[1] ?? from.y;
    if (length < 0.01) return;
    if (y !== before) {
      // Going up, their feet are above the edge before they reach it. Going down, they stay up
      // until they're past it.
      const edge = distance + length / 2;
      const [start, end] = y > before ? [edge - 0.4, edge - 0.02] : [edge + 0.02, edge + 0.4];
      heights.push([start, before], [end, y]);
    }
    path.push({ x, z });
    distance += length;
  });
  heights.push([distance, steps[steps.length - 1]![1]]);
  return { path, heights };
}

/** The same climb in the other direction. */
export function reversed({ path, heights }: Climb): Climb {
  const length = heights[heights.length - 1]![0];
  return {
    path: [...path].reverse(),
    heights: heights.map(([at, y]): [number, number] => [length - at, y]).reverse(),
  };
}
