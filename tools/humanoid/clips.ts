import {
  add,
  clamp01,
  cross,
  deg,
  dot,
  fromAxes,
  lerp,
  mul,
  normalize,
  rotate,
  rotX,
  rotY,
  rotZ,
  scale,
  smoothstep,
} from "./math";
import type { Quat, Vec3 } from "./math";
import { ANKLE_HEIGHT, BONES, SHIN, THIGH, type Pose } from "./skeleton";

/** A moment that makes a sound. Keep these in step with the motion; the tests check them. */
export interface Cue {
  /** How far through the clip it happens, from 0 to 1. */
  at: number;
  sound: "footstep" | "clap" | "jump" | "land" | "swish";
  /** Loudness, from 0 to 1. */
  volume: number;
}

export interface Clip {
  duration: number;
  loop: boolean;
  /** Ground covered by one loop, in meters. Locomotion clips only. */
  strideLength?: number;
  pose: (t: number) => Pose;
  cues?: Cue[];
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

const UPPER_ARM = Math.abs(BONES.LeftForeArm!.offset[0]);
const FOREARM = Math.abs(BONES.LeftHand!.offset[0]);

/** Arm IK: puts the wrist at `target`, relative to the shoulder joint, with the elbow low. */
function reach(side: Side, target: Vec3): Record<string, Quat> {
  const s = side === "Left" ? 1 : -1;
  const length = Math.hypot(...target);
  const d = Math.min(length, UPPER_ARM + FOREARM - 1e-4);
  const dir = scale(target, 1 / length);
  // The elbow drops straight down, as far as it can while staying square to the reach.
  const drop = normalize(add([0, -1, 0], scale(dir, dir[1])));
  const along = (UPPER_ARM ** 2 + d ** 2 - FOREARM ** 2) / (2 * d);
  const elbow = add(scale(dir, along), scale(drop, Math.sqrt(UPPER_ARM ** 2 - along ** 2)));

  const x = scale(normalize(elbow), s);
  const fore = normalize(add(scale(dir, d), scale(elbow, -1)));
  const cos = dot(fore, x);
  const z = normalize(add(fore, scale(x, -cos)));
  return {
    [`${side}Arm`]: fromAxes(x, cross(z, x), z),
    [`${side}ForeArm`]: rotY(-s * Math.acos(cos * s)),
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

/**
 * Two-bone leg IK. `hipsY` is the height of the Hips bone. `sway` is how far the hips have moved
 * toward +X, which the legs lean to undo so that the feet stay put.
 */
function leg(side: Side, hipsY: number, foot: Foot, sway = 0): Record<string, Quat> {
  const pivot = foot.pitch > 0 ? BALL : HEEL;
  const turned = rotate(rotX(foot.pitch), pivot);
  const ankleY = foot.lift - turned[1];
  const ankleZ = foot.z + pivot[2] - turned[2];

  const height = hipsY + HIP_JOINT_Y - ankleY;
  const lean = Math.atan2(-sway, height);
  const down = Math.hypot(sway, height);
  const reach = Math.min(Math.hypot(down, ankleZ), THIGH + SHIN - 1e-4);
  const cosHip = (THIGH ** 2 + reach ** 2 - SHIN ** 2) / (2 * THIGH * reach);
  const cosKnee = (THIGH ** 2 + SHIN ** 2 - reach ** 2) / (2 * THIGH * SHIN);
  const thigh = -(Math.atan2(ankleZ, down) + Math.acos(cosHip));
  const knee = Math.PI - Math.acos(cosKnee);
  return {
    [`${side}UpLeg`]: mul(rotZ(lean), rotX(thigh)),
    [`${side}Leg`]: rotX(knee),
    [`${side}Foot`]: mul(rotX(-thigh - knee), rotZ(-lean), rotX(foot.pitch)),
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

/** Moves the idle pose toward other rotations. At `amount` 0 it is exactly the idle pose. */
function gesture(t: number, amount: number, target: Record<string, Quat>): Pose {
  const base = idlePose(t);
  const rotations = { ...base.rotations };
  for (const [name, q] of Object.entries(target)) {
    rotations[name] = slerp(rotations[name] ?? [0, 0, 0, 1], q, amount);
  }
  return { hips: base.hips, rotations };
}

/** Rises to 1 over `attack` seconds, then returns to 0 over the last `release` seconds. */
const envelope = (t: number, duration: number, attack: number, release: number): number =>
  smoothstep(0, attack, t) * (1 - smoothstep(duration - release, duration, t));

function wavePose(t: number): Pose {
  const wiggle = Math.sin((TAU * (t - 0.4)) / 0.42) * smoothstep(0.3, 0.5, t);
  return gesture(t, envelope(t, WAVE_DURATION, 0.45, 0.5), {
    RightArm: rotZ(deg(-12)),
    RightForeArm: rotZ(deg(-82 + 22 * wiggle)),
    // Turns the palm to face forward.
    RightHand: mul(rotZ(deg(10 * wiggle)), rotX(deg(-85))),
    Spine2: rotZ(deg(3)),
    Head: rotZ(deg(-7)),
  });
}

// --- Other gestures -----------------------------------------------------------------------

const NOD_DURATION = 1.3;
function nodPose(t: number): Pose {
  const dip = Math.sin((TAU * t) / (NOD_DURATION / 2) - Math.PI / 2) * 0.5 + 0.5;
  return gesture(t, envelope(t, NOD_DURATION, 0.2, 0.2), {
    Neck: rotX(deg(6 * dip)),
    Head: rotX(deg(20 * dip - 3)),
  });
}

const SHAKE_DURATION = 1.5;
function shakeHeadPose(t: number): Pose {
  const turn = Math.sin((TAU * t) / (SHAKE_DURATION / 2.5));
  return gesture(t, envelope(t, SHAKE_DURATION, 0.25, 0.3), {
    Neck: rotY(deg(8 * turn)),
    Head: mul(rotY(deg(24 * turn)), rotX(deg(5))),
  });
}

const BOW_DURATION = 2.4;
function bowPose(t: number): Pose {
  const bend = rotX(deg(20));
  return gesture(t, envelope(t, BOW_DURATION, 0.8, 0.9), {
    Spine: bend,
    Spine1: bend,
    Spine2: bend,
    Head: rotX(deg(12)),
    // Swung forward to cancel the bend, so the arms still hang down.
    ...arm("Left", deg(52), deg(10), deg(10)),
    ...arm("Right", deg(52), deg(10), deg(10)),
  });
}

const CHEER_DURATION = 2.4;
function cheerPose(t: number): Pose {
  const amount = envelope(t, CHEER_DURATION, 0.35, 0.45);
  const pump = Math.sin((TAU * t) / 0.4);
  const pose = gesture(t, amount, {
    ...arm("Left", 0, deg(148 + 10 * pump), deg(28 - 12 * pump)),
    ...arm("Right", 0, deg(148 + 10 * pump), deg(28 - 12 * pump)),
    Head: rotX(deg(-10)),
  });
  // Bouncing on bent knees, with both feet flat on the floor.
  const hipsY = pose.hips[1] - amount * (0.028 - 0.022 * pump);
  return withLegs(pose, [0, hipsY, 0], { z: 0, lift: 0, pitch: 0 });
}

const CLAP_DURATION = 0.5;
function clapPose(t: number): Pose {
  const open = 0.5 - 0.5 * Math.cos((TAU * t) / CLAP_DURATION);
  // Reaching forward and inward, so the hands meet in front of the chest.
  const inward = BONES.LeftShoulder!.offset[0] + BONES.LeftArm!.offset[0] - 0.065 - 0.1 * open;
  const base = idlePose(0);
  return {
    hips: base.hips,
    rotations: {
      ...base.rotations,
      ...reach("Left", [-inward, -0.12, 0.3]),
      ...reach("Right", [inward, -0.12, 0.3]),
      Head: rotX(deg(2 - 2 * open)),
    },
  };
}

const JUMP = { duration: 1.4, takeoff: 0.45, landing: 0.9 };
const GRAVITY = 9.81;
function jumpPose(t: number): Pose {
  const { duration, takeoff, landing } = JUMP;
  const air = Math.min(landing, Math.max(takeoff, t)) - takeoff;
  const height = (GRAVITY / 2) * air * (landing - takeoff - air);
  const crouch =
    0.13 * smoothstep(0, 0.28, t) * (1 - smoothstep(0.3, takeoff, t)) +
    0.11 * smoothstep(landing, landing + 0.12, t) * (1 - smoothstep(1.05, duration, t));
  const back = smoothstep(0, 0.25, t) * (1 - smoothstep(0.2, 0.5, t));
  const rise = smoothstep(0.2, 0.65, t) * (1 - smoothstep(0.75, 1.25, t));
  const swing = deg(3 + 140 * rise - 40 * back);
  const pose = gesture(t, envelope(t, duration, 0.2, 0.2), {
    ...arm("Left", swing, deg(14), deg(18)),
    ...arm("Right", swing, deg(14), deg(18)),
  });
  const tuck = 0.07 * Math.sin((Math.PI * air) / (landing - takeoff));
  pose.rotations.Spine = rotX(deg(140 * crouch));
  return withLegs(pose, [0, pose.hips[1] + height - crouch, 0], {
    z: 0,
    lift: height + tuck,
    pitch: 0,
  });
}

/** Two bars of eight beats: arms pumping low, then one hand at a time in the air. */
const DANCE_DURATION = 4;
function dancePose(t: number): Pose {
  const beat = (TAU * t) / 1;
  const side = Math.sin(beat);
  const bounce = Math.cos(2 * beat);
  const high = 0.5 - 0.5 * Math.cos((TAU * t) / DANCE_DURATION);

  const sway = 0.065 * side;
  const hipsY = HIPS_REST[1] - 0.055 - 0.018 * bounce;
  const heel = (s: number): Foot => ({ z: 0, lift: 0, pitch: deg(24) * Math.max(0, s) ** 2 });
  const pump = (s: number) => ({
    swing: deg(lerp(22 + 24 * s, 80 + 75 * s, high)),
    elbow: deg(lerp(88, 45 - 25 * s, high)),
  });
  const left = pump(side);
  const right = pump(-side);

  return {
    hips: [sway, hipsY, 0],
    rotations: {
      // The heel lifts on whichever side the hips have moved away from.
      ...leg("Left", hipsY, heel(-side), sway),
      ...leg("Right", hipsY, heel(side), sway),
      Spine: mul(rotZ(deg(5 * side)), rotX(deg(4))),
      Spine1: rotY(deg(7 * side)),
      Spine2: mul(rotY(deg(7 * side)), rotZ(deg(-4 * side))),
      Head: mul(rotY(deg(-9 * side)), rotX(deg(5 * bounce)), rotZ(deg(7 * side))),
      ...arm("Left", left.swing, deg(18), left.elbow),
      ...arm("Right", right.swing, deg(18), right.elbow),
    },
  };
}

function withLegs(pose: Pose, hips: Vec3, foot: Foot): Pose {
  return {
    hips,
    rotations: {
      ...pose.rotations,
      ...leg("Left", hips[1], foot),
      ...leg("Right", hips[1], foot),
    },
  };
}

export const CLIPS: Record<string, Clip> = {
  idle: { duration: IDLE_DURATION, loop: true, pose: idlePose },
  walk: {
    duration: WALK.duration,
    loop: true,
    strideLength: WALK.strideLength,
    pose: walkPose,
    // Each foot's heel strike.
    cues: [
      { at: 0, sound: "footstep", volume: 0.8 },
      { at: 0.5, sound: "footstep", volume: 0.8 },
    ],
  },
  wave: {
    duration: WAVE_DURATION,
    loop: false,
    pose: wavePose,
    cues: [{ at: 0.1, sound: "swish", volume: 0.6 }],
  },
  nod: { duration: NOD_DURATION, loop: false, pose: nodPose },
  shake_head: { duration: SHAKE_DURATION, loop: false, pose: shakeHeadPose },
  bow: {
    duration: BOW_DURATION,
    loop: false,
    pose: bowPose,
    cues: [
      { at: 0.12, sound: "swish", volume: 0.7 },
      { at: 0.72, sound: "swish", volume: 0.5 },
    ],
  },
  cheer: {
    duration: CHEER_DURATION,
    loop: false,
    pose: cheerPose,
    cues: [
      { at: 0.06, sound: "swish", volume: 1 },
      { at: 0.86, sound: "swish", volume: 0.6 },
    ],
  },
  clap: {
    duration: CLAP_DURATION,
    loop: true,
    pose: clapPose,
    cues: [{ at: 0, sound: "clap", volume: 0.9 }],
  },
  jump: {
    duration: JUMP.duration,
    loop: false,
    pose: jumpPose,
    cues: [
      { at: JUMP.takeoff / JUMP.duration, sound: "jump", volume: 0.8 },
      { at: JUMP.landing / JUMP.duration, sound: "land", volume: 1 },
    ],
  },
  dance: {
    duration: DANCE_DURATION,
    loop: true,
    pose: dancePose,
    // A heel comes down every half second.
    cues: Array.from({ length: DANCE_DURATION * 2 }, (_, i) => ({
      at: i / (DANCE_DURATION * 2),
      sound: "footstep" as const,
      volume: 0.5,
    })),
  },
};
