import {
  boundsOf,
  HUMANOID_CLIPS,
  STAIR,
  type Bounds,
  type Hinge,
  type Vec3,
} from "@theatre/assets";
import {
  ARM_REACH,
  poseTransform,
  restPosition,
  rotX,
  type ArmGoal,
  type HandAim,
  type HandShapeName,
  type PartGoals,
  type PartName,
  type Side,
  type Target,
} from "@theatre/rig";
import {
  didYouMean,
  PART_NAMES,
  SPEEDS,
  VOICE_NAMES,
  type Action,
  type Issue,
  type Shot,
  type VoiceName,
} from "@theatre/schema";
import {
  driveTime,
  fillIn,
  planRoute,
  vehicleAt,
  type DriveSegment,
  type Pose,
  type RoadLine,
} from "./drive";
import { walkDuration } from "./easing";
import {
  covers,
  stoppingDistance,
  toLocal,
  toWorld,
  type Footprint,
  type Position,
} from "./footprint";
import {
  aim,
  fromYaw,
  GRAVITY,
  isRound,
  MOTION_STEP,
  simulate,
  turned,
  type Launch,
  type Loose,
  type Rotation,
  type Simulation,
  type Solid,
} from "./physics";
import { ROOM, STREET, streetPosts } from "./places";
import { PERSON_BOUNDS, ridesIn, roadEnds, SEAT_TO_FEET, surface, type Placed } from "./layout";
import { baseToGrip, gripWidth, heldYaw } from "./grip";
import { CLOSE, OPEN, planReading } from "./holding";
import { KITE_TIME } from "./kite";
import { findClimb, reversed, type Climb, type Heights } from "./climb";
import { findPath, heading, pathLength, pointAlong, turnBetween } from "./nav";
import { Scene, type SceneProp } from "./scene";
import { estimateDuration, speechKey, timeWords, visibleText, type SpeechLibrary } from "./speech";
import {
  heightAt,
  fallAmount,
  HOP,
  positionAt,
  propAt,
  restsAt,
  STEP,
  SWING_TIME,
  yawAt,
  type ActorTrack,
  type ClipSegment,
  type Hands,
  type MoveSegment,
  type PartKey,
  type PropStay,
  type RideSegment,
  type SpeechLine,
  type World,
} from "./timeline";
import {
  blockName,
  BLOCKS,
  changesAt,
  CLEARING,
  columnsAt,
  Landscape,
  planStructure,
  STRUCTURE_BLOCKS,
  STRUCTURE_SIZES,
  type Biome,
  type BlockChange,
  type Cell,
} from "./voxels";

/* Works out when each action in a shot happens, and what it does. */

/** The actions that can be played so far. */
export const SUPPORTED = [
  "walk_to",
  "run_to",
  "follow",
  "face",
  "look_at",
  "play",
  "count",
  "hand_sign",
  "emote",
  "say",
  "pose",
  "relax",
  "reach",
  "hold_hands",
  "hug",
  "handshake",
  "high_five",
  "sit_on",
  "stand_up",
  "pick_up",
  "place_on",
  "drop",
  "give",
  "throw",
  "kick",
  "push",
  "open",
  "close",
  "interact",
  "knock_down",
  "enter_vehicle",
  "exit_vehicle",
  "drive_to",
  "drink",
  "eat",
  "type",
  "read",
  "wait",
  "sfx",
  "show_text",
  "effect",
  "place_block",
  "break_block",
  "build",
  "climb",
  "fly_kite",
] as const;

/** People can look at or face the audience, as well as things in the scene. */
export const AUDIENCE = "audience";

type Path = Issue["path"];
type Of<K extends Action["do"]> = Extract<Action, { do: K }>;

/** Something that only one action can control at a time. */
type Channel = "legs" | "turn" | "upper" | "voice" | PartName;

/** Actions that use whatever someone is holding. */
const USES_HELD: ReadonlySet<string> = new Set([
  "throw",
  "give",
  "drop",
  "place_on",
  "drink",
  "eat",
  "read",
  "fly_kite",
]);

/** The highest a block can be. */
const TALLEST = 16;
/** The most blocks in one building. */
const MOST_BLOCKS = 420;

let lastLandscape: { key: string; land: Landscape } | undefined;
/** Landscapes take a moment to make, so this keeps the last one. */
function landscapeFor(biome: Biome, seed: number): Landscape {
  const key = `${biome} ${seed}`;
  if (lastLandscape?.key !== key) lastLandscape = { key, land: new Landscape(biome, seed) };
  return lastLandscape.land;
}

/** How fast each named speed is in a vehicle, in meters per second. */
const DRIVING_SPEEDS = { slow: 2.5, walk: 4, brisk: 6, run: 9, sprint: 13 } as const;
const FASTEST_DRIVE = 18;
/** Vehicles can go under anything higher than this, in meters. */
const VEHICLE_HEIGHT = 1.5;

/** The most things that physics moves at once. The rest stay where they are. */
const MOST_LOOSE = 10;
export const FARTHEST_THROW = 12;
/** How far away an explosion moves things, in meters. */
export const BLAST_RADIUS = 3;
/** How long someone stays on the ground, in seconds. */
const LYING_TIME = 0.9;

const SPEED_LIMITS = { min: 0.3, max: 6 };
/** Above this speed, people run. */
const RUN_FROM = 2.2;
const TURN_SPEED = (300 * Math.PI) / 180;
const MIN_TURN = 0.2;
/** Facing farther from the audience than this shows someone's back, in radians. */
const BACK_TURNED = (95 * Math.PI) / 180;
/** How far from the audience people turn when they cheat out, in radians. */
const CHEAT = (62 * Math.PI) / 180;
/** Smaller turns happen while setting off, instead of beforehand. */
const TURN_FIRST = 0.8;
/** How far from a character to stop by default. */
const PERSONAL_SPACE = 0.8;
/** How long to wait after a line before the next action. */
const BREATH = 0.25;
/** For things that last until something else changes them. */
const FOREVER = 1e9;
const EPSILON = 1e-3;

/** How long it takes to hold up a hand, or lower it. */
const RAISE_HAND = 0.5;
const PALM_OUT: HandAim = { fingers: [0, 1, 0], palm: [0, 0, 1] };
/** How far a hand turns to show an OK sign, in radians. */
const OK_TURN = (42 * Math.PI) / 180;
/** The shape of a hand with each number of fingers up. */
const COUNTING: readonly HandShapeName[] = ["fist", "one", "two", "three", "four", "five"];
const NUMBERS = "One Two Three Four Five Six Seven Eight Nine Ten".split(" ");

/** How close two people should be for each kind of contact, and the farthest that works. */
const CONTACT = {
  hold_hands: { ideal: 0.65, max: 0.85, beside: 1.05 },
  hug: { ideal: 0.42, max: 0.52, beside: 0.95 },
  handshake: { ideal: 0.75, max: 0.88, beside: 1 },
  high_five: { ideal: 0.7, max: 0.8, beside: 0.95 },
  give: { ideal: 0.75, max: 0.88, beside: 1 },
};

/** How fast people climb, in meters per second along the ground. */
const CLIMB_SPEED = 0.95;
/** How far planes need to go, to take off and land, in meters. */
const SHORTEST_FLIGHT = 14;

/** How high a usual seat is. Sizes are measured up from it when someone is sitting. */
const SEAT_HEIGHT = 0.45;
/** Where a height on the usual body is on someone else's. */
const heightOn = ({ body }: ActorTrack, height: number, sitting = false) =>
  sitting ? SEAT_HEIGHT + (height - SEAT_HEIGHT) * body.scale : height * body.scale;
/** How far in front of their usual spot something is. Someone sitting is measured from their hips. */
const aheadOf = ({ body }: ActorTrack, z: number, sitting = false) =>
  sitting ? (z + SEAT_TO_FEET) * body.scale - SEAT_TO_FEET : z * body.scale;

const secs = (t: number) => `${Number(t.toFixed(2))}s`;
const list = (names: readonly string[]) => names.join(", ");
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const degrees = (radians: number) => (radians * 180) / Math.PI;
const armPart = (side: Side): "left_arm" | "right_arm" =>
  side === "Left" ? "left_arm" : "right_arm";
const otherSide = (side: Side): Side => (side === "Left" ? "Right" : "Left");
const gap = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.z - b.z);

export interface Context {
  scene: Scene;
  library: SpeechLibrary;
  world: World;
  seed: number;
  narrator: VoiceName;
  /** How fast everyone talks, where 1 is normal. */
  pace: number;
  /** Reports an unknown id, and returns whether it exists. */
  checkId(id: string, kind: "actor" | "target" | "prop", path: Path): boolean;
  report(severity: Issue["severity"], path: Path, message: string): void;
}

/** An action that has been given a place in someone's schedule. */
interface Booking {
  index: number;
  start: number;
  end: number;
  uses: ReadonlySet<Channel>;
}

/** One person's actions in a shot. The narrator has no actor. */
interface Queue {
  name: string;
  actor?: ActorTrack;
  /** `after` is set when something has to wait, such as for a hug that someone else started. */
  items: { action: Action; index: number; after?: number }[];
  bookings: Booking[];
  /** When the latest action in sequence starts and ends. */
  last: { index: number; start: number; end: number; loops: boolean };
  /** Whether they've said anything, so their times depend on how long the recording is. */
  spoke: boolean;
}

/** What an action will do. Nothing changes until it has been checked and committed. */
class Plan {
  end: number;
  readonly uses = new Set<Channel>();
  /** What it needs from other people. */
  readonly partners = new Map<string, { start: number; end?: number; uses: Set<Channel> }>();
  /** Something worth seeing goes on until then, but doesn't keep them busy. */
  linger = 0;
  position: Position;
  yaw: number;
  /** They got up from a seat earlier in this plan. The scene only changes once it's committed. */
  stoodUp = false;
  /** How high up they are, after climbing something. */
  height = 0;
  /** The stairs that they went up, which they can come back down. */
  stairs: Climb | undefined;
  private readonly steps: ((cutoff: number) => void)[] = [];

  constructor(
    readonly actor: ActorTrack,
    readonly start: number,
    readonly path: Path,
  ) {
    this.end = start;
    this.position = positionAt(actor, start);
    this.yaw = yawAt(actor, start);
    const move = actor.moves.findLast((other) => other.start <= start);
    if (!move?.heights || actor.rides.some((ride) => ride.start <= start && start < ride.end))
      return;
    this.height = heightAt(actor, start);
    if (move.stairs) this.stairs = { path: move.path, heights: move.heights };
  }

  use(...channels: Channel[]): void {
    for (const channel of channels) this.uses.add(channel);
  }

  /** Adds something to do at a certain time. It's skipped if the shot has ended by then. */
  at(time: number, step: (cutoff: number) => void): void {
    this.steps.push((cutoff) => {
      if (time < cutoff - EPSILON) step(cutoff);
    });
  }

  commit(cutoff: number): void {
    for (const step of this.steps) step(cutoff);
  }
}

/** Someone who is following someone else. Their path is worked out as time goes on. */
interface Follow {
  actor: ActorTrack;
  target: string;
  gap: number;
  move: MoveSegment;
  /** When it stops, if that's before the end of the shot. */
  until: number;
  speed: number;
  fastest: number;
}

/**
 * Schedules one shot. `start` and `duration` are in seconds. Returns how long the shot needs
 * to be for everything in it to finish.
 */
export function scheduleShot(
  context: Context,
  shot: Shot,
  start: number,
  duration: number,
  path: Path,
): number {
  return new ShotScheduler(context, shot, start, duration, path).run();
}

class ShotScheduler {
  private readonly scene: Scene;
  private readonly queues = new Map<string, Queue>();
  private readonly follows: Follow[] = [];
  private needed = 0;

  constructor(
    private readonly context: Context,
    private readonly shot: Shot,
    private readonly start: number,
    private readonly duration: number,
    private readonly path: Path,
  ) {
    this.scene = context.scene;
  }

  run(): number {
    this.shot.actions.forEach((action, index) => this.enqueue(action, index));

    // Work in time order across the whole cast. By the time one character heads for another,
    // we already know where that other character is.
    for (;;) {
      const waiting = [...this.queues.values()].filter((queue) => queue.items.length > 0);
      // Lines are always said in the order they're written. Otherwise, a reply could come
      // before the question, just because that character had nothing else to do first.
      const nextLine = Math.min(
        ...waiting.flatMap(({ items }) =>
          items.filter(({ action }) => speaks(action)).map(({ index }) => index),
        ),
      );
      const next = waiting
        .filter(({ items }) => !speaks(items[0]!.action) || items[0]!.index === nextLine)
        // The same goes for things that get passed around. Nothing only ever waits for something
        // that was written earlier, so this can't get stuck.
        .filter(({ items }) => {
          const { action, index } = items[0]!;
          const item = handles(action);
          return (
            item === undefined ||
            action.t !== undefined ||
            !waiting.some((other) =>
              other.items.some((o) => o.index < index && handles(o.action) === item),
            )
          );
        })
        .map((queue) => ({ queue, start: nextStart(queue) }))
        .sort((a, b) => a.start - b.start)[0];
      if (!next) break;
      const { action, index } = next.queue.items.shift()!;
      this.advanceFollows(this.start + Math.min(next.start, this.duration));
      this.book(next.queue, action, index, next.start);
    }
    this.advanceFollows(this.start + this.duration);
    return this.needed;
  }

  private enqueue(action: Action, index: number): void {
    const path = [...this.path, "actions", index];
    if (
      action.actor !== undefined &&
      !this.context.checkId(action.actor, "actor", [...path, "actor"])
    ) {
      return;
    }
    if (!(SUPPORTED as readonly string[]).includes(action.do)) {
      this.error(
        [...path, "do"],
        `"${action.do}" isn't supported yet. Use one of: ${list(SUPPORTED)}`,
      );
      return;
    }
    if (action.do === "sfx") {
      this.addSfx(action, path);
      return;
    }
    if (action.do === "show_text") {
      this.addTitle(action, path);
      return;
    }
    if (action.do === "say" && action.voice !== undefined && !isVoice(action.voice)) {
      const hint = didYouMean(action.voice, VOICE_NAMES) || ` Use one of: ${list(VOICE_NAMES)}`;
      this.error([...path, "voice"], `There is no voice called "${action.voice}".${hint}`);
      return;
    }
    const actor = action.actor === undefined ? undefined : this.scene.actors.get(action.actor);
    if (action.actor !== undefined && !actor) return; // checkId() has already reported this
    // Effects wait for their time, because what they're on might move. They never clash.
    // Without an actor, these happen by themselves at their own time, like effects.
    const alone =
      action.do === "effect" ||
      ((action.do === "place_block" || action.do === "break_block") && !actor);
    const queue = this.queueFor(alone ? undefined : actor, alone ? `effect ${index}` : undefined);
    queue.items.push({ action, index });
  }

  private queueFor(actor: ActorTrack | undefined, name = "the narrator"): Queue {
    // Ids can't contain spaces, so this can't be the name of a character.
    const key = actor?.id ?? name;
    let queue = this.queues.get(key);
    if (!queue) {
      queue = {
        name: key,
        actor,
        items: [],
        bookings: [],
        last: { index: -1, start: 0, end: 0, loops: false },
        spoke: false,
      };
      this.queues.set(key, queue);
    }
    return queue;
  }

  /** Sounds don't keep anyone busy, so they aren't part of anyone's schedule. */
  private addSfx({ t = 0, sound, volume = 1, actor }: Of<"sfx">, path: Path): void {
    if (t >= this.duration - EPSILON) {
      this.error(
        [...path, "t"],
        `This would play at ${secs(t)}, but the shot ends at ${secs(this.duration)}.`,
      );
      return;
    }
    this.needed = Math.max(this.needed, t + 1);
    this.scene.sfx.push({ time: this.start + t, sound, volume, actor });
  }

  private addTitle(
    { t = 0, text, duration = 3, position = "top" }: Of<"show_text">,
    path: Path,
  ): void {
    if (t >= this.duration - EPSILON) {
      this.error([...path, "t"], `This would appear after the shot ends.`);
      return;
    }
    const start = this.start + t;
    const end = Math.min(start + duration, this.start + this.duration);
    this.needed = Math.max(this.needed, t + duration);
    const lines = text
      .split(/\s*[·|•]\s*/)
      .map((line) => line.trim())
      .filter(Boolean);
    this.scene.titles.push({ start, end, lines, position });
  }

  private error(path: Path, message: string): undefined {
    this.context.report("error", path, message);
    return undefined;
  }

  private warn(path: Path, message: string): void {
    this.context.report("warning", path, message);
  }

  // --- Booking ----------------------------------------------------------------------------

  private book(queue: Queue, action: Action, index: number, earliest: number): void {
    const { name, last } = queue;
    // People take turns to speak, so a line waits for any that has already started.
    const turn = speaks(action) ? this.voiceFree() : 0;
    // They can't use something until they have it, such as a ball that's still in the air.
    const has = queue.actor && USES_HELD.has(action.do) ? this.holdingSince(queue.actor) : 0;
    const start = Math.max(earliest, turn, has);
    if (speaks(action)) queue.spoke = true;
    const path = [...this.path, "actions", index];
    const timePath = action.t === undefined ? path : [...path, "t"];
    const parallel = isParallel(action);

    if (!parallel && start < last.start - EPSILON) {
      this.error(timePath, `List the actions for ${name} in the order they happen.`);
      return;
    }
    if (!parallel && start < last.end - EPSILON) {
      this.error(
        timePath,
        `This starts at ${secs(start)}, but ${name} is busy with action ${last.index + 1} ` +
          `until ${secs(last.end)}. Remove "t" to start right after it, use a later time, or ` +
          `add "parallel": true if both can happen at once.`,
      );
      return;
    }
    if (start >= this.duration - EPSILON) {
      this.error(
        timePath,
        action.t === undefined && last.loops
          ? `This never starts, because action ${last.index + 1} goes on until the shot ends. ` +
              `Give this action a "t" to say when that should stop.`
          : `This would start at ${secs(start)}, but the shot ends at ` +
              `${secs(this.duration)}. Make the shot longer, start this sooner, or remove the ` +
              `shot's "duration" to make it fit.`,
      );
      return;
    }

    // Counts even if this has a problem, so that the problem itself is what gets reported.
    this.needed = Math.max(this.needed, start + 0.1);

    // Some actions go on until the person's next action that has a set time.
    const following = queue.items.find((item) => !isParallel(item.action))?.action;
    const openEnd = clamp(following?.t ?? this.duration, start, this.duration);
    const loops =
      (action.do === "play" && action.loop === true) ||
      (action.do === "follow" && action.duration === undefined);

    const time = this.start + start;
    let end: number;
    if (!queue.actor) {
      if (action.do === "effect") {
        this.addEffect(action, time, path);
        return;
      }
      if (action.do === "place_block" || action.do === "break_block") {
        const change = this.checkChange(action, time, path);
        if (change) this.changeBlock(change);
        this.needed = Math.max(this.needed, start + 0.8);
        return;
      }
      if (action.do !== "say") return; // nothing else can leave out the actor
      end = this.addLine(action, undefined, time) - this.start;
      queue.bookings.push({ index, start, end, uses: new Set(["voice"]) });
    } else {
      const plan = this.plan(queue.actor, action, time, this.start + openEnd, parallel, path);
      if (!plan) return;
      end = plan.end - this.start;
      const bookings: [Queue, Booking][] = [
        [queue, { index, start, end, uses: plan.uses }],
        ...[...plan.partners].map(([id, partner]): [Queue, Booking] => [
          this.queueFor(this.scene.actors.get(id)),
          {
            index,
            start: partner.start - this.start,
            end: partner.end === undefined ? end : partner.end - this.start,
            uses: partner.uses,
          },
        ]),
      ];
      for (const [owner, booking] of bookings) {
        const clash = findClash(owner, booking);
        if (!clash) continue;
        // Without a fixed time, it can wait. How long speech takes depends on the recording, so
        // these would otherwise only clash with some voices.
        const free = clash.booking.end;
        const flexible = !parallel && (action.t === undefined || queue.spoke);
        if (flexible && free > start + EPSILON && free < this.duration - EPSILON) {
          queue.items.unshift({ action, index, after: free });
          return;
        }
        this.error(
          path,
          `This can't happen at the same time as action ${clash.booking.index + 1}, because ` +
            `both control the ${CHANNEL_NAMES[clash.channel]} of ${owner.name}.`,
        );
        return;
      }
      for (const [owner, booking] of bookings) owner.bookings.push(booking);
      this.needed = Math.max(this.needed, plan.linger - this.start);
      plan.commit(this.start + this.duration);
    }

    if (end > this.duration + EPSILON) {
      this.warn(
        path,
        `This needs until ${secs(end)}, but the shot ends at ${secs(this.duration)}, so it ` +
          `gets cut off. Remove the shot's "duration" to make it fit.`,
      );
    }
    // Something open-ended doesn't need more time, beyond a moment to be seen.
    this.needed = Math.max(this.needed, loops ? start + 1.5 : end);
    if (!parallel) queue.last = { index, start, end, loops };
  }

  /** When someone got what they're holding, with a moment to get a good grip on it. */
  private holdingSince({ id }: ActorTrack): number {
    const held = this.scene.holding.get(id);
    const last = held && this.scene.props.get(held.prop)?.history.at(-1);
    return last && last.start > this.start ? last.start - this.start + 0.4 : 0;
  }

  /** When the last line that's been scheduled in this shot ends. */
  private voiceFree(): number {
    const ends = this.scene.speech
      .filter((line) => line.start >= this.start - EPSILON)
      .map((line) => line.end + BREATH - this.start);
    return Math.max(0, ...ends);
  }

