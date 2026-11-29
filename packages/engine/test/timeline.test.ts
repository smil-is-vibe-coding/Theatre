import { describe, expect, it } from "vitest";
import { FrameClock } from "../src/timeline/clock";
import { walkDistance } from "../src/timeline/easing";
import { HELLO_DURATION, helloAt, MARK_A, MARK_B } from "../src/timeline/hello";

describe("FrameClock", () => {
  it("derives time from the frame number", () => {
    const clock = new FrameClock(30, 5);
    expect(clock.frameCount).toBe(150);
    expect(clock.timeOf(0)).toBe(0);
    expect(clock.timeOf(149)).toBe(149 / 30);
  });

  it("rejects frames that do not exist", () => {
    const clock = new FrameClock(30, 5);
    for (const frame of [-1, 150, 0.5]) expect(() => clock.timeOf(frame)).toThrow(RangeError);
  });

  it("loops the preview", () => {
    expect(new FrameClock(30, 5).frameAt(5.1)).toBe(3);
  });
});

describe("walkDistance", () => {
  it("starts and stops at rest and covers the whole distance", () => {
    const at = (t: number) => walkDistance(t, 2, 0.5, 3);
    expect(at(-1)).toBe(0);
    expect(at(0)).toBe(0);
    expect(at(1)).toBeCloseTo(1.5);
    expect(at(9)).toBeCloseTo(3);
    expect(at(0.01)).toBeLessThan(0.001);
    // No jumps where the speed changes.
    for (const t of [0.5, 1.5]) expect(at(t + 1e-6) - at(t - 1e-6)).toBeLessThan(1e-5);
  });
});

describe("hello demo", () => {
  const clock = new FrameClock(30, HELLO_DURATION);
  const frames = Array.from({ length: clock.frameCount }, (_, i) => helloAt(clock.timeOf(i)));

  it("walks from A to B without going backward", () => {
    expect(frames[0]!.actor.x).toBeCloseTo(MARK_A);
    expect(frames.at(-1)!.actor.x).toBeCloseTo(MARK_B);
    frames.slice(1).forEach((f, i) => {
      expect(f.actor.x).toBeGreaterThanOrEqual(frames[i]!.actor.x);
    });
  });

  it("ends up waving at the camera", () => {
    const { actor } = helloAt(4);
    expect(actor.yaw).toBeCloseTo(0);
    expect(actor.clips.map((c) => c.name)).toEqual(["wave"]);
  });

  it("always blends to a full pose", () => {
    for (const { actor } of frames) {
      expect(actor.clips.reduce((sum, c) => sum + c.weight, 0)).toBeCloseTo(1);
      for (const c of actor.clips) expect(c.weight).toBeGreaterThan(0);
    }
  });
});
