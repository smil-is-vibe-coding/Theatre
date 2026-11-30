import { HUMANOID_CLIPS } from "@theatre/assets";
import type { ArmGoal, PartGoals, PartName, Side, Target } from "@theatre/rig";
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
import { walkDuration } from "./easing";
import {
  covers,
  stoppingDistance,
  toLocal,
  toWorld,
  type Footprint,
  type Position,
} from "./footprint";
import { PERSON_BOUNDS, SEAT_TO_FEET, surface, type Placed } from "./layout";
import { findPath, heading, pathLength, pointAlong, turnBetween } from "./nav";
import { Scene, type SceneProp } from "./scene";
import { estimateDuration, speechKey, type SpeechLibrary } from "./speech";
import {
  positionAt,
  STEP,
  yawAt,
  type ActorTrack,
  type ClipSegment,
  type Hands,
  type MoveSegment,
  type PartKey,
  type SpeechLine,
} from "./timeline";

/* Works out when each action in a shot happens, and what it does. */

/** The actions that can be played so far. */
export const SUPPORTED = [
  "walk_to",
  "run_to",
  "follow",
  "face",
  "look_at",
  "play",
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
  "drink",
  "eat",
  "type",
  "read",
  "wait",
  "sfx",
  "show_text",
] as const;

/** People can look at or face the audience, as well as things in the scene. */
export const AUDIENCE = "audience";

type Path = Issue["path"];
type Of<K extends Action["do"]> = Extract<Action, { do: K }>;

/** Something that only one action can control at a time. */
type Channel = "legs" | "turn" | "upper" | "voice" | PartName;

const SPEED_LIMITS = { min: 0.3, max: 6 };
/** Above this speed, people run. */
const RUN_FROM = 2.2;
const TURN_SPEED = (300 * Math.PI) / 180;
const MIN_TURN = 0.2;
/** Smaller turns happen while setting off, instead of beforehand. */
const TURN_FIRST = 0.8;
/** How far from a character to stop by default. */
const PERSONAL_SPACE = 0.8;
/** How long to wait after a line before the next action. */
const BREATH = 0.25;
/** For things that last until something else changes them. */
const FOREVER = 1e9;
const EPSILON = 1e-3;

