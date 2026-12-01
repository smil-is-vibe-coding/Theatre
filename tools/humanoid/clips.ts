import {
  ANKLE_HEIGHT,
  armAt,
  BONES,
  deg,
  fingerRotations,
  HAND_SHAPES,
  lerp,
  mul,
  poseTransform,
  reachWith,
  rotate,
  rotX,
  rotY,
  rotZ,
  slerp,
  smoothstep,
  stepWith,
  type HandShapeName,
  type Pose,
  type Quat,
  type Side,
  type Vec3,
} from "@theatre/rig";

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
  /** Needs the legs, so it can't be done while sitting or walking. */
  legs?: boolean;
}

const HIPS_REST = BONES.Hips!.offset;
const HIP_JOINT_Y = BONES.LeftUpLeg!.offset[1];
const TAU = Math.PI * 2;

// --- Arms ---------------------------------------------------------------------------------

/** Arm hanging at the side. Positive `swing` is forward; `spread` is away from the body. */
function arm(side: Side, swing: number, spread: number, elbow: number): Record<string, Quat> {
  const { arm: upper, foreArm } = armAt(side, { forward: swing, out: spread, bend: elbow });
  return { [`${side}Arm`]: upper, [`${side}ForeArm`]: foreArm };
}

/** Puts the wrist at `target`, relative to the shoulder joint. */
function reach(side: Side, target: Vec3): Record<string, Quat> {
  const { arm: upper, foreArm } = reachWith(side, target);
  return { [`${side}Arm`]: upper, [`${side}ForeArm`]: foreArm };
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
 * Places a foot. `hipsY` and `hipsZ` are where the hips are. `sway` is how far they have moved
 * toward +X, which the legs lean to undo so that the feet stay put.
 */
function leg(side: Side, hipsY: number, foot: Foot, sway = 0, hipsZ = 0): Record<string, Quat> {
  const pivot = foot.pitch > 0 ? BALL : HEEL;
  const turned = rotate(rotX(foot.pitch), pivot);
  const ankleY = foot.lift - turned[1];
  const ankleZ = foot.z + pivot[2] - turned[2];
  const target: Vec3 = [-sway, ankleY - hipsY - HIP_JOINT_Y, ankleZ - hipsZ];
  const { upLeg, leg: lower, foot: ankle } = stepWith(target, rotX(foot.pitch));
  return { [`${side}UpLeg`]: upLeg, [`${side}Leg`]: lower, [`${side}Foot`]: ankle };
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

// --- Running ------------------------------------------------------------------------------

export const RUN = { duration: 0.66, strideLength: 2.1, stance: 0.29 };

function runFoot(phase: number): Foot {
  const half = (RUN.strideLength * RUN.stance) / 2;
  if (phase < RUN.stance) {
    const u = phase / RUN.stance;
    const pitch = lerp(deg(-8), 0, smoothstep(0, 0.25, u)) + deg(42) * smoothstep(0.4, 1, u);
    return { z: lerp(half, -half, u), lift: 0, pitch };
  }
  // Both feet are off the ground between steps, and the heel kicks up behind.
  const u = (phase - RUN.stance) / (1 - RUN.stance);
  const m = -RUN.strideLength * (1 - RUN.stance) * 0.35;
  const z =
    (2 * u ** 3 - 3 * u ** 2 + 1) * -half +
    (u ** 3 - 2 * u ** 2 + u) * m +
    (-2 * u ** 3 + 3 * u ** 2) * half +
    (u ** 3 - u ** 2) * m;
  return {
    z,
    lift: 0.3 * Math.sin(Math.PI * u) ** 2 * (1.25 - 0.5 * u),
    pitch: lerp(deg(42), deg(-8), smoothstep(0.1, 0.9, u)) + deg(22) * Math.sin(Math.PI * u),
  };
}

function runPose(t: number): Pose {
  const phase = (((t / RUN.duration) % 1) + 1) % 1;
  // Lowest in the middle of each step, and highest while both feet are off the ground.
  const hipsY = HIPS_REST[1] - 0.085 - 0.035 * Math.cos(2 * TAU * (phase - RUN.stance / 2));
  const swing = Math.cos(TAU * phase);
  return {
    hips: [0, hipsY, 0],
    rotations: {
      ...leg("Left", hipsY, runFoot(phase)),
      ...leg("Right", hipsY, runFoot((phase + 0.5) % 1)),
      Spine: mul(rotY(deg(4 * swing)), rotX(deg(9))),
      Spine1: mul(rotY(deg(4 * swing)), rotX(deg(4))),
      Spine2: rotY(deg(4 * swing)),
      Neck: rotY(deg(-6 * swing)),
      Head: mul(rotY(deg(-6 * swing)), rotX(deg(-10))),
      ...arm("Left", deg(-4 - 44 * swing), deg(12), deg(88)),
      ...arm("Right", deg(-4 + 44 * swing), deg(12), deg(88)),
    },
  };
}

// --- Sitting ------------------------------------------------------------------------------

/** The sitting clips are made for this seat height. The rig adjusts them for other seats. */
export const SEAT = { height: 0.45, hipsAbove: 0.13, back: 0.4 };
const SIT_DURATION = 1.3;

/** `down` goes from 0, standing, to 1, sitting. The feet never move. */
function sitPose(t: number, down: number): Pose {
  const standing = idlePose(0);
  const breath = Math.sin((TAU * t) / IDLE_DURATION) * down;
  const hipsY = lerp(standing.hips[1], SEAT.height + SEAT.hipsAbove, down) + 0.002 * breath;
  // The hips move back before they drop, which keeps the weight over the feet.
  const hipsZ = -SEAT.back * smoothstep(0, 0.9, down);
  const flat: Foot = { z: 0, lift: 0, pitch: 0 };
  const rotations: Record<string, Quat> = {
    ...standing.rotations,
    ...leg("Left", hipsY, flat, 0, hipsZ),
    ...leg("Right", hipsY, flat, 0, hipsZ),
    Spine: rotX(deg(30 * Math.sin(Math.PI * down) + 2 * down)),
    Spine1: rotX(deg(0.8 * breath)),
    Spine2: rotX(deg(12 * Math.sin(Math.PI * down) - 1.4 * breath)),
    Head: rotX(deg(-16 * Math.sin(Math.PI * down) + 0.8 * breath)),
  };
  // Hands end up resting on the thighs.
  for (const [side, s] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    for (const [name, q] of Object.entries(reach(side, [-s * 0.06, -0.33, 0.27]))) {
      rotations[name] = slerp(rotations[name]!, q, smoothstep(0.35, 1, down));
    }
  }
  return { hips: [0, hipsY, hipsZ], rotations };
}

// --- Expressive gestures --------------------------------------------------------------------

const TALK_DURATION = 3.6;
/** Loose hand movements for speaking. Each hand moves at its own pace, so it looks natural. */
function talkPose(t: number): Pose {
  const wave = (cycles: number, offset = 0) =>
    Math.sin((TAU * cycles * t) / TALK_DURATION + offset);
  const base = idlePose(0);
  return {
    hips: base.hips,
    rotations: {
      ...base.rotations,
      Spine2: mul(rotY(deg(3 * wave(1))), rotX(deg(1 + wave(2)))),
      Head: mul(rotY(deg(5 * wave(1, 0.6))), rotX(deg(3 * wave(3))), rotZ(deg(3 * wave(2)))),
      ...arm("Left", deg(16 + 7 * wave(2)), deg(15 + 4 * wave(1)), deg(66 + 16 * wave(3, 1))),
      ...arm("Right", deg(24 + 10 * wave(3)), deg(17 + 6 * wave(2)), deg(78 + 20 * wave(2, 2))),
      LeftHand: rotX(deg(-30 + 12 * wave(2))),
      RightHand: rotX(deg(-40 + 18 * wave(3, 1))),
    },
  };
}

const LAUGH_DURATION = 2.4;
function laughPose(t: number): Pose {
  const shake = Math.sin((TAU * t) / 0.24);
  return gesture(t, envelope(t, LAUGH_DURATION, 0.35, 0.6), {
    Spine1: rotX(deg(-5 + 1.5 * shake)),
    Spine2: rotX(deg(-5 + 2.5 * shake)),
    Head: mul(rotX(deg(-13 + 3 * shake)), rotZ(deg(4))),
    ...reach("Right", [0.12, -0.27, 0.19]),
    ...arm("Left", deg(10), deg(20), deg(50 + 4 * shake)),
  });
}

const CRY_DURATION = 3;
function cryPose(t: number): Pose {
  const sob = Math.max(0, Math.sin((TAU * t) / 0.6)) ** 2;
  return gesture(t, envelope(t, CRY_DURATION, 0.6, 0.7), {
    Spine1: rotX(deg(9 + 3 * sob)),
    Spine2: rotX(deg(11 + 3 * sob)),
    Head: rotX(deg(21 - 4 * sob)),
    ...reach("Left", [-0.11, 0.12, 0.23]),
    ...reach("Right", [0.11, 0.12, 0.23]),
  });
}

const THINK_DURATION = 3;
function thinkPose(t: number): Pose {
  const tap = Math.sin((TAU * t) / 0.75);
  return gesture(t, envelope(t, THINK_DURATION, 0.6, 0.6), {
    Head: mul(rotZ(deg(9)), rotY(deg(10)), rotX(deg(-5 + tap))),
    ...reach("Right", [0.1, 0.06, 0.22]),
    ...reach("Left", [-0.17, -0.24, 0.2]),
  });
}

const WARM_DURATION = 3.6;
/** Holds both hands out toward a fire, and rubs them together now and then. */
function warmHandsPose(t: number): Pose {
  const wave = (cycles: number) => Math.sin((TAU * cycles * t) / WARM_DURATION);
  const rub = Math.max(0, wave(1)) ** 2;
  const base = idlePose(0);
  const near = lerp(0.1, 0.145, rub);
  return {
    hips: base.hips,
    rotations: {
      ...base.rotations,
      Spine: rotX(deg(5)),
      Spine2: rotX(deg(4 + wave(1))),
      Head: rotX(deg(7 + 2 * wave(1))),
      ...reach("Left", [-near, -0.2 + 0.012 * rub * wave(9), 0.35]),
      ...reach("Right", [near, -0.2 - 0.012 * rub * wave(9), 0.35]),
    },
  };
}

const SHRUG_DURATION = 1.8;
function shrugPose(t: number): Pose {
  return gesture(t, envelope(t, SHRUG_DURATION, 0.35, 0.5), {
    LeftShoulder: rotZ(deg(14)),
    RightShoulder: rotZ(deg(-14)),
    Head: mul(rotZ(deg(9)), rotX(deg(3))),
    ...arm("Left", deg(22), deg(26), deg(88)),
    ...arm("Right", deg(22), deg(26), deg(88)),
    LeftHand: rotX(deg(60)),
    RightHand: rotX(deg(60)),
  });
}

const LISTEN_DURATION = 4;
/** Small nods and shifts, for someone who is paying attention. */
function listenPose(t: number): Pose {
  const wave = (cycles: number, offset = 0) =>
    Math.sin((TAU * cycles * t) / LISTEN_DURATION + offset);
  const nod = Math.max(0, wave(1)) ** 3 * (0.5 - 0.5 * Math.cos((TAU * 4 * t) / LISTEN_DURATION));
  const base = idlePose(0);
  return {
    hips: base.hips,
    rotations: {
      ...base.rotations,
      Spine1: rotX(deg(2 + wave(1))),
      Spine2: mul(rotY(deg(2 * wave(1, 1))), rotX(deg(2))),
      Head: mul(rotX(deg(9 * nod)), rotZ(deg(3 + 2 * wave(1, 2)))),
    },
  };
}

// --- Falling over ---------------------------------------------------------------------------

/** Blends two whole poses. */
function between(a: Pose, b: Pose, u: number): Pose {
  const still: Quat = [0, 0, 0, 1];
  const names = new Set([...Object.keys(a.rotations), ...Object.keys(b.rotations)]);
  return {
    hips: a.hips.map((v, i) => lerp(v, b.hips[i]!, u)) as Vec3,
    rotations: Object.fromEntries(
      [...names].map((name) => [
        name,
        slerp(a.rotations[name] ?? still, b.rotations[name] ?? still, u),
      ]),
    ),
  };
}

/** Raises someone just enough to keep their feet out of the floor. */
function aboveFloor(pose: Pose): Pose {
  let lowest = 0;
  for (const side of ["Left", "Right"]) {
    const foot = poseTransform(pose, `${side}Foot`);
    for (const point of [BALL, HEEL]) {
      lowest = Math.min(lowest, foot.position[1] + rotate(foot.rotation, point)[1]);
    }
  }
  const [x, y, z] = pose.hips;
  return { ...pose, hips: [x, y - lowest, z] };
}

/** Both legs, with positive angles lifting them forward and bending the knees. */
const legs = (forward: number, bend: number, foot = 0): Record<string, Quat> =>
  Object.fromEntries(
    ["Left", "Right"].flatMap((side, i) => [
      [`${side}UpLeg`, rotX(deg(-forward - i * 7))],
      [`${side}Leg`, rotX(deg(bend + i * 9))],
      [`${side}Foot`, rotX(deg(foot))],
    ]),
  );

/** Flat on their back. `t` makes them breathe. */
function liePose(t: number): Pose {
  const breath = Math.sin((TAU * t) / IDLE_DURATION);
  return {
    hips: [0, 0.175, -0.6],
    rotations: {
      Hips: rotX(deg(-86)),
      Spine2: rotX(deg(2 - 1.5 * breath)),
      Head: rotX(deg(7 + breath)),
      ...legs(9, 14, 8),
      ...arm("Left", deg(4), deg(58), deg(24)),
      ...arm("Right", deg(4), deg(47), deg(38)),
    },
  };
}

const FALL = { duration: 1.5, tip: 0.22, landing: 0.78 };
/** Loses balance with their arms waving, falls back with their feet in the air, and lands. */
function fallPose(t: number): Pose {
  const { tip, landing, duration } = FALL;
  const wave = Math.sin(t * 24) * (1 - smoothstep(landing - 0.1, landing, t));
  const flail = smoothstep(0, 0.2, t) * (1 - smoothstep(landing, landing + 0.35, t));
  const base = idlePose(0);
  const lying = liePose(0);
  // Falling speeds up, like anything that falls.
  const fallen = Math.min(1, Math.max(0, (t - tip) / (landing - tip))) ** 2;
  const pose = between(base, lying, fallen);
  // Their feet fly up as they go over, then drop.
  const kick = smoothstep(tip + 0.1, landing, t) * (1 - smoothstep(landing, duration - 0.25, t));
  for (const [name, q] of Object.entries(legs(62, 48))) {
    pose.rotations[name] = slerp(pose.rotations[name] ?? q, q, kick);
  }
  for (const [side, s] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    for (const [name, q] of Object.entries(arm(side, deg(75 + 35 * wave * s), deg(62), deg(25)))) {
      pose.rotations[name] = slerp(pose.rotations[name] ?? q, q, flail);
    }
  }
  // A small bounce after landing.
  const bounce = Math.min(1, Math.max(0, (t - landing) / 0.26));
  const [x, y, z] = pose.hips;
  return aboveFloor({ ...pose, hips: [x, y + 0.07 * Math.sin(Math.PI * bounce), z] });
}

const GET_UP_DURATION = 2.4;
/** Sits up, gathers their feet under them, and stands. */
function getUpPose(t: number): Pose {
  const sitting: Pose = {
    hips: [0, 0.17, -0.55],
    rotations: {
      Hips: rotX(deg(-12)),
      Spine: rotX(deg(16)),
      Spine2: rotX(deg(12)),
      Head: rotX(deg(6)),
      ...legs(62, 78, -14),
      ...arm("Left", deg(-32), deg(20), deg(12)),
      ...arm("Right", deg(-32), deg(20), deg(12)),
    },
  };
  const low = 0.42;
  const flat: Foot = { z: 0, lift: 0, pitch: 0 };
  const crouching: Pose = {
    hips: [0, low, -0.26],
    rotations: {
      ...leg("Left", low, flat, 0, -0.26),
      ...leg("Right", low, flat, 0, -0.26),
      Spine: rotX(deg(34)),
      Spine2: rotX(deg(16)),
      Head: rotX(deg(-24)),
      ...arm("Left", deg(52), deg(14), deg(30)),
      ...arm("Right", deg(52), deg(14), deg(30)),
    },
  };
  if (t < 0.9) return aboveFloor(between(liePose(0), sitting, smoothstep(0, 0.9, t)));
  if (t < 1.5) return aboveFloor(between(sitting, crouching, smoothstep(0.9, 1.5, t)));
  // The feet stay where they are while the rest of the body rises.
  const u = smoothstep(1.5, GET_UP_DURATION, t);
  const end = idlePose(0);
  const pose = between(crouching, end, u);
  const [, y, z] = pose.hips;
  return {
    hips: pose.hips,
    rotations: {
      ...pose.rotations,
      ...leg("Left", y, flat, 0, z),
      ...leg("Right", y, flat, 0, z),
    },
  };
}

const POINT_DURATION = 2;
function pointPose(t: number): Pose {
  return gesture(t, envelope(t, POINT_DURATION, 0.4, 0.5), {
    Spine2: rotY(deg(8)),
    ...reach("Right", [0.02, 0, 0.47]),
  });
}

const KISS_DURATION = 2.2;
/** The hand goes to the lips, then sweeps out toward whoever the kiss is for. */
function blowKissPose(t: number): Pose {
  const out = smoothstep(0.85, 1.35, t);
  const hand: Vec3 = [lerp(0.13, -0.05, out), lerp(0.12, 0.08, out), lerp(0.2, 0.43, out)];
  return gesture(t, envelope(t, KISS_DURATION, 0.5, 0.55), {
    Spine2: rotX(deg(7 * out)),
    Head: mul(rotX(deg(4 - 7 * out)), rotZ(deg(6))),
    ...reach("Right", hand),
    RightHand: rotX(deg(-70 * out)),
  });
}

const BODY_CLIPS: Record<string, Clip> = {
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
  run: {
    duration: RUN.duration,
    loop: true,
    strideLength: RUN.strideLength,
    pose: runPose,
    cues: [
      { at: 0, sound: "footstep", volume: 1 },
      { at: 0.5, sound: "footstep", volume: 1 },
    ],
  },
  sit_down: {
    duration: SIT_DURATION,
    loop: false,
    legs: true,
    pose: (t) => sitPose(0, smoothstep(0, SIT_DURATION, t)),
    cues: [{ at: 0.82, sound: "swish", volume: 0.7 }],
  },
  sit_idle: { duration: IDLE_DURATION, loop: true, legs: true, pose: (t) => sitPose(t, 1) },
  stand_up: {
    duration: SIT_DURATION,
    loop: false,
    legs: true,
    pose: (t) => sitPose(0, 1 - smoothstep(0, SIT_DURATION, t)),
    cues: [{ at: 0.2, sound: "swish", volume: 0.6 }],
  },
  fall_back: {
    duration: FALL.duration,
    loop: false,
    legs: true,
    pose: fallPose,
    cues: [
      { at: 0.1, sound: "swish", volume: 0.9 },
      { at: FALL.landing / FALL.duration, sound: "land", volume: 1 },
    ],
  },
  lie: { duration: IDLE_DURATION, loop: true, legs: true, pose: liePose },
  get_up: {
    duration: GET_UP_DURATION,
    loop: false,
    legs: true,
    pose: getUpPose,
    cues: [
      { at: 0.15, sound: "swish", volume: 0.6 },
      { at: 0.7, sound: "footstep", volume: 0.4 },
    ],
  },
  talk: { duration: TALK_DURATION, loop: true, pose: talkPose },
  warm_hands: { duration: WARM_DURATION, loop: true, pose: warmHandsPose },
  shrug: {
    duration: SHRUG_DURATION,
    loop: false,
    pose: shrugPose,
    cues: [{ at: 0.1, sound: "swish", volume: 0.4 }],
  },
  listen: { duration: LISTEN_DURATION, loop: true, pose: listenPose },
  laugh: { duration: LAUGH_DURATION, loop: false, pose: laughPose },
  cry: { duration: CRY_DURATION, loop: false, pose: cryPose },
  think: { duration: THINK_DURATION, loop: false, pose: thinkPose },
  point: {
    duration: POINT_DURATION,
    loop: false,
    pose: pointPose,
    cues: [{ at: 0.1, sound: "swish", volume: 0.5 }],
  },
  blow_kiss: {
    duration: KISS_DURATION,
    loop: false,
    pose: blowKissPose,
    cues: [{ at: 0.42, sound: "swish", volume: 0.5 }],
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
    legs: true,
    pose: jumpPose,
    cues: [
      { at: JUMP.takeoff / JUMP.duration, sound: "jump", volume: 0.8 },
      { at: JUMP.landing / JUMP.duration, sound: "land", volume: 1 },
    ],
  },
  dance: {
    duration: DANCE_DURATION,
    loop: true,
    legs: true,
    pose: dancePose,
    // A heel comes down every half second.
    cues: Array.from({ length: DANCE_DURATION * 2 }, (_, i) => ({
      at: i / (DANCE_DURATION * 2),
      sound: "footstep" as const,
      volume: 0.5,
    })),
  },
};

/** What people's hands do in each clip, on their left and right. They're relaxed in the others. */
const HANDS: Record<string, readonly [HandShapeName, HandShapeName]> = {
  run: ["loose", "loose"],
  jump: ["loose", "loose"],
  dance: ["loose", "loose"],
  warm_hands: ["open", "open"],
  shrug: ["open", "open"],
  think: ["relaxed", "point"],
  point: ["relaxed", "point"],
  blow_kiss: ["relaxed", "flat"],
  wave: ["relaxed", "five"],
  cheer: ["fist", "fist"],
  clap: ["flat", "flat"],
};

export const CLIPS: Record<string, Clip> = Object.fromEntries(
  Object.entries(BODY_CLIPS).map(([name, clip]) => {
    const [left, right] = HANDS[name] ?? ["relaxed", "relaxed"];
    const fingers = {
      ...fingerRotations("Left", HAND_SHAPES[left]),
      ...fingerRotations("Right", HAND_SHAPES[right]),
    };
    const pose = (t: number): Pose => {
      const { hips, rotations } = clip.pose(t);
      return { hips, rotations: { ...rotations, ...fingers } };
    };
    return [name, { ...clip, pose }];
  }),
);