  private plan(
    actor: ActorTrack,
    action: Action,
    start: number,
    openEnd: number,
    parallel: boolean,
    path: Path,
  ): Plan | undefined {
    const plan = new Plan(actor, start, path);
    switch (action.do) {
      case "wait":
        plan.end += action.duration;
        return plan;
      case "emote":
        plan.at(start, () => insert(actor.faces, { start, face: action.face }));
        return plan;
      case "say":
        plan.use("voice");
        plan.end = this.lineEnd(action, actor, start);
        plan.at(start, () => this.addLine(action, actor, start));
        return plan;
      case "look_at": {
        const look = this.lookTarget(plan, action.target, [...path, "target"]);
        return look && this.setPart(plan, actor, "head", { look }, start, 0.4);
      }
      case "face":
        return this.planFace(plan, action);
      case "play":
        return this.planPlay(plan, action, openEnd, parallel);
      case "pose":
        return this.planPose(plan, action);
      case "relax":
        return this.planRelax(plan, action);
      case "count":
        return this.planCount(plan, action);
      case "hand_sign":
        return this.planHandSign(plan, action);
      case "reach":
        return this.planReach(plan, action);
      case "walk_to":
      case "run_to":
        return this.planTravel(plan, action);
      case "follow":
        return this.planFollow(plan, action, openEnd);
      case "climb":
        return this.planClimb(plan, action);
      case "sit_on":
        return this.planSit(plan, action);
      case "stand_up":
        if (!this.scene.seated.has(actor.id)) {
          return this.error([...path, "do"], `${actor.id} is already standing.`);
        }
        this.standUp(plan);
        return plan;
      case "hold_hands":
      case "hug":
      case "handshake":
      case "high_five":
        return this.planContact(plan, action);
      case "pick_up":
        return this.planPickUp(plan, action);
      case "drop":
      case "place_on":
        return this.planPutDown(plan, action);
      case "give":
        return this.planGive(plan, action);
      case "throw":
        return this.planThrow(plan, action);
      case "kick":
        return this.planKick(plan, action);
      case "push":
        return this.planPush(plan, action);
      case "open":
      case "close":
        return this.planSwing(plan, action.target, action.do === "open");
      case "interact":
        return this.planInteract(plan, action);
      case "knock_down":
        return this.fall(plan, actor, start, action.duration);
      case "place_block":
      case "break_block":
        return this.planBlock(plan, action);
      case "build":
        return this.planBuild(plan, action);
      case "enter_vehicle":
        return this.planGetIn(plan, action);
      case "exit_vehicle":
        return this.planGetOut(plan, action);
      case "drive_to":
        return this.planDrive(plan, action);
      case "drink":
      case "eat":
        return this.planConsume(plan, action);
      case "type":
        return this.planType(plan, action);
      case "fly_kite":
        return this.planKite(plan, action);
      case "read":
        return this.planRead(plan, action);
      default:
        return undefined; // enqueue() has already reported anything unsupported
    }
  }

  // --- Speech -----------------------------------------------------------------------------

  private line(
    { text, voice, style = "", gesture = true }: Of<"say">,
    actor: ActorTrack | undefined,
    start: number,
  ): SpeechLine {
    const { scene, library, narrator, pace } = this.context;
    const chosen = voice !== undefined && isVoice(voice) ? voice : undefined;
    const speaker = chosen ?? (actor && scene.voices.get(actor.id)) ?? narrator;
    const key = speechKey({ text, voice: speaker, style, pace });
    const clip = Object.hasOwn(library, key) ? library[key] : undefined;
    const end = start + (clip?.duration ?? estimateDuration(text, pace));
    const levels = clip?.levels;
    return { start, end, actor: actor?.id, key, text, voice: speaker, style, levels, gesture };
  }

  private lineEnd(action: Of<"say">, actor: ActorTrack | undefined, start: number): number {
    return this.line(action, actor, start).end + BREATH;
  }

  private addLine(action: Of<"say">, actor: ActorTrack | undefined, start: number): number {
    const line = this.line(action, actor, start);
    const end = line.end + BREATH;
    line.end = Math.min(line.end, this.start + this.duration);
    this.scene.speech.push(line);
    if (actor) {
      insert(actor.lines, line);
      this.cheatOut(actor, line);
    }
    return end;
  }

  /**
   * Turns someone partly toward the audience before they speak, if they've ended up with their back
   * to it. Actors call this "cheating out". They can still look at whoever they're talking to.
   * Nobody turns while they're doing something that depends on which way they face.
   */
  private cheatOut(actor: ActorTrack, { start, end }: SpeechLine): void {
    const yaw = yawAt(actor, start);
    if (Math.abs(turnBetween(0, yaw)) < BACK_TURNED) return;
    const { moves, turns, rides, falls, parts } = actor;
    const last = [...moves, ...turns].filter((change) => change.start <= start + EPSILON);
    const latest = Math.max(-1, ...last.map((change) => change.start));
    // They started that way, or the script chose an exact direction.
    if (latest < 0 || (this.scene.faced.get(actor.id) ?? -1) >= latest) return;
    // Lines often start at the exact moment when a walk ends, which is fine.
    const changing = [...moves, ...turns].some((change) => change.end > start + EPSILON);
    const during = (span: { start: number; end: number }) => span.start < end && span.end > start;
    if (changing || rides.some(during) || falls.some(during)) return;
    if (this.scene.seated.has(actor.id)) return;
    for (const part of ["left_arm", "right_arm"] as const) {
      const keys = parts[part] ?? [];
      const now = keys.findLastIndex((key) => key.start <= start + EPSILON);
      const soon = keys.filter((key, i) => i === now || (key.start > start && key.start < end));
      // These would pull their arms behind them.
      const fixed = soon.some(({ goal }) => {
        return goal && "reach" in goal && !/^(chest|mouth|lap)$/.test(goal.reach.type);
      });
      if (fixed) return;
    }

    // Toward the side that the nearest person is on, so that they stay open to each other.
    const here = positionAt(actor, start);
    const others = [...this.scene.actors.values()]
      .filter((other) => other !== actor)
      .map((other) => positionAt(other, start))
      .sort((a, b) => gap(a, here) - gap(b, here));
    const across = (others[0]?.x ?? here.x) - here.x;
    const side = Math.sign(Math.abs(across) > 0.2 ? across : turnBetween(0, yaw)) || 1;
    const by = turnBetween(yaw, side * (others.length > 0 ? CHEAT : CHEAT / 2));
    const duration = Math.max(MIN_TURN, Math.abs(by) / TURN_SPEED);
    const stop = Math.min(start + duration, this.start + this.duration);
    insert(actor.turns, { start, end: stop, from: yaw, by, duration });
  }

  // --- Body parts -------------------------------------------------------------------------

  /** Changes one part of someone's body. */
  private setPart<P extends PartName>(
    plan: Plan,
    actor: ActorTrack,
    part: P,
    goal: PartGoals[P] | null,
    start: number,
    duration: number,
  ): Plan {
    plan.at(start, () => {
      // TypeScript can't tell that a part and its goal always match here.
      const tracks = actor.parts as Record<PartName, PartKey<unknown>[] | undefined>;
      insert((tracks[part] ??= []), { start, duration, goal });
    });
    return plan;
  }

  private currentGoal<P extends PartName>(
    actor: ActorTrack,
    part: P,
    t: number,
  ): PartGoals[P] | null {
    const keys = actor.parts[part] as PartKey<PartGoals[P]>[] | undefined;
    return keys?.findLast((key) => key.start <= t + EPSILON)?.goal ?? null;
  }

  private planPose(plan: Plan, action: Of<"pose">): Plan | undefined {
    const { duration = 0.6 } = action;
    const { actor, start } = plan;
    for (const part of PART_NAMES) {
      const change = action[part];
      if (!change) continue;
      const [, hand] = /^(left|right)_(?:arm|fingers)$/.exec(part) ?? [];
      if (hand && !this.handIsFree(plan, hand as Hands, [...plan.path, part])) return undefined;
      // Angles that aren't mentioned stay as they are, so small changes are easy to write.
      const current = this.currentGoal(actor, part, start);
      const keep = current && !("look" in current) && !("reach" in current) ? current : {};
      this.setPart(plan, actor, part, { ...keep, ...change }, start, duration);
      plan.use(part);
      if (part === "left_leg" || part === "right_leg") plan.use("legs");
    }
    plan.end = start + duration;
    return plan;
  }

  private planRelax(plan: Plan, { parts = PART_NAMES, duration = 0.6 }: Of<"relax">): Plan {
    const { actor, start } = plan;
    for (const part of parts) {
      if (!this.currentGoal(actor, part, start) || this.isCarryingWith(actor, part)) continue;
      this.setPart(plan, actor, part, null, start, duration);
      plan.use(part);
    }
    plan.end = start + duration;
    return plan;
  }

  private isCarryingWith({ id }: ActorTrack, part: PartName): boolean {
    const hands = this.scene.holding.get(id)?.hands;
    return (
      (part === "left_arm" && (hands === "left" || hands === "both")) ||
      (part === "right_arm" && (hands === "right" || hands === "both"))
    );
  }

  private handIsFree({ actor }: Plan, hands: Hands, path: Path): boolean {
    const held = this.scene.holding.get(actor.id);
    if (held?.hands === "lap") return true;
    if (!held || (held.hands !== "both" && hands !== "both" && held.hands !== hands)) return true;
    this.error(path, `${actor.id} is using that hand to hold "${held.prop}". Use "drop" first.`);
    return false;
  }

  // --- Counting and hand signs ---------------------------------------------------------------

  /** Chooses a hand that's free, or checks the one that the script chose. */
  private freeHand(plan: Plan, hand: "left" | "right" | undefined): Side | undefined {
    const { actor, path } = plan;
    const held = this.scene.holding.get(actor.id)?.hands;
    const chosen = hand ?? (held === "right" ? "left" : "right");
    if (!this.handIsFree(plan, chosen, hand ? [...path, "hand"] : path)) return undefined;
    return chosen === "left" ? "Left" : "Right";
  }

  /** Holds a hand up beside the face, and lowers it again later. */
  private raiseHand(plan: Plan, side: Side, aim: HandAim, start: number, end: number): void {
    const s = side === "Left" ? 1 : -1;
    // Far enough out that it doesn't hide their face.
    const x = s * (0.13 + 0.17 * plan.actor.body.head);
    const reach: Target = { type: "chest", at: [x, 0.12, 0.28] };
    this.borrow(plan, armPart(side), { reach }, start, end, RAISE_HAND);
    this.borrow(plan, side === "Left" ? "left_hand" : "right_hand", { aim }, start, end, 0.45);
  }

  /** Changes the shape of a hand at several times, and then goes back to how it was. */
  private shapeHand(
    plan: Plan,
    side: Side,
    shapes: { start: number; shape: HandShapeName; duration: number }[],
    end: number,
  ): void {
    const part = side === "Left" ? "left_fingers" : "right_fingers";
    const before = this.currentGoal(plan.actor, part, shapes[0]!.start);
    for (const { start, shape, duration } of shapes) {
      this.setPart(plan, plan.actor, part, { shape }, start, duration);
    }
    this.setPart(plan, plan.actor, part, before, end, 0.4);
    plan.use(part);
  }

  private planCount(plan: Plan, action: Of<"count">): Plan | undefined {
    const { actor, path } = plan;
    const { from = 1, to, aloud = true, style } = action;
    const main = this.freeHand(plan, action.hand);
    if (!main) return undefined;
    if (to > 5 && !this.handIsFree(plan, "both", path)) return undefined;

    const numbers = Array.from({ length: to - from + 1 }, (_, i) => from + i);
    const text = countText(action);
    const words = visibleText(text).split(" ").filter(Boolean).length;
    if (aloud && words !== numbers.length) {
      return this.error(
        [...path, "text"],
        `This has ${words} words, but it needs one for each number, which is ${numbers.length}.`,
      );
    }

    const start = plan.end;
    const first = start + RAISE_HAND;
    let times = numbers.map((_, i) => first + i * 0.8);
    let done = first + numbers.length * 0.8;
    if (aloud) {
      const say: Of<"say"> = { do: "say", actor: actor.id, text, style, gesture: false };
      const line = this.line(say, actor, first);
      times = timeWords(text, line.end - first, line.levels).map((word) => first + word.start);
      done = line.end + BREATH;
      plan.use("voice");
      plan.at(first, () => this.addLine(say, actor, first));
    }

    const end = done + 0.5;
    for (const [side, extra] of [
      [main, 0],
      [otherSide(main), 5],
    ] as const) {
      if (to <= extra) continue;
      const fingersUp = (n: number) => COUNTING[Math.min(5, Math.max(0, n - extra))]!;
      const next = numbers.findIndex((n) => n > extra);
      // The second hand only goes up when it's needed.
      const raise = Math.max(start, times[next]! - RAISE_HAND);
      const shapes = [
        { start: raise, shape: fingersUp(from - 1), duration: 0.3 },
        ...numbers.flatMap((n, i) =>
          n > extra && n <= extra + 5
            ? [{ start: Math.max(raise, times[i]! - 0.06), shape: fingersUp(n), duration: 0.2 }]
            : [],
        ),
      ];
      this.raiseHand(plan, side, PALM_OUT, raise, end);
      this.shapeHand(plan, side, shapes, end);
    }
    plan.end = end + RAISE_HAND;
    return plan;
  }

  private planHandSign(plan: Plan, action: Of<"hand_sign">): Plan | undefined {
    const { sign, duration = 1.2 } = action;
    const side = this.freeHand(plan, action.hand);
    if (!side) return undefined;
    const start = plan.end;
    const end = start + RAISE_HAND + duration;
    const inward = side === "Left" ? -1 : 1;
    const aims: Partial<Record<typeof sign, HandAim>> = {
      thumbs_up: { fingers: [inward, 0, 0], palm: [0, 0, -1] },
      // Turned outward, so that the circle can be seen from the front.
      ok: { fingers: [0, 1, 0], palm: [-inward * Math.sin(OK_TURN), 0, Math.cos(OK_TURN)] },
    };
    const aim = aims[sign] ?? PALM_OUT;
    this.raiseHand(plan, side, aim, start, end);
    this.shapeHand(plan, side, [{ start: start + 0.1, shape: sign, duration: 0.3 }], end);
    plan.end = end + RAISE_HAND;
    return plan;
  }

  private planReach(plan: Plan, action: Of<"reach">): Plan | undefined {
    const { actor, start, path } = plan;
    const { target, point, duration = 0.7 } = action;
    if (!this.checkTarget(plan, target, [...path, "target"])) return undefined;
    const place = this.locate(target, start);
    if (!place) return undefined;
    const person = this.scene.actors.has(target);
    if (point && !person) {
      return this.error([...path, "point"], `Only characters have this. Remove this line.`);
    }
    const prop = this.scene.props.get(target);
    const limit = prop ? stoppingDistance(this.footprint(prop, place), plan.position) + 0.4 : 1;
    if (gap(place, plan.position) > limit) {
      this.warn(path, `"${target}" is too far for ${actor.id} to reach. Walk closer first.`);
    }

    const near = this.sideToward(plan, place);
    const hands = action.hand ?? (near === "Left" ? "left" : "right");
    if (!this.handIsFree(plan, hands, [...path, "hand"])) return undefined;
    for (const side of ["Left", "Right"] as const) {
      if (hands !== "both" && hands !== side.toLowerCase()) continue;
      const touch = point ?? this.sideOf(target, start, plan.position) + "_shoulder";
      const reach: Target = person
        ? { type: "touch", of: target, point: touch as NonNullable<typeof point> }
        : { type: "world", at: [place.x, this.middleHeight(prop, start), place.z] };
      const part = armPart(side);
      this.setPart(plan, actor, part, { reach }, start, duration);
      plan.use(part);
    }
    plan.end = start + duration;
    return plan;
  }

  private middleHeight(prop: SceneProp | undefined, t: number): number {
    if (!prop) return 0.9;
    const y = this.scene.stay(prop, t)?.y ?? 0;
    return y + Math.min(1.3, prop.bounds.max[1] * 0.7);
  }

  // --- Looking and turning ------------------------------------------------------------------

  private lookTarget({ actor, start, position }: Plan, id: string, path: Path) {
    if (id === AUDIENCE) {
      return { type: "world", at: [position.x, 1.45, position.z + 8] } satisfies Target;
    }
    if (id === actor.id) return this.error(path, `"${id}" can't be their own target`);
    if (!this.context.checkId(id, "target", path)) return undefined;
    if (this.scene.actors.has(id)) return { type: "face", of: id } satisfies Target;
    const place = this.locate(id, start);
    if (!place) return undefined; // its own error has already been reported
    const prop = this.scene.props.get(id);
    const y = prop ? (this.scene.stay(prop, start)?.y ?? 0.9) + prop.bounds.max[1] * 0.6 : 0.9;
    return { type: "world", at: [place.x, Math.min(y, 6), place.z] } satisfies Target;
  }

  private planFace(plan: Plan, { target, angle }: Of<"face">): Plan | undefined {
    const { actor, start, position, path } = plan;
    let yaw = angle === undefined ? 0 : (angle * Math.PI) / 180;
    if (target !== undefined && target !== AUDIENCE) {
      if (!this.checkTarget(plan, target, [...path, "target"])) return undefined;
      const place = this.locate(target, start);
      if (!place) return undefined;
      yaw = heading(position, place) ?? plan.yaw;
    }
    if (!this.scene.seated.has(actor.id)) {
      this.turn(plan, yaw);
      // Only an exact angle means that it matters which way they face.
      if (angle !== undefined) plan.at(start, () => this.scene.faced.set(actor.id, start));
      return plan;
    }
    // Someone who is sitting turns their shoulders and head, and stays on the seat.
    const look: Target =
      target === undefined
        ? {
            type: "world",
            at: [position.x + Math.sin(yaw) * 5, 1.2, position.z + Math.cos(yaw) * 5],
          }
        : this.lookTarget(plan, target, path)!;
    const turn = clamp(-degrees(turnBetween(plan.yaw, yaw)) * 0.4, -30, 30);
    this.setPart(plan, actor, "head", { look }, start, 0.6);
    this.setPart(plan, actor, "torso", { turn }, start, 0.6);
    plan.use("head", "torso");
    plan.end = start + 0.6;
    return plan;
  }

  /** Turns on the spot. */
  private turn(plan: Plan, yaw: number): void {
    plan.end = this.turnPerson(plan, plan.actor, plan.yaw, yaw, plan.end);
    plan.yaw = yaw;
    plan.use("turn");
  }

  private turnPerson(
    plan: Plan,
    actor: ActorTrack,
    from: number,
    to: number,
    start: number,
  ): number {
    const by = turnBetween(from, to);
    if (Math.abs(by) < 0.02) return start;
    const duration = Math.max(MIN_TURN, Math.abs(by) / TURN_SPEED);
    const end = start + duration;
    plan.at(start, (cutoff) =>
      insert(actor.turns, { start, end: Math.min(end, cutoff), from, by, duration }),
    );
    return end;
  }

  // --- Clips ------------------------------------------------------------------------------

  private planPlay(
    plan: Plan,
    { clip, loop, times = 1 }: Of<"play">,
    openEnd: number,
    parallel: boolean,
  ): Plan | undefined {
    const { actor, start, path } = plan;
    // Plain objects inherit names like "constructor", so check that this one is ours.
    const info = Object.hasOwn(HUMANOID_CLIPS, clip) ? HUMANOID_CLIPS[clip] : undefined;
    if (!info || !isGesture(clip)) {
      const names = gestureNames();
      const instead = { walk: "walk_to", run: "run_to", stand_up: "stand_up" }[clip];
      return this.error(
        [...path, "clip"],
        info
          ? `"${clip}" isn't a gesture. Use "${instead ?? "sit_on"}" instead.`
          : `Unknown clip "${clip}".` + (didYouMean(clip, names) || ` Use one of: ${list(names)}`),
      );
    }
    plan.end = loop ? openEnd : start + info.duration * times;
    // Doing nothing looks different when sitting, so this leaves that to the usual animation.
    if (clip === "idle") return plan;

    const sitting = this.scene.seated.has(actor.id);
    if (info.legs && (sitting || parallel)) {
      return this.error(
        [...path, "clip"],
        sitting
          ? `${actor.id} can't "${clip}" while sitting. Use "stand_up" first.`
          : `"${clip}" uses the whole body, so it can't be "parallel".`,
      );
    }
    const { end } = plan;
    const upperOnly = sitting || parallel;
    plan.use("upper", ...(upperOnly ? [] : (["legs"] as const)));
    plan.at(start, (cutoff) =>
      insert(upperOnly ? actor.gestures : actor.clips, { clip, start, end: Math.min(end, cutoff) }),
    );
    return plan;
  }

  private addClip(plan: Plan, clip: string): void {
    const start = plan.end;
    const end = start + HUMANOID_CLIPS[clip]!.duration;
    plan.at(start, (cutoff) =>
      insert(plan.actor.clips, { clip, start, end: Math.min(end, cutoff) }),
    );
    plan.end = end;
    plan.use("legs", "upper");
  }

  // --- Moving -----------------------------------------------------------------------------

  private planTravel(plan: Plan, action: Of<"walk_to"> | Of<"run_to">): Plan | undefined {
    const { start, path, position } = plan;
    const { target, stop_distance: stop } = action;
    const named = action.speed ?? (action.do === "run_to" ? "run" : "walk");
    const speed = typeof named === "number" ? named : SPEEDS[named];
    if (speed < SPEED_LIMITS.min || speed > SPEED_LIMITS.max) {
      return this.error(
        [...path, "speed"],
        `Speeds go from ${SPEED_LIMITS.min} to ${SPEED_LIMITS.max} m/s, and this is ${speed} m/s.`,
      );
    }
    if (!this.checkTarget(plan, target, [...path, "target"])) return undefined;
    const place = this.locate(target, start);
    if (!place) return undefined;

    const prop = this.scene.props.get(target);
    const person = this.scene.actors.has(target);
    const front = prop?.attach.door_front;
    if (prop && front && stop === undefined) {
      // Buildings are entered at the door, rather than at the nearest wall.
      const door = toWorld(this.footprint(prop, place), { x: front[0], z: front[2] });
      this.travel(plan, this.freeSpot(plan, door), speed);
    } else if (prop && stop === undefined && prop.obstacle) {
      const distance = stoppingDistance(this.footprint(prop, place), position);
      this.travel(plan, this.freeSpot(plan, toward(place, position, distance)), speed);
    } else {
      const to = person || stop !== undefined ? place : this.freeSpot(plan, place, target);
      this.travel(plan, to, speed, {
        stop: stop ?? (person ? PERSONAL_SPACE : 0),
        ignore: target,
      });
    }
    // Even without moving, they should end up facing whatever it was.
    if (plan.end === start && (prop || person)) {
      this.turn(plan, heading(plan.position, place) ?? plan.yaw);
    }
    plan.use("turn");
    return plan;
  }

  /** Whether someone else is standing somewhere, or is already on their way there. */
  private isTaken({ actor, end: t }: Plan, spot: Position): boolean {
    return [...this.scene.actors.values()].some((other) => {
      if (other === actor || this.rideOf(other)) return false;
      const move = other.moves[other.moves.length - 1];
      const arriving = move && !move.steps && move.end > t;
      const place = arriving ? move.path[move.path.length - 1]! : positionAt(other, t);
      return gap(spot, place) < 0.34 * (other.body.scale + actor.body.scale);
    });
  }

