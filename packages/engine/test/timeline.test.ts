import { describe, expect, it } from "vitest";
import { FrameClock } from "../src/timeline/clock";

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

  it("always has at least one frame", () => {
    expect(new FrameClock(1, 0.1).frameCount).toBe(1);
  });
});
