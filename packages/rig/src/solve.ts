import { DEFAULT_BODY, type Body } from "./body";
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
export interface HandGoal {
  bend?: number;
  turn?: number;
}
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

function solveArms(person: Person, solved: Map<string, SolvedPerson>): Record<string, Quat> {
  const { pose, body } = solved.get(person.id)!;
  const result: Record<string, Quat> = {};
  for (const [side, armBlend, handBlend] of [
    ["Left", person.parts.left_arm, person.parts.left_hand],
    ["Right", person.parts.right_arm, person.parts.right_hand],
  ] as const) {
    if (armBlend) {
      const animated = {
        arm: pose.rotations[`${side}Arm`] ?? IDENTITY,
        foreArm: pose.rotations[`${side}ForeArm`] ?? IDENTITY,
      };
      const place = (goal: ArmGoal | null) => {
        if (!goal) return animated;
        if (!("reach" in goal)) {
          return armAt(side, {
            forward: deg(goal.forward ?? 0),
            out: deg(goal.out ?? 8),
            bend: deg(goal.bend ?? 0),
            twist: deg(goal.twist ?? 0),
          });
        }
        const target = findTarget(goal.reach, person, solved, side);
        const shoulder = solved.get(person.id)!.locate(`${side}Arm`);
        // People let go of each other as they move apart, instead of stretching.
        const apart = Math.hypot(...subtract(target, shoulder));
        const grip = isContact(goal.reach) ? 1 - smoothstep(0.5, 0.64, apart / body.scale) : 1;
        const frame = mul(rotY(person.yaw), poseTransform(pose, `${side}Shoulder`).rotation);
        const offset = scale(subtract(target, shoulder), 1 / body.scale);
        const hand = reachWith(side, rotate(inverse(frame), offset));
        return {
          arm: slerp(animated.arm, hand.arm, grip),
          foreArm: slerp(animated.foreArm, hand.foreArm, grip),
        };
      };
      const from = place(armBlend.from);
      const to = place(armBlend.to);
      result[`${side}Arm`] = slerp(from.arm, to.arm, armBlend.u);
      result[`${side}ForeArm`] = slerp(from.foreArm, to.foreArm, armBlend.u);
    }
    if (handBlend) {
      // In the rest pose the arm points sideways, so bending the wrist turns it about Z.
      const s = outward(side);
      const bend = rotZ(-s * deg(amount(handBlend, "bend")));
      const turn = rotX(-deg(amount(handBlend, "turn")));
      const hand = `${side}Hand`;
      result[hand] = mul(bend, turn, pose.rotations[hand] ?? IDENTITY);
    }
  }
  return result;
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
  { time }: Person,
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

  // Each wrist stays on its own side, so that the palms touch.
  const apart = normalize([mine[0] - theirs[0] || 1e-6, 0, mine[2] - theirs[2]]);
  return add(
    add([middle[0], y, middle[2]], [ahead[0] * forward, wobble, ahead[2] * forward]),
    scale(apart, Math.min(PALM * a, (across * a) / total)),
  );
}