  /**
   * The closest place to a point that nobody else is standing on, or already walking to. Returns
   * the point itself if it's free, or if there's no room beside it.
   */
  private freeSpot(plan: Plan, to: Position, ignore?: string): Position {
    if (!this.isTaken(plan, to)) return to;
    const shapes = this.obstacles(plan, ignore);
    // Tries the sides first, from the side that they're coming from, and then farther around.
    const from = heading(to, plan.position) ?? 0;
    for (const distance of [0.75, 0.95, 1.2]) {
      for (const degrees of [90, -90, 60, -60, 30, -30, 0, 120, -120]) {
        const angle = from + (degrees * Math.PI) / 180;
        const spot = {
          x: to.x + Math.sin(angle) * distance,
          z: to.z + Math.cos(angle) * distance,
        };
        const blocked = shapes.some((shape) => covers(shape, spot, 0.25));
        if (!this.isTaken(plan, spot) && !blocked && findPath(plan.position, spot, shapes))
          return spot;
      }
    }
    return to;
  }

  /** Walks or runs to a point, going around anything in the way. */
  private travel(
    plan: Plan,
    to: Position,
    speed: number,
    {
      stop = 0,
      ignore,
      then = [],
      around = [],
    }: {
      stop?: number;
      ignore?: string;
      then?: Position[];
      /** Other things to walk around, such as something that's about to be built. */
      around?: readonly Footprint[];
    } = {},
  ): void {
    const { actor } = plan;
    if (gap(plan.position, to) - stop < 0.04 && then.length === 0) return;
    this.standUp(plan);
    this.climbDown(plan, to);
    const from = plan.position;
    const clear = findPath(from, to, [...this.obstacles(plan, ignore), ...around]);
    if (!clear) {
      this.warn(plan.path, `${actor.id} has no clear way there, so they walk straight through.`);
    }
    const route = [...(clear ?? [from, to]), ...then];
    const distance = pathLength(route) - stop;
    if (distance < 0.02) return;
    const path = trim(route, distance);

    const first = heading(from, pointAlong(path, Math.min(distance, 0.3))) ?? plan.yaw;
    if (Math.abs(turnBetween(plan.yaw, first)) > TURN_FIRST) this.turn(plan, first);

    const start = plan.end;
    const end = start + walkDuration(distance, speed);
    const fromYaw = plan.yaw;
    plan.at(start, (cutoff) => {
      const move: MoveSegment = {
        start,
        end: Math.min(end, cutoff),
        path,
        fromYaw,
        distance,
        speed,
      };
      insert(actor.moves, move);
      insert(actor.clips, moveClip(move, speed));
    });
    this.releaseLegs(plan, start);
    plan.end = end;
    plan.position = path[path.length - 1]!;
    plan.yaw = heading(pointAlong(path, Math.max(0, distance - 0.15)), plan.position) ?? plan.yaw;
    plan.use("legs", "turn");
  }

  // --- Climbing ---------------------------------------------------------------------------

  private planClimb(plan: Plan, { target, pos }: Of<"climb">): Plan | undefined {
    const { actor, path } = plan;
    if ((target === undefined) === (pos === undefined)) {
      return this.error(
        [...path, "do"],
        `Give either a "target" with stairs, or the "pos" of a block.`,
      );
    }
    if (target !== undefined) {
      const targetPath = [...path, "target"];
      if (!this.context.checkId(target, "prop", targetPath)) return undefined;
      const prop = this.scene.props.get(target);
      const stay = prop && this.scene.stay(prop, plan.end);
      if (!prop || !stay) return undefined;
      const { bottom, top } = prop.attach;
      if (!bottom || !top) {
        return this.error(
          targetPath,
          `"${target}" can't be climbed. Use "stairs", or the "pos" of a block.`,
        );
      }
      const others = [...this.scene.actors.values()].filter((other) => other !== actor);
      const end = toWorld(stay, { x: top[0], z: top[2] });
      if (
        others.some(
          (other) => heightAt(other, plan.end) > 0 && gap(positionAt(other, plan.end), end) < 0.5,
        )
      ) {
        return this.error(targetPath, `Someone is already at the top of "${target}".`);
      }
      this.travel(plan, toWorld(stay, { x: bottom[0], z: bottom[2] }), SPEEDS.walk);
      const from = plan.position;
      const length = gap(from, end);
      // The steps go up evenly, from just after the bottom to just before the top.
      const heights: Heights = [[0, 0]];
      const count = Math.round(top[1] / STAIR.rise);
      for (let i = 0; i < count; i++) {
        const at = bottom[2] - STAIR.start + i * STAIR.run;
        heights.push([Math.max(0.01, at - 0.16), i * STAIR.rise], [at, (i + 1) * STAIR.rise]);
      }
      heights.push([length, stay.y + top[1]]);
      plan.at(plan.start, () => this.scene.contacts.add(`${actor.id} ${target}`));
      this.climbAlong(plan, { path: [from, end], heights }, true);
      return plan;
    }

    const [x, y, z] = pos as Cell;
    const posPath = [...path, "pos"];
    const solid = this.solidAt(plan.end);
    if (!solid(x, y, z)) {
      return this.error(posPath, `There's no block at [${x}, ${y}, ${z}] to stand on.`);
    }
    if (solid(x, y + 1, z) || solid(x, y + 2, z)) {
      return this.error(posPath, `There isn't room to stand on the block at [${x}, ${y}, ${z}].`);
    }
    this.standUp(plan);
    if (plan.stairs) this.climbDown(plan, { x, z });
    // Walks most of the way first, so that only the climb follows the blocks.
    if (plan.height === 0 && gap(plan.position, { x, z }) > 4) {
      const near = this.climbRoute(plan, (step) => step.join() === [x, y + 1, z].join());
      const first = near?.heights.find(([, height]) => height > 0);
      const index = near && first ? Math.max(0, Math.floor(first[0]) - 1) : 0;
      const spot = near?.path[index];
      if (spot && index > 1) this.travel(plan, spot, SPEEDS.walk);
    }
    const route = this.climbRoute(plan, (step) => step.join() === [x, y + 1, z].join());
    if (!route) {
      return this.error(
        posPath,
        `${actor.id} can't climb to [${x}, ${y}, ${z}]. Each block can only be 1 higher than the ` +
          `last, so build "stairs" up to it.`,
      );
    }
    this.climbAlong(plan, route, false);
    return plan;
  }

  /** Whether people can stand on, or bump into, the block somewhere. */
  private solidAt(t: number): (x: number, y: number, z: number) => boolean {
    const changes = changesAt(this.scene.blocks, t);
    return (x, y, z) => {
      const changed = changes.get(`${x},${y},${z}`);
      const block = changed === undefined ? this.landscape?.block(x, y, z) : changed;
      if (changed === undefined && !this.landscape) return y < 0;
      return block !== undefined && block !== null && block !== "water" && block !== "lava";
    };
  }

  private climbRoute(plan: Plan, isGoal: (step: Cell) => boolean): Climb | undefined {
    const t = plan.end;
    const shapes = [...this.scene.props.values()].flatMap((prop) => {
      const stay = this.scene.stay(prop, t);
      return prop.obstacle && stay ? [{ ...stay, bounds: prop.bounds }] : [];
    });
    const others = [...this.scene.actors.values()].filter((other) => other !== plan.actor);
    const people = others.map((other) => ({ ...positionAt(other, t), y: heightAt(other, t) }));
    return findClimb(
      { ...plan.position, y: plan.height },
      isGoal,
      this.solidAt(t),
      (x, z, y) =>
        Math.abs(x) <= CLEARING.halfWidth + 2 &&
        z >= CLEARING.back - 2 &&
        z <= 5 &&
        !shapes.some((shape) => y < shape.bounds.max[1] && covers(shape, { x, z }, 0.2)) &&
        !people.some((other) => Math.abs(other.y - y) < 1.5 && gap(other, { x, z }) < 0.5),
    );
  }

  /** Comes back down to the ground, if they've climbed something. */
  private climbDown(plan: Plan, toward: Position): void {
    if (plan.height === 0) return;
    if (plan.stairs) {
      this.climbAlong(plan, reversed(plan.stairs), true);
      return;
    }
    // Finds the closest ground, then the closest to where they're going.
    const route =
      this.climbRoute(
        plan,
        ([x, y, z]) => y === 0 && gap({ x, z }, toward) < gap(plan.position, toward),
      ) ?? this.climbRoute(plan, ([, y]) => y === 0);
    if (route) this.climbAlong(plan, route, false);
    else this.warn(plan.path, `${plan.actor.id} has no way to climb down, so they drop.`);
    plan.height = 0;
  }

  private climbAlong(plan: Plan, { path, heights }: Climb, stairs: boolean): void {
    const { actor } = plan;
    const distance = pathLength(path);
    const first = heading(path[0]!, pointAlong(path, Math.min(distance, 0.3))) ?? plan.yaw;
    if (Math.abs(turnBetween(plan.yaw, first)) > TURN_FIRST) this.turn(plan, first);
    const start = plan.end;
    const end = start + walkDuration(distance, CLIMB_SPEED);
    const fromYaw = plan.yaw;
    this.releaseLegs(plan, start);
    plan.at(start, (cutoff) => {
      const move: MoveSegment = {
        ...{ start, end: Math.min(end, cutoff), path, fromYaw, distance, speed: CLIMB_SPEED },
        heights,
        ...(stairs && { stairs }),
      };
      insert(actor.moves, move);
      insert(actor.clips, moveClip(move, CLIMB_SPEED));
    });
    plan.end = end;
    plan.position = path[path.length - 1]!;
    plan.yaw = heading(pointAlong(path, Math.max(0, distance - 0.15)), plan.position) ?? plan.yaw;
    plan.height = heights[heights.length - 1]![1];
    plan.stairs = stairs && plan.height > 0 ? { path, heights } : undefined;
    plan.use("legs", "turn");
  }

  /** Stops any leg pose or crouch, which would look wrong while moving. */
  private releaseLegs(plan: Plan, start: number): void {
    for (const part of ["body", "left_leg", "right_leg"] as const) {
      if (this.currentGoal(plan.actor, part, start)) {
        this.setPart(plan, plan.actor, part, null, start, 0.3);
      }
    }
  }

  /** Things to walk around: objects, and people who are standing still. */
  private obstacles(plan: Plan, ignore?: string): Footprint[] {
    const t = plan.end;
    const shapes: Footprint[] = [];
    for (const prop of this.scene.props.values()) {
      const stay = this.scene.stay(prop, t);
      // People can walk through an open door.
      const open = isDoor(prop) && Math.abs(propAt(prop, t).open) > 0.5;
      if (prop.obstacle && stay && prop.id !== ignore && !open) {
        shapes.push({ ...stay, bounds: prop.bounds });
      }
    }
    shapes.push(...this.blockShapes(t), ...postShapes(this.context.world));
    for (const other of this.scene.actors.values()) {
      if (other === plan.actor || other.id === ignore || this.scene.seated.has(other.id)) continue;
      if (other.moves.some((move) => move.start <= t && move.end > t)) continue;
      const bounds = { min: [-0.06, 0, -0.06], max: [0.06, 1.7, 0.06] } as typeof PERSON_BOUNDS;
      shapes.push({ ...positionAt(other, t), yaw: 0, bounds });
    }
    return shapes;
  }

  private planFollow(
    plan: Plan,
    { target, distance = 1, duration }: Of<"follow">,
    openEnd: number,
  ): Plan | undefined {
    const { path, actor } = plan;
    if (!this.checkTarget(plan, target, [...path, "target"])) return undefined;
    if (!this.scene.actors.has(target)) {
      return this.error([...path, "target"], `Only characters can be followed.`);
    }
    this.standUp(plan);
    const start = plan.end;
    const end = Math.max(start, duration === undefined ? openEnd : start + duration);
    const from = plan.position;
    const { yaw } = plan;
    plan.at(start, (cutoff) => {
      const place = this.locate(target, start)!;
      const move: MoveSegment = {
        start,
        end: start,
        path: findPath(from, place, this.obstacles(plan, target)) ?? [from, place],
        fromYaw: yaw,
        distance: 0,
        speed: 0,
        steps: [],
      };
      const until = Math.min(end, cutoff);
      this.follows.push({ actor, target, gap: distance, move, until, speed: 0, fastest: 0 });
      insert(actor.moves, move);
    });
    this.releaseLegs(plan, start);
    plan.end = end;
    plan.use("legs", "turn");
    return plan;
  }

  /**
   * Moves everyone who is following someone up to a time. They keep to the trail that the
   * other person leaves, so they go around things in the same way.
   */
  private advanceFollows(t: number): void {
    for (const follow of this.follows) {
      const { move, actor } = follow;
      const leader = this.scene.actors.get(follow.target)!;
      const end = Math.min(t, follow.until);
      while (move.end < end - EPSILON) {
        move.end = Math.min(move.end + STEP, end);
        const place = positionAt(leader, move.end);
        if (gap(move.path[move.path.length - 1]!, place) > 0.02) move.path.push(place);
        const wanted = pathLength(move.path) - follow.gap - move.distance;
        // Speeds up and slows down gently, and never steps backward.
        const target = clamp(wanted * 2.5, 0, SPEEDS.run);
        follow.speed += clamp(target - follow.speed, -6 * STEP, 4 * STEP);
        follow.speed = Math.max(0, Math.min(follow.speed, Math.max(0, wanted) / STEP));
        follow.fastest = Math.max(follow.fastest, follow.speed);
        move.distance += follow.speed * STEP;
        move.steps!.push(move.distance);
      }
      if (move.end < follow.until - EPSILON || move.speed > 0) continue;
      move.speed = Math.max(follow.fastest, 0.1);
      if (move.distance > 0.05) insert(actor.clips, moveClip(move, move.speed));
    }
  }

  // --- Sitting ----------------------------------------------------------------------------

  private planSit(plan: Plan, { target, seat }: Of<"sit_on">): Plan | undefined {
    const { actor, start, path } = plan;
    if (!this.context.checkId(target, "prop", [...path, "target"])) return undefined;
    const prop = this.scene.props.get(target);
    const stay = prop && this.scene.stay(prop, start);
    if (!prop || !stay) return undefined;
    const seats = Scene.seats(prop);
    if (seats.length === 0) {
      const options = [...this.scene.props.values()]
        .filter((other) => Scene.seats(other).length > 0)
        .map((other) => other.id);
      const hint = options.length
        ? ` You can sit on: ${list(options)}`
        : " Add something with a seat, such as a chair, bench, sofa, stool, bed or log.";
      return this.error([...path, "target"], `"${target}" has no seats.${hint}`);
    }
    if (seat !== undefined && seat > seats.length) {
      return this.error([...path, "seat"], `"${target}" only has ${seats.length} seats.`);
    }
    const taken = [...this.scene.seated]
      .filter(([id, other]) => other.prop === target && id !== actor.id)
      .map(([, other]) => other.seat);
    if (this.scene.seated.get(actor.id)?.prop === target && seat === undefined) return plan;

    const feet = (i: number): Position => {
      const [x, , z] = seats[i]!;
      return toWorld(stay, { x, z: z + SEAT_TO_FEET });
    };
    const free = seats.map((_, i) => i).filter((i) => !taken.includes(i));
    // People sit next to each other if they can, and otherwise take the nearest seat.
    const crowd = (i: number) => Math.min(...taken.map((other) => Math.abs(other - i)), 99);
    const choice =
      seat !== undefined
        ? free.find((i) => i === seat - 1)
        : free.sort(
            (a, b) =>
              crowd(a) - crowd(b) || gap(feet(a), plan.position) - gap(feet(b), plan.position),
          )[0];
    if (choice === undefined) {
      return this.error(
        [...path, seat === undefined ? "target" : "seat"],
        seat === undefined ? `Every seat on "${target}" is taken.` : `That seat is taken.`,
      );
    }

    const [x, height, z] = seats[choice]!;
    const spot = feet(choice);
    if (gap(spot, plan.position) > 0.12) {
      // Come from the front, then take a last step in to the seat.
      const front = toWorld(stay, { x, z: z + SEAT_TO_FEET + 0.5 });
      const direct = gap(plan.position, spot) < 0.6;
      if (direct) this.travel(plan, spot, SPEEDS.walk, { ignore: target });
      else this.travel(plan, front, SPEEDS.walk, { then: [spot] });
    } else {
      this.standUp(plan);
    }
    this.turn(plan, stay.yaw);

    const sitStart = plan.end;
    this.addClip(plan, "sit_down");
    this.releaseLegs(plan, sitStart);
    plan.at(start, () => this.scene.contacts.add(`${actor.id} ${target}`));
    plan.at(sitStart, () => {
      insert(actor.seats, { start: sitStart, end: FOREVER, height });
      this.scene.seated.set(actor.id, { prop: target, seat: choice });
    });
    return plan;
  }

  /** Whether they're still sitting at this point in their plan. */
  private isSitting({ actor, stoodUp }: Plan): boolean {
    return !stoodUp && this.scene.seated.has(actor.id);
  }

  /** Stands up or gets out first, for anything that can't be done while sitting. */
  private standUp(plan: Plan): void {
    const { actor } = plan;
    if (!this.isSitting(plan)) return;
    if (this.rideOf(actor)) {
      this.getOut(plan);
      return;
    }
    plan.stoodUp = true;
    const start = plan.end;
    this.liftFromLap(plan);
    this.addClip(plan, "stand_up");
    const { end } = plan;
    // Turning toward someone while sitting also turns the shoulders, so face forward again.
    for (const part of ["torso", "head"] as const) {
      if (this.currentGoal(actor, part, start)) {
        this.setPart(plan, actor, part, null, start, 0.5);
      }
    }
    plan.at(start, () => {
      const seat = actor.seats[actor.seats.length - 1];
      if (seat) seat.end = end;
      this.scene.seated.delete(actor.id);
    });
  }

  // --- Contact between people ---------------------------------------------------------------

  /**
   * Gets two people close enough to touch, and facing each other if they're standing. Returns
   * the hands that are nearest to each other, or undefined after reporting a problem.
   */
  private approach(
    plan: Plan,
    target: string,
    kind: keyof typeof CONTACT,
    path: Path,
  ): { partner: ActorTrack; facing: boolean; mine: Side; theirs: Side } | undefined {
    const { actor } = plan;
    if (!this.checkTarget(plan, target, path)) return undefined;
    const partner = this.scene.actors.get(target);
    if (!partner) return this.error(path, `This needs another character, not "${target}".`);

    const seated = [actor, partner].filter(({ id }) => this.scene.seated.has(id));
    const size = (actor.body.scale + partner.body.scale) / 2;
    // Wide bodies need a little more room.
    const room = Math.max(0, actor.body.shoulders) + Math.max(0, partner.body.shoulders);
    const extra = kind === "hug" ? room * 0.8 : 0;
    const ideal = CONTACT[kind].ideal * size + extra;
    const max = CONTACT[kind].max * size + extra;
    const beside = CONTACT[kind].beside * size + room;
    // If they're on their way somewhere, wait until they get there.
    for (;;) {
      const moving = [...partner.moves, ...partner.turns].find(
        ({ start, end }) => start <= plan.end + EPSILON && end > plan.end + EPSILON,
      );
      if (!moving) break;
      plan.end = moving.end;
    }

    const there = positionAt(partner, plan.end);
    const distance = gap(plan.position, there);
    const theirYaw = yawAt(partner, plan.end);
    const sameWay = Math.cos(plan.yaw - theirYaw) > 0.5;
    const sideways = Math.abs(Math.sin((heading(plan.position, there) ?? 0) - plan.yaw)) > 0.7;
    const alongside = sameWay && sideways && distance <= beside;

    if (seated.length > 0 && !alongside) {
      // Nobody has to get up if they can already reach each other.
      if (seated.length === 2 || distance > max) {
        const who = seated.map(({ id }) => id).join(" and ");
        return this.error(
          path,
          `${actor.id} and ${partner.id} aren't close enough, and sitting: ${who}. Sit next to ` +
            `each other on the same seat with "sit_on", or use "stand_up" first.`,
        );
      }
    }
    // Two people side by side can hold hands as they are. Other greetings need them to turn.
    const stay = alongside && (seated.length > 0 || kind === "hold_hands");
    if (!stay) {
      if (distance > max || (kind === "hug" && distance < 0.36 * size)) {
        this.travel(plan, there, SPEEDS.walk, { stop: ideal, ignore: partner.id });
      }
      const started = plan.end;
      this.turn(plan, heading(plan.position, there) ?? plan.yaw);
      if (!this.scene.seated.has(partner.id)) {
        const back = heading(there, plan.position) ?? theirYaw;
        plan.end = Math.max(plan.end, this.turnPerson(plan, partner, theirYaw, back, started));
        this.usePartner(plan, partner, started, "turn", "legs");
      }
    }

    const mine = this.sideToward(plan, there);
    const other = this.sideOf(partner.id, plan.end, plan.position) === "left" ? "Left" : "Right";
    return stay
      ? { partner, facing: false, mine, theirs: other }
      : { partner, facing: true, mine: "Right", theirs: "Right" };
  }

  private usePartner(plan: Plan, { id }: ActorTrack, start: number, ...channels: Channel[]): void {
    const entry = plan.partners.get(id) ?? { start, uses: new Set<Channel>() };
    for (const channel of channels) entry.uses.add(channel);
    plan.partners.set(id, entry);
  }

