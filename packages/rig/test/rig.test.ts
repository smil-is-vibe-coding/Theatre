import { describe, expect, it } from "vitest";
import {
  ARM_REACH,
  BONES,
  FACE_BONE_NAMES,
  FACE_NAMES,
  reachWith,
  solveFace,
  solvePeople,
  type PartBlends,
  type Person,
  type Pose,
  type Target,
  type Vec3,
} from "../src/index";
// The real clips, so that these tests cover what people actually do.
import { CLIPS } from "../../../tools/humanoid/clips";

const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const palm = (side: "Left" | "Right"): Vec3 => [side === "Left" ? 0.055 : -0.055, 0, 0];
const done = <T>(to: T) => ({ from: null, to, u: 1 });

function person(id: string, x: number, z: number, yaw: number, parts: PartBlends, pose?: Pose) {
  return { id, x, z, yaw, parts, time: 0, pose: pose ?? CLIPS.idle!.pose(0) } satisfies Person;
}

describe("reachWith", () => {
  it("puts the wrist exactly on any target within reach", () => {
    for (const side of ["Left", "Right"] as const) {
      for (const target of [
        [0.1, -0.3, 0.2],
        [-0.2, 0.2, 0.3],
        [0.02, -0.46, 0.01],
        [0.3, 0.3, -0.1],
      ] as Vec3[]) {
        const { arm, foreArm } = reachWith(side, target);
        const pose: Pose = {
          hips: BONES.Hips!.offset,
          rotations: { [`${side}Arm`]: arm, [`${side}ForeArm`]: foreArm },
        };
        const { locate } = solvePeople([person("a", 0, 0, 0, {}, pose)]).get("a")!;
        const shoulder = locate(`${side}Arm`);
        const wrist = locate(`${side}Hand`);
        target.forEach((v, i) => expect(wrist[i]! - shoulder[i]!).toBeCloseTo(v, 3));
      }
    }
  });

  it("points toward targets that are too far away", () => {
    const { arm, foreArm } = reachWith("Left", [0, 0, 5]);
    for (const q of [arm, foreArm]) expect(q.every(Number.isFinite)).toBe(true);
    expect(ARM_REACH).toBeLessThan(0.5);
  });
});

describe("touching", () => {
  const meet = (
    id: string,
    side: "Left" | "Right",
    height: "low" | "middle" | "high" = "low",
  ): { reach: Target } => ({ reach: { type: "meet", with: id, side, height } });
  const handGap = (
    people: Person[],
    [a, sideA]: [string, "Left" | "Right"],
    [b, sideB]: [string, "Left" | "Right"],
  ) => {
    const solved = solvePeople(people);
    return distance(
      solved.get(a)!.locate(`${sideA}Hand`, palm(sideA)),
      solved.get(b)!.locate(`${sideB}Hand`, palm(sideB)),
    );
  };

  it.each([
    ["standing", "idle"],
    ["sitting", "sit_idle"],
    ["walking", "walk"],
    ["dancing", "dance"],
  ])("holds hands side by side while %s", (_, clip) => {
    for (const gap of [0.6, 0.72, 0.85]) {
      for (let i = 0; i < 8; i++) {
        const pose = CLIPS[clip]!.pose((i / 8) * CLIPS[clip]!.duration);
        const people = [
          person("a", -gap / 2, 0, 0, { left_arm: done(meet("b", "Right")) }, pose),
          person("b", gap / 2, 0, 0, { right_arm: done(meet("a", "Left")) }, pose),
        ];
        expect(handGap(people, ["a", "Left"], ["b", "Right"])).toBeLessThan(0.09);
      }
    }
  });

  it("holds both hands face to face, wherever the pair is", () => {
    for (const turn of [0, 1, 2.5, -2]) {
      const at = (d: number): [number, number] => [3 + Math.sin(turn) * d, 1 + Math.cos(turn) * d];
      const people = [
        person("a", ...at(-0.35), turn, {
          left_arm: done(meet("b", "Right", "middle")),
          right_arm: done(meet("b", "Left", "middle")),
        }),
        person("b", ...at(0.35), turn + Math.PI, {
          left_arm: done(meet("a", "Right", "middle")),
          right_arm: done(meet("a", "Left", "middle")),
        }),
      ];
      expect(handGap(people, ["a", "Left"], ["b", "Right"])).toBeLessThan(0.09);
      expect(handGap(people, ["a", "Right"], ["b", "Left"])).toBeLessThan(0.09);
    }
  });

  it("doesn't depend on the order people are listed in", () => {
    const people = [
      person("a", -0.35, 0, 0, { left_arm: done(meet("b", "Right")) }),
      person("b", 0.35, 0, 0.3, { right_arm: done(meet("a", "Left")), torso: done({ lean: 20 }) }),
    ];
    const first = solvePeople(people).get("a")!.pose;
    const second = solvePeople([...people].reverse()).get("a")!.pose;
    expect(second).toEqual(first);
  });

  it("touches a shoulder with the palm", () => {
    const reach: Target = { type: "touch", of: "b", point: "right_shoulder" };
    const people = [
      person("a", -0.65, 0, 0, { left_arm: done({ reach }) }),
      person("b", 0, 0, 0, {}),
    ];
    const solved = solvePeople(people);
    const hand = solved.get("a")!.locate("LeftHand", palm("Left"));
    expect(distance(hand, solved.get("b")!.locate("Spine2", [-0.17, 0.16, 0]))).toBeLessThan(0.07);
  });
});

