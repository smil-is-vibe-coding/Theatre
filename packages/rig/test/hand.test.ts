import { describe, expect, it } from "vitest";
import {
  aimHand,
  BONE_NAMES,
  fingerBone,
  FINGER_SIZES,
  fingerRotations,
  FINGERS,
  HAND_SHAPES,
  pageAngles,
  poseTransform,
  rotate,
  wrapAround,
  type HandShape,
  type Vec3,
} from "../src/index";

const SIDES = ["Left", "Right"] as const;

/** Where the last joint of a finger is, compared with the wrist. */
function joint(side: "Left" | "Right", shape: HandShape, finger: (typeof FINGERS)[number]): Vec3 {
  const pose = { hips: [0, 0, 0] as Vec3, rotations: fingerRotations(side, shape) };
  const wrist = poseTransform(pose, `${side}Hand`).position;
  const { position } = poseTransform(pose, fingerBone(side, finger, 2));
  return position.map((v, i) => v - wrist[i]!) as Vec3;
}

it("has two bones in each of ten fingers", () => {
  const bones = SIDES.flatMap((side) =>
    FINGERS.flatMap((finger) => [fingerBone(side, finger, 1), fingerBone(side, finger, 2)]),
  );
  expect(new Set(bones).size).toBe(20);
  expect(BONE_NAMES).toEqual(expect.arrayContaining(bones));
});

it("bends both hands toward their palms, as mirror images", () => {
  for (const shape of Object.values(HAND_SHAPES)) {
    for (const finger of FINGERS) {
      const [x, y, z] = joint("Left", shape, finger);
      const right = joint("Right", shape, finger);
      [-x, y, z].forEach((v, i) => expect(right[i]).toBeCloseTo(v));
    }
  }
  // The palm faces down at rest.
  expect(joint("Left", HAND_SHAPES.fist, "middle")[1]).toBeLessThan(-0.03);
  expect(joint("Left", HAND_SHAPES.open, "middle")[1]).toBeGreaterThan(-0.01);
});

it("points the fingers and palm where they're asked to", () => {
  for (const side of SIDES) {
    const turn = aimHand(side, { fingers: [0, 1, 0], palm: [0, 0, 1] });
    const s = side === "Left" ? 1 : -1;
    rotate(turn, [s, 0, 0]).forEach((v, i) => expect(v).toBeCloseTo([0, 1, 0][i]!));
    rotate(turn, [0, -1, 0]).forEach((v, i) => expect(v).toBeCloseTo([0, 0, 1][i]!));
    // With both palms facing forward, the thumbs point toward each other.
    expect(rotate(turn, [0, 0, 1])[0]).toBeCloseTo(-s);
  }
});

it("brings the thumb and first finger together for an OK sign", () => {
  const pose = { hips: [0, 0, 0] as Vec3, rotations: fingerRotations("Left", HAND_SHAPES.ok) };
  // The middle of each rounded fingertip.
  const [a, b] = (["thumb", "index"] as const).map((finger) => {
    const { along, lengths, radius } = FINGER_SIZES[finger];
    const { position, rotation } = poseTransform(pose, fingerBone("Left", finger, 2));
    const length = lengths[1] - radius * 0.9;
    const tip = rotate(rotation, along.map((v) => v * length) as Vec3);
    return tip.map((v, i) => v + position[i]!);
  });
  const { thumb, index } = FINGER_SIZES;
  const apart = Math.hypot(...a!.map((v, i) => v - b![i]!));
  expect(apart).toBeLessThan((thumb.radius + index.radius) * 0.95);
  // They touch, but don't go through each other.
  expect(apart).toBeGreaterThan((thumb.radius + index.radius) * 0.7);
});

describe("wrapAround", () => {
  it("closes less around thicker things", () => {
    const bend = (radius: number) => {
      const [first, second] = wrapAround(radius).middle;
      return first + second;
    };
    expect(bend(0.005)).toBeGreaterThan(bend(0.03));
    expect(bend(0.03)).toBeGreaterThan(bend(0.06));
  });
});

it("turns a page all the way over, and bends it on the way", () => {
  const spread = (page: number) => {
    const angles = pageAngles(page);
    return Math.max(...angles) - Math.min(...angles);
  };
  expect(spread(0)).toBeCloseTo(0);
  expect(spread(1)).toBeCloseTo(0);
  expect(spread(0.5)).toBeGreaterThan(0.5);
  expect(pageAngles(1)[0]! + pageAngles(0)[0]!).toBeCloseTo(Math.PI);
});
