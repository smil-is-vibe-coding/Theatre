import { clamp01, deg, lerp, mul, rotate, rotX, rotY, rotZ, smoothstep } from "./math";
import type { Quat, Vec3 } from "./math";
import { ANKLE_HEIGHT, BONES, SHIN, THIGH, type Pose } from "./skeleton";

export interface Clip {
  duration: number;
  loop: boolean;
  /** Ground covered by one loop, in meters. Locomotion clips only. */
  strideLength?: number;
  pose: (t: number) => Pose;
}

type Side = "Left" | "Right";
const HIPS_REST = BONES.Hips!.offset;
const HIP_JOINT_Y = BONES.LeftUpLeg!.offset[1];
const TAU = Math.PI * 2;

// --- Arms ---------------------------------------------------------------------------------

/** Arm hanging at the side. Positive `swing` is forward; `spread` is away from the body. */
function arm(side: Side, swing: number, spread: number, elbow: number): Record<string, Quat> {
  const s = side === "Left" ? 1 : -1;
  return {
    [`${side}Arm`]: mul(rotX(-swing), rotZ(-s * (Math.PI / 2 - spread))),
    [`${side}ForeArm`]: rotY(-s * elbow),
  };
}

// --- Legs ---------------------------------------------------------------------------------

/** Where the sole meets the floor, relative to the ankle, for a rolling foot. */
const BALL: Vec3 = [0, -ANKLE_HEIGHT, 0.12];
const HEEL: Vec3 = [0, -ANKLE_HEIGHT, -0.05];

interface Foot {
  /** Forward position of the flat foot's ankle, relative to the hips. */
  z: number;
  lift: number;
  /** Positive raises the heel (pivot on the ball); negative raises the toe (pivot on the heel). */
  pitch: number;
}

/** Two-bone IK in the side plane. `hipsY` is the height of the Hips bone. */
function leg(side: Side, hipsY: number, foot: Foot): Record<string, Quat> {
  const pivot = foot.pitch > 0 ? BALL : HEEL;
  const turned = rotate(rotX(foot.pitch), pivot);
  const ankleY = foot.lift - turned[1];
  const ankleZ = foot.z + pivot[2] - turned[2];

  const down = hipsY + HIP_JOINT_Y - ankleY;
  const reach = Math.min(Math.hypot(down, ankleZ), THIGH + SHIN - 1e-4);
  const cosHip = (THIGH ** 2 + reach ** 2 - SHIN ** 2) / (2 * THIGH * reach);
  const cosKnee = (THIGH ** 2 + SHIN ** 2 - reach ** 2) / (2 * THIGH * SHIN);
  const thigh = -(Math.atan2(ankleZ, down) + Math.acos(cosHip));
  const knee = Math.PI - Math.acos(cosKnee);
  return {
    [`${side}UpLeg`]: rotX(thigh),
    [`${side}Leg`]: rotX(knee),
    [`${side}Foot`]: rotX(foot.pitch - thigh - knee),
  };
}

// --- Idle ---------------------------------------------------------------------------------

const IDLE_DURATION = 3;

function idlePose(t: number): Pose {
  const breath = Math.sin((TAU * t) / IDLE_DURATION);
  const hipsY = HIPS_REST[1] - 0.012 + 0.003 * breath;
  const flat: Foot = { z: 0, lift: 0, pitch: 0 };
  return {
    hips: [0, hipsY, 0],
    rotations: {
      ...leg("Left", hipsY, flat),
      ...leg("Right", hipsY, flat),
      Spine1: rotX(deg(0.8 * breath)),
      Spine2: rotX(deg(-1.4 * breath)),
      Head: rotX(deg(0.8 * breath)),
      ...arm("Left", deg(3 + breath), deg(13 + breath), deg(16)),
      ...arm("Right", deg(3 + breath), deg(13 + breath), deg(16)),
    },
  };
}

// --- Walk ---------------------------------------------------------------------------------

export const WALK = {
  duration: 0.9,
  strideLength: 1.06,
  /** Fraction of the loop each foot spends on the ground. */
  stance: 0.58,
};