/** How close two people should be for each kind of contact, and the farthest that works. */
const CONTACT = {
  hold_hands: { ideal: 0.65, max: 0.85, beside: 1.05 },
  hug: { ideal: 0.42, max: 0.52, beside: 0.95 },
  handshake: { ideal: 0.75, max: 0.88, beside: 1 },
  high_five: { ideal: 0.7, max: 0.8, beside: 0.95 },
  give: { ideal: 0.75, max: 0.88, beside: 1 },
};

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
  readonly partners = new Map<string, { start: number; uses: Set<Channel> }>();
  position: Position;
  yaw: number;
  /** They got up from a seat earlier in this plan. The scene only changes once it's committed. */
  stoodUp = false;
  private readonly steps: ((cutoff: number) => void)[] = [];

  constructor(
    readonly actor: ActorTrack,
    readonly start: number,
    readonly path: Path,
  ) {
    this.end = start;
    this.position = positionAt(actor, start);
    this.yaw = yawAt(actor, start);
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
          items.filter(({ action }) => action.do === "say").map(({ index }) => index),
        ),
      );
      const next = waiting
        .filter(({ items }) => items[0]!.action.do !== "say" || items[0]!.index === nextLine)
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
    const queue = this.queueFor(actor);
    queue.items.push({ action, index });
  }

  private queueFor(actor: ActorTrack | undefined): Queue {
    // Ids can't contain spaces, so this can't be the name of a character.
    const key = actor?.id ?? "the narrator";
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
    const turn = action.do === "say" ? this.voiceFree() : 0;
    const start = Math.max(earliest, turn);
    if (action.do === "say") queue.spoke = true;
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
      if (action.do !== "say") return; // only `say` can leave out the actor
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
          { index, start: partner.start - this.start, end, uses: partner.uses },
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
      case "reach":
        return this.planReach(plan, action);
      case "walk_to":
      case "run_to":
        return this.planTravel(plan, action);
      case "follow":
        return this.planFollow(plan, action, openEnd);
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
      case "drink":
      case "eat":
        return this.planConsume(plan, action);
      case "type":
        return this.planType(plan, action);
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
    if (actor) insert(actor.lines, line);
    return end;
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
      const hand = part === "left_arm" ? "left" : part === "right_arm" ? "right" : undefined;
      if (hand && !this.handIsFree(plan, hand, [...plan.path, part])) return undefined;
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
      this.travel(plan, door, speed);
    } else if (prop && stop === undefined && prop.obstacle) {
      const distance = stoppingDistance(this.footprint(prop, place), position);
      this.travel(plan, toward(place, position, distance), speed);
    } else {
      this.travel(plan, place, speed, {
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

  /** Walks or runs to a point, going around anything in the way. */
  private travel(
    plan: Plan,
    to: Position,
    speed: number,
    { stop = 0, ignore, then = [] }: { stop?: number; ignore?: string; then?: Position[] } = {},
  ): void {
    const { actor } = plan;
    if (gap(plan.position, to) - stop < 0.04 && then.length === 0) return;
    this.standUp(plan);
    const from = plan.position;
    const clear = findPath(from, to, this.obstacles(plan, ignore));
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
      if (prop.obstacle && stay && prop.id !== ignore)
        shapes.push({ ...stay, bounds: prop.bounds });
    }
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

  /** Stands up first, for anything that can't be done while sitting. */
  /** Whether they're still sitting at this point in their plan. */
  private isSitting({ actor, stoodUp }: Plan): boolean {
    return !stoodUp && this.scene.seated.has(actor.id);
  }

  private standUp(plan: Plan): void {
    const { actor } = plan;
    if (!this.isSitting(plan)) return;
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
    const { ideal, max, beside } = CONTACT[kind];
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
      if (distance > max || (kind === "hug" && distance < 0.36)) {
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
            set(person, "torso", { lean: 8 });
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
    const reachable = 0.72;
    if (gap(plan.position, place) > reachable) {
      const spot =
        this.sideSpot(plan, place, ignore) ?? this.edgeOf(plan, place, plan.position, ignore);
      if (!spot) {
        this.error(plan.path, `${plan.actor.id} can't get close enough to reach ${name}.`);
        return false;
      }
      this.travel(plan, spot, SPEEDS.walk, { ignore });
    }
    if (y > 1.75) {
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
    for (let stop = 0.46; stop < 1.2; stop += 0.05) {
      const spot = toward(place, from, stop);
      if (!shapes.some((shape) => covers(shape, spot, 0.16))) return spot;
    }
    return undefined;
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
    const low = clamp((0.95 - at[1]) / 0.85, 0, 1);
    const far = clamp(gap(plan.position, { x: at[0], z: at[2] }) - 0.4, 0, 0.5);
    if (!this.isSitting(plan)) {
      this.setPart(plan, actor, "body", { crouch: 0.36 * low }, start, duration);
      plan.use("body", "legs");
    }
    this.setPart(
      plan,
      actor,
      "torso",
      { lean: Math.min(75, 58 * low + 70 * far) },
      start,
      duration,
    );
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
    for (const { part, goal } of carryGoals(prop, hands)) {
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
    const stay = this.scene.stay(prop, start);
    if (!stay) return this.error(targetPath, `Someone else is holding "${target}".`);

    const hands = hand ?? bestHands(prop, this.sideToward(plan, stay));
    const { max, min } = prop.bounds;
    const y = stay.y + Math.max(0.05, (max[1] + min[1]) / 2);
    if (!this.goTo(plan, stay, y, `"${target}"`, target)) return undefined;
    const grabbed = this.reachDown(plan, hands, [stay.x, y, stay.z], gripWidth(prop.bounds));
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
    const height = prop.bounds.max[1] - prop.bounds.min[1];
    let spot = toWorld({ ...plan.position, yaw: plan.yaw }, { x: 0, z: 0.5 });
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

    const grip: [number, number, number] = [spot.x, y + Math.max(0.05, height / 2), spot.z];
    const released = this.reachDown(plan, hands, grip, gripWidth(prop.bounds));
    const { yaw } = plan;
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
    this.carry(plan, partner, hands, prop, passed + 0.1);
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
    return entry;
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
  left_leg: "left leg",
  right_leg: "right leg",
};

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

/** Whether something needs both hands. */
function isLarge(prop: SceneProp): boolean {
  return !prop.attach.grip && sizes(prop)[1]! > 0.24;
}

/** Where the arms go to hold something in front of the chest. */
function carryGoals({ bounds }: SceneProp, hands: Hands) {
  const width = gripWidth(bounds);
  return sidesOf(hands).map((side) => {
    const s = side === "Left" ? 1 : -1;
    const x = hands === "both" ? (s * width) / 2 : s * 0.17;
    const goal: ArmGoal = { reach: { type: "chest", at: [x, -0.16, 0.33] } };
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
  for (const { part, goal } of carryGoals(prop, hands)) {
    actor.parts[part] = [{ start: -1, duration: 0.5, goal }];
  }
}

function bestHands(prop: SceneProp, side: Side): Hands {
  return isLarge(prop) ? "both" : side === "Left" ? "left" : "right";
}

/** How far apart to put two hands that are holding something. */
function gripWidth({ min, max }: SceneProp["bounds"]): number {
  return clamp(max[0] - min[0], 0.12, 0.4);
}

/** Clips that `play` can use. Moving and sitting have their own actions. */
function isGesture(clip: string): boolean {
  const info = HUMANOID_CLIPS[clip];
  return info !== undefined && info.strideLength === undefined && !/^(sit|stand)_/.test(clip);
}

export function gestureNames(): string[] {
  return Object.keys(HUMANOID_CLIPS).filter(isGesture);
}
