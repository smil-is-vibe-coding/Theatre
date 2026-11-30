import { describe, expect, it } from "vitest";
import { CLIPS, RUN, SEAT, WALK } from "./clips";
import {
  add,
  ANKLE_HEIGHT,
  BONE_NAMES,
  poseTransform,
  restPosition,
  rotate,
  type Vec3,
} from "@theatre/rig";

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

describe("every clip", () => {
  it.each(Object.entries(CLIPS))("%s keeps both feet above the floor", (_, clip) => {
    for (let i = 0; i <= 60; i++) {
      const pose = clip.pose((i / 60) * clip.duration);
      for (const side of ["Left", "Right"]) {
        const foot = poseTransform(pose, `${side}Foot`);
        for (const point of [BALL, HEEL]) {
          expect(add(foot.position, rotate(foot.rotation, point))[1]).toBeGreaterThan(-0.003);
        }
      }
    }
  });

  it.each(Object.entries(CLIPS))("%s has no sudden jumps", (_, clip) => {
    const step = 1 / 120;
    for (let t = step; t <= clip.duration; t += step) {
      for (const bone of ["Head", "LeftHand", "RightHand", "LeftFoot", "RightFoot"]) {
        const a = poseTransform(clip.pose(t - step), bone).position;
        const b = poseTransform(clip.pose(t), bone).position;
        expect(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).toBeLessThan(0.08); // 9.6 m/s
      }
    }
  });

  it.each(
    Object.entries(CLIPS).filter(
      ([name, c]) => !c.loop && !/^((sit|stand)_|fall_back|get_up)/.test(name),
    ),
  )("%s starts and ends standing", (_, clip) => {
    for (const t of [0, clip.duration]) {
      for (const bone of ["Head", "LeftHand", "RightHand", "LeftFoot"]) {
        const a = poseTransform(clip.pose(t), bone).position;
        const b = poseTransform(CLIPS.idle!.pose(t), bone).position;
        a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 3));
      }
    }
  });
});

describe("clap", () => {
  it("brings the wrists together without crossing them", () => {
    const { pose, duration } = CLIPS.clap!;
    const gap = (t: number) =>
      poseTransform(pose(t), "LeftHand").position[0] -
      poseTransform(pose(t), "RightHand").position[0];
    expect(gap(0)).toBeCloseTo(0.13, 2);
    expect(gap(duration / 2)).toBeCloseTo(0.33, 2);
  });
});