  private planContact(
    plan: Plan,
    action: Of<"hold_hands"> | Of<"hug"> | Of<"handshake"> | Of<"high_five">,
  ): Plan | undefined {
    const { actor, path } = plan;
    const found = this.approach(plan, action.target, action.do, [...path, "target"]);
    if (!found) return undefined;
    const { partner, facing, mine, theirs } = found;
    for (const person of [actor, partner]) {
      const held = this.scene.holding.get(person.id);
      // A hug only needs one free arm.
      if (!held || held.hands === "lap") continue;
      if (action.do === "hug" && facing && held.hands !== "both") continue;
      return this.error(path, `${person.id} needs free hands, but is holding "${held.prop}".`);
    }

    const start = plan.end;
    const duration = "duration" in action ? action.duration : undefined;
    const timing = {
      hold_hands: { reach: 0.7, hold: duration, release: 0.6 },
      hug: { reach: 0.8, hold: duration ?? 2, release: 0.8 },
      handshake: { reach: 0.5, hold: 1.3, release: 0.5 },
      high_five: { reach: 0.35, hold: 0.12, release: 0.5 },
    }[action.do];

    const set = <P extends PartName>(person: ActorTrack, part: P, goal: PartGoals[P]) => {
      this.setPart(plan, person, part, goal, start, timing.reach);
      if (timing.hold !== undefined) {
        // Goes back to whatever they were doing, such as holding hands.
        const release = start + timing.reach + timing.hold;
        const before = this.currentGoal(person, part, start);
        this.setPart(plan, person, part, before, release, timing.release);
      }
      if (person === actor) plan.use(part);
      else this.usePartner(plan, person, start, part);
    };
    const meet = (a: Side, b: Side, height: "low" | "middle" | "high", shake?: number) => {
      const goal = (other: ActorTrack, side: Side): ArmGoal => ({
        reach: { type: "meet", with: other.id, side, height, shake },
      });
      set(actor, armPart(a), goal(partner, b));
      set(partner, armPart(b), goal(actor, a));
    };

    // Someone much taller bends down.
    const taller = actor.body.scale > partner.body.scale ? actor : partner;
    const shorter = taller === actor ? partner : actor;
    const difference = 1.28 * (taller.body.scale - shorter.body.scale);
    const bends = facing && difference > 0.15 && !this.scene.seated.has(taller.id);
    if (bends) {
      const most = action.do === "hug" ? 0.4 : 0.2;
      set(taller, "body", { crouch: Math.min(most, difference * 0.8) });
      if (taller === actor) plan.use("legs");
      else this.usePartner(plan, taller, start, "legs");
      if (action.do !== "hug") set(taller, "torso", { lean: Math.min(22, difference * 45) });
    }

    switch (action.do) {
      case "hold_hands":
        if (facing) {
          meet("Left", "Right", "middle");
          meet("Right", "Left", "middle");
        } else {
          meet(mine, theirs, "low");
        }
        break;
      case "handshake":
        meet(mine, theirs, "middle", 0.025);
        break;
      case "high_five":
        meet(mine, theirs, "high");
        plan.at(start + timing.reach, () =>
          this.scene.sfx.push({
            time: start + timing.reach,
            sound: "clap",
            volume: 0.9,
            actor: actor.id,
          }),
        );
        break;
      case "hug":
        for (const [person, other, side, otherSideName] of [
          [actor, partner, mine, theirs],
          [partner, actor, theirs, mine],
        ] as const) {
          const touch = (name: Side): ArmGoal => ({
            reach: {
              type: "touch",
              of: other.id,
              point: name === "Left" ? "left_back" : "right_back",
            },
          });
          if (facing) {
            if (!this.isCarryingWith(person, "left_arm")) {
              set(person, "left_arm", touch("Right"));
            }
            if (!this.isCarryingWith(person, "right_arm")) {
              set(person, "right_arm", touch("Left"));
            }
            const lean = bends && person === taller ? Math.min(34, 8 + difference * 50) : 8;
            set(person, "torso", { lean });
            // They each tilt to their own right, so their heads don't bump.
            set(person, "head", { tilt: 14, turn: -8 });
          } else {
            // Side by side, they each put an arm around the other and lean together.
            const lean = side === "Right" ? 1 : -1;
            set(person, armPart(side), touch(otherSideName));
            set(person, "torso", { side: 9 * lean });
            set(person, "head", { tilt: 16 * lean });
          }
        }
        break;
    }
    const held = timing.hold === undefined ? 0 : timing.hold + timing.release;
    plan.end = start + timing.reach + held;
    return plan;
  }

  // --- Objects ----------------------------------------------------------------------------

  /** Walks close enough to an object to use it. Returns false after reporting a problem. */
  private goTo(plan: Plan, place: Position, y: number, name: string, ignore?: string): boolean {
    const reachable = 0.72 * plan.actor.body.scale;
    if (gap(plan.position, place) > reachable) {
      const usual =
        this.sideSpot(plan, place, ignore) ?? this.edgeOf(plan, place, plan.position, ignore);
      const spot = this.closerSpot(plan, place, usual, ignore) ?? usual;
      if (!spot) {
        this.error(plan.path, `${plan.actor.id} can't get close enough to reach ${name}.`);
        return false;
      }
      this.travel(plan, spot, SPEEDS.walk, { ignore });
    }
    if (y > heightOn(plan.actor, 1.75)) {
      this.error(plan.path, `${name} is too high for ${plan.actor.id} to reach.`);
      return false;
    }
    if (!this.isSitting(plan)) {
      this.turn(plan, heading(plan.position, place) ?? plan.yaw);
    }
    return true;
  }

  /** A little short of an object, or at the edge of whatever it's on, coming from a direction. */
  private edgeOf(
    plan: Plan,
    place: Position,
    from: Position,
    ignore?: string,
  ): Position | undefined {
    const shapes = this.obstacles(plan, ignore);
    for (let stop = 0.46 * plan.actor.body.scale; stop < 1.2; stop += 0.05) {
      const spot = toward(place, from, stop);
      if (shapes.some((shape) => covers(shape, spot, 0.16))) continue;
      if (!this.isTaken(plan, spot)) return spot;
      // Comes from a little to one side, rather than standing on top of someone.
      for (const turn of [0.6, -0.6, 1.1, -1.1, 1.7, -1.7]) {
        const angle = (heading(place, from) ?? 0) + turn;
        const other = {
          x: place.x + Math.sin(angle) * stop,
          z: place.z + Math.cos(angle) * stop,
        };
        const blocked = shapes.some((shape) => covers(shape, other, 0.16));
        if (!blocked && !this.isTaken(plan, other) && findPath(plan.position, other, shapes)) {
          return other;
        }
      }
      return spot;
    }
    return undefined;
  }

  /**
   * Something on a table can be out of reach from one side, but not from another. If so, this finds
   * the best side, without a long walk or turning their back to the audience if possible.
   */
  private closerSpot(
    plan: Plan,
    place: Position,
    usual: Position | undefined,
    ignore?: string,
  ): Position | undefined {
    const { scale } = plan.actor.body;
    const comfortable = 0.66 * scale;
    const from = usual ? gap(usual, place) : Infinity;
    if (from <= comfortable + 0.08) return undefined;
    const shapes = this.obstacles(plan, ignore);
    const limit = gap(plan.position, place) + 2.5;
    const spots = Array.from({ length: 16 }, (_, i) => {
      const angle = (i / 16) * Math.PI * 2;
      const side = { x: place.x + Math.sin(angle), z: place.z + Math.cos(angle) };
      for (let stop = 0.46 * scale; stop < from - 0.05; stop += 0.05) {
        const spot = toward(place, side, stop);
        // Any closer, and the way there would cut across its corners.
        if (shapes.some((shape) => covers(shape, spot, 0.24)) || this.isTaken(plan, spot)) continue;
        const route = findPath(plan.position, spot, shapes);
        const length = route ? pathLength(route) : Infinity;
        if (length > limit) return [];
        const back = Math.max(0, -Math.cos(heading(spot, place) ?? 0));
        return [{ spot, cost: 5 * Math.max(0, stop - comfortable) + 0.3 * length + 2.5 * back }];
      }
      return [];
    }).flat();
    return spots.sort((a, b) => a.cost - b.cost)[0]?.spot;
  }

  /**
   * If going straight to something would turn their back on the audience, this finds a place to
   * stand beside it instead. Returns undefined if there's no need, or no room.
   */
  private sideSpot(plan: Plan, place: Position, ignore?: string): Position | undefined {
    const facesAway = Math.cos(heading(plan.position, place) ?? 0) < -0.5;
    if (!facesAway) return undefined;
    const shapes = this.obstacles(plan, ignore);
    const direct = gap(plan.position, place);
    const others = [...this.scene.actors.values()].filter((other) => other !== plan.actor);
    const spots = [-1, 1].flatMap((side) => {
      const spot = this.edgeOf(plan, place, { x: place.x + side * 3, z: place.z }, ignore);
      if (!spot) return [];
      if (others.some((other) => gap(positionAt(other, plan.end), spot) < 0.7)) return [];
      const route = findPath(plan.position, spot, shapes);
      // It has to be close, or the walk would look strange.
      const length = route ? pathLength(route) : Infinity;
      return length < direct + 2 ? [{ spot, length }] : [];
    });
    return spots.sort((a, b) => a.length - b.length)[0]?.spot;
  }

  /** Bends down or leans over to bring the hands to a point. Returns when they get there. */
  private reachDown(plan: Plan, hands: Hands, at: [number, number, number], width: number): number {
    const { actor } = plan;
    const start = plan.end;
    const duration = 0.75;
    const { scale } = actor.body;
    const low = clamp((0.95 - at[1] / scale) / 0.85, 0, 1);
    const far = clamp(gap(plan.position, { x: at[0], z: at[2] }) / scale - 0.4, 0, 0.5);
    const sitting = this.isSitting(plan);
    const usual = {
      crouch: sitting ? 0 : 0.36 * low,
      lean: Math.min(MOST_LEAN - 5, 58 * low + 70 * far),
    };
    const { crouch, lean } = bendToReach(plan, hands, at, width, usual, sitting);
    if (!sitting) {
      this.setPart(plan, actor, "body", { crouch }, start, duration);
      plan.use("body", "legs");
    }
    this.setPart(plan, actor, "torso", { lean }, start, duration);
    this.setPart(plan, actor, "head", { nod: 12 }, start, duration);
    plan.use("torso", "head");
    // Two hands go on either side of the object.
    const across = { x: Math.cos(plan.yaw), z: -Math.sin(plan.yaw) };
    for (const side of sidesOf(hands)) {
      const offset = hands === "both" ? (side === "Left" ? width / 2 : -width / 2) : 0;
      const point: [number, number, number] = [
        at[0] + across.x * offset,
        at[1],
        at[2] + across.z * offset,
      ];
      const goal: ArmGoal = { reach: { type: "world", at: point } };
      this.setPart(plan, actor, armPart(side), goal, start, duration);
      plan.use(armPart(side));
    }
    plan.end = start + duration;
    return plan.end;
  }

  private straighten(plan: Plan): void {
    const start = plan.end;
    for (const part of ["body", "torso", "head"] as const) {
      if (part === "body" && this.isSitting(plan)) continue;
      this.setPart(plan, plan.actor, part, null, start, 0.7);
    }
  }

  /** Holds an object in front of the chest. */
  private carry(plan: Plan, actor: ActorTrack, hands: Hands, prop: SceneProp, start: number): void {
    for (const { part, goal } of carryGoals(prop, hands, actor)) {
      this.setPart(plan, actor, part, goal, start, 0.7);
    }
  }

  private planPickUp(plan: Plan, { target, hand }: Of<"pick_up">): Plan | undefined {
    const { actor, start, path } = plan;
    const targetPath = [...path, "target"];
    if (!this.context.checkId(target, "prop", targetPath)) return undefined;
    const prop = this.scene.props.get(target);
    if (!prop) return undefined;
    const held = this.scene.holding.get(actor.id);
    if (held) {
      return this.error(path, `${actor.id} is already holding "${held.prop}". Use "drop" first.`);
    }
    if (!isCarryable(prop)) {
      return this.error(targetPath, `"${target}" is too big to pick up.`);
    }
    // If it's still rolling, wait for it to stop.
    plan.end = Math.max(plan.end, restsAt(prop, plan.end));
    const stay = this.restingPlace(prop, plan.end);
    if (!stay) return this.error(targetPath, `Someone else is holding "${target}".`);

    const hands = hand ?? bestHands(prop, this.sideToward(plan, stay));
    const { max, min } = prop.bounds;
    const y = stay.y + Math.max(0.05, stay.rotation ? 0 : (max[1] + min[1]) / 2);
    const isTool = prop.grip.type === "handle" && prop.grip.axis === "z";
    const handle = isTool ? this.gripAt(prop, hands, stay, stay.yaw) : undefined;
    const near = handle ? { x: handle[0], z: handle[2] } : stay;
    if (!this.goTo(plan, near, y, `"${target}"`, target)) return undefined;
    const at = handle ?? this.gripAt(prop, hands, stay, plan.yaw) ?? [stay.x, y, stay.z];
    const grabbed = this.reachDown(plan, hands, at, gripWidth(prop.bounds));
    plan.at(start, () => this.scene.contacts.add(`${actor.id} ${target}`));
    plan.at(grabbed, () => {
      prop.history.push({ start: grabbed, actor: actor.id, hands });
      this.scene.holding.set(actor.id, { prop: target, hands });
    });
    this.straighten(plan);
    this.carry(plan, actor, hands, prop, grabbed);
    plan.end = grabbed + 0.7;
    return plan;
  }

  /**
   * Where to take hold of something, or let go of it. Once it's in their hand, it turns so that its
   * handle is here. Tools are long, so they're taken by wherever their handle really is, which is
   * when `facing` is the tool's own direction. This can't be used for something that has fallen over.
   */
  private gripAt(
    prop: SceneProp,
    hands: Hands,
    { x, y, z, rotation }: Omit<PropStay, "start">,
    facing: number,
  ): Vec3 | undefined {
    if (rotation) return undefined;
    const [dx, dy, dz] = baseToGrip(prop, hands, facing);
    return [x + dx, y + Math.max(0.03, dy), z + dz];
  }

  private planPutDown(plan: Plan, action: Of<"drop"> | Of<"place_on">): Plan | undefined {
    const { actor, start, path } = plan;
    const held = this.scene.holding.get(actor.id);
    const prop = held && this.scene.props.get(held.prop);
    if (!held || !prop) {
      return this.error(
        [...path, "do"],
        `${actor.id} isn't holding anything. Use "pick_up" first.`,
      );
    }
    this.liftFromLap(plan);
    const hands: Hands = held.hands === "lap" ? "both" : held.hands;
    this.bringDown(plan, prop, hands);
    if (action.do === "drop" && action.fall) return this.letGo(plan, prop, hands);
    const height = prop.bounds.max[1] - prop.bounds.min[1];
    // Closer for smaller people, but not so close that it would be on their feet.
    const ahead = Math.max(0.46 * actor.body.scale, Math.min(0.25, prop.bounds.max[2]) + 0.2);
    let spot = toWorld({ ...plan.position, yaw: plan.yaw }, { x: 0, z: ahead });
    let y = 0;

    if (action.do === "place_on") {
      if (!this.context.checkId(action.target, "prop", [...path, "target"])) return undefined;
      const base = this.scene.props.get(action.target);
      const stay = base && this.scene.stay(base, start);
      if (!base || !stay) return undefined;
      if (base === prop) {
        return this.error([...path, "target"], `"${prop.id}" can't go on top of itself.`);
      }
      // Use the part of the top that's closest to them, but not right at the edge.
      const top = surface(base, prop.bounds);
      const local = toLocal(stay, plan.position);
      const edge = (axis: 0 | 2, value: number) => {
        const { min, max } = base.bounds;
        const inset = Math.min(0.22, (max[axis] - min[axis]) / 2);
        return clamp(value, min[axis] + inset, max[axis] - inset);
      };
      spot = toWorld(
        stay,
        base.attach.seat ? top.spots[0]! : { x: edge(0, local.x), z: edge(2, local.z) },
      );
      y = stay.y + top.y;
      if (!this.goTo(plan, spot, y + height / 2, `the top of "${action.target}"`)) return undefined;
      plan.at(start, () => this.scene.contacts.add(`${actor.id} ${action.target}`));
    } else if (action.target !== undefined) {
      return this.error([...path, "target"], `To put it on something, use "place_on".`);
    }

    // It stays facing the way it's held, so that it doesn't turn as they let go.
    const yaw = plan.yaw + (prop.attach.keyboard ? 0 : heldYaw(prop, hands));
    const grip = this.gripAt(prop, hands, { ...spot, y, yaw: plan.yaw }, plan.yaw)!;
    const released = this.reachDown(plan, hands, grip, gripWidth(prop.bounds));
    plan.at(released, () => {
      prop.history.push({ start: released, x: spot.x, y, z: spot.z, yaw });
      this.scene.holding.delete(actor.id);
      this.scene.sfx.push({ time: released, sound: "thud", volume: 0.18, actor: actor.id });
    });
    this.straighten(plan);
    for (const side of sidesOf(hands)) {
      this.setPart(plan, actor, armPart(side), null, released, 0.7);
    }
    plan.end = released + 0.7;
    return plan;
  }

  // --- Physics ----------------------------------------------------------------------------

  /** Where something is. If it was tipped over, this is its middle instead of its base. */
  private restingPlace(prop: SceneProp, t: number): PropStay | undefined {
    const stay = this.scene.stay(prop, t);
    if (!stay?.rotation) return stay;
    const { min, max } = prop.bounds;
    const middle: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const [x, y, z] = turned(middle, stay.rotation);
    return { ...stay, x: stay.x + x, y: stay.y + y, z: stay.z + z };
  }

  /**
   * Works out what happens when things start moving, then adds it to the plan. `held` is where
   * something is when someone lets go of it. `near` is roughly where it will all happen.
   */
  private setMoving(
    plan: Pick<Plan, "at" | "linger">,
    time: number,
    launches: readonly Launch[],
    near: readonly Position[],
    { held, ignore = [] }: { held?: Loose; ignore?: readonly string[] } = {},
  ): Simulation {
    const close = (place: Position, distance: number) =>
      near.some((point) => gap(point, place) < distance);
    const loose: { item: Loose; distance: number }[] = [];
    const solids: Solid[] = wallsOf(this.context.world);
    const taken = new Set([...this.scene.seated.values()].map(({ prop }) => prop));

    for (const prop of this.scene.props.values()) {
      const { id, bounds, parts, history } = prop;
      const stay = this.scene.stay(prop, time);
      if (!stay || id === held?.id) continue;
      const launched = launches.some((launch) => launch.id === id);
      const height = bounds.max[1] - bounds.min[1];
      // Something that's already moving, or about to be picked up, can't also be moved by this.
      const busy =
        restsAt(prop, time) > time + EPSILON || history[history.length - 1]!.start > time + EPSILON;
      if (prop.loose && !taken.has(id)) {
        if (busy || (!launched && !close(stay, 3))) continue;
        loose.push({
          distance: launched ? 0 : Math.min(...near.map((point) => gap(point, stay))),
          item: {
            id,
            bounds,
            round: isRound(parts, bounds),
            position: [stay.x, stay.y, stay.z],
            rotation: stay.rotation ?? fromYaw(stay.yaw),
          },
        });
        continue;
      }
      const matters = prop.obstacle || stay.y > 0.02 || height > 1.9 || hingeOf(prop);
      if (!matters || height < 0.05 || !close(stay, 7 + bounds.max[0])) continue;
      const open = Math.abs(propAt(prop, time).open) > 0.5;
      // Tall things have gaps, such as under a tree or through a doorway.
      const pieces =
        height > 1.2
          ? parts.filter((part) => !part.flame && !(part.hinge && open)).map((p) => boundsOf([p]))
          : [bounds];
      for (const piece of pieces) {
        solids.push({ id, position: [stay.x, stay.y, stay.z], yaw: stay.yaw, bounds: piece });
      }
    }
    for (const { x, z, base, top } of columnsAt(this.scene.blocks, time)) {
      if (!close({ x, z }, 7)) continue;
      const bounds: Bounds = { min: [-0.5, 0, -0.5], max: [0.5, top - base, 0.5] };
      solids.push({ position: [x, base, z], yaw: 0, bounds });
    }
    for (const actor of this.scene.actors.values()) {
      if (ignore.includes(actor.id) || fallAmount(actor, time) > 0.3) continue;
      const { x, z } = positionAt(actor, time);
      const sitting = this.scene.seated.has(actor.id);
      const top = heightOn(actor, sitting ? 1.4 : 1.72, sitting);
      const half = (0.2 + Math.max(0, actor.body.shoulders)) * actor.body.scale;
      const deep = 0.16 * actor.body.scale;
      const bounds: Bounds = { min: [-half, 0, -deep], max: [half, top, deep] };
      solids.push({ id: actor.id, position: [x, 0, z], yaw: yawAt(actor, time), bounds });
    }

    const nearest = loose.sort((a, b) => a.distance - b.distance).slice(0, MOST_LOOSE);
    const items = nearest.map(({ item }) => item);
    const result = simulate(held ? [held, ...items] : items, solids, launches);

    plan.at(time, () => {
      for (const { id, motion } of result.motions) {
        this.scene.props.get(id)!.history.push({ start: time, motion });
      }
      for (const { time: after, id, speed } of result.impacts.slice(0, 16)) {
        const prop = this.scene.props.get(id)!;
        const sound = isRound(prop.parts, prop.bounds) ? "bounce" : "thud";
        const volume = clamp(speed / 9, 0.08, 1) * (sound === "thud" ? 0.6 : 1);
        this.scene.sfx.push({ time: time + after, sound, volume });
      }
    });
    const longest = Math.max(0, ...result.motions.map(({ motion }) => motion.length / 7 - 1));
    plan.linger = Math.max(plan.linger, time + Math.min(2.2, longest * MOTION_STEP) + 0.3);
    return result;
  }

  /** Something held, at the moment when its middle is at a point and it's let go. */
  private released(prop: SceneProp, at: Vec3, yaw: number): Loose {
    return {
      id: prop.id,
      bounds: prop.bounds,
      round: isRound(prop.parts, prop.bounds),
      position: [at[0], at[1] - prop.gripHeight, at[2]],
      rotation: fromYaw(yaw + (prop.facesHolder ? Math.PI : 0)),
    };
  }

  /** Moves the hands to a point that's relative to the usual body, along with what they hold. */
  private handsTo(
    plan: Plan,
    prop: SceneProp,
    hands: Hands,
    local: Vec3,
    start: number,
    duration: number,
  ): Vec3 {
    const me = { ...plan.position, yaw: plan.yaw };
    const width = hands === "both" ? gripWidth(prop.bounds) : 0;
    const sitting = this.isSitting(plan);
    const world = (x: number): Vec3 => {
      const point = toWorld(me, { x, z: aheadOf(plan.actor, local[2], sitting) });
      return [point.x, heightOn(plan.actor, local[1], sitting), point.z];
    };
    const middle = local[0] * plan.actor.body.scale;
    for (const side of sidesOf(hands)) {
      const at = world(middle + ((side === "Left" ? 1 : -1) * width) / 2);
      this.setPart(
        plan,
        plan.actor,
        armPart(side),
        { reach: { type: "world", at } },
        start,
        duration,
      );
      plan.use(armPart(side));
    }
    return world(middle);
  }

  private letGo(plan: Plan, prop: SceneProp, hands: Hands): Plan {
    const { actor } = plan;
    const x = hands === "both" ? 0 : hands === "left" ? 0.2 : -0.2;
    const local: Vec3 = [x, this.isSitting(plan) ? 0.9 : 1.15, 0.5];
    const at = this.handsTo(plan, prop, hands, local, plan.end, 0.3);
    const time = plan.end + 0.3;
    const held = this.released(prop, at, plan.yaw);
    this.setMoving(plan, time, [{ id: prop.id, velocity: [0, 0, 0] }], [plan.position], {
      held,
      ignore: [actor.id],
    });
    plan.at(time, () => this.scene.holding.delete(actor.id));
    for (const side of sidesOf(hands)) {
      this.setPart(plan, actor, armPart(side), null, time + 0.1, 0.5);
    }
    plan.end = time + 0.6;
    return plan;
  }

