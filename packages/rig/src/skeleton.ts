import { DEFAULT_BODY, type Body } from "./body";
import { FINGER_SIZES, FINGERS, fingerBone } from "./hand";
import { add, IDENTITY, mul, rotate, type Quat, type Vec3 } from "./math";

/**
 * The shared humanoid rig: Mixamo bone names, T-pose, every rest rotation identity.
 * Y up, facing +Z, so the character's left is +X. Feet rest on y = 0.
 */
interface BoneDef {
  parent: string | null;
  /** Offset from the parent bone, in meters. */
  offset: Vec3;
}

const limbs = (side: "Left" | "Right"): Record<string, BoneDef> => {
  const s = side === "Left" ? 1 : -1;
  return {
    [`${side}Shoulder`]: { parent: "Spine2", offset: [s * 0.05, 0.1, 0] },
    [`${side}Arm`]: { parent: `${side}Shoulder`, offset: [s * 0.125, 0, 0] },
    [`${side}ForeArm`]: { parent: `${side}Arm`, offset: [s * 0.25, 0, 0] },
    [`${side}Hand`]: { parent: `${side}ForeArm`, offset: [s * 0.23, 0, 0] },
    [`${side}UpLeg`]: { parent: "Hips", offset: [s * 0.095, -0.04, 0] },
    [`${side}Leg`]: { parent: `${side}UpLeg`, offset: [0, -0.39, 0] },
    [`${side}Foot`]: { parent: `${side}Leg`, offset: [0, -0.36, 0] },
    [`${side}ToeBase`]: { parent: `${side}Foot`, offset: [0, -0.045, 0.12] },
  };
};

/** Two bones for each finger. */
const fingers = (side: "Left" | "Right"): Record<string, BoneDef> => {
  const s = side === "Left" ? 1 : -1;
  return Object.fromEntries(
    FINGERS.flatMap((finger): [string, BoneDef][] => {
      const { base, along, lengths } = FINGER_SIZES[finger];
      const second = along.map((v) => v * lengths[0]) as Vec3;
      const mirror = ([x, y, z]: Vec3): Vec3 => [s * x, y, z];
      const knuckle = fingerBone(side, finger, 1);
      return [
        [knuckle, { parent: `${side}Hand`, offset: mirror(base) }],
        [fingerBone(side, finger, 2), { parent: knuckle, offset: mirror(second) }],
      ];
    }),
  );
};

/** Offsets from the head, in meters. */
const FACE_BONES: Record<string, BoneDef> = Object.fromEntries(
  (
    [
      ["LeftEye", 0.056, 0.148, 0.14],
      ["RightEye", -0.056, 0.148, 0.14],
      ["LeftBrow", 0.056, 0.196, 0.142],
      ["RightBrow", -0.056, 0.196, 0.142],
      ["LeftCheek", 0.088, 0.097, 0.121],
      ["RightCheek", -0.088, 0.097, 0.121],
      ["MouthSmile", 0, 0.066, 0.139],
      ["MouthFlat", 0, 0.066, 0.139],
      ["MouthSad", 0, 0.066, 0.139],
      ["MouthOpen", 0, 0.062, 0.137],
    ] as const
  ).map(([name, x, y, z]) => [name, { parent: "Head", offset: [x, y, z] }]),
);
export const FACE_BONE_NAMES = Object.keys(FACE_BONES);

export const BONES: Record<string, BoneDef> = {
  Hips: { parent: null, offset: [0, 0.86, 0] },
  Spine: { parent: "Hips", offset: [0, 0.1, 0] },
  Spine1: { parent: "Spine", offset: [0, 0.11, 0] },
  Spine2: { parent: "Spine1", offset: [0, 0.11, 0] },
  Neck: { parent: "Spine2", offset: [0, 0.16, 0] },
  Head: { parent: "Neck", offset: [0, 0.07, 0] },
  ...limbs("Left"),
  ...limbs("Right"),
  ...fingers("Left"),
  ...fingers("Right"),
  // Parts of the face. Expressions move and scale these, and clips leave them alone.
  ...FACE_BONES,
};

export const BONE_NAMES = Object.keys(BONES);

/** Bones that a gesture leaves alone while someone is sitting or walking. */
const LOWER_BODY = /^(Hips|(Left|Right)(UpLeg|Leg|Foot|ToeBase))$/;
export const isUpperBody = (name: string): boolean => !LOWER_BODY.test(name);

export const UPPER_ARM = 0.25;
export const FOREARM = 0.23;
export const THIGH = 0.39;
export const SHIN = 0.36;
export const ANKLE_HEIGHT = 0.07;

/** One frame of animation. Bones that are left out stay in their rest pose. */
export interface Pose {
  hips: Vec3;
  rotations: Record<string, Quat>;
}

function bone(name: string): BoneDef {
  const def = BONES[name];
  if (!def) throw new Error(`Unknown bone: ${name}`);
  return def;
}

/** A bone's offset from its parent, for someone's body. It's in meters, before scaling. */
export function boneOffset(name: string, { shoulders, hips }: Body): Vec3 {
  const [x, y, z] = bone(name).offset;
  if (shoulders !== 0 && /^(Left|Right)Arm$/.test(name))
    return [x + Math.sign(x) * shoulders, y, z];
  if (hips !== 0 && /^(Left|Right)UpLeg$/.test(name)) return [x + Math.sign(x) * hips, y, z];
  return [x, y, z];
}

/** World position of a bone in the rest pose. */
export function restPosition(name: string): Vec3 {
  const { parent, offset } = bone(name);
  return parent ? add(restPosition(parent), offset) : offset;
}

/** Where a bone is under a pose (forward kinematics), in meters before the body is scaled. */
export function poseTransform(
  pose: Pose,
  name: string,
  body: Body = DEFAULT_BODY,
): { position: Vec3; rotation: Quat } {
  const { parent } = bone(name);
  const offset = boneOffset(name, body);
  const local = pose.rotations[name] ?? IDENTITY;
  if (!parent) return { position: pose.hips, rotation: local };
  const p = poseTransform(pose, parent, body);
  return {
    position: add(p.position, rotate(p.rotation, offset)),
    rotation: mul(p.rotation, local),
  };
}