describe("dance", () => {
  it("keeps the balls of the feet in place while the hips sway", () => {
    const ball = (t: number) => {
      const foot = poseTransform(CLIPS.dance!.pose(t), "LeftFoot");
      return add(foot.position, rotate(foot.rotation, BALL));
    };
    const start = ball(0);
    for (let t = 0; t < 4; t += 0.05) {
      ball(t).forEach((v, i) => expect(Math.abs(v - start[i]!)).toBeLessThan(0.004));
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

describe("sound cues", () => {
  const cues = (clip: string, sound: string) =>
    CLIPS[clip]!.cues!.filter((cue) => cue.sound === sound).map((cue) => cue.at);
  const lowest = (clip: string, at: number, side: string) => {
    const foot = poseTransform(CLIPS[clip]!.pose(at * CLIPS[clip]!.duration), `${side}Foot`);
    const heights = [BALL, HEEL].map((p) => add(foot.position, rotate(foot.rotation, p))[1]);
    return Math.min(...heights);
  };

  it("play footsteps as each heel touches down", () => {
    const [left, right] = cues("walk", "footstep");
    for (const [side, at] of [
      ["Left", left!],
      ["Right", right!],
    ] as const) {
      expect(lowest("walk", at, side)).toBeCloseTo(0, 2);
      expect(lowest("walk", (at + 0.9) % 1, side)).toBeGreaterThan(0.01); // still in the air
    }
  });

  it("play claps when the hands are closest", () => {
    const gap = (at: number) => {
      const pose = CLIPS.clap!.pose(at * CLIPS.clap!.duration);
      const [a, b] = ["LeftHand", "RightHand"].map((hand) => poseTransform(pose, hand).position);
      return a![0] - b![0];
    };
    const closest = Math.min(...Array.from({ length: 50 }, (_, i) => gap(i / 50)));
    for (const at of cues("clap", "clap")) expect(gap(at)).toBeCloseTo(closest, 5);
  });

  it("play jumps at takeoff and landing", () => {
    const [takeoff] = cues("jump", "jump");
    const [landing] = cues("jump", "land");
    for (const at of [takeoff!, landing!]) expect(lowest("jump", at, "Left")).toBeCloseTo(0, 3);
    expect(lowest("jump", takeoff! + 0.03, "Left")).toBeGreaterThan(0.02);
    expect(lowest("jump", landing! - 0.03, "Left")).toBeGreaterThan(0.02);
  });

  it("play dance steps when a lifted heel is back on the floor", () => {
    const heel = (at: number, side: string) => {
      const { position, rotation } = poseTransform(CLIPS.dance!.pose(at * 4), `${side}Foot`);
      return add(position, rotate(rotation, HEEL))[1];
    };
    for (const at of cues("dance", "footstep")) {
      const before = (at + 0.97) % 1;
      expect(Math.max(heel(at, "Left"), heel(at, "Right"))).toBeCloseTo(0, 2);
      expect(Math.max(heel(before, "Left"), heel(before, "Right"))).toBeGreaterThan(0.005);
    }
  });
});

describe("run clip", () => {
  it("does not slide the planted foot, and leaves the ground between steps", () => {
    const ball = (phase: number, side = "Left") => {
      const { position, rotation } = poseTransform(
        CLIPS.run!.pose(phase * RUN.duration),
        `${side}Foot`,
      );
      return add(position, rotate(rotation, BALL));
    };
    const start = ball(0.1)[2] + 0.1 * RUN.strideLength;
    for (let p = 0.1; p < RUN.stance; p += 0.01) {
      expect(Math.abs(ball(p)[2] + p * RUN.strideLength - start)).toBeLessThan(0.02);
    }
    expect(Math.min(ball(0.4)[1], ball(0.4, "Right")[1])).toBeGreaterThan(0.02);
  });
});

describe("falling over", () => {
  const at = (clip: string, t: number, bone: string) =>
    poseTransform(CLIPS[clip]!.pose(t), bone).position;

  it("joins up with standing and lying down", () => {
    const same = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 2));
    for (const bone of ["Head", "LeftHand", "RightHand", "LeftFoot"]) {
      same(at("fall_back", 0, bone), at("idle", 0, bone));
      same(at("fall_back", CLIPS.fall_back!.duration, bone), at("lie", 0, bone));
      same(at("get_up", 0, bone), at("lie", 0, bone));
      same(at("get_up", CLIPS.get_up!.duration, bone), at("idle", 0, bone));
    }
  });

  it("ends up flat on their back, without going through the floor", () => {
    expect(at("lie", 0, "Head")[1]).toBeLessThan(0.35);
    expect(at("lie", 0, "Head")[2]).toBeLessThan(-0.9);
    for (const clip of ["fall_back", "lie", "get_up"]) {
      for (let i = 0; i <= 40; i++) {
        const t = (i / 40) * CLIPS[clip]!.duration;
        for (const bone of ["Hips", "Spine2", "Head", "LeftHand", "RightHand", "LeftLeg"]) {
          expect(at(clip, t, bone)[1], `${bone} at ${t}s of ${clip}`).toBeGreaterThan(0.02);
        }
      }
    }
  });

  it("never jumps from one frame to the next", () => {
    for (const clip of ["fall_back", "get_up"]) {
      for (let t = 0; t < CLIPS[clip]!.duration; t += 1 / 60) {
        for (const bone of ["Hips", "Head", "LeftFoot"]) {
          const [a, b] = [at(clip, t, bone), at(clip, t + 1 / 60, bone)];
          expect(Math.hypot(...a.map((v, i) => v - b[i]!))).toBeLessThan(0.16);
        }
      }
    }
  });
});

describe("sitting", () => {
  it("puts the hips on the seat, without moving the feet", () => {
    const feet = poseTransform(CLIPS.idle!.pose(0), "LeftFoot").position;
    for (const [clip, t] of [
      ["sit_down", 0.6],
      ["sit_down", CLIPS.sit_down!.duration],
      ["sit_idle", 1],
      ["stand_up", 0.7],
    ] as const) {
      const foot = poseTransform(CLIPS[clip]!.pose(t), "LeftFoot").position;
      foot.forEach((v, i) => expect(v).toBeCloseTo(feet[i]!, 2));
    }
    const { hips } = CLIPS.sit_idle!.pose(0);
    expect(hips[1]).toBeCloseTo(SEAT.height + SEAT.hipsAbove, 2);
    expect(hips[2]).toBeCloseTo(-SEAT.back, 2);
  });

  it("goes smoothly from standing to sitting and back", () => {
    for (const bone of ["Head", "LeftHand", "RightHand"]) {
      const at = (clip: string, t: number) => poseTransform(CLIPS[clip]!.pose(t), bone).position;
      const same = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 2));
      const { duration } = CLIPS.sit_down!;
      same(at("sit_down", 0), at("idle", 0));
      same(at("sit_down", duration), at("sit_idle", 0));
      same(at("stand_up", 0), at("sit_idle", 0));
      same(at("stand_up", duration), at("idle", 0));
    }
  });
});
