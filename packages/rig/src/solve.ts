import { DEFAULT_BODY, type Body } from "./body";
import { aroundEdge, bookFrame, supportGrip, turnGrip, type Reading } from "./book";
import {
  aimHand,
  fingerRotations,
  gripOffset,
  HAND_SHAPES,
  PALM_DEPTH,
  shapeOf,
  type FingersGoal,
  type HandAim,
  type HandHold,
  type HandShape,
  type Holds,
} from "./hand";
import { armAt, ARM_REACH, legAt, outward, reachWith, stepWith, type Side } from "./ik";
import {
  add,
  clamp,
  deg,
  IDENTITY,
  inverse,
  lerp,
  mix,
  mul,
  normalize,
  rotate,
  rotX,
  rotY,
  rotZ,
  scale,
  slerp,
  smoothstep,
  subtract,
  type Quat,
  type Vec3,
} from "./math";
import { boneOffset, poseTransform, type Pose } from "./skeleton";

/*
 * Adds detail to people's animated poses: posture, looking at things, and reaching for objects
 * or for each other. Angles are in degrees. "Right" is always the person's own right.
 */

/** Places on someone's body that another person can touch. */
const TOUCH_POINTS = {
  head: { bone: "Head", offset: [0, 0.31, 0] },
  left_cheek: { bone: "Head", offset: [0.15, 0.1, 0.06] },
  right_cheek: { bone: "Head", offset: [-0.15, 0.1, 0.06] },
  left_shoulder: { bone: "Spine2", offset: [0.17, 0.16, 0] },
  right_shoulder: { bone: "Spine2", offset: [-0.17, 0.16, 0] },
  left_hand: { bone: "LeftHand", offset: [0.04, 0, 0] },
  right_hand: { bone: "RightHand", offset: [-0.04, 0, 0] },
  left_back: { bone: "Spine2", offset: [0.17, 0.02, -0.06] },
  right_back: { bone: "Spine2", offset: [-0.17, 0.02, -0.06] },
} satisfies Record<string, { bone: string; offset: Vec3 }>;

export type TouchPoint = keyof typeof TOUCH_POINTS;

/** Somewhere to look at or reach for. It's worked out again for every frame. */
export type Target =
  | { type: "world"; at: Vec3 }
  /** Relative to the person's own chest, so it moves with them. */
  | { type: "chest"; at: Vec3 }
  | { type: "face"; of: string }
  /** In front of the person's own mouth. */
  | { type: "mouth" }
  /** Relative to the hips. `tap` makes the hand move as if it's typing. */
  | { type: "lap"; at: Vec3; tap?: number }
  /** A point in the world, with the hand moving as if it's typing. */
  | { type: "tap"; at: Vec3 }
  | { type: "touch"; of: string; point: TouchPoint }
  /** Where this hand meets another person's hand, halfway between them. */
  | {
      type: "meet";
      with: string;
      side: Side;
      height: "low" | "middle" | "high";
      /** How far the hands move up and down, in meters, as in a handshake. */
      shake?: number;
    };

export type HeadGoal = { turn?: number; nod?: number; tilt?: number } | { look: Target };
export interface TorsoGoal {
  lean?: number;
  side?: number;
  turn?: number;
}
export interface BodyGoal {
  /** How far to lower the hips, in meters. The feet stay where they are. */
  crouch?: number;
  /** How far to shift the hips to the right, in meters. */
  sway?: number;
}
export type ArmGoal =
  { forward?: number; out?: number; bend?: number; twist?: number } | { reach: Target };
export type HandGoal =
  | { bend?: number; turn?: number }
  /** Faces a certain way, however the arm is bent. It's relative to the person. */
  | { aim: HandAim };
export interface LegGoal {
  forward?: number;
  out?: number;
  bend?: number;
}

