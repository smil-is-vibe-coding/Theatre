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

export const BONES: Record<string, BoneDef> = {
  Hips: { parent: null, offset: [0, 0.86, 0] },
  Spine: { parent: "Hips", offset: [0, 0.1, 0] },
  Spine1: { parent: "Spine", offset: [0, 0.11, 0] },
  Spine2: { parent: "Spine1", offset: [0, 0.11, 0] },
  Neck: { parent: "Spine2", offset: [0, 0.16, 0] },
  Head: { parent: "Neck", offset: [0, 0.07, 0] },
  ...limbs("Left"),
  ...limbs("Right"),
};

export const BONE_NAMES = Object.keys(BONES);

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

/** World position of a bone in the rest pose. */
export function restPosition(name: string): Vec3 {
  const { parent, offset } = bone(name);
  return parent ? add(restPosition(parent), offset) : offset;
}

/** World transform of a bone under a pose (forward kinematics). */
export function poseTransform(pose: Pose, name: string): { position: Vec3; rotation: Quat } {
  const { parent, offset } = bone(name);
  const local = pose.rotations[name] ?? IDENTITY;
  if (!parent) return { position: pose.hips, rotation: local };
  const p = poseTransform(pose, parent);
  return {
    position: add(p.position, rotate(p.rotation, offset)),
    rotation: mul(p.rotation, local),
  };
}
