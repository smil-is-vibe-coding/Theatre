import { describe, expect, it } from "vitest";
import {
  drivenBy,
  fillIn,
  driveTime,
  planRoute,
  steer,
  vehicleAt,
  type DriveSegment,
  type Pose,
  type RoadLine,
} from "../src/drive";
import type { Position } from "../src/footprint";
import { heading, pathLength, turnBetween } from "../src/nav";

const at = (x: number, z: number): Position => ({ x, z });
const pose = (x: number, z: number, degrees: number): Pose => ({
  x,
  z,
  yaw: (degrees * Math.PI) / 180,
});

/** The sharpest turn in a path, as a radius. */
function tightest(path: readonly Position[]): number {
  let radius = Infinity;
  for (let i = 0; i + 4 < path.length; i += 2) {
    const [a, b, c] = [path[i]!, path[i + 2]!, path[i + 4]!];
    const bend = Math.abs(turnBetween(heading(a, b)!, heading(b, c)!));
    const length = (Math.hypot(b.x - a.x, b.z - a.z) + Math.hypot(c.x - b.x, c.z - b.z)) / 2;
    if (bend > 1e-3) radius = Math.min(radius, length / bend);
  }
  return radius;
}

/** The direction at either end of a path, ignoring points that are too close together. */
function endHeadings(path: readonly Position[]): [start: number, end: number] {
  const far = (a: Position) => (b: Position) => Math.hypot(a.x - b.x, a.z - b.z) > 0.05;
  const [first, last] = [path[0]!, path.at(-1)!];
  return [heading(first, path.find(far(first))!)!, heading(path.findLast(far(last))!, last)!];
}

const open = { roads: [], radius: 3, lane: 1.75, blocked: () => false };

describe("steering", () => {
  it("gets between any two poses, facing the right way, without turning too sharply", () => {
    const radius = 3;
    for (let i = 0; i < 300; i++) {
      const r = (n: number) => ((Math.sin(i * 127.1 + n * 311.7) * 43758.5453) % 1) * 12;
      const from = pose(r(1), r(2), r(3) * 30);
      const to = pose(r(4), r(5), r(6) * 30);
      const path = steer(from, to, radius);
      const end = path.at(-1)!;
      expect(Math.hypot(end.x - to.x, end.z - to.z)).toBeLessThan(0.06);
      if (pathLength(path) < 1) continue;
      const [first, last] = endHeadings(path);
      expect(Math.abs(turnBetween(first, from.yaw))).toBeLessThan(0.1);
      expect(Math.abs(turnBetween(last, to.yaw))).toBeLessThan(0.1);
      // It can change from one curve straight to another, but each curve has the right radius.
      expect(tightest(path)).toBeGreaterThan(radius * 0.9);
    }
  });

  it("goes straight when it can", () => {
    const path = steer(pose(0, 0, 90), pose(8, 0, 90), 3);
    expect(pathLength(path)).toBeCloseTo(8, 3);
    for (const { z } of path) expect(z).toBeCloseTo(0, 5);
  });
});