/** What each part of the body can be asked to do. */
export interface PartGoals {
  head: HeadGoal;
  torso: TorsoGoal;
  body: BodyGoal;
  left_arm: ArmGoal;
  right_arm: ArmGoal;
  left_hand: HandGoal;
  right_hand: HandGoal;
  left_fingers: FingersGoal;
  right_fingers: FingersGoal;
  left_leg: LegGoal;
  right_leg: LegGoal;
}
export type PartName = keyof PartGoals;
export const PART_NAMES: readonly PartName[] = [
  "head",
  "torso",
  "body",
  "left_arm",
  "right_arm",
  "left_hand",
  "right_hand",
  "left_fingers",
  "right_fingers",
  "left_leg",
  "right_leg",
];

/** A change from one goal to the next. Null means following the animation. */
export interface Blend<T> {
  from: T | null;
  to: T | null;
  /** How far the change has got, from 0 to 1. */
  u: number;
}
export type PartBlends = { [P in PartName]?: Blend<PartGoals[P]> };

export interface Person {
  id: string;
  x: number;
  /** How high the ground under their feet is. */
  y?: number;
  z: number;
  yaw: number;
  body?: Body;
  /** The animated pose, which the parts are added to. */
  pose: Pose;
  parts: PartBlends;
  /** What's in each hand. This matters more than any goals for that hand. */
  holds?: Holds;
  /** The book that they're reading, which uses both hands. */
  reading?: Reading;
  /** Raises the hips, in meters, for a seat that is higher than usual. */
  lift?: number;
  /** Seconds, for movements that repeat. */
  time: number;
}

export interface SolvedPerson {
  pose: Pose;
  body: Body;
  /**
   * Finds a point on the body in the world, from its offset from a bone. The offset is in meters
   * before scaling, so the same offset finds the same place on everyone.
   */
  locate(bone: string, offset?: Vec3): Vec3;
}

const SIDES: readonly Side[] = ["Left", "Right"];
const SPINE = ["Spine", "Spine1", "Spine2"] as const;
/** How far people can comfortably look to the side, and up or down. */
const LOOK_LIMIT = { turn: 68, nod: 38 };
/** From a wrist to the middle of its palm. */
const PALM = 0.055;

/** Solves everyone together, because people can look at and touch each other. */
export function solvePeople(people: Person[]): Map<string, SolvedPerson> {
  const solved = new Map<string, SolvedPerson>();
  for (const person of people) {
    const pose: Pose = { hips: person.pose.hips, rotations: { ...person.pose.rotations } };
    const turn = rotY(person.yaw);
    const body = person.body ?? DEFAULT_BODY;
    solved.set(person.id, {
      pose,
      body,
      locate(bone, offset = [0, 0, 0]) {
        const joint = poseTransform(pose, bone, body);
        const local = bone === "Head" ? scale(offset, body.head) : offset;
        const point = scale(add(joint.position, rotate(joint.rotation, local)), body.scale);
        return add([person.x, person.y ?? 0, person.z], rotate(turn, point));
      },
    });
  }
  // Each step uses the results of the ones before it, for everyone. Arms come last, because
  // hands can only meet once both people's shoulders have stopped moving.
  for (const person of people) solveLowerBody(person, solved.get(person.id)!.pose);
  for (const person of people) spreadArms(solved.get(person.id)!);
  for (const person of people) solveTorso(person, solved.get(person.id)!.pose);
  for (const person of people) solveHead(person, solved);
  // Work out every arm's target before moving any of them, so that the order doesn't matter.
  const arms = people.map((person) => solveArms(person, solved));
  people.forEach(({ id }, i) => Object.assign(solved.get(id)!.pose.rotations, arms[i]));
  return solved;
}

/** Blends an amount, where a missing goal or value counts as 0. */
function amount<T extends object>(blend: Blend<T> | undefined, key: keyof T): number {
  if (!blend) return 0;
  const read = (goal: T | null) => (goal?.[key] as number | undefined) ?? 0;
  return lerp(read(blend.from), read(blend.to), blend.u);
}