  private planThrow(plan: Plan, { item, at, on_hit }: Of<"throw">): Plan | undefined {
    const { actor, path } = plan;
    const atPath = [...path, "at"];
    const carried = this.scene.holding.get(actor.id);
    const prop = this.scene.props.get(item);
    if (!this.context.checkId(item, "prop", [...path, "item"]) || !prop) return undefined;
    if (carried?.prop !== item) {
      return this.error(
        [...path, "item"],
        `${actor.id} isn't holding "${item}". Use "pick_up" first.`,
      );
    }
    if (!this.checkTarget(plan, at, atPath)) return undefined;
    if (at === item) return this.error(atPath, `"${item}" can't be thrown at itself.`);

    const partner = this.scene.actors.get(at);
    const theirs = partner && this.scene.holding.get(partner.id);
    if (on_hit && !partner) {
      return this.error([...path, "on_hit"], `Only a character can react, and "${at}" isn't one.`);
    }
    if (on_hit === "catch" && theirs) {
      return this.error(
        [...path, "on_hit"],
        `${at} can't catch, because they're holding "${theirs.prop}".`,
      );
    }
    const reaction = on_hit ?? (theirs ? "bounce" : "catch");
    this.liftFromLap(plan);
    const hands: Hands = carried.hands === "lap" ? "both" : carried.hands;
    if (partner) this.waitForArrival(plan, partner);

    const there = this.locate(at, plan.end);
    if (!there) return undefined;
    const distance = gap(plan.position, there);
    if (distance < 0.9) {
      return this.error(
        atPath,
        `"${at}" is too close to throw at. Move back first, or use "give".`,
      );
    }
    if (distance > FARTHEST_THROW) {
      return this.error(atPath, `"${at}" is more than ${FARTHEST_THROW} m away, which is too far.`);
    }
    if (!this.isSitting(plan)) this.turn(plan, heading(plan.position, there) ?? plan.yaw);

    this.bringDown(plan, prop, hands);
    // Leans back with it, then swings it forward and lets go at an exact point.
    const ready = plan.end;
    const swing = ready + 0.5;
    const time = swing + 0.2;
    const one = hands !== "both";
    const s = hands === "left" ? 1 : -1;
    const low = this.isSitting(plan) ? 0.5 : 0;
    for (const side of sidesOf(hands)) {
      const x = one
        ? s * 0.36
        : ((side === "Left" ? 1 : -1) * gripWidth(prop.bounds)) / 2 / actor.body.scale;
      const back: Vec3 = one ? [x, 0.24, -0.08] : [x, 0.3, 0.16];
      const goal: ArmGoal = { reach: { type: "chest", at: back } };
      this.setPart(plan, actor, armPart(side), goal, ready, 0.45);
    }
    const local: Vec3 = one ? [s * 0.2, 1.5 - low, 0.5] : [0, 1.32 - low, 0.48];
    const from = this.handsTo(plan, prop, hands, local, swing, time - swing);
    const twist = one ? -s * 20 : 0;
    this.setPart(plan, actor, "torso", { lean: -10, turn: twist }, ready, 0.45);
    this.setPart(plan, actor, "torso", { lean: 14, turn: -twist * 0.6 }, swing, 0.25);
    this.setPart(plan, actor, "torso", null, time + 0.25, 0.6);
    for (const side of sidesOf(hands)) {
      this.setPart(plan, actor, armPart(side), null, time + 0.12, 0.6);
    }
    plan.use("torso");
    plan.at(swing, () =>
      this.scene.sfx.push({ time: swing, sound: "whoosh", volume: 0.5, actor: actor.id }),
    );
    plan.at(time, () => this.scene.holding.delete(actor.id));
    plan.end = time + 0.75;

    if (partner && reaction === "knock_down" && !this.scene.seated.has(partner.id)) {
      // They look up just before it hits them, so that they fall away from it.
      const before = yawAt(partner, ready);
      const back = heading(there, plan.position) ?? before;
      this.turnPerson(plan, partner, before, back, ready);
      this.usePartner(plan, partner, ready, "turn", "legs");
    }
    if (partner && reaction === "catch") {
      return this.catchIt(plan, prop, partner, from, ready, time);
    }

    const target = this.scene.props.get(at);
    const stay = target && this.restingPlace(target, time);
    const middle = target && stay && !stay.rotation ? target.bounds.max[1] / 2 : 0;
    const seated = partner && this.scene.seated.has(partner.id);
    const height = partner
      ? heightOn(partner, seated ? 0.95 : 1.2, seated)
      : stay
        ? stay.y + middle
        : 0.1;
    const seconds = clamp(distance / (target ? 10.5 : partner ? 8 : 5.5), 0.2, 1.2);
    const velocity = aim(from, [there.x, height, there.z], seconds);
    const { yaw } = plan;
    const spin: Vec3 = one ? [5 * Math.cos(yaw), 0, -5 * Math.sin(yaw)] : [0, 0, 0];
    const result = this.setMoving(
      plan,
      time,
      [{ id: item, velocity, spin }],
      [plan.position, midpoint(plan.position, there), there],
      { held: this.released(prop, from, yaw), ignore: [actor.id] },
    );
    if (!partner) return plan;
    const hit = result.impacts.find((impact) => impact.id === item && impact.hit === partner.id);
    if (hit) {
      const when = time + hit.time;
      if (reaction === "knock_down") {
        return this.fall(plan, partner, when, LYING_TIME, heading(there, plan.position));
      }
      this.flinch(plan, partner, when);
    } else if (reaction === "knock_down") {
      return this.error(
        atPath,
        `"${item}" doesn't reach ${at}. Move whatever is in the way, or move them closer.`,
      );
    }
    return plan;
  }

  /** The other person catches it. It follows an exact path, so that it lands in their hands. */
  private catchIt(
    plan: Plan,
    prop: SceneProp,
    partner: ActorTrack,
    from: Vec3,
    ready: number,
    time: number,
  ): Plan | undefined {
    const there = positionAt(partner, ready);
    const before = yawAt(partner, ready);
    const seated = this.scene.seated.has(partner.id);
    const yaw = seated ? before : (heading(there, plan.position) ?? before);
    if (seated && Math.cos((heading(there, plan.position) ?? yaw) - yaw) < 0.2) {
      return this.error(
        [...plan.path, "at"],
        `${partner.id} is sitting facing the other way, so they can't catch it.`,
      );
    }
    if (!seated) this.turnPerson(plan, partner, before, yaw, ready);

    const hands: Hands = isLarge(prop) ? "both" : "right";
    const me = { ...there, yaw };
    const ahead = aheadOf(partner, 0.46, seated);
    const point = toWorld(me, { x: hands === "both" ? 0 : -0.1, z: ahead });
    const to: Vec3 = [point.x, heightOn(partner, seated ? 0.95 : 1.22, seated), point.z];
    const steps = Math.round(clamp(gap(plan.position, there) / 6.5, 0.45, 1.2) / MOTION_STEP);
    const seconds = steps * MOTION_STEP;
    const velocity = aim(from, to, seconds);
    const extra = prop.facesHolder ? Math.PI : 0;
    const by = turnBetween(plan.yaw, yaw);
    // Small things turn over in the air, and end up the right way around.
    const flips = hands === "both" ? 0 : Math.max(1, Math.round(seconds * 1.6));

    const motion: number[] = [];
    const shapes = this.obstacles(plan, partner.id);
    for (let i = 0; i <= steps; i++) {
      const t = i * MOTION_STEP;
      const u = i / steps;
      const middle: Vec3 = [
        from[0] + velocity[0] * t,
        from[1] + velocity[1] * t - (GRAVITY * t * t) / 2,
        from[2] + velocity[2] * t,
      ];
      const blocker = shapes.find(
        (shape) =>
          middle[1] < shape.bounds.max[1] && covers(shape, { x: middle[0], z: middle[2] }, 0.05),
      );
      if (blocker) {
        return this.error(
          [...plan.path, "at"],
          `Something is between ${plan.actor.id} and ${partner.id}, so "${prop.id}" would hit it. ` +
            `Move it, or move one of them.`,
        );
      }
      const [tx, tw] = [Math.sin(flips * Math.PI * u), Math.cos(flips * Math.PI * u)];
      const [, qy, , qw] = fromYaw(plan.yaw + extra + by * u);
      const rotation: Rotation = [qw * tx, qy * tw, -qy * tx, qw * tw];
      const [ox, oy, oz] = turned([0, prop.gripHeight, 0], rotation);
      motion.push(middle[0] - ox, middle[1] - oy, middle[2] - oz, ...rotation);
    }

    const caught = time + seconds;
    const start = Math.max(ready, caught - 0.5);
    const width = hands === "both" ? gripWidth(prop.bounds) : 0.16;
    // Both hands go up. If it's small, only the right one ends up holding it.
    for (const side of ["Left", "Right"] as const) {
      const x =
        hands === "both" || side === "Left" ? ((side === "Left" ? 1 : -1) * width) / 2 : -0.1;
      const palm = toWorld(me, { x, z: ahead });
      const at: Vec3 = [palm.x, to[1], palm.z];
      const goal: ArmGoal = { reach: { type: "world", at } };
      this.setPart(plan, partner, armPart(side), goal, start, caught - start - 0.04);
      this.usePartner(plan, partner, ready, armPart(side));
    }
    if (hands === "right") this.setPart(plan, partner, "left_arm", null, caught + 0.15, 0.5);
    this.usePartner(plan, partner, ready, "turn", "legs");
    plan.partners.get(partner.id)!.end = caught + 0.75;
    plan.at(time, () => prop.history.push({ start: time, motion }));
    plan.at(caught, () => {
      prop.history.push({ start: caught, actor: partner.id, hands });
      this.scene.holding.set(partner.id, { prop: prop.id, hands });
      this.scene.sfx.push({ time: caught, sound: "thud", volume: 0.2, actor: partner.id });
    });
    this.carry(plan, partner, hands, prop, caught + 0.12);
    plan.linger = Math.max(plan.linger, caught + 1);
    return plan;
  }

  private planKick(plan: Plan, { item, at }: Of<"kick">): Plan | undefined {
    const { actor, path } = plan;
    const itemPath = [...path, "item"];
    const atPath = [...path, "at"];
    if (!this.context.checkId(item, "prop", itemPath)) return undefined;
    if (!this.checkTarget(plan, at, atPath)) return undefined;
    const prop = this.scene.props.get(item);
    if (!prop) return undefined;
    plan.end = Math.max(plan.end, restsAt(prop, plan.end));
    const stay = this.restingPlace(prop, plan.end);
    if (!stay) return this.error(itemPath, `Someone is holding "${item}", so it can't be kicked.`);
    if (!isKickable(prop) || this.scene.stay(prop, plan.end)!.y > 0.15) {
      return this.error(
        itemPath,
        `"${item}" can't be kicked. Use something small on the ground, such as a ball.`,
      );
    }
    const there = at === item ? undefined : this.locate(at, plan.end);
    if (!there || gap(there, stay) < 0.5) {
      return this.error(atPath, `"${at}" is too close to "${item}" to kick it there.`);
    }

    // Stands behind it, in line with where it should go.
    const yaw = heading(stay, there)!;
    const back = 0.36 + (prop.bounds.max[2] - prop.bounds.min[2]) / 2;
    const spot = {
      x: stay.x - Math.sin(yaw) * back + Math.cos(yaw) * 0.1,
      z: stay.z - Math.cos(yaw) * back - Math.sin(yaw) * 0.1,
    };
    this.standUp(plan);
    if (this.obstacles(plan, item).some((shape) => covers(shape, spot, 0.16))) {
      return this.error(
        itemPath,
        `There's no room behind "${item}" to kick it. Move whatever is there.`,
      );
    }
    this.travel(plan, spot, SPEEDS.brisk, { ignore: item });
    this.turn(plan, yaw);
    const swing = plan.end + 0.3;
    const time = swing + 0.11;
    this.setPart(plan, actor, "right_leg", { forward: -32, bend: 62 }, plan.end, 0.3);
    this.setPart(plan, actor, "right_leg", { forward: 52, bend: 4 }, swing, 0.2);
    this.setPart(plan, actor, "right_leg", null, swing + 0.32, 0.4);
    this.setPart(plan, actor, "torso", { lean: 8 }, plan.end, 0.3);
    this.setPart(plan, actor, "torso", { lean: -9 }, swing, 0.2);
    this.setPart(plan, actor, "torso", null, swing + 0.32, 0.4);
    plan.use("legs", "right_leg", "torso");
    plan.at(time, () =>
      this.scene.sfx.push({ time, sound: "thud", volume: 0.45, actor: actor.id }),
    );

    const distance = gap(stay, there);
    // Kicks at objects are hard enough to knock them over. Others are easier to follow.
    const target = this.scene.props.get(at);
    const seconds = clamp(distance / (target ? 13 : 7), 0.15, 1);
    const height = target ? Math.min(0.8, target.bounds.max[1] * 0.8) : 0.3;
    const [vx, vy, vz] = aim([stay.x, 0.2, stay.z], [there.x, height, there.z], seconds);
    const result = this.setMoving(
      plan,
      time,
      [
        {
          id: item,
          velocity: [vx, Math.max(1.2, vy), vz],
          spin: [8 * Math.cos(yaw), 0, -8 * Math.sin(yaw)],
        },
      ],
      [stay, midpoint(stay, there), there],
      { ignore: [actor.id] },
    );
    const partner = this.scene.actors.get(at);
    const hit = result.impacts.find((impact) => impact.id === item && impact.hit === at);
    if (partner && hit) this.flinch(plan, partner, time + hit.time);
    plan.end = swing + 0.75;
    return plan;
  }

  private planPush(plan: Plan, { target }: Of<"push">): Plan | undefined {
    const { actor, path } = plan;
    const targetPath = [...path, "target"];
    if (!this.context.checkId(target, "prop", targetPath)) return undefined;
    const prop = this.scene.props.get(target);
    if (!prop) return undefined;
    plan.end = Math.max(plan.end, restsAt(prop, plan.end));
    const stay = this.restingPlace(prop, plan.end);
    if (!stay) return this.error(targetPath, `Someone is holding "${target}".`);
    if ([...this.scene.seated.values()].some((seat) => seat.prop === target)) {
      return this.error(targetPath, `Someone is sitting on "${target}".`);
    }
    if (!prop.loose) {
      return this.error(
        targetPath,
        `"${target}" is too heavy to push. Use something like a crate, barrel, chair or ball.`,
      );
    }
    const held = this.scene.holding.get(actor.id);
    if (held && held.hands !== "lap") {
      return this.error(path, `${actor.id} needs free hands, but is holding "${held.prop}".`);
    }
    const height = stay.rotation ? 0.1 : prop.bounds.max[1] * 0.75;
    this.standUp(plan);
    const spot = this.edgeOf(plan, stay, plan.position);
    if (!spot) return this.error(targetPath, `${actor.id} can't get close enough to "${target}".`);
    this.travel(plan, spot, SPEEDS.walk, { ignore: target });
    this.turn(plan, heading(plan.position, stay) ?? plan.yaw);

    const reach = plan.end;
    const shove = reach + 0.45;
    const time = shove + 0.1;
    const { yaw } = plan;
    const me = { ...plan.position, yaw };
    const { scale } = actor.body;
    const y = clamp(stay.y + height, 0.35, 1.25 * scale);
    const low = clamp((0.95 - y / scale) / 0.85, 0, 1);
    const near = Math.max(0.3, gap(plan.position, stay) - 0.35);
    for (const side of ["Left", "Right"] as const) {
      const x = side === "Left" ? 0.15 : -0.15;
      for (const [z, start, duration] of [
        [near, reach, 0.45],
        [near + 0.25, shove, 0.18],
      ] as const) {
        const palm = toWorld(me, { x, z });
        const goal: ArmGoal = { reach: { type: "world", at: [palm.x, y, palm.z] } };
        this.setPart(plan, actor, armPart(side), goal, start, duration);
      }
      this.setPart(plan, actor, armPart(side), null, time + 0.35, 0.5);
      plan.use(armPart(side));
    }
    this.setPart(plan, actor, "torso", { lean: 14 + 34 * low }, reach, 0.45);
    this.setPart(plan, actor, "torso", { lean: 26 + 34 * low }, shove, 0.18);
    this.setPart(plan, actor, "torso", null, time + 0.35, 0.5);
    this.setPart(plan, actor, "body", { crouch: 0.28 * low }, reach, 0.45);
    this.setPart(plan, actor, "body", null, time + 0.35, 0.5);
    plan.use("torso", "body", "legs");
    plan.at(time, () => this.scene.sfx.push({ time, sound: "thud", volume: 0.3, actor: actor.id }));

    const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
    const ahead = { x: stay.x + dx * 1.5, z: stay.z + dz * 1.5 };
    this.setMoving(
      plan,
      time,
      // Pushing near the top tips things over, as well as moving them.
      [{ id: target, velocity: [dx * 3, 0.5, dz * 3], spin: [dz * 2.6, 0, -dx * 2.6] }],
      [stay, ahead],
      { ignore: [actor.id] },
    );
    plan.end = time + 0.85;
    return plan;
  }

  /** Waits for someone who is walking or turning. */
  private waitForArrival(plan: Plan, other: ActorTrack): void {
    for (;;) {
      const moving = [...other.moves, ...other.turns, ...other.falls].find(
        ({ start, end }) => start <= plan.end + EPSILON && end > plan.end + EPSILON,
      );
      if (!moving) return;
      plan.end = moving.end;
    }
  }

  /** A small, surprised jerk backward. */
  private flinch(plan: Plan, person: ActorTrack, time: number): void {
    const before = person.faces.findLast(({ start }) => start <= time)?.face ?? "neutral";
    plan.at(time, () => {
      insert(person.faces, { start: time, face: "surprised" });
      insert(person.faces, { start: time + 1.6, face: before });
    });
    this.setPart(plan, person, "torso", { lean: -14 }, time, 0.12);
    this.setPart(plan, person, "torso", null, time + 0.25, 0.6);
    this.usePartner(plan, person, time, "torso");
    plan.partners.get(person.id)!.end = time + 0.85;
    plan.linger = Math.max(plan.linger, time + 1.2);
  }

  /** Falls onto their back, stays there for a moment, and gets up. */
  private fall(
    plan: Plan,
    person: ActorTrack,
    start: number,
    stay = LYING_TIME,
    /** Which way they'll face by then, if this plan turns them. */
    facing = yawAt(person, start),
  ): Plan | undefined {
    if (person === plan.actor ? this.isSitting(plan) : this.scene.seated.has(person.id)) {
      return this.error(
        plan.path,
        `${person.id} is sitting, so they can't fall over. Use "stand_up" first.`,
      );
    }
    const place = { ...positionAt(person, start), yaw: facing };
    const space: Position[] = [0.5, 0.9, 1.3].map((back) => toWorld(place, { x: 0, z: -back }));
    const under = [...this.scene.props.values()].find((prop) => {
      const at = this.scene.stay(prop, start);
      if (!at || !prop.obstacle) return false;
      return space.some((point) => covers({ ...at, bounds: prop.bounds }, point, 0.2));
    });
    if (under) {
      this.warn(
        plan.path,
        `${person.id} would fall onto ${under.id}. Leave 1.6 m clear behind them, or turn them.`,
      );
    }

    const down = HUMANOID_CLIPS.fall_back!.duration;
    const up = HUMANOID_CLIPS.get_up!.duration;
    const end = start + down + stay + up;
    const before = person.faces.findLast((face) => face.start <= start)?.face ?? "neutral";
    plan.at(start, () => {
      // These don't stop at the end of the shot, or they'd jump to their feet at the cut.
      insert(person.clips, { clip: "fall_back", start, end: start + down });
      insert(person.clips, { clip: "get_up", start: end - up, end });
      person.falls.push({ start, end });
      insert(person.faces, { start, face: "surprised" });
      insert(person.faces, { start: end - 0.8, face: before });
    });
    for (const part of PART_NAMES) this.setPart(plan, person, part, null, start, 0.2);

    const carried = this.scene.holding.get(person.id);
    const prop = carried && this.scene.props.get(carried.prop);
    // They keep hold of a flying kite's string.
    if (prop && !isFlying(prop, start)) {
      const x = carried.hands === "left" ? 0.17 : carried.hands === "right" ? -0.17 : 0;
      const { scale } = person.body;
      const hand = toWorld(place, { x: x * scale, z: 0.42 * scale });
      const [dx, dz] = [Math.sin(place.yaw), Math.cos(place.yaw)];
      const time = start + 0.04;
      this.setMoving(
        plan,
        time,
        [{ id: prop.id, velocity: [dx * 1.2, 2.6, dz * 1.2], spin: [dz * 4, 1, -dx * 4] }],
        [place],
        {
          held: this.released(prop, [hand.x, 1.08 * scale, hand.z], place.yaw),
          ignore: [person.id],
        },
      );
      plan.at(time, () => this.scene.holding.delete(person.id));
    }

    const all: Channel[] = ["legs", "turn", "upper", ...PART_NAMES];
    if (person === plan.actor) {
      plan.use(...all);
      plan.end = end;
    } else {
      this.usePartner(plan, person, start, ...all);
      plan.partners.get(person.id)!.end = end;
      plan.linger = Math.max(plan.linger, end);
    }
    return plan;
  }

  // --- Blocks -------------------------------------------------------------------------------

  /** Blocks and holes that people can't walk through. */
  private blockShapes(t: number): Footprint[] {
    const shape = (x: number, z: number, height: number): Footprint => ({
      ...{ x, z, yaw: 0 },
      bounds: { min: [-0.5, 0, -0.5], max: [0.5, height, 0.5] },
    });
    const holes = [...changesAt(this.scene.blocks, t)].flatMap(([key, block]) => {
      const [x, y, z] = key.split(",").map(Number) as Cell;
      return block === null && y === -1 ? [shape(x, z, 1)] : [];
    });
    const columns = columnsAt(this.scene.blocks, t).filter(({ base, top }) => base < 2 && top > 0);
    return [...columns.map(({ x, z, top }) => shape(x, z, top)), ...holes];
  }

  /** The landscape, if it's made of blocks. */
  private get landscape(): Landscape | undefined {
    const { world, seed } = this.context;
    if (world.environment !== "outdoor" || world.biome === "none") return undefined;
    return landscapeFor(world.biome, seed);
  }

  /** The block somewhere at a moment, or undefined if there isn't one. */
  private blockAt(at: Cell, t: number): string | undefined {
    const changed = changesAt(this.scene.blocks, t).get(String(at));
    return changed === undefined ? this.landscape?.block(...at) : (changed ?? undefined);
  }

