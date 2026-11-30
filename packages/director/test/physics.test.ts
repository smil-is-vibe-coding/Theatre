import type { Bounds, Vec3 } from "@theatre/assets";
import { describe, expect, it } from "vitest";
import {
  aim,
  fromYaw,
  MOTION_STEP,
  simulate,
  turned,
  yawOf,
  type Loose,
  type Solid,
} from "../src/physics";

const box = (w: number, h = w, d = w): Bounds => ({
  min: [-w / 2, 0, -d / 2],
  max: [w / 2, h, d / 2],
});
const ball = (x: number, y: number, z: number): Loose => ({
  id: "ball",
  bounds: box(0.24),
  round: true,
  position: [x, y, z],
  rotation: [0, 0, 0, 1],
});
const crate = (id: string, x: number, y = 0, z = 0): Loose => ({
  id,
  bounds: box(0.4),
  round: false,
  position: [x, y, z],
  rotation: [0, 0, 0, 1],
});
const solid = (id: string, position: Vec3, bounds: Bounds): Solid => ({
  id,
  position,
  yaw: 0,
  bounds,
});

function motionOf(result: ReturnType<typeof simulate>, id: string): Vec3[] {
  const { motion } = result.motions.find((item) => item.id === id)!;
  return Array.from(
    { length: motion.length / 7 },
    (_, i) => motion.slice(i * 7, i * 7 + 3) as Vec3,
  );
}

describe("physics", () => {
  it("reaches what it's aimed at", () => {
    const from: Vec3 = [0, 1.4, 0];
    const to: Vec3 = [3, 1.2, -2];
    const path = motionOf(
      simulate([ball(...from)], [], [{ id: "ball", velocity: aim(from, to, 0.7) }]),
      "ball",
    );
    const closest = Math.min(
      ...path.map((p) => Math.hypot(p[0] - to[0], p[1] - to[1], p[2] - to[2])),
    );
    expect(closest).toBeLessThan(0.35);
  });

  it("bounces off walls, even when it's fast and the wall is thin", () => {
    for (const speed of [4, 9, 16]) {
      const wall = solid("wall", [0, 0, -3], box(6, 3, 0.1));
      const result = simulate([ball(0, 1, 0)], [wall], [{ id: "ball", velocity: [0, 2, -speed] }]);
      const z = motionOf(result, "ball").map((p) => p[2]);
      expect(Math.min(...z)).toBeGreaterThan(-3);
      expect(z.at(-1)!).toBeGreaterThan(Math.min(...z) + 0.3);
      expect(result.impacts.some(({ hit }) => hit === "wall")).toBe(true);
    }
  });

  it("bounces lower each time, and comes to rest on the ground", () => {
    const result = simulate([ball(0, 2, 0)], [], [{ id: "ball", velocity: [0, 0, 0] }]);
    const y = motionOf(result, "ball").map((p) => p[1]);
    // Tiny movements as it settles don't count.
    const tops = y.filter(
      (v, i) => i > 0 && v > 0.02 && v > y[i - 1]! && v > (y[i + 1] ?? Infinity),
    );
    expect(tops.length).toBeGreaterThan(1);
    expect(tops[0]!).toBeLessThan(1.4);
    tops.slice(1).forEach((top, i) => expect(top).toBeLessThan(tops[i]!));
    expect(y.at(-1)!).toBeCloseTo(0, 1);
    for (const height of y) expect(height).toBeGreaterThan(-0.06);
  });

  it("knocks over a stack, and nothing is left floating", () => {
    const stack = [
      crate("a", -0.21),
      crate("b", 0.21),
      crate("top", 0, 0.4),
      crate("far", 0, 0, 6), // never touched
    ];
    const result = simulate(
      [...stack, ball(-2, 0.3, 0)],
      [],
      [{ id: "ball", velocity: [14, 1, 0] }],
    );
    const moved = result.motions.map(({ id }) => id);
    expect(moved).toContain("top");
    expect(moved).not.toContain("far");
    for (const { id, motion } of result.motions) {
      const [x, y, z, qx, qy, qz, qw] = motion.slice(-7) as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      const up = turned([0, id === "ball" ? 0.12 : 0.2, 0], [qx, qy, qz, qw]);
      const height = y + up[1];
      expect(Math.hypot(x, z)).toBeLessThan(20);
      // It's on the ground, or on top of another box.
      expect(height).toBeGreaterThan(0.1);
      expect(height).toBeLessThan(0.66);
    }
  });

  it("lets things fall when what they were on is pushed away", () => {
    const result = simulate(
      [crate("base", 0), crate("top", 0, 0.4)],
      [],
      [{ id: "base", velocity: [9, 0, 0] }],
    );
    const top = motionOf(result, "top");
    expect(top.at(-1)![1]).toBeLessThan(0.3);
  });

  it("always settles, smoothly, in a few seconds", () => {
    for (const velocity of [
      [12, 5, 3],
      [2, 0, 0],
      [0, 9, 0],
    ] as Vec3[]) {
      for (const item of [ball(0, 1, 0), { ...crate("ball", 0, 1) }]) {
        const path = motionOf(simulate([item], [], [{ id: "ball", velocity }]), "ball");
        expect(path.length * MOTION_STEP).toBeLessThan(4.6);
        const [a, b] = [path.at(-2)!, path.at(-1)!];
        const speed = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / MOTION_STEP;
        expect(speed).toBeLessThan(0.35);
      }
    }
  });

  it("gives exactly the same result for the same inputs", () => {
    const setup = (nudge: number) =>
      simulate(
        [crate("a", 0), crate("b", 0.42), crate("c", 0.2, 0.4), ball(-2, 0.5, nudge)],
        [solid("wall", [2, 0, 0], box(0.3, 2, 4))],
        [{ id: "ball", velocity: [9, 1, 0], spin: [0, 0, -5] }],
      );
    const first = JSON.stringify(setup(0));
    // Enough other runs that the saved result has been thrown away, so this is worked out again.
    for (let i = 1; i <= 61; i++)
      simulate([ball(i, 0.3, 0)], [], [{ id: "ball", velocity: [0, 1, 0] }]);
    expect(JSON.stringify(setup(0))).toBe(first);
    expect(JSON.stringify(setup(0.05))).not.toBe(first);
  });

  it("converts between angles and rotations", () => {
    for (const yaw of [0, 1, -2.5]) expect(yawOf(fromYaw(yaw))).toBeCloseTo(yaw);
    const [x, , z] = turned([0, 0, 1], fromYaw(Math.PI / 2));
    expect(x).toBeCloseTo(1);
    expect(z).toBeCloseTo(0);
  });
});