function turnBone(pose: Pose, bone: string, extra: Quat): void {
  pose.rotations[bone] = mul(extra, pose.rotations[bone] ?? IDENTITY);
}

// --- Posture ------------------------------------------------------------------------------

function solveLowerBody({ parts, lift = 0, body = DEFAULT_BODY }: Person, pose: Pose): void {
  const crouch = amount(parts.body, "crouch") - lift / body.scale;
  const sway = amount(parts.body, "sway");
  if (crouch !== 0 || sway !== 0) {
    // Remember where the feet are, move the hips, then bend the legs to put the feet back.
    const feet = SIDES.map((side) => poseTransform(pose, `${side}Foot`, body));
    pose.hips = add(pose.hips, [-sway, -crouch, 0]);
    SIDES.forEach((side, i) => {
      const hip = add(pose.hips, boneOffset(`${side}UpLeg`, body));
      const ankle = subtract(feet[i]!.position, hip);
      setLeg(pose, side, stepWith(ankle, feet[i]!.rotation));
    });
  }

  for (const [side, blend] of [
    ["Left", parts.left_leg],
    ["Right", parts.right_leg],
  ] as const) {
    if (!blend) continue;
    const animated = {
      upLeg: pose.rotations[`${side}UpLeg`] ?? IDENTITY,
      leg: pose.rotations[`${side}Leg`] ?? IDENTITY,
      foot: pose.rotations[`${side}Foot`] ?? IDENTITY,
    };
    const from = blend.from ? legAt(side, blend.from) : animated;
    const to = blend.to ? legAt(side, blend.to) : animated;
    setLeg(pose, side, {
      upLeg: slerp(from.upLeg, to.upLeg, blend.u),
      leg: slerp(from.leg, to.leg, blend.u),
      foot: slerp(from.foot, to.foot, blend.u),
    });
  }
}

function setLeg(
  pose: Pose,
  side: Side,
  { upLeg, leg, foot }: { upLeg: Quat; leg: Quat; foot: Quat },
): void {
  pose.rotations[`${side}UpLeg`] = upLeg;
  pose.rotations[`${side}Leg`] = leg;
  pose.rotations[`${side}Foot`] = foot;
}

/** Holds hanging arms away from a wide body. Raised arms don't need it. */
function spreadArms({ pose, body }: SolvedPerson): void {
  if (body.arms === 0) return;
  for (const side of SIDES) {
    const s = outward(side);
    const arm = pose.rotations[`${side}Arm`] ?? IDENTITY;
    const down = clamp(-rotate(arm, [s, 0, 0])[1], 0, 1);
    turnBone(pose, `${side}Arm`, rotZ(s * body.arms * down));
  }
}

function solveTorso({ parts: { torso } }: Person, pose: Pose): void {
  if (!torso) return;
  // Sharing the movement between three bones curves the back smoothly.
  const share = (key: keyof TorsoGoal) => deg(amount(torso, key)) / SPINE.length;
  const bend = mul(rotY(-share("turn")), rotX(share("lean")), rotZ(share("side")));
  for (const bone of SPINE) turnBone(pose, bone, bend);
}

// --- Head ---------------------------------------------------------------------------------

