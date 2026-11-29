import { describe, expect, it } from "vitest";
import { CLIPS, WALK } from "./clips";
import { add, rotate, type Vec3 } from "./math";
import { ANKLE_HEIGHT, BONE_NAMES, poseTransform, restPosition } from "./skeleton";

const BALL: Vec3 = [0, -ANKLE_HEIGHT, 0.12];
const HEEL: Vec3 = [0, -ANKLE_HEIGHT, -0.05];

/** World position of a point on the left sole while walking forward at the clip's own speed. */
function solePoint(phase: number, point: Vec3): Vec3 {
  const foot = poseTransform(CLIPS.walk!.pose(phase * WALK.duration), "LeftFoot");
  return add(add(foot.position, rotate(foot.rotation, point)), [0, 0, phase * WALK.strideLength]);
}

describe("humanoid rig", () => {
  it("stands with its feet on the ground", () => {
    expect(restPosition("LeftFoot")[1]).toBeCloseTo(ANKLE_HEIGHT);
    expect(restPosition("LeftArm")[0]).toBeGreaterThan(0);
  });

  it("only animates bones that exist", () => {
    for (const clip of Object.values(CLIPS)) {
      for (const name of Object.keys(clip.pose(0.5).rotations)) expect(BONE_NAMES).toContain(name);
    }
  });
});

describe("walk clip", () => {
  it("does not slide the planted foot", () => {
    // Flat-footed through mid-stance, then rolling over the ball until toe-off.
    const xs = [];
    for (let p = 0.13; p < WALK.stance - 0.01; p += 0.01) xs.push(solePoint(p, BALL));
    for (const p of xs) {
      expect(Math.abs(p[2] - xs[0]![2])).toBeLessThan(0.003);
      expect(Math.abs(p[1])).toBeLessThan(0.003);
    }
  });

  it("never pushes a foot through the floor", () => {
    for (let p = 0; p < 1; p += 0.01) {
      expect(solePoint(p, BALL)[1]).toBeGreaterThan(-0.003);
      expect(solePoint(p, HEEL)[1]).toBeGreaterThan(-0.003);
    }
  });
});

describe("looping clips", () => {
  it("end where they start", () => {
    for (const clip of Object.values(CLIPS).filter((c) => c.loop)) {
      for (const bone of ["Head", "LeftHand", "RightHand", "LeftFoot", "RightFoot"]) {
        const a = poseTransform(clip.pose(0), bone).position;
        const b = poseTransform(clip.pose(clip.duration - 1e-7), bone).position;
        a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 3));
      }
    }
  });
});