  /** Checks that a block can go somewhere. Returns false after reporting a problem. */
  private checkCell(at: Cell, t: number, path: Path, builder?: ActorTrack): boolean {
    const [x, y, z] = at;
    const { halfWidth, back } = CLEARING;
    if (this.context.world.environment === "indoor") {
      this.error(path, "Blocks can't be used in a room. Use outdoors, or the stage.");
      return false;
    }
    if (Math.abs(x) >= halfWidth || z <= back || z > 3 || y < -1 || y > TALLEST) {
      this.error(
        path,
        `[${at.join(", ")}] is too far away. Keep x between ${1 - halfWidth} and ` +
          `${halfWidth - 1}, y between 0 and ${TALLEST}, and z between ${back + 1} and 3.`,
      );
      return false;
    }
    if (y > 1) return true;
    const person = [...this.scene.actors.values()].find((actor) => {
      const place = positionAt(actor, t);
      return (
        actor !== builder && Math.abs(place.x - x) < 0.72 && Math.abs(place.z - z) < 0.72 && y >= 0
      );
    });
    if (person) {
      this.error(
        path,
        `${person.id} is standing at [${at.join(", ")}]. Move them, or build elsewhere.`,
      );
      return false;
    }
    const prop = [...this.scene.props.values()].find((other) => {
      const stay = this.scene.stay(other, t);
      if (!stay || !other.obstacle || y < 0) return false;
      return (
        y < stay.y + other.bounds.max[1] && covers({ ...stay, bounds: other.bounds }, { x, z }, 0.3)
      );
    });
    if (prop) {
      this.error(path, `${prop.id} is at [${at.join(", ")}]. Move it, or build somewhere else.`);
      return false;
    }
    return true;
  }

  private checkChange(
    action: Of<"place_block"> | Of<"break_block">,
    t: number,
    path: Path,
    builder?: ActorTrack,
  ): BlockChange | undefined {
    const at = action.pos as Cell;
    const posPath = [...path, "pos"];
    if (action.do === "break_block") {
      if (!this.checkCell([at[0], Math.max(2, at[1]), at[2]], t, posPath)) return undefined;
      if (this.blockAt(at, t) === undefined) {
        return this.error(posPath, `There's no block at [${at.join(", ")}] to break.`);
      }
      return { time: t, at, block: null };
    }
    const block = this.checkBlock(action.block, [...path, "block"]);
    if (block === undefined || !this.checkCell(at, t, posPath, builder)) return undefined;
    if (this.blockAt(at, t) !== undefined) {
      return this.error(posPath, `There's already a block at [${at.join(", ")}].`);
    }
    return { time: t, at, block };
  }

  private checkBlock(name: string, path: Path): string | undefined {
    const block = blockName(name);
    if (block !== undefined) return block;
    const names = Object.keys(BLOCKS);
    const hint = didYouMean(name, names) || ` Use one of: ${names.join(", ")}`;
    return this.error(path, `There is no block called "${name}".${hint}`);
  }

  private changeBlock(change: BlockChange, sound = true): void {
    this.scene.blocks.push(change);
    this.scene.blocks.sort((a, b) => a.time - b.time);
    if (!sound) return;
    const name = change.block === null ? "block_break" : "block_place";
    this.scene.sfx.push({ time: change.time, sound: name, volume: 0.8 });
  }

  private planBlock(plan: Plan, action: Of<"place_block"> | Of<"break_block">): Plan | undefined {
    const { actor, path } = plan;
    const at = action.pos as Cell;
    const [x, y, z] = at;
    const breaking = action.do === "break_block";
    const held = this.scene.holding.get(actor.id);
    if (held && held.hands !== "lap" && held.hands !== "left") {
      return this.error(
        path,
        `${actor.id} needs a free right hand, but is holding "${held.prop}".`,
      );
    }
    // They stand beside it if they can, so that their face can be seen.
    const shapes = this.obstacles(plan);
    const near = plan.position.x < x ? -1 : 1;
    const spot = [
      { x: x + near * 1.12, z },
      { x: x - near * 1.12, z },
      { x, z: z + 1.12 },
      { x, z: z - 1.12 },
    ].find(
      (place) =>
        !shapes.some((shape) => covers(shape, place, 0.2)) &&
        findPath(plan.position, place, shapes) !== null,
    );
    if (!spot) {
      const problem = `${actor.id} can't get close enough to [${at.join(", ")}].`;
      return this.error([...path, "pos"], problem);
    }
    this.standUp(plan);
    this.travel(plan, spot, SPEEDS.brisk);
    this.turn(plan, heading(plan.position, { x, z }) ?? plan.yaw);

    const hits = breaking ? 3 : 1;
    const start = plan.end;
    const time = start + 0.32 + (hits - 1) * 0.42;
    const change = this.checkChange(action, time, path, actor);
    if (!change) return undefined;
    // Their own body can't be in the way, even after they have walked there.
    if (Math.hypot(plan.position.x - x, plan.position.z - z) < 0.7) return undefined;
    const reach = toward({ x, z }, plan.position, 0.55);
    const height = clamp(y + 0.5, 0.35, heightOn(actor, 1.85));
    for (let hit = 0; hit < hits; hit++) {
      const swing = start + hit * 0.42;
      const back: ArmGoal = { reach: { type: "chest", at: [-0.3, 0.3, 0.05] } };
      this.setPart(plan, actor, "right_arm", back, swing, 0.18);
      const goal: ArmGoal = { reach: { type: "world", at: [reach.x, height, reach.z] } };
      this.setPart(plan, actor, "right_arm", goal, swing + 0.18, 0.14);
      if (breaking && hit < hits - 1) {
        const knock = swing + 0.32;
        plan.at(knock, () =>
          this.scene.sfx.push({ time: knock, sound: "block_place", volume: 0.5, actor: actor.id }),
        );
      }
    }
    this.setPart(plan, actor, "right_arm", null, time + 0.15, 0.4);
    const low = clamp((0.9 - height / actor.body.scale) / 0.9, 0, 1);
    this.setPart(plan, actor, "torso", { lean: 8 + 42 * low }, start, 0.3);
    this.setPart(plan, actor, "torso", null, time + 0.15, 0.4);
    this.setPart(plan, actor, "body", { crouch: 0.3 * low }, start, 0.3);
    this.setPart(plan, actor, "body", null, time + 0.15, 0.4);
    plan.use("right_arm", "torso", "body", "legs");
    plan.at(time, () => this.changeBlock(change));
    plan.end = time + 0.4;
    return plan;
  }

  private planBuild(plan: Plan, action: Of<"build">): Plan | undefined {
    const { actor, path } = plan;
    const { structure, size = STRUCTURE_SIZES[structure], duration } = action;
    const pos = action.pos as Cell;
    const [usualBlock, usualTrim] = STRUCTURE_BLOCKS[structure];
    const block = this.checkBlock(action.block ?? usualBlock, [...path, "block"]);
    const trim = this.checkBlock(action.trim ?? usualTrim, [...path, "trim"]);
    if (block === undefined || trim === undefined) return undefined;
    const [width, height, depth] = size;
    if (width > 13 || height > 9 || depth > 9) {
      return this.error([...path, "size"], "Buildings can be up to 13 wide, 9 tall and 9 deep.");
    }
    if ((structure === "house" || structure === "tower") && Math.min(...size) < 3) {
      return this.error(
        [...path, "size"],
        `A ${structure} has to be at least 3 in each direction.`,
      );
    }
    const held = this.scene.holding.get(actor.id);
    if (held && held.hands !== "lap") {
      return this.error(path, `${actor.id} needs free hands, but is holding "${held.prop}".`);
    }
    const blocks = planStructure(structure, pos, size as Cell, block, trim);
    if (blocks.length > MOST_BLOCKS) {
      return this.error(
        [...path, "size"],
        `This would need ${blocks.length} blocks, and the most is ${MOST_BLOCKS}. Make it smaller.`,
      );
    }
    this.standUp(plan);
    for (const { at } of blocks) {
      if (!this.checkCell(at, plan.end, [...path, "pos"], actor)) return undefined;
      if (this.blockAt(at, plan.end) !== undefined) {
        const problem = `There's already a block at [${at.join(", ")}].`;
        return this.error([...path, "pos"], problem);
      }
    }

    // They work from one front corner and then the other, facing in, so that they can be seen.
    const xs = blocks.map(({ at }) => at[0]);
    const front = Math.max(...blocks.map(({ at }) => at[2]));
    const middle = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: front };
    const corners = [Math.min(...xs) - 0.95, Math.max(...xs) + 0.95]
      .map((x): Position => ({ x, z: front + 0.75 }))
      .sort((a, b) => gap(plan.position, a) - gap(plan.position, b));
    const footprint: Footprint[] = blocks
      .filter(({ at }) => at[1] < 2)
      .map(({ at }) => ({
        ...{ x: at[0], z: at[2], yaw: 0 },
        bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
      }));
    const total = duration ?? clamp(blocks.length * 0.1, 3, 13);
    const half = Math.ceil(blocks.length / 2);
    const changes: BlockChange[] = [];
    for (const [side, corner] of corners.entries()) {
      const shapes = [...this.obstacles(plan), ...footprint];
      if (shapes.some((shape) => covers(shape, corner, 0.18))) {
        // If something is already there, they do it all from the other corner.
        if (side === 0 && corners[1]) continue;
        if (changes.length > 0) corner.x = plan.position.x;
      }
      const route = findPath(plan.position, corner, shapes);
      if (!route && changes.length === 0 && side === 1) {
        return this.error(
          [...path, "pos"],
          `${actor.id} can't reach it. Leave 2 m clear in front.`,
        );
      }
      if (route && gap(plan.position, corner) > 0.1) {
        this.travel(plan, corner, SPEEDS.run, { around: footprint });
      }
      this.turn(plan, heading(plan.position, middle) ?? plan.yaw);
      const from = changes.length;
      const mine = side === 0 ? blocks.slice(0, half) : blocks.slice(from);
      const start = plan.end + 0.25;
      const time = (total * mine.length) / blocks.length;
      mine.forEach(({ at, block: name }, i) => {
        changes.push({ time: round(start + ((i + 1) / mine.length) * time), at, block: name });
      });
      this.swingArms(plan, start, time, middle, mine);
      plan.end = start + time;
    }