function solveHead(person: Person, solved: Map<string, SolvedPerson>): void {
  const { head } = person.parts;
  if (!head) return;
  const self = solved.get(person.id)!;

  const angles = (goal: HeadGoal | null): Vec3 => {
    if (!goal) return [0, 0, 0];
    if (!("look" in goal)) return [goal.turn ?? 0, goal.nod ?? 0, goal.tilt ?? 0];
    const target = findTarget(goal.look, person, solved, "Right");
    const eyes = self.locate("Head", [0, 0.148, 0]);
    const chest = mul(rotY(person.yaw), poseTransform(self.pose, "Spine2").rotation);
    const [x, y, z] = rotate(inverse(chest), subtract(target, eyes));
    const turn = (-Math.atan2(x, z) * 180) / Math.PI;
    const nod = (Math.atan2(-y, Math.hypot(x, z)) * 180) / Math.PI;
    return [
      clamp(turn, -LOOK_LIMIT.turn, LOOK_LIMIT.turn),
      clamp(nod, -LOOK_LIMIT.nod, LOOK_LIMIT.nod),
      0,
    ];
  };
  const [turn, nod, tilt] = mix(angles(head.from), angles(head.to), head.u);
  for (const [bone, part] of [
    ["Neck", 0.35],
    ["Head", 0.65],
  ] as const) {
    const bend = mul(rotY(-deg(turn) * part), rotX(deg(nod) * part), rotZ(deg(tilt) * part));
    turnBone(self.pose, bone, bend);
  }
}

// --- Arms ---------------------------------------------------------------------------------

interface ArmPose {
  arm: Quat;
  foreArm: Quat;
}

/** Bends an arm to put its wrist at a point in the world. */
function armTo(
  { locate, pose, body }: SolvedPerson,
  yaw: number,
  side: Side,
  wrist: Vec3,
): ArmPose {
  const frame = mul(rotY(yaw), poseTransform(pose, `${side}Shoulder`).rotation);
  const offset = scale(subtract(wrist, locate(`${side}Arm`)), 1 / body.scale);
  return reachWith(side, rotate(inverse(frame), offset));
}