describe("speed", () => {
  it("speeds up, slows down and stops exactly at the end", () => {
    for (const distance of [0.5, 4, 30]) {
      const end = 2 + driveTime(distance, 7);
      const drive: DriveSegment = {
        start: 2,
        end,
        path: [at(0, 0), at(0, distance)],
        distance,
        speed: 7,
      };
      expect(drivenBy(drive, 0)).toBe(0);
      expect(drivenBy(drive, end)).toBeCloseTo(distance, 5);
      let before = 0;
      let speed = 0;
      for (let t = 2; t <= end + 0.5; t += 1 / 60) {
        const now = drivenBy(drive, t);
        const next = (now - before) * 60;
        expect(next).toBeGreaterThan(-1e-6);
        expect(next).toBeLessThan(7.01);
        // Nobody should be thrown through the windscreen.
        expect(Math.abs(next - speed)).toBeLessThan(0.12);
        [before, speed] = [now, next];
      }
    }
  });

  it("turns smoothly, and adds up how far it has gone", () => {
    const path = steer(pose(0, 0, 0), pose(6, 2, 180), 3);
    const distance = pathLength(path);
    const end = driveTime(distance, 5);
    const drives = [
      { start: 0, end, path, distance, speed: 5 },
      { start: 20, end: 30, path: [at(6, 2), at(6, -4)], distance: 6, speed: 5 },
    ];
    let { yaw } = vehicleAt(pose(0, 0, 0), drives, 0);
    expect(yaw).toBeCloseTo(0, 1);
    for (let t = 0; t <= end; t += 1 / 60) {
      const now = vehicleAt(pose(0, 0, 0), drives, t).yaw;
      expect(Math.abs(turnBetween(yaw, now))).toBeLessThan(0.06);
      yaw = now;
    }
    expect(Math.abs(turnBetween(yaw, Math.PI))).toBeLessThan(0.1);
    expect(vehicleAt(pose(0, 0, 0), drives, 40).rolled).toBeCloseTo(distance + 6, 3);
  });
});

describe("routes", () => {
  const main: RoadLine = [at(-40, -6), at(40, -6)];
  const cross: RoadLine = [at(5, -40), at(5, 20)];

  it("keeps to the left, in both directions", () => {
    const roads = [main];
    const right = fillIn(planRoute(pose(-12, -7.75, 90), at(14, -6), { ...open, roads })!);
    for (const { z } of right.slice(20, -20)) expect(z).toBeCloseTo(-7.75, 1);
    const left = fillIn(planRoute(pose(12, -4.25, -90), at(-14, -6), { ...open, roads })!);
    for (const { z } of left.slice(20, -20)) expect(z).toBeCloseTo(-4.25, 1);
  });

  it("drives through a junction, straight on or turning, and stays on the road", () => {
    const roads = [main, cross];
    for (const goal of [at(22, -6), at(5, -24), at(5, 8)]) {
      const path = fillIn(planRoute(pose(-14, -7.75, 90), goal, { ...open, roads })!);
      expect(Math.hypot(path.at(-1)!.x - goal.x, path.at(-1)!.z - goal.z)).toBeLessThan(1.8);
      expect(tightest(path)).toBeGreaterThan(2.6);
      for (const { x, z } of path) {
        const onRoad = Math.abs(z + 6) < 3.5 || Math.abs(x - 5) < 3.5;
        // Corners are cut slightly, as they are on real roads.
        const corner = Math.abs(z + 6) < 5.5 && Math.abs(x - 5) < 5.5;
        expect(onRoad || corner).toBe(true);
      }
      // There are no loops.
      expect(pathLength(path)).toBeLessThan(Math.abs(goal.x + 14) + Math.abs(goal.z + 7.75) + 6);
    }
  });

  it("joins roads that meet end to end, even if they aren't lined up perfectly", () => {
    const roads: RoadLine[] = [
      [at(-20, 0), at(0, 0)],
      [at(0.3, 0.2), at(0.3, 18)],
    ];
    const path = fillIn(planRoute(pose(-15, -1.75, 90), at(0.3, 15), { ...open, roads })!);
    expect(path.some(({ x, z }) => Math.abs(x + 8) < 0.3 && Math.abs(z + 1.75) < 0.2)).toBe(true);
    expect(pathLength(path)).toBeLessThan(36);
  });

  it("drives straight there when there are no roads, and around things in the way", () => {
    const clear = planRoute(pose(0, 0, 90), at(10, 0), open)!;
    expect(pathLength(clear)).toBeCloseTo(10, 1);
    const blocked = (path: readonly Position[]) =>
      path.some(({ x, z }) => Math.hypot(x - 5, z) < 1.5);
    const around = planRoute(pose(0, 0, 90), at(10, 3), { ...open, blocked });
    if (around) expect(blocked(around)).toBe(false);
    expect(planRoute(pose(0, 0, 90), at(5, 0), { ...open, blocked })).toBeNull();
  });
});