/** `phase` 0 is this foot's heel strike. */
function walkFoot(phase: number): Foot {
  // While planted, the foot must travel backward at exactly walking speed.
  const half = (WALK.strideLength * WALK.stance) / 2;
  const strike = deg(-17);
  const toeOff = deg(40);

  if (phase < WALK.stance) {
    const u = phase / WALK.stance;
    const pitch = lerp(strike, 0, smoothstep(0, 0.2, u)) + toeOff * smoothstep(0.5, 1.05, u);
    return { z: lerp(half, -half, u), lift: 0, pitch };
  }

  // Swing: a Hermite curve that leaves and meets the ground at the planted foot's speed.
  const swing = 1 - WALK.stance;
  const u = (phase - WALK.stance) / swing;
  const m = -WALK.strideLength * swing;
  const z =
    (2 * u ** 3 - 3 * u ** 2 + 1) * -half +
    (u ** 3 - 2 * u ** 2 + u) * m +
    (-2 * u ** 3 + 3 * u ** 2) * half +
    (u ** 3 - u ** 2) * m;
  const startPitch = toeOff * smoothstep(0.5, 1.05, 1);
  return {
    z,
    lift: 0.05 * Math.sin(Math.PI * u) ** 2,
    pitch: lerp(startPitch, strike, smoothstep(0, 0.9, u)),
  };
}

function walkPose(t: number): Pose {
  const phase = (((t / WALK.duration) % 1) + 1) % 1;
  // Lowest just after each heel strike, highest as the legs pass.
  const hipsY = HIPS_REST[1] - 0.05 - 0.016 * Math.cos(2 * TAU * (phase - 0.04));
  const swing = Math.cos(TAU * phase); // +1: left foot forward, so right arm forward
  return {
    hips: [0, hipsY, 0],
    rotations: {
      ...leg("Left", hipsY, walkFoot(phase)),
      ...leg("Right", hipsY, walkFoot((phase + 0.5) % 1)),
      Spine: mul(rotY(deg(3 * swing)), rotX(deg(3))),
      Spine1: rotY(deg(3 * swing)),
      Spine2: rotY(deg(3 * swing)),
      Neck: rotY(deg(-4 * swing)),
      Head: mul(rotY(deg(-5 * swing)), rotX(deg(-2))),
      ...arm("Left", deg(2 - 27 * swing), deg(11), deg(30 - 12 * swing)),
      ...arm("Right", deg(2 + 27 * swing), deg(11), deg(30 + 12 * swing)),
    },
  };
}

// --- Wave ---------------------------------------------------------------------------------

const WAVE_DURATION = 2.1;

function slerp(a: Quat, b: Quat, t: number): Quat {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  const angle = Math.acos(clamp01(Math.abs(dot)));
  if (angle < 1e-5) return a;
  const wa = Math.sin((1 - t) * angle) / Math.sin(angle);
  const wb = (sign * Math.sin(t * angle)) / Math.sin(angle);
  return [
    a[0] * wa + b[0] * wb,
    a[1] * wa + b[1] * wb,
    a[2] * wa + b[2] * wb,
    a[3] * wa + b[3] * wb,
  ];
}

function wavePose(t: number): Pose {
  const base = idlePose(t);
  const raised = smoothstep(0, 0.45, t) * (1 - smoothstep(1.6, WAVE_DURATION, t));
  const wiggle = Math.sin((TAU * (t - 0.4)) / 0.42) * smoothstep(0.3, 0.5, t);
  const target: Record<string, Quat> = {
    RightArm: rotZ(deg(-12)),
    RightForeArm: rotZ(deg(-82 + 22 * wiggle)),
    // Turns the palm to face forward.
    RightHand: mul(rotZ(deg(10 * wiggle)), rotX(deg(-85))),
    Spine2: rotZ(deg(3)),
    Head: rotZ(deg(-7)),
  };
  const rotations = { ...base.rotations };
  for (const [name, q] of Object.entries(target)) {
    rotations[name] = slerp(rotations[name] ?? [0, 0, 0, 1], q, raised);
  }
  return { hips: base.hips, rotations };
}

export const CLIPS: Record<string, Clip> = {
  idle: { duration: IDLE_DURATION, loop: true, pose: idlePose },
  walk: {
    duration: WALK.duration,
    loop: true,
    strideLength: WALK.strideLength,
    pose: walkPose,
  },
  wave: { duration: WAVE_DURATION, loop: false, pose: wavePose },
};