function solveArms(person: Person, solved: Map<string, SolvedPerson>): Record<string, Quat> {
  const self = solved.get(person.id)!;
  const { pose, body } = self;
  const { parts, holds, reading, yaw, time } = person;
  const result: Record<string, Quat> = {};
  for (const side of SIDES) {
    const [armBlend, handBlend, fingersBlend] =
      side === "Left"
        ? ([parts.left_arm, parts.left_hand, parts.left_fingers] as const)
        : ([parts.right_arm, parts.right_hand, parts.right_fingers] as const);
    const hold = holds?.[side];
    const animated: ArmPose = {
      arm: pose.rotations[`${side}Arm`] ?? IDENTITY,
      foreArm: pose.rotations[`${side}ForeArm`] ?? IDENTITY,
    };
    let arm = animated;

    if (armBlend) {
      const place = (goal: ArmGoal | null): ArmPose => {
        if (!goal) return animated;
        if (!("reach" in goal)) {
          return armAt(side, {
            forward: deg(goal.forward ?? 0),
            out: deg(goal.out ?? 8),
            bend: deg(goal.bend ?? 0),
            twist: deg(goal.twist ?? 0),
          });
        }
        const found = findTarget(goal.reach, person, solved, side);
        const target = hold ? reachToHold(goal.reach, found, hold, person, self) : found;
        // People let go of each other as they move apart, instead of stretching.
        const apart = Math.hypot(...subtract(target, self.locate(`${side}Arm`)));
        const grip = isContact(goal.reach) ? 1 - smoothstep(0.5, 0.64, apart / body.scale) : 1;
        return blendArm(animated, armTo(self, yaw, side, target), grip);
      };
      arm = blendArm(place(armBlend.from), place(armBlend.to), armBlend.u);
    }

    // Which way the hand faces, and what its fingers do. Reaching for someone or something
    // shapes the hand by itself, and then the script's own goals can change it.
    const name = `${side}Hand`;
    const wrist = pose.rotations[name] ?? IDENTITY;
    const aimed = (at: ArmPose, aim: Quat): Quat => {
      const shoulder = poseTransform(pose, `${side}Shoulder`).rotation;
      return mul(inverse(mul(shoulder, at.arm, at.foreArm)), aim);
    };
    const natural = (goal: ArmGoal | null | undefined) =>
      goal && "reach" in goal ? handFor(goal.reach, side, time) : {};
    const [before, after] = [natural(armBlend?.from), natural(armBlend?.to)];
    const turned = ({ aim }: { aim?: HandAim }) => (aim ? aimed(arm, aimHand(side, aim)) : wrist);
    let hand = armBlend ? slerp(turned(before), turned(after), armBlend.u) : wrist;
    if (handBlend) {
      const base = hand;
      const turn = (goal: HandGoal | null): Quat => {
        if (!goal) return base;
        if ("aim" in goal) return aimed(arm, aimHand(side, goal.aim));
        // In the rest pose the arm points sideways, so bending the wrist turns it about Z.
        const bend = rotZ(-outward(side) * deg(goal.bend ?? 0));
        return mul(bend, rotX(-deg(goal.turn ?? 0)), base);
      };
      hand = slerp(turn(handBlend.from), turn(handBlend.to), handBlend.u);
    }

    let fingers = animatedFingers(pose, side);
    const bend = (shape: HandShape | undefined, u: number) => {
      if (u > 0 && shape) fingers = blendAll(fingers, fingerRotations(side, shape), u);
    };
    if (armBlend) {
      const [from, to] = [before.shape, after.shape];
      const rest = fingers;
      const start = from ? fingerRotations(side, from) : rest;
      fingers = blendAll(start, to ? fingerRotations(side, to) : rest, armBlend.u);
    }
    if (fingersBlend) {
      const rest = fingers;
      const place = (goal: FingersGoal | null) =>
        goal ? fingerRotations(side, shapeOf(goal)) : rest;
      fingers = blendAll(place(fingersBlend.from), place(fingersBlend.to), fingersBlend.u);
    }

    if (hold) {
      hand = slerp(hand, aimed(arm, holdAim(hold)), hold.amount);
      // The hand opens on the way there, and then closes.
      bend(READY, hold.amount * (1 - hold.closed));
      bend(hold.shape, hold.closed);
    }
    if (reading) {
      const book = readingArm(reading, person, self, side);
      arm = blendArm(arm, book.arm, reading.amount);
      hand = slerp(hand, aimed(arm, book.aim), reading.amount);
      bend(HAND_SHAPES.support, reading.amount);
      bend(HAND_SHAPES.pinch, reading.amount * book.grab);
    }

    if (armBlend || reading) {
      result[`${side}Arm`] = arm.arm;
      result[`${side}ForeArm`] = arm.foreArm;
    }
    result[name] = hand;
    Object.assign(result, fingers);
  }
  return result;
}

/** How a hand looks just before it takes hold of something. */
const READY: HandShape = {
  thumb: [38, 4],
  index: [14, 24],
  middle: [14, 24],
  ring: [16, 26],
  pinky: [18, 28],
  spread: 5,
  out: 12,
};

function blendArm(a: ArmPose, b: ArmPose, u: number): ArmPose {
  return { arm: slerp(a.arm, b.arm, u), foreArm: slerp(a.foreArm, b.foreArm, u) };
}

function blendAll(
  a: Record<string, Quat>,
  b: Record<string, Quat>,
  u: number,
): Record<string, Quat> {
  return Object.fromEntries(Object.entries(b).map(([name, q]) => [name, slerp(a[name]!, q, u)]));
}

/** The fingers from the animation. Anything without them has relaxed hands. */
function animatedFingers({ rotations }: Pose, side: Side): Record<string, Quat> {
  const relaxed = fingerRotations(side, HAND_SHAPES.relaxed);
  return Object.fromEntries(
    Object.entries(relaxed).map(([name, q]) => [name, rotations[name] ?? q]),
  );
}