    let last = -1;
    for (const change of changes) {
      // Any more often than this, and the sounds would run together.
      const sound = change.time - last > 0.11;
      if (sound) last = change.time;
      plan.at(change.time, () => this.changeBlock(change, sound));
    }
    for (const part of ["left_arm", "right_arm", "torso"] as const) {
      this.setPart(plan, actor, part, null, plan.end, 0.5);
      plan.use(part);
    }
    plan.use("legs", "turn");
    plan.end += 0.6;
    plan.linger = plan.end + 0.6;
    return plan;
  }

  /** Reaches toward the building with each hand in turn, as high as they're working. */
  private swingArms(
    plan: Plan,
    start: number,
    seconds: number,
    middle: Position,
    blocks: readonly { at: Cell }[],
  ): void {
    const point = toward(middle, plan.position, gap(middle, plan.position) - 0.5);
    for (let i = 0; i * 0.5 < seconds - 0.2; i++) {
      const time = start + i * 0.5;
      const now =
        blocks[
          Math.min(blocks.length - 1, Math.floor(((time - start) / seconds) * blocks.length))
        ]!;
      const part = i % 2 === 0 ? "right_arm" : "left_arm";
      const s = part === "left_arm" ? 1 : -1;
      const y = clamp(now.at[1] + 0.6, 0.7, heightOn(plan.actor, 1.85));
      const reach: ArmGoal = { reach: { type: "world", at: [point.x, y, point.z] } };
      const rest: ArmGoal = { reach: { type: "chest", at: [s * 0.18, -0.15, 0.28] } };
      this.setPart(plan, plan.actor, part, reach, time, 0.24);
      this.setPart(plan, plan.actor, part, rest, time + 0.26, 0.24);
      this.setPart(plan, plan.actor, "torso", { lean: y < 1 ? 20 : 4, turn: s * -7 }, time, 0.3);
    }
  }

  // --- Vehicles -----------------------------------------------------------------------------

  /** The ride that someone is on now, if they haven't already planned to get out. */
  private rideOf({ rides }: ActorTrack): RideSegment | undefined {
    const ride = rides[rides.length - 1];
    return ride && !ride.to ? ride : undefined;
  }

  private ridersOf(vehicle: string): { actor: ActorTrack; ride: RideSegment }[] {
    return [...this.scene.actors.values()].flatMap((actor) => {
      const ride = this.rideOf(actor);
      return ride?.vehicle === vehicle ? [{ actor, ride }] : [];
    });
  }

  /** Places to stand next to a seat. The side that's closer to the seat comes first. */
  private besideSeat(prop: SceneProp, stay: Pose, seat: Vec3, from?: Position): Pose[] {
    const first = seat[0] > 0 ? 1 : -1;
    const spots = [first, -first].map((side) => {
      const x = side * (prop.bounds.max[0] + 0.42);
      // Doors have their handles at the back, and their hinges at the front.
      const z = seat[2] + (prop.parts.some(({ hinge }) => hinge?.seat) ? -0.35 : 0.2);
      return { ...toWorld(stay, { x, z }), yaw: stay.yaw };
    });
    const clear = spots.filter(
      (spot) =>
        !this.blockers(prop.id).some((shape) => covers(shape, spot, 0.16)) &&
        (from === undefined || findPath(from, spot, this.blockers()) !== null),
    );
    return clear;
  }

  /** Everything that people can't walk through, where it will be in the end. */
  private blockers(ignore?: string): Footprint[] {
    return [...this.scene.props.values()].flatMap((prop) => {
      const stay = this.scene.stay(prop, FOREVER);
      return prop.obstacle && stay && prop.id !== ignore ? [{ ...stay, bounds: prop.bounds }] : [];
    });
  }

  private planGetIn(plan: Plan, { vehicle, seat }: Of<"enter_vehicle">): Plan | undefined {
    const { actor, path } = plan;
    const vehiclePath = [...path, "vehicle"];
    if (!this.context.checkId(vehicle, "prop", vehiclePath)) return undefined;
    const prop = this.scene.props.get(vehicle);
    if (!prop) return undefined;
    const seats = ridesIn(prop.attach);
    if (seats.length === 0) return this.error(vehiclePath, `"${vehicle}" isn't a vehicle.`);
    if (seat !== undefined && !seats.includes(seat)) {
      return this.error([...path, "seat"], `"${vehicle}" has these seats: ${seats.join(", ")}.`);
    }
    if (this.rideOf(actor)?.vehicle === vehicle) {
      return this.error(vehiclePath, `${actor.id} is already in "${vehicle}".`);
    }
    const taken = this.ridersOf(vehicle).map(({ ride }) => ride.seat.join());
    const free = seats.filter((name) => !taken.includes(prop.attach[`seat_${name}`]!.join()));
    const chosen = seat ?? free[0];
    if (chosen === undefined || !free.includes(chosen)) {
      return this.error(
        chosen === undefined ? vehiclePath : [...path, "seat"],
        chosen === undefined ? `Every seat in "${vehicle}" is taken.` : "That seat is taken.",
      );
    }

    const carried = this.scene.holding.get(actor.id);
    const kite = carried && this.scene.props.get(carried.prop);
    if (kite) this.bringDown(plan, kite, carried.hands);
    plan.end = Math.max(plan.end, restsAt(prop, plan.end));
    const stay = this.scene.stay(prop, plan.end);
    if (!stay) return undefined;
    const point = prop.attach[`seat_${chosen}`]!;
    this.standUp(plan);
    const spot = this.besideSeat(prop, stay, point, plan.position)[0];
    if (!spot) {
      return this.error(
        vehiclePath,
        `${actor.id} can't reach the doors of "${vehicle}". Leave 1 m clear beside it.`,
      );
    }
    this.travel(plan, spot, SPEEDS.walk);
    const door = this.hasDoor(prop, chosen, stay, spot);
    if (door) {
      // Opens the door, then gets in and closes it.
      const opens = plan.end + 0.3;
      const handle = toWorld(stay, { x: prop.bounds.max[0] * Math.sign(point[0]), z: point[2] });
      this.turn(plan, heading(plan.position, handle) ?? plan.yaw);
      if (!this.scene.holding.has(actor.id)) {
        const height = heightOn(actor, 0.8);
        const goal: ArmGoal = { reach: { type: "world", at: [handle.x, height, handle.z] } };
        const side = this.sideToward(plan, handle);
        this.borrow(plan, armPart(side), goal, plan.end, plan.end + 0.6, 0.3);
      }
      this.swingCarDoor(plan, prop, chosen, plan.end + 0.3, true);
      plan.end = Math.max(plan.end, opens) + SWING_TIME * 0.8;
    }
    this.turn(plan, stay.yaw);
    const start = plan.end;
    if (door) this.swingCarDoor(plan, prop, chosen, start + HOP + 0.1, false);
    this.addClip(plan, "sit_down");
    this.releaseLegs(plan, start);
    const from = { x: plan.position.x, z: plan.position.z, yaw: plan.yaw };
    plan.at(plan.start, () => this.scene.contacts.add(`${actor.id} ${vehicle}`));
    plan.at(start, () => {
      seatInVehicle(this.scene, actor, prop, chosen, start, stay, from, door ? 0.12 : 0.5);
      this.scene.sfx.push({ time: start, sound: "whoosh", volume: 0.3, actor: actor.id });
      const landed = start + HOP * 0.75;
      this.scene.sfx.push({ time: landed, sound: "thud", volume: 0.35, actor: actor.id });
    });
    if (chosen === "driver") this.holdWheel(plan, actor, prop, start + HOP * 0.6);
    const seated = toWorld(stay, { x: point[0], z: point[2] + SEAT_TO_FEET });
    Object.assign(plan, { position: seated, yaw: stay.yaw });
    return plan;
  }

  /** Whether a seat has its own door, on the side where someone is standing. */
  private hasDoor(prop: SceneProp, seat: string, stay: Pose, spot: Position): boolean {
    const x = prop.attach[`seat_${seat}`]?.[0] ?? 0;
    return prop.parts.some(({ hinge }) => hinge?.seat === seat) && toLocal(stay, spot).x * x > 0;
  }

  private swingCarDoor(
    plan: Plan,
    prop: SceneProp,
    seat: string,
    time: number,
    open: boolean,
  ): void {
    plan.at(time, () => {
      prop.swings.push({ start: time, to: open ? 1 : 0, seat });
      prop.swings.sort((a, b) => a.start - b.start);
      const closed = time + SWING_TIME * 0.8;
      if (open) this.scene.sfx.push({ time, sound: "door_creak", volume: 0.2 });
      else this.scene.sfx.push({ time: closed, sound: "thud", volume: 0.5 });
    });
    plan.linger = Math.max(plan.linger, time + SWING_TIME);
  }

  /** Puts the driver's hands on the wheel or handlebars, unless they're holding something. */
  private holdWheel(
    plan: Pick<Plan, "at" | "use">,
    actor: ActorTrack,
    prop: SceneProp,
    start: number,
  ): void {
    if (this.scene.holding.has(actor.id)) return;
    for (const { part, goal } of wheelGoals(prop, actor)) {
      plan.at(start, () => insert((actor.parts[part] ??= []), { start, duration: 0.5, goal }));
      plan.use(part);
    }
  }

  private planGetOut(plan: Plan, { vehicle }: Of<"exit_vehicle">): Plan | undefined {
    const { actor, path } = plan;
    const ride = this.rideOf(actor);
    if (!ride || (vehicle !== undefined && ride.vehicle !== vehicle)) {
      const where = vehicle === undefined ? "a vehicle" : `"${vehicle}"`;
      return this.error([...path, "do"], `${actor.id} isn't in ${where}.`);
    }
    return this.getOut(plan);
  }

  private getOut(plan: Plan): Plan | undefined {
    const { actor, path } = plan;
    const ride = this.rideOf(actor);
    const prop = ride && this.scene.props.get(ride.vehicle);
    if (!ride || !prop) return plan;
    // Nobody gets out until it stops.
    plan.end = Math.max(plan.end, restsAt(prop, plan.end));
    const stay = this.scene.stay(prop, plan.end);
    if (!stay) return undefined;
    const spot = this.besideSeat(prop, stay, ride.seat)[0];
    if (!spot) {
      return this.error(
        path,
        `${actor.id} can't get out of "${prop.id}", because both sides are blocked. ` +
          `Stop somewhere with 1 m clear beside it.`,
      );
    }
    plan.stoodUp = true;
    const seat = ridesIn(prop.attach).find(
      (name) => prop.attach[`seat_${name}`]!.join() === ride.seat.join(),
    );
    const door = seat !== undefined && this.hasDoor(prop, seat, stay, spot);
    if (door) {
      this.swingCarDoor(plan, prop, seat, plan.end, true);
      plan.end += SWING_TIME * 0.8;
    }
    const start = plan.end;
    this.liftFromLap(plan);
    this.addClip(plan, "stand_up");
    const { end } = plan;
    if (door) this.swingCarDoor(plan, prop, seat, end + 0.15, false);
    for (const part of ["torso", "head", "left_arm", "right_arm"] as const) {
      const arm = part === "left_arm" || part === "right_arm";
      if (arm && this.scene.holding.has(actor.id)) continue;
      if (this.currentGoal(actor, part, start)) {
        this.setPart(plan, actor, part, null, start, 0.5);
        if (arm) plan.use(part);
      }
    }
    plan.at(start, () => {
      const seat = actor.seats[actor.seats.length - 1];
      if (seat) seat.end = end;
      const current = actor.rides[actor.rides.length - 1]!;
      current.end = end;
      current.to = spot;
      current.hop = door ? 0.12 : 0.5;
      this.scene.seated.delete(actor.id);
      this.scene.sfx.push({ time: end - 0.15, sound: "thud", volume: 0.3, actor: actor.id });
    });
    Object.assign(plan, { position: { x: spot.x, z: spot.z }, yaw: spot.yaw });
    return plan;
  }

  private planDrive(plan: Plan, { target, speed: named }: Of<"drive_to">): Plan | undefined {
    const { actor, path } = plan;
    const targetPath = [...path, "target"];
    const ride = this.rideOf(actor);
    const prop = ride && this.scene.props.get(ride.vehicle);
    if (!ride || !prop) {
      return this.error(
        [...path, "do"],
        `${actor.id} isn't in a vehicle. Use "enter_vehicle" first, or place them "in_vehicle".`,
      );
    }
    if (prop.turning === undefined) {
      return this.error(
        [...path, "do"],
        `"${prop.id}" can't be driven. Use a car, bus, truck, van, kart, motorbike, bicycle, boat, ` +
          `plane, helicopter or train.`,
      );
    }
    if (ride.seat.join() !== prop.attach.seat_driver!.join()) {
      return this.error([...path, "actor"], `${actor.id} isn't in the driver's seat.`);
    }
    if (!this.checkTarget(plan, target, targetPath)) return undefined;
    if (target === prop.id) return this.error(targetPath, `"${target}" can't drive to itself.`);
    const speed = typeof named === "number" ? named : DRIVING_SPEEDS[named ?? "brisk"];
    if (speed < 1 || speed > FASTEST_DRIVE) {
      return this.error(
        [...path, "speed"],
        `Vehicles go from 1 to ${FASTEST_DRIVE} m/s, and this is ${speed} m/s.`,
      );
    }

    // Everyone who's getting in has to be sitting down first.
    for (const { ride: other } of this.ridersOf(prop.id)) {
      plan.end = Math.max(plan.end, other.start + HOP);
    }
    plan.end = Math.max(plan.end, restsAt(prop, plan.end));
    // It doesn't leave with a door open.
    for (const swing of prop.swings) {
      if (swing.seat !== undefined) plan.end = Math.max(plan.end, swing.start + SWING_TIME);
    }
    const from = this.scene.stay(prop, plan.end);
    const there = this.locate(target, plan.end);
    if (!from || !there) return undefined;
    const { travel } = prop;
    const flying = travel === "air";
    const hovers = flying && prop.turning < 3; // helicopters
    if (flying && !hovers && gap(from, there) < SHORTEST_FLIGHT) {
      return this.error(
        targetPath,
        `"${prop.id}" needs at least ${SHORTEST_FLIGHT} m to take off and land.`,
      );
    }
    const cruise = clamp(gap(from, there) * 0.4, 4, 8);

    // It stops before it reaches something solid, but drives right onto a spot.
    const { bounds } = prop;
    const other = this.scene.props.get(target);
    const solid = other?.obstacle || this.scene.actors.has(target);
    const size = other ? Math.max(other.bounds.max[0], other.bounds.max[2]) : 0.3;
    const stop = solid ? bounds.max[2] + size + 0.9 : 0;
    if (gap(from, there) < stop + 1) {
      return this.error(targetPath, `"${prop.id}" is already next to "${target}".`);
    }
    const riders = new Set(this.ridersOf(prop.id).map(({ actor: rider }) => rider.id));
    const shapes = this.driveBlockers(prop.id, target, riders, plan.end, flying);
    const half = Math.max(0.35, bounds.max[0]) + 0.1;
    let hit: string | undefined;
    const shorten = (points: readonly Position[]) =>
      stop > 0 ? trim(points, Math.max(0.5, pathLength(points) - stop)) : points;
    const blocked = (points: readonly Position[]) => {
      hit = undefined;
      const all = fillIn(shorten(points));
      for (const [i, point] of all.entries()) {
        // Aircraft only have to go around tall things, except while they take off and land.
        const u = i / Math.max(1, all.length - 1);
        const low = !flying || (hovers ? u === 1 : u < 0.3 || u > 0.75);
        // It's as wide everywhere as its body, and the front and back follow the middle.
        const found = shapes.find(
          ({ shape }) => (low || shape.bounds.max[1] > cruise - 0.5) && covers(shape, point, half),
        );
        if (found) hit ??= found.id;
        if (hit) return true;
      }
      return false;
    };
    const pose = { x: from.x, z: from.z, yaw: from.yaw };
    let route: Position[] | null;
    let reverse = false;
    if (travel === "rails") {
      // Trains only go along their own line.
      const { x: aside, z: ahead } = toLocal(from, there);
      if (Math.abs(aside) > 1.5) {
        return this.error(
          targetPath,
          `"${prop.id}" can only go straight forward or back, and "${target}" is ` +
            `${Math.abs(aside).toFixed(1)} m to the side. Put it in line with the train.`,
        );
      }
      reverse = ahead < 0;
      route = [{ x: from.x, z: from.z }, toWorld(from, { x: 0, z: ahead })];
      if (blocked(route)) route = null;
    } else {
      const roads =
        travel === "road" ? roadsOf(this.context.world, this.scene.props.values(), plan.end) : [];
      route = planRoute(pose, there, { roads, radius: prop.turning, lane: STREET.lane, blocked });
    }
    if (!route) {
      return this.error(
        targetPath,
        `"${prop.id}" can't drive to "${target}", because ${hit ?? "something"} is in the way. ` +
          `Move it, or choose somewhere else.`,
      );
    }

    const points = [...shorten(route)].map(({ x, z }) => ({ x: round(x), z: round(z) }));
    const distance = pathLength(points);
    const start = plan.end;
    const rise = hovers ? cruise / 2.5 : 0;
    const end = start + driveTime(distance, speed) + rise * 2;
    const drive: DriveSegment = {
      ...{ start, end, path: points, distance, speed },
      ...(flying && { flight: { height: cruise, rise } }),
      ...(travel === "rails" && { yaw: from.yaw, reverse }),
    };
    plan.at(start, () => {
      prop.history.push(drive);
      for (const { ride: current } of this.ridersOf(prop.id)) current.drives.push(drive);
      if (!hasEngine(prop) && travel === "road") return;
      for (let time = start; time < end - 0.4; time += 0.9) {
        this.scene.sfx.push({ time, sound: "engine", volume: 0.6, actor: actor.id });
      }
    });
    this.holdWheel(plan, actor, prop, start);
    plan.use("legs", "turn");
    plan.end = end + 0.2;
    const seat = toWorld(vehicleAt(from, [drive], end), {
      x: ride.seat[0],
      z: ride.seat[2] + SEAT_TO_FEET,
    });
    Object.assign(plan, { position: seat });
    return plan;
  }

  /** Everything that a vehicle has to go around, including people. */
  private driveBlockers(
    vehicle: string,
    target: string,
    riders: ReadonlySet<string>,
    t: number,
    whole = false,
  ): { id: string; shape: Footprint }[] {
    const props = [...this.scene.props.values()].flatMap((prop) => {
      const stay = this.scene.stay(prop, t);
      if (!stay || !prop.obstacle || prop.id === vehicle || prop.id === target) return [];
      // Vehicles can go under things, such as the branches of a tree.
      const low = prop.parts.filter(({ at, size }) => at[1] - size[1] / 2 < VEHICLE_HEIGHT);
      const bounds = low.length > 0 && !whole ? boundsOf(low) : prop.bounds;
      return [{ id: prop.id, shape: { ...stay, bounds } }];
    });
    const blocks = this.blockShapes(t).map((shape) => ({ id: "a block", shape }));
    const people = [...this.scene.actors.values()].flatMap((other) => {
      if (riders.has(other.id) || other.id === target || this.rideOf(other)) return [];
      const shape = { ...positionAt(other, t), yaw: 0, bounds: PERSON_BOUNDS };
      return [{ id: other.id, shape }];
    });
    return [...props, ...blocks, ...people];
  }

  // --- Doors and lids -----------------------------------------------------------------------

  private planSwing(plan: Plan, target: string, open: boolean): Plan | undefined {
    const { actor, path } = plan;
    const targetPath = [...path, "target"];
    if (!this.context.checkId(target, "prop", targetPath)) return undefined;
    const prop = this.scene.props.get(target);
    if (!prop) return undefined;
    if (!hingeOf(prop)) {
      return this.error(
        targetPath,
        `"${target}" doesn't open. Use a door, gate, chest or gift_box.`,
      );
    }
    const now = prop.swings[prop.swings.length - 1]?.to ?? 0;
    if ((now !== 0) === open) {
      return this.error(targetPath, `"${target}" is already ${open ? "open" : "closed"}.`);
    }
    const swing = (time: number, to: number) => {
      plan.at(time, () => {
        prop.swings.push({ start: time, to });
        const [sound, volume] = isDoor(prop)
          ? (["door_creak", 0.8] as const)
          : (["whoosh", 0.25] as const);
        this.scene.sfx.push({ time, sound, volume, actor: actor.id });
      });
      plan.linger = Math.max(plan.linger, time + SWING_TIME + 0.5);
    };

    const carried = this.scene.holding.get(actor.id);
    if (carried?.prop === target) {
      // Opens something that they're already holding, such as a present.
      const time = plan.end + 0.2;
      swing(time, open ? 1 : 0);
      this.borrow(plan, "head", { nod: 20 }, plan.end, time + SWING_TIME, 0.4);
      plan.end = time + SWING_TIME + 0.4;
      return plan;
    }
    const stay = this.restingPlace(prop, plan.end);
    if (!stay) return this.error(targetPath, `Someone else is holding "${target}".`);

    if (isDoor(prop)) {
      // Straight to the side of it that they're on, and a little toward the handle.
      const local = toLocal(stay, plan.position);
      const front = local.z >= 0 ? 1 : -1;
      const spot = toWorld(stay, { x: 0.1, z: front * 0.68 });
      this.standUp(plan);
      this.travel(plan, spot, SPEEDS.walk);
      const handle = toWorld(stay, { x: 0.34, z: front * 0.06 });
      this.turn(plan, heading(plan.position, toWorld(stay, { x: 0.1, z: 0 })) ?? plan.yaw);
      const side = this.sideToward(plan, handle);
      const height = stay.y + Math.min(1.05, prop.bounds.max[1] * 0.75);
      const goal: ArmGoal = { reach: { type: "world", at: [handle.x, height, handle.z] } };
      this.borrow(plan, armPart(side), goal, plan.end, plan.end + 0.85, 0.4);
      const time = plan.end + 0.4;
      // Doors open away from whoever opens them. Closing one brings it back the same way.
      swing(time, open ? front : 0);
      plan.end = time + SWING_TIME + 0.1;
      return plan;
    }

    const hands: Hands = carried?.hands === "right" ? "left" : "right";
    if (carried && carried.hands !== "right" && carried.hands !== "left") {
      return this.error(path, `${actor.id} needs a free hand, but is holding "${carried.prop}".`);
    }
    const top = stay.y + prop.bounds.max[1] * 0.85;
    const ignore = prop.obstacle ? undefined : target;
    if (!this.goTo(plan, stay, top, `"${target}"`, ignore)) return undefined;
    plan.at(plan.start, () => this.scene.contacts.add(`${actor.id} ${target}`));
    const edge = toward(stay, plan.position, 0.2);
    const time = this.reachDown(plan, hands, [edge.x, top, edge.z], 0.2);
    swing(time, open ? 1 : 0);
    plan.end = time + 0.35;
    this.straighten(plan);
    for (const side of sidesOf(hands)) {
      this.setPart(plan, actor, armPart(side), null, plan.end, 0.6);
    }
    plan.end += 0.6;
    return plan;
  }

  /** Uses something in whatever way makes sense: opens or closes it, or just touches it. */
  private planInteract(plan: Plan, { target, clip }: Of<"interact">): Plan | undefined {
    const { actor, path } = plan;
    const targetPath = [...path, "target"];
    if (!this.context.checkId(target, "prop", targetPath)) return undefined;
    const prop = this.scene.props.get(target);
    if (!prop) return undefined;
    if (clip !== undefined && !isGesture(clip)) {
      const hint = didYouMean(clip, gestureNames()) || ` Use one of: ${list(gestureNames())}`;
      return this.error([...path, "clip"], `There is no clip called "${clip}".${hint}`);
    }
    if (hingeOf(prop)) {
      const open = (prop.swings[prop.swings.length - 1]?.to ?? 0) !== 0;
      if (!this.planSwing(plan, target, !open)) return undefined;
    } else {
      const stay = this.restingPlace(prop, plan.end);
      if (!stay) return this.error(targetPath, `Someone is holding "${target}".`);
      const height = stay.y + (stay.rotation ? 0 : Math.min(1.3, prop.bounds.max[1] * 0.8));
      if (!this.goTo(plan, stay, height, `"${target}"`)) return undefined;
      plan.at(plan.start, () => this.scene.contacts.add(`${actor.id} ${target}`));
      const side = this.sideToward(plan, stay);
      const near = toward(stay, plan.position, 0.15);
      const goal: ArmGoal = { reach: { type: "world", at: [near.x, height, near.z] } };
      this.borrow(plan, armPart(side), goal, plan.end, plan.end + 0.9, 0.4);
      plan.end += 1.4;
    }
    if (clip !== undefined) this.addClip(plan, clip);
    return plan;
  }

  // --- Effects ------------------------------------------------------------------------------

  private addEffect({ type, target }: Of<"effect">, time: number, path: Path): void {
    if (type === "rain" || type === "speed_lines") {
      const fix =
        type === "rain"
          ? 'Use "weather": "rain" in "world".'
          : "Use smoke, sparkle or an explosion.";
      this.error([...path, "type"], `"${type}" isn't available as an effect. ${fix}`);
      return;
    }
    if (target !== undefined && !this.context.checkId(target, "target", [...path, "target"])) {
      return;
    }
    const place = target === undefined ? { x: 0, z: 0 } : this.locate(target, time);
    if (!place) return;
    const prop = target === undefined ? undefined : this.scene.props.get(target);
    const stay = prop && this.scene.stay(prop, time);
    const person = target !== undefined && this.scene.actors.has(target);
    const y = person ? 1 : prop && stay ? stay.y + Math.min(2, prop.bounds.max[1] / 2) : 0.4;
    this.scene.effects.push({ start: time, type, at: [place.x, y, place.z] });
    this.needed = Math.max(this.needed, time - this.start + 2);
    const sound = { smoke: "whoosh", sparkle: "magic", explosion_cartoon: "boom" } as const;
    this.scene.sfx.push({
      time,
      sound: sound[type],
      volume: type === "explosion_cartoon" ? 1 : 0.6,
    });
    if (type !== "explosion_cartoon") return;

    // Throws everything loose outward. Closer things go faster.
    const launches: Launch[] = [];
    for (const item of this.scene.props.values()) {
      const at = this.scene.stay(item, time);
      if (!at || !item.loose) continue;
      const distance = gap(at, place);
      if (distance > BLAST_RADIUS) continue;
      const power = 1 - distance / (BLAST_RADIUS * 1.25);
      const out = distance < 0.1 ? 0 : 1 / distance;
      const [dx, dz] = [(at.x - place.x) * out, (at.z - place.z) * out];
      launches.push({
        id: item.id,
        velocity: [dx * 5 * power, 3 + 4 * power, dz * 5 * power],
        spin: [dz * 7 * power + 1, 2 * power, -dx * 7 * power],
      });
    }
    if (launches.length === 0) {
      // It can still be the whole joke, but not if there are things around for it to hit.
      const loose = [...this.scene.props.values()].filter((item) => {
        return item.loose && this.scene.stay(item, time);
      });
      if (loose.length > 0) {
        this.warn(
          path,
          `The explosion doesn't move anything, because nothing loose is within ` +
            `${BLAST_RADIUS} m. Move ${loose[0]!.id} closer, such as 1 to 2 m away.`,
        );
      }
      return;
    }
    const blast: Pick<Plan, "at" | "linger"> = { linger: 0, at: (_, step) => step(FOREVER) };
    this.setMoving(blast, time, launches.slice(0, MOST_LOOSE), [place]);
    this.needed = Math.max(this.needed, blast.linger - this.start);
  }

  private planGive(plan: Plan, { item, to }: Of<"give">): Plan | undefined {
    const { actor, path } = plan;
    const held = this.scene.holding.get(actor.id);
    if (held?.prop !== item) {
      if (!this.context.checkId(item, "prop", [...path, "item"])) return undefined;
      return this.error(
        [...path, "item"],
        `${actor.id} isn't holding "${item}". Pick it up first.`,
      );
    }
    const found = this.approach(plan, to, "give", [...path, "to"]);
    if (!found) return undefined;
    const { partner } = found;
    const theirs = this.scene.holding.get(partner.id);
    if (theirs) {
      return this.error([...path, "to"], `${partner.id} is already holding "${theirs.prop}".`);
    }

    const prop = this.scene.props.get(item)!;
    const giving = held.hands === "left" ? "Left" : "Right";
    // Face to face, the hand straight across is the opposite one.
    const taking = found.facing ? otherSide(giving) : found.theirs;
    const hands: Hands = isLarge(prop) ? "both" : taking === "Left" ? "left" : "right";
    const start = plan.end;
    const passed = start + 0.8;
    const reach = (other: ActorTrack, side: Side): ArmGoal => ({
      reach: { type: "meet", with: other.id, side, height: "middle" },
    });

    const difference = 1.28 * (actor.body.scale - partner.body.scale);
    if (found.facing && Math.abs(difference) > 0.15) {
      // Whoever is much taller leans down.
      const taller = difference > 0 ? actor : partner;
      const lean = Math.min(24, Math.abs(difference) * 45);
      this.setPart(plan, taller, "torso", { lean }, start, 0.7);
      this.setPart(plan, taller, "torso", null, passed + 0.1, 0.6);
      if (taller === actor) plan.use("torso");
      else this.usePartner(plan, taller, start, "torso");
    }

    for (const side of sidesOf(held.hands)) {
      const goal = reach(partner, found.facing ? otherSide(side) : found.theirs);
      this.setPart(plan, actor, armPart(side), goal, start, 0.7);
      this.setPart(plan, actor, armPart(side), null, passed + 0.1, 0.6);
      plan.use(armPart(side));
    }
    for (const side of sidesOf(hands)) {
      const goal = reach(actor, found.facing ? otherSide(side) : giving);
      this.setPart(plan, partner, armPart(side), goal, start, 0.7);
      this.usePartner(plan, partner, start, armPart(side));
    }
    if (isFlying(prop, start)) this.holdString(plan, partner, hands, passed + 0.1);
    else this.carry(plan, partner, hands, prop, passed + 0.1);
    plan.at(passed, () => {
      prop.history.push({ start: passed, actor: partner.id, hands });
      this.scene.holding.delete(actor.id);
      this.scene.holding.set(partner.id, { prop: item, hands });
      this.scene.contacts.add(`${partner.id} ${item}`);
    });
    plan.end = passed + 0.8;
    return plan;
  }

  /** Picks something up from their lap, so that it doesn't fall when they stand. */
  private liftFromLap(plan: Plan): void {
    const { actor } = plan;
    const held = this.scene.holding.get(actor.id);
    const prop = held && this.scene.props.get(held.prop);
    if (held?.hands !== "lap" || !prop) return;
    const start = plan.end;
    this.carry(plan, actor, "both", prop, start);
    plan.use("left_arm", "right_arm");
    plan.end = start + 0.5;
    plan.at(start + 0.5, () => {
      prop.history.push({ start: start + 0.5, actor: actor.id, hands: "both" });
      this.scene.holding.set(actor.id, { prop: prop.id, hands: "both" });
    });
  }

  /** Changes a part for a while, then goes back to what it was doing before. */
  private borrow<P extends PartName>(
    plan: Plan,
    part: P,
    goal: PartGoals[P],
    start: number,
    end: number,
    ease: number,
  ): void {
    const before = this.currentGoal(plan.actor, part, start);
    this.setPart(plan, plan.actor, part, goal, start, ease);
    this.setPart(plan, plan.actor, part, before, end, ease);
    plan.use(part);
  }

  private planConsume(
    plan: Plan,
    { do: kind, times = 1 }: Of<"drink"> | Of<"eat">,
  ): Plan | undefined {
    const { actor, path } = plan;
    const held = this.scene.holding.get(actor.id);
    if (!held || held.hands === "lap") {
      return this.error(
        path,
        `${actor.id} needs to be holding something to ${kind}, such as a mug. Use "pick_up", ` +
          `or place it with "held_by".`,
      );
    }
    const sides = sidesOf(held.hands);
    for (let i = 0; i < times; i++) {
      const start = plan.end;
      const lower = start + 1.6;
      for (const side of sides) {
        this.borrow(plan, armPart(side), { reach: { type: "mouth" } }, start, lower, 0.7);
      }
      this.borrow(plan, "head", { nod: kind === "drink" ? -11 : 4 }, start + 0.4, lower, 0.5);
      if (kind === "drink") {
        plan.at(start + 0.8, () =>
          this.scene.sfx.push({ time: start + 0.8, sound: "sip", volume: 0.6, actor: actor.id }),
        );
        plan.at(start + 0.5, () => actor.sips.push({ start: start + 0.5, end: lower + 0.1 }));
      }
      plan.end = lower + 0.8;
    }
    return plan;
  }

  private planType(plan: Plan, { target, duration = 4 }: Of<"type">): Plan | undefined {
    const { actor, path } = plan;
    const targetPath = [...path, "target"];
    if (!this.context.checkId(target, "prop", targetPath)) return undefined;
    const prop = this.scene.props.get(target);
    if (!prop) return undefined;
    if (!prop.attach.keyboard) {
      return this.error(targetPath, `"${target}" has no keyboard. Use a laptop or a computer.`);
    }
    const held = this.scene.holding.get(actor.id);
    const mine = held?.prop === target;
    const place = this.scene.stay(prop, plan.end);

    const goal = (side: Side): Target => {
      const s = side === "Left" ? 1 : -1;
      return { type: "lap", at: [s * 0.085, 0.15, 0.2], tap: 1 };
    };
    let goals = goal;
    if (mine) {
      if (!this.scene.seated.has(actor.id)) {
        return this.error(
          path,
          `${actor.id} has to sit down to type. Use "sit_on" first, or put "${target}" on a table.`,
        );
      }
      if (held.hands !== "lap") {
        // Lowers it onto their lap. After that, their hands are free.
        const down = plan.end + 0.6;
        for (const side of ["Left", "Right"] as const) {
          const s = side === "Left" ? 1 : -1;
          const reach: Target = { type: "lap", at: [s * 0.14, 0.12, 0.27] };
          this.setPart(plan, actor, armPart(side), { reach }, plan.end, 0.6);
        }
        plan.at(down, () => {
          prop.history.push({ start: down, actor: actor.id, hands: "lap" });
          this.scene.holding.set(actor.id, { prop: target, hands: "lap" });
        });
        plan.end = down;
      }
    } else if (!place) {
      return this.error(targetPath, `Someone else is holding "${target}".`);
    } else if (held && held.hands !== "lap") {
      return this.error(path, `${actor.id} is holding "${held.prop}". Use "drop" first.`);
    } else if (place.y < 0.4) {
      return this.error(
        path,
        `"${target}" is too low to type on. Place it with "held_by" for someone who is sitting, ` +
          `or with "on_top_of" a table.`,
      );
    } else {
      if (!this.goTo(plan, place, place.y, `"${target}"`)) return undefined;
      const [kx, ky, kz] = prop.attach.keyboard;
      goals = (side) => {
        // Seen from the front of the keyboard, the person's left is the keyboard's left.
        const across = side === "Left" ? -0.085 : 0.085;
        const key = toWorld(place, { x: kx + across, z: kz + 0.08 });
        return { type: "tap", at: [key.x, place.y + ky + 0.07, key.z] };
      };
    }

    const start = plan.end;
    const end = start + 0.4 + duration;
    for (const side of ["Left", "Right"] as const) {
      this.setPart(plan, actor, armPart(side), { reach: goals(side) }, start, 0.4);
      this.setPart(plan, actor, armPart(side), null, end, 0.5);
      plan.use(armPart(side));
    }
    this.borrow(plan, "head", { nod: 23 }, start, end, 0.5);
    for (let time = start + 0.5; time < end - 0.3; time += 1.35) {
      plan.at(time, () =>
        this.scene.sfx.push({ time, sound: "keyboard", volume: 0.5, actor: actor.id }),
      );
    }
    plan.end = end + 0.5;
    return plan;
  }

  private planRead(plan: Plan, { duration = 4 }: Of<"read">): Plan | undefined {
    const { actor, path } = plan;
    const held = this.scene.holding.get(actor.id);
    if (!held || held.hands === "lap") {
      return this.error(path, `${actor.id} needs to be holding something to read, such as a book.`);
    }
    const prop = this.scene.props.get(held.prop);
    if (prop?.readings) return this.planBook(plan, prop, held.hands, duration);
    const start = plan.end;
    const end = start + 0.6 + duration;
    for (const side of sidesOf(held.hands)) {
      const x = held.hands === "both" ? (side === "Left" ? 0.12 : -0.12) : 0;
      const reach: Target = { type: "chest", at: [x, -0.02, 0.3] };
      this.borrow(plan, armPart(side), { reach }, start, end, 0.6);
    }
    this.borrow(plan, "head", { nod: 20 }, start, end, 0.6);
    for (let time = start + 2.2; time < end - 0.4; time += 3.1) {
      plan.at(time, () =>
        this.scene.sfx.push({ time, sound: "page_turn", volume: 0.5, actor: actor.id }),
      );
    }
    plan.end = end + 0.6;
    return plan;
  }

  /** Opens a book, turns its pages, and closes it. The hands follow the book by themselves. */
  private planBook(plan: Plan, prop: SceneProp, hands: Hands, duration: number): Plan | undefined {
    const { actor, path } = plan;
    for (const side of ["Left", "Right"] as const) {
      if (sidesOf(hands).includes(side)) continue;
      const goal = this.currentGoal(actor, armPart(side), plan.end);
      if (goal && "reach" in goal && /^(touch|meet)$/.test(goal.reach.type)) {
        return this.error(
          path,
          `${actor.id} needs both hands to read "${prop.id}". Use "relax" first.`,
        );
      }
    }
    const reading = planReading(actor.id, plan.end, duration);
    const { start, opened, closes, end, turns } = reading;
    plan.at(start, (cutoff) => prop.readings!.push({ ...reading, end: Math.min(end, cutoff) }));
    this.borrow(plan, "head", { nod: 24 }, start, closes + CLOSE, 0.7);
    const sound = (time: number, volume: number) =>
      plan.at(time, () =>
        this.scene.sfx.push({ time, sound: "page_turn", volume, actor: actor.id }),
      );
    sound(opened - OPEN * 0.7, 0.3);
    for (const turn of turns) sound(turn + 0.15, 0.5);
    plan.at(closes + CLOSE - 0.08, () =>
      this.scene.sfx.push({
        time: closes + CLOSE - 0.08,
        sound: "thud",
        volume: 0.12,
        actor: actor.id,
      }),
    );
    plan.use("left_arm", "right_arm");
    plan.end = end;
    return plan;
  }

  // --- Kites ------------------------------------------------------------------------------

  private planKite(plan: Plan, { duration }: Of<"fly_kite">): Plan | undefined {
    const { actor, path } = plan;
    const { world } = this.context;
    if (world.environment !== "outdoor" || world.biome === "cave") {
      return this.error([...path, "do"], "Kites need wind, so they can only fly outdoors.");
    }
    const held = this.scene.holding.get(actor.id);
    const prop = held && this.scene.props.get(held.prop);
    if (!held || !prop?.kite) {
      return this.error([...path, "do"], `${actor.id} needs to be holding a "kite".`);
    }
    const start = plan.end;
    const up = start + KITE_TIME;
    const { hands } = held;
    if (!isFlying(prop, start)) {
      this.holdString(plan, actor, hands, start);
      const there = toWorld({ ...plan.position, yaw: 0 }, { x: 0.9, z: -0.8 });
      const look: Target = { type: "world", at: [there.x, plan.height + 4, there.z] };
      this.borrow(plan, "head", { look }, start + 0.3, up + 0.8, 0.6);
      plan.at(start, () => {
        prop.kite!.push({ start, to: 1 });
        this.scene.sfx.push({ time: start + 0.2, sound: "whoosh", volume: 0.5, actor: actor.id });
      });
      plan.end = up;
    }
    if (duration !== undefined) {
      plan.end += duration;
      this.bringDown(plan, prop, hands, true);
    }
    return plan;
  }

  /** Raises the hand that has the string. */
  private holdString(plan: Plan, actor: ActorTrack, hands: Hands, start: number): void {
    const s = hands === "left" ? 1 : -1;
    const part = hands === "left" ? "left_arm" : "right_arm";
    const goal: ArmGoal = { reach: { type: "chest", at: [s * 0.2, 0.1, 0.34] } };
    this.setPart(plan, actor, part, goal, start, 0.7);
    if (actor === plan.actor) plan.use(part);
  }

  /** Brings a kite back to someone's hand, if it's flying. */
  private bringDown(plan: Plan, prop: SceneProp, hands: Hands, launched = false): void {
    if (!prop.kite || (!launched && !isFlying(prop, plan.end))) return;
    const start = plan.end;
    plan.at(start, () => prop.kite!.push({ start, to: 0 }));
    this.carry(plan, plan.actor, hands, prop, start + KITE_TIME - 0.7);
    for (const side of sidesOf(hands)) plan.use(armPart(side));
    plan.end = start + KITE_TIME;
  }

  // --- Finding things -----------------------------------------------------------------------

  /** Where something is at a moment, if we were able to place it. */
  private locate(id: string, t: number): Position | undefined {
    const { actors, props, spots } = this.scene;
    const actor = actors.get(id);
    if (actor) return positionAt(actor, t);
    const prop = props.get(id);
    if (!prop) return spots.get(id);
    const entry = prop.history.findLast((item) => item.start <= t + EPSILON);
    if (entry && "actor" in entry) return positionAt(actors.get(entry.actor)!, t);
    return this.scene.stay(prop, t);
  }

  private checkTarget({ actor }: Plan, id: string, path: Path): boolean {
    if (id === actor.id) {
      this.error(path, `"${id}" can't be their own target`);
      return false;
    }
    return this.context.checkId(id, "target", path);
  }

  private footprint(prop: SceneProp, place: Position): Footprint {
    const yaw = this.scene.stay(prop, FOREVER)?.yaw ?? 0;
    return { x: place.x, z: place.z, yaw, bounds: prop.bounds };
  }

  /** Which of someone's sides is nearer to a point. */
  private sideToward({ position, yaw }: Plan, point: Position): Side {
    return toLocal({ ...position, yaw }, point).x > 0 ? "Left" : "Right";
  }

  private sideOf(id: string, t: number, point: Position): "left" | "right" {
    const actor = this.scene.actors.get(id);
    if (!actor) return "right";
    const self = { ...positionAt(actor, t), yaw: yawAt(actor, t) };
    return toLocal(self, point).x > 0 ? "left" : "right";
  }
}