describe("posture", () => {
  const solve = (parts: PartBlends, pose?: Pose) =>
    solvePeople([person("a", 0, 0, 0, parts, pose)]).get("a")!;
  const normal = solve({});

  it("keeps the feet still while crouching and swaying", () => {
    const { locate } = solve({ body: done({ crouch: 0.3, sway: 0.08 }) });
    for (const foot of ["LeftFoot", "RightFoot"]) {
      expect(distance(locate(foot), normal.locate(foot))).toBeLessThan(0.005);
    }
    expect(normal.locate("Hips")[1] - locate("Hips")[1]).toBeCloseTo(0.3);
  });

  it("uses each person's own right, and natural directions", () => {
    // Facing +Z, someone's own right is toward -X.
    expect(solve({ torso: done({ side: 20 }) }).locate("Head")[0]).toBeLessThan(-0.05);
    expect(solve({ torso: done({ lean: 30 }) }).locate("Head")[2]).toBeGreaterThan(0.1);
    const face = solve({ head: done({ turn: 40 }) });
    expect(face.locate("Head", [0, 0, 1])[0] - face.locate("Head")[0]).toBeLessThan(-0.4);
    expect(solve({ head: done({ nod: 30 }) }).locate("Head", [0, 0, 1])[1]).toBeLessThan(1.2);
    const raised = solve({ right_arm: done({ out: 90 }) });
    expect(raised.locate("RightHand")[0]).toBeLessThan(-0.6);
    expect(raised.locate("RightHand")[1]).toBeCloseTo(raised.locate("RightArm")[1], 1);
    expect(solve({ left_arm: done({ forward: 90 }) }).locate("LeftHand")[2]).toBeGreaterThan(0.4);
    expect(solve({ left_leg: done({ forward: 60 }) }).locate("LeftFoot")[2]).toBeGreaterThan(0.5);
  });

  it("blends smoothly from the animation", () => {
    const at = (u: number) =>
      solve({ right_arm: { from: null, to: { out: 120 }, u } }).locate("RightHand");
    expect(distance(at(0), normal.locate("RightHand"))).toBeLessThan(1e-6);
    for (let u = 0.05; u <= 1; u += 0.05) {
      expect(distance(at(u), at(u - 0.05))).toBeLessThan(0.1);
    }
  });

  it("looks at things, but never turns the head too far", () => {
    const looking = (at: Vec3) => {
      const look = solve({ head: done({ look: { type: "world", at } }) });
      const eyes = look.locate("Head", [0, 0.148, 0]);
      const front = look.locate("Head", [0, 0.148, 1]);
      const aim = [0, 1, 2].map((i) => front[i]! - eyes[i]!) as Vec3;
      const wanted = [0, 1, 2].map((i) => at[i]! - eyes[i]!) as Vec3;
      const dot = aim.reduce((sum, v, i) => sum + v * wanted[i]!, 0);
      return (Math.acos(Math.min(1, dot / Math.hypot(...wanted))) * 180) / Math.PI;
    };
    for (const target of [
      [2, 1.5, 2],
      [-1, 0.8, 3],
      [0, 2, 4],
    ] as Vec3[]) {
      expect(looking(target)).toBeLessThan(6);
    }
    expect(looking([0, 1.5, -5])).toBeGreaterThan(90);
  });
});

describe("solveFace", () => {
  it.each(FACE_NAMES)("%s moves every part of the face, and shows one mouth", (name) => {
    const face = solveFace({ from: name, to: name, u: 1, speech: 0, blink: 0 });
    expect(Object.keys(face).sort()).toEqual([...FACE_BONE_NAMES].sort());
    const mouths = Object.entries(face).filter(
      ([bone, { scale }]) => bone.startsWith("Mouth") && scale[0] > 0.1 && scale[1] > 0.1,
    );
    expect(mouths).toHaveLength(1);
  });

  it("opens the mouth to speak, and closes the eyes to blink", () => {
    const face = (speech: number, blink: number) =>
      solveFace({ from: "neutral", to: "neutral", u: 1, speech, blink });
    expect(face(0.8, 0).MouthOpen!.scale[1]).toBeGreaterThan(0.7);
    expect(face(0.8, 0).MouthSmile!.scale[0]).toBeLessThan(0.01);
    expect(face(0, 1).LeftEye!.scale[1]).toBeLessThan(0.2);
  });

  it("squeezes the eyes and widens the mouth to laugh, whatever the expression", () => {
    for (const name of FACE_NAMES) {
      const face = (laugh: number) =>
        solveFace({ from: name, to: name, u: 1, speech: 0.9, laugh, blink: 0 });
      expect(face(1).LeftEye!.scale[1]).toBeLessThan(0.35);
      expect(face(1).MouthOpen!.scale[0]).toBeGreaterThan(face(0).MouthOpen!.scale[0] * 1.5);
    }
  });
});