/** How a hand naturally looks while it reaches for something. */
function handFor(target: Target, side: Side, time: number): { aim?: HandAim; shape?: HandShape } {
  const inward: Vec3 = [-outward(side), 0, 0];
  if (target.type === "touch") return { shape: HAND_SHAPES.flat };
  if (target.type === "tap" || (target.type === "lap" && target.tap)) {
    const aim: HandAim = { fingers: [0, 0, 1], palm: [0, -1, 0] };
    return { aim, shape: typingShape(side, time) };
  }
  if (target.type !== "meet") return {};
  if (target.height === "high") {
    return { aim: { fingers: [0, 1, 0], palm: [0, 0, 1] }, shape: HAND_SHAPES.open };
  }
  if (target.shake) return { aim: { fingers: [0, 0, 1], palm: inward }, shape: HAND_SHAPES.clasp };
  return target.height === "low" ? { shape: HAND_SHAPES.clasp } : {};
}

/** Each finger presses its keys at its own times. */
function typingShape(side: Side, time: number): HandShape {
  const press = (i: number): [number, number] => {
    const phase = i * 1.7 + (side === "Left" ? 0 : 0.8);
    return [24 + 16 * Math.max(0, Math.sin(time * (9 + i) + phase)), 34];
  };
  return {
    thumb: [22, 12],
    index: press(0),
    middle: press(1),
    ring: press(2),
    pinky: press(3),
    spread: 5,
    out: 4,
  };
}

/** How a hand is turned while it holds something. They tip together. */
export const holdAim = ({ aim, tip }: HandHold): Quat => mul(rotX(-tip), aim);

/** Moves a target for the wrist so that the palm, or whatever it's holding, goes there instead. */
function reachToHold(
  { type }: Target,
  wrist: Vec3,
  hold: HandHold,
  { yaw }: Person,
  { locate, body }: SolvedPerson,
): Vec3 {
  if (type !== "world" && type !== "chest" && type !== "mouth") return wrist;
  const turn = rotY(yaw);
  const tipped = rotate(rotX(-hold.tip), hold.toLips);
  const grip =
    type === "mouth" ? subtract(locate("Head", [0, 0.07, 0.15]), rotate(turn, tipped)) : wrist;
  const offset = scale(rotate(mul(turn, holdAim(hold)), hold.offset), body.scale);
  return mix(wrist, subtract(grip, offset), hold.amount);
}

/** Where an arm goes to hold an open book, or turn its pages. */
function readingArm(
  reading: Reading,
  { yaw }: Person,
  self: SolvedPerson,
  side: Side,
): { arm: ArmPose; aim: Quat; grab: number } {
  const { scale: size } = self.body;
  const frame = bookFrame(size);
  const grab = side === "Right" ? reading.grab : 0;
  const support = supportGrip(side, reading);
  const turn = turnGrip(reading);
  const aim = mul(frame.turn, slerp(aimHand(side, support), aimHand(side, turn), grab));

  const palm = gripOffset(side, 0);
  // Between the tips of the thumb and first finger.
  const pinch: Vec3 = [outward(side) * 0.118, -0.038, 0.03];
  const point = add(mix(support.at, turn.at, grab), aroundEdge(grab));
  const local = add(frame.at, rotate(frame.turn, point));
  const offset = scale(rotate(aim, mix(palm, pinch, grab)), size);
  const wrist = add(self.locate("Spine2"), rotate(rotY(yaw), subtract(local, offset)));
  return { arm: armTo(self, yaw, side, wrist), aim, grab };
}

const isContact = ({ type }: Target) => type === "touch" || type === "meet";