// --- Helpers --------------------------------------------------------------------------------

const CHANNEL_NAMES: Record<Channel, string> = {
  legs: "legs",
  turn: "direction",
  upper: "upper body",
  voice: "voice",
  head: "head",
  torso: "torso",
  body: "body",
  left_arm: "left arm",
  right_arm: "right arm",
  left_hand: "left hand",
  right_hand: "right hand",
  left_fingers: "left fingers",
  right_fingers: "right fingers",
  left_leg: "left leg",
  right_leg: "right leg",
};

/** What someone says as they count. */
export function countText({ from = 1, to, text }: Pick<Of<"count">, "from" | "to" | "text">) {
  return (
    text ??
    NUMBERS.slice(from - 1, to)
      .map((n) => `${n}.`)
      .join(" ")
  );
}

/** Whether someone says something during an action. Only one person speaks at a time. */
export const speaks = (action: Action): boolean =>
  action.do === "say" || (action.do === "count" && action.aloud !== false);

/** Changing expression or looking around takes no time, so it can happen during anything. */
function isParallel({ do: kind, t, parallel = false }: Action): boolean {
  return parallel || (t !== undefined && (kind === "emote" || kind === "look_at"));
}

/** When someone's next action begins, in seconds from the shot's start. */
function nextStart({ items, last, spoke }: Queue): number {
  const { action, after = 0 } = items[0]!;
  const { t } = action;
  const parallel = isParallel(action);
  if (after > 0) return after;
  if (t === undefined) return parallel ? last.start : last.end;
  // A recording can be longer than expected. Anything after it waits, rather than failing.
  return spoke && !parallel ? Math.max(t, last.end) : t;
}

function findClash(
  { bookings }: Queue,
  { start, end, uses }: Booking,
): { booking: Booking; channel: Channel } | undefined {
  for (const booking of bookings) {
    if (start >= booking.end - EPSILON || booking.start >= end - EPSILON) continue;
    const channel = [...uses].find((use) => booking.uses.has(use));
    if (channel) return { booking, channel };
  }
  return undefined;
}

function isVoice(name: string): name is VoiceName {
  return (VOICE_NAMES as readonly string[]).includes(name);
}

/** Keeps a list in time order. Parallel actions can be scheduled out of order. */
function insert<T extends { start: number }>(items: T[], item: T): void {
  items.push(item);
  items.sort((a, b) => a.start - b.start);
}

function moveClip(move: MoveSegment, speed: number): ClipSegment {
  const clip = speed > RUN_FROM ? "run" : "walk";
  return { clip, start: move.start, end: move.end, move };
}

/** The point that is `distance` from one place, in the direction of another. */
function toward(place: Position, from: Position, distance: number): Position {
  const length = gap(place, from);
  if (length < EPSILON) return place;
  const u = distance / length;
  return { x: place.x + (from.x - place.x) * u, z: place.z + (from.z - place.z) * u };
}

/** Cuts a path short. */
function trim(path: readonly Position[], distance: number): Position[] {
  const result = [path[0]!];
  let covered = 0;
  for (let i = 1; i < path.length; i++) {
    covered += gap(path[i - 1]!, path[i]!);
    if (covered >= distance) break;
    result.push(path[i]!);
  }
  return [...result, pointAlong(path, distance)];
}

const sidesOf = (hands: Hands): Side[] =>
  hands === "both" || hands === "lap" ? ["Left", "Right"] : [hands === "left" ? "Left" : "Right"];

function sizes({ bounds: { min, max } }: Pick<SceneProp, "bounds">): number[] {
  return [0, 1, 2].map((i) => max[i]! - min[i]!).sort((a, b) => b - a);
}

/** Things with a handle, small things, and long thin things such as tools. */
export function isCarryable(prop: Pick<SceneProp, "bounds" | "attach">): boolean {
  const [longest, middle] = sizes(prop);
  return prop.attach.grip !== undefined || (longest! <= 1.1 && middle! <= 0.62);
}

/** Whether something is small enough to kick, when it's on the ground. */
export function isKickable({ loose, bounds }: Pick<SceneProp, "loose" | "bounds">): boolean {
  return loose && bounds.max[1] <= 0.7;
}

/** Whether a kite is in the air, or on its way up. */
function isFlying({ kite = [] }: Pick<SceneProp, "kite">, t: number): boolean {
  return kite.findLast(({ start }) => start <= t)?.to === 1;
}

/** Cars, vans and motorbikes make engine sounds, but bicycles don't. */
function hasEngine({ parts }: Pick<SceneProp, "parts">): boolean {
  return parts.some(({ wheel, size }) => wheel && Math.min(...size) > 0.12);
}

/** Keeps timelines small. */
const round = (value: number) => Math.round(value * 1e3) / 1e3;

/** The street's lamps and traffic lights, which people walk around. */
function postShapes(world: World): Footprint[] {
  if (world.environment !== "outdoor") return [];
  return streetPosts(world.street).map(({ x, z, height }) => ({
    ...{ x, z, yaw: 0 },
    bounds: { min: [-0.1, 0, -0.1], max: [0.1, height, 0.1] },
  }));
}

/** The middle lines of all the roads: the street, and any road pieces. */
function roadsOf(world: World, props: Iterable<SceneProp>, t: number): RoadLine[] {
  const roads: RoadLine[] = [];
  if (world.environment === "outdoor" && world.street !== "none") {
    const { z, crossX, length, front } = STREET;
    roads.push([
      { x: -length, z },
      { x: length, z },
    ]);
    if (world.street === "crossroads") {
      roads.push([
        { x: crossX, z: -length },
        { x: crossX, z: front },
      ]);
    }
  }
  for (const prop of props) {
    const ends = roadEnds(prop.attach);
    const state = ends.length > 0 ? propAt(prop, t) : undefined;
    if (!state || state.held) continue;
    for (const end of ends) roads.push([toWorld(state, end), { x: state.x, z: state.z }]);
  }
  return roads;
}

/** Where a driver's arms go. Handlebars are wider and lower than a steering wheel. */
function wheelGoals(prop: Pick<SceneProp, "turning">, { body }: ActorTrack) {
  const bike = (prop.turning ?? 3) < 2;
  return (["Left", "Right"] as const).map((side) => {
    const s = side === "Left" ? 1 : -1;
    const [x, y, z] = bike ? [0.25, 0.16, 0.66] : [0.17, 0.36, 0.42];
    // Goals are scaled along with the body, but the wheel isn't.
    const at: Vec3 = [(s * x!) / body.scale, y! / body.scale, z! / body.scale];
    const goal: ArmGoal = { reach: { type: "lap", at } };
    return { part: armPart(side), goal };
  });
}

/** Puts someone in a vehicle. `from` is where they hop in from. */
function seatInVehicle(
  scene: Scene,
  actor: ActorTrack,
  prop: SceneProp,
  name: string,
  start: number,
  { x, z, yaw }: Pose,
  from: Pose,
  hop = 0.5,
): void {
  const seat = prop.attach[`seat_${name}`]!;
  // The sitting clips need their feet this far below the seat, but not under the car.
  const y = Math.max(prop.attach.floor?.[1] ?? 0, seat[1] - 0.45);
  const ride = { vehicle: prop.id, seat, y, base: { x, z, yaw }, drives: [], from, hop };
  actor.rides.push({ start, end: FOREVER, ...ride });
  // Tall people sink into the seat, because the cabins are only just high enough for most people.
  // Smaller people get a booster seat, so that they can see out.
  const { scale } = actor.body;
  const booster = prop.attach.floor ? 0.6 * Math.max(0, 1 - scale) : 0;
  const sink = 0.8 * Math.max(0, scale - 1) - booster;
  insert(actor.seats, { start, end: FOREVER, height: seat[1] - y - sink });
  scene.seated.set(actor.id, { prop: prop.id, seat: ridesIn(prop.attach).indexOf(name) });
  scene.contacts.add(`${actor.id} ${prop.id}`);
}

/** Starts someone off in a vehicle. */
export function startRiding(scene: Scene, actor: ActorTrack, prop: SceneProp, seat: string): void {
  const stay = scene.stay(prop, 0)!;
  // Long enough ago that they have already got in.
  seatInVehicle(scene, actor, prop, seat, -10, stay, stay);
  if (seat !== "driver") return;
  for (const { part, goal } of wheelGoals(prop, actor)) {
    actor.parts[part] = [{ start: -1, duration: 0.5, goal }];
  }
}

/** The hinge of a door or lid. */
function hingeOf({ parts }: Pick<SceneProp, "parts">): Hinge | undefined {
  // Vehicle doors open by themselves when someone gets in or out.
  return parts.find(({ hinge }) => hinge && hinge.seat === undefined)?.hinge;
}

/** Whether people walk through it when it's open. Lids turn the other way. */
function isDoor(prop: Pick<SceneProp, "parts">): boolean {
  return hingeOf(prop)?.axis === "y";
}

/** What an action picks up, passes on or moves. */
function handles(action: Action): string | undefined {
  switch (action.do) {
    case "throw":
    case "give":
    case "kick":
      return action.item;
    case "pick_up":
    case "push":
      return action.target;
    default:
      return undefined;
  }
}

const midpoint = (a: Position, b: Position): Position => ({
  x: (a.x + b.x) / 2,
  z: (a.z + b.z) / 2,
});

/** The edges of the set, which things bounce off. Outdoors has none. */
function wallsOf(world: World): Solid[] {
  const wall = (x: number, z: number, width: number, depth: number, from = 0): Solid => ({
    position: [x, from, z],
    yaw: 0,
    bounds: { min: [-width / 2, 0, -depth / 2], max: [width / 2, from > 0 ? 1 : 7, depth / 2] },
  });
  if (world.environment === "stage") return [wall(0, -3.1, 24, 1)];
  if (world.environment === "outdoor") return [];
  const { halfWidth, back, front, height } = ROOM;
  const [middle, depth] = [(front + back) / 2, front - back];
  return [
    wall(0, back - 0.5, halfWidth * 2 + 2, 1),
    wall(0, front + 0.5, halfWidth * 2 + 2, 1),
    wall(-halfWidth - 0.5, middle, 1, depth),
    wall(halfWidth + 0.5, middle, 1, depth),
    wall(0, middle, halfWidth * 2, depth, height),
  ];
}

/** Whether something needs both hands. */
function isLarge(prop: SceneProp): boolean {
  return !prop.attach.grip && sizes(prop)[1]! > 0.24;
}

/** The farthest that people can lean forward, in degrees, and crouch, in meters. */
const MOST_LEAN = 80;
const MOST_CROUCH = 0.54;
/** How high the hips are above a seat, before scaling. */
const HIPS_ABOVE_SEAT = 0.09;

interface Bend {
  crouch: number;
  lean: number;
}

/**
 * How far someone has to crouch and lean before their hands can reach a point. It's never less than
 * the usual amount. This uses their real skeleton, so their hands get all the way there. If nothing
 * is enough, it's whatever gets closest.
 */
function bendToReach(
  { actor: { body }, position, yaw, height }: Plan,
  hands: Hands,
  at: Vec3,
  width: number,
  usual: Bend,
  sitting: boolean,
): Bend {
  const { x, z } = toLocal({ ...position, yaw }, { x: at[0], z: at[2] });
  /** How far the farthest wrist would be from where it needs to go. */
  const missing = ({ crouch, lean }: Bend): number => {
    const hips: Vec3 = sitting
      ? [0, SEAT_HEIGHT / body.scale + HIPS_ABOVE_SEAT, -SEAT_TO_FEET / body.scale]
      : [0, restPosition("Hips")[1] - crouch, 0];
    const bend = rotX((lean * Math.PI) / 180 / 3);
    const pose = { hips, rotations: { Spine: bend, Spine1: bend, Spine2: bend } };
    const gaps = sidesOf(hands).map((side) => {
      const s = side === "Left" ? 1 : -1;
      const shoulder = poseTransform(pose, `${side}Arm`, body).position;
      const target: Vec3 = [x + (hands === "both" ? (s * width) / 2 : 0), at[1] - height, z];
      const apart = Math.hypot(...target.map((v, i) => v / body.scale - shoulder[i]!));
      return Math.max(0, apart - ARM_REACH);
    });
    return Math.max(...gaps);
  };

  let best = usual;
  // Getting there matters most, and then bending as little as possible.
  const cost = (bend: Bend) =>
    missing(bend) * 100 + (bend.crouch - usual.crouch) * 6 + (bend.lean - usual.lean) * 0.03;
  const low = usual.crouch > 0.2;
  for (let crouch = usual.crouch; crouch <= (low ? MOST_CROUCH : usual.crouch); crouch += 0.02) {
    for (let lean = usual.lean; lean <= MOST_LEAN; lean += 2) {
      if (cost({ crouch, lean }) < cost(best)) best = { crouch, lean };
    }
  }
  return best;
}

/** Where the arms go to hold something in front of the chest. */
function carryGoals({ bounds, grip }: SceneProp, hands: Hands, { body }: ActorTrack) {
  // Goals are scaled along with the body, but the object isn't.
  const width = gripWidth(bounds) / body.scale;
  // A palm is held higher than a fist, so that the forearm stays below what's on it.
  const onPalm = hands !== "both" && grip.type === "palm";
  return sidesOf(hands).map((side) => {
    const s = side === "Left" ? 1 : -1;
    const x = hands === "both" ? (s * width) / 2 : s * 0.17;
    const at: Vec3 = onPalm ? [x, -0.07, 0.32] : [x, -0.16, 0.38];
    const goal: ArmGoal = { reach: { type: "chest", at } };
    return { part: armPart(side), goal };
  });
}

/** Starts someone off sitting down. */
export function startSeated(
  scene: Scene,
  actor: ActorTrack,
  { prop, index, height }: NonNullable<Placed["seat"]>,
): void {
  // Long enough ago that they have already finished sitting down.
  actor.seats.push({ start: -10, end: FOREVER, height });
  scene.seated.set(actor.id, { prop, seat: index });
  scene.contacts.add(`${actor.id} ${prop}`);
}

/** Puts an object in someone's hands from the start of the video. */
export function startHolding(scene: Scene, actor: ActorTrack, prop: SceneProp): void {
  const hands = bestHands(prop, "Right");
  prop.history.push({ start: 0, actor: actor.id, hands });
  scene.holding.set(actor.id, { prop: prop.id, hands });
  scene.contacts.add(`${actor.id} ${prop.id}`);
  for (const { part, goal } of carryGoals(prop, hands, actor)) {
    actor.parts[part] = [{ start: -1, duration: 0.5, goal }];
  }
}

function bestHands(prop: SceneProp, side: Side): Hands {
  return isLarge(prop) ? "both" : side === "Left" ? "left" : "right";
}

/** Clips that `play` can use. Moving and sitting have their own actions. */
function isGesture(clip: string): boolean {
  const info = HUMANOID_CLIPS[clip];
  return (
    info !== undefined &&
    info.strideLength === undefined &&
    !/^((sit|stand)_|fall_back$|lie$|get_up$)/.test(clip)
  );
}

export function gestureNames(): string[] {
  return Object.keys(HUMANOID_CLIPS).filter(isGesture);
}