/** Finds a target in the world. For an arm, this is where its wrist should go. */
function findTarget(
  target: Target,
  person: Person,
  solved: Map<string, SolvedPerson>,
  side: Side,
): Vec3 {
  const self = solved.get(person.id)!;
  switch (target.type) {
    case "world":
      return target.at;
    case "chest":
      return add(
        self.locate("Spine2"),
        rotate(rotY(person.yaw), scale(target.at, self.body.scale)),
      );
    case "mouth":
      return self.locate("Head", [outward(side) * 0.06, -0.06, 0.2]);
    case "lap": {
      const lift = target.tap ? typing(person.time, side) : 0;
      const [x, y, z] = target.at;
      const at = scale([x, y + lift, z], self.body.scale);
      return add(self.locate("Hips"), rotate(rotY(person.yaw), at));
    }
    case "tap":
      return add(target.at, [0, typing(person.time, side), 0]);
    case "face":
      return (solved.get(target.of) ?? self).locate("Head", [0, 0.135, 0]);
    case "touch": {
      const { bone, offset } = TOUCH_POINTS[target.point];
      const point = (solved.get(target.of) ?? self).locate(bone, offset);
      // The palm should touch the point, so the wrist stops short of it.
      const shoulder = self.locate(`${side}Arm`);
      return add(point, scale(normalize(subtract(shoulder, point)), PALM * self.body.scale));
    }
    case "meet":
      return meetingPoint(target, person, self, solved.get(target.with) ?? self, side);
  }
}

/** How far a typing hand is above the keys. It types in bursts, with short pauses. */
function typing(time: number, side: Side): number {
  const phase = side === "Left" ? 0 : 1.9;
  const burst = Math.max(0, Math.sin(time * 2.1 + phase) + 0.55) / 1.55;
  return 0.016 * burst * Math.abs(Math.sin(time * 14 + phase));
}

function meetingPoint(
  { side: otherSide, height, shake = 0 }: Extract<Target, { type: "meet" }>,
  { time, yaw }: Person,
  self: SolvedPerson,
  other: SolvedPerson,
  side: Side,
): Vec3 {
  const mine = self.locate(`${side}Arm`);
  const theirs = other.locate(`${otherSide}Arm`);
  // Shorter arms go less of the way. Summing the scales first makes both people's answers match.
  const [a, b] = [self.body.scale, other.body.scale];
  const total = a + b;
  const middle = mix(mine, theirs, a / total);
  const size = total / 2;
  const across = Math.hypot(mine[0] - theirs[0], mine[2] - theirs[2]);

  // A little in front of both people. When they face each other, this cancels out.
  const front = (who: SolvedPerson) =>
    scale(subtract(who.locate("Hips", [0, 0, 1]), who.locate("Hips")), 1 / who.body.scale);
  const ahead = scale(add(front(self), front(other)), 0.5);
  const forward = 0.13 * size;

  // Hands hang as low as both arms allow.
  const range = (arm: number) => {
    const flat = (across * arm) / total + forward * 0.5;
    return Math.sqrt(Math.max(0.0025, (ARM_REACH * arm * 0.95) ** 2 - flat ** 2));
  };
  // Shoulders can be at different heights, so stay within reach of both.
  const lowest = Math.max(mine[1] - range(a), theirs[1] - range(b));
  const highest = Math.min(mine[1] + range(a), theirs[1] + range(b));
  const shoulders = (mine[1] + theirs[1]) / 2;
  const wanted = shoulders - { low: 0.38, middle: 0.24, high: -0.24 }[height] * size;
  const y = lowest > highest ? (lowest + highest) / 2 : clamp(wanted, lowest, highest);
  const wobble = shake * Math.sin(time * 2 * Math.PI * 2.2);

  // Each wrist stays on its own side, so that the palms touch. In a high five the hands point up,
  // so only their thickness is between them. In a handshake they point ahead, side by side.
  const apart = normalize([mine[0] - theirs[0] || 1e-6, 0, mine[2] - theirs[2]]);
  const between = height === "high" ? PALM_DEPTH : PALM;
  const beside = shake ? outward(side) * PALM_DEPTH * 0.8 * a : 0;
  return add(
    add(
      [middle[0] + Math.cos(yaw) * beside, y, middle[2] - Math.sin(yaw) * beside],
      [ahead[0] * forward, wobble, ahead[2] * forward],
    ),
    scale(apart, Math.min(between * a, (across * a) / total)),
  );
}
