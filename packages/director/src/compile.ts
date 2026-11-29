import { HUMANOID_CLIPS } from "@theatre/assets";
import {
  COLORS,
  didYouMean,
  parseScript,
  SPEEDS,
  type Action,
  type Entity,
  type Issue,
  type Look,
  type Placement,
  type Script,
  type Shot,
} from "@theatre/schema";
import { planCamera } from "./camera";
import { walkDuration } from "./easing";
import {
  positionAt,
  yawAt,
  type ActorLook,
  type ActorTrack,
  type ClipSegment,
  type MoveSegment,
  type Position,
  type ShotPlan,
  type Timeline,
} from "./timeline";

export interface Compiled {
  /** Present when there are no errors. Warnings don't prevent it. */
  timeline?: Timeline;
  issues: Issue[];
}

const SKIN_TONES = ["#f6d3b8", "#e8b48c", "#d99a6c", "#b47647", "#8a5532", "#5c3822"];

/** The walk clip looks wrong outside this range, in meters per second. */
const WALK_SPEED = { min: 0.3, max: 2 };
const TURN_SPEED = (300 * Math.PI) / 180;
const MIN_TURN = 0.2;
/** How far from a character to stop by default. */
const PERSONAL_SPACE = 0.8;
/** The part of the stage that is in front of the curtain and can be lit and filmed. */
const STAGE = { minX: -5, maxX: 5, minZ: -2, maxZ: 3 };
const EPSILON = 1e-3;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const secs = (t: number) => `${Number(t.toFixed(2))}s`;

/** Checks a script and turns it into a timeline. Accepts any parsed JSON. */
export function compileScript(input: unknown): Compiled {
  const { script, issues } = parseScript(input);
  return script ? new Compiler(script).run() : { issues };
}

/** Like `compileScript`, but for JSON text. Also returns the parsed value, if it is JSON. */
export function compileText(text: string): Compiled & { input?: unknown } {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch (error) {
    const message = `This isn't valid JSON: ${(error as Error).message}`;
    return { issues: [{ severity: "error", path: [], message }] };
  }
  return { input, ...compileScript(input) };
}

type Path = Issue["path"];
type Channel = "legs" | "turn" | "body";

/** An action that has been given a place in its actor's schedule. */
interface Booking {
  index: number;
  start: number;
  end: number;
  parallel: boolean;
  /** What it controls. Only one action can control each at a time. */
  uses: Channel[];
}

interface Queue {
  actor: ActorTrack;
  items: { action: Action; index: number }[];
  bookings: Booking[];
  /** When the latest action in sequence starts and ends, in seconds from the shot's start. */
  last: { index: number; start: number; end: number; loops: boolean };
}

class Compiler {
  private readonly issues: Issue[] = [];
  private readonly spots = new Map<string, Position>();
  private readonly actors = new Map<string, ActorTrack>();
  private readonly entityIds: Set<string>;
  private readonly spotIds: Set<string>;

  constructor(private readonly script: Script) {
    this.entityIds = new Set(script.entities.map((e) => e.id));
    this.spotIds = new Set(script.spots.map((s) => s.id));
  }

  run(): Compiled {
    const { meta, world, spots, entities, shots } = this.script;
    this.checkUniqueIds();
    if (meta.pack) this.unsupported(["meta", "pack"], "Skin packs aren't");
    for (const [key, value] of Object.entries(world)) {
      if (key === "environment" && value === "stage") continue;
      if (value === undefined) continue;
      const fix = key === "environment" ? 'Use "stage"' : "Remove this line";
      this.error(["world", key], `World settings aren't supported yet. ${fix} for now.`);
    }

    spots.forEach((spot, i) => {
      const position = this.place(spot.relation, ["spots", i, "relation"], false);
      if (position) this.spots.set(spot.id, position);
    });
    entities.forEach((entity, i) => this.addActor(entity, ["entities", i]));
    // Facing needs everyone to be in place first.
    entities.forEach((entity, i) => this.setFacing(entity, ["entities", i, "facing"]));

    let start = 0;
    const plans: ShotPlan[] = [];
    shots.forEach((shot, i) => {
      const end = start + shot.duration;
      this.compileShot(shot, start, ["shots", i]);
      const cast = [...this.actors.values()];
      const camera = planCamera(shot.camera, { start, end }, cast, meta.resolution);
      plans.push({ id: shot.id, start, end, camera });
      start = end;
    });

    if (this.issues.some((issue) => issue.severity === "error")) return { issues: this.issues };

    const timeline: Timeline = {
      fps: meta.fps,
      duration: start,
      resolution: meta.resolution,
      marks: [...this.spots.values()],
      actors: [...this.actors.values()],
      shots: plans,
    };
    this.checkStaging(timeline);
    return { timeline, issues: this.issues };
  }

  // --- Reporting --------------------------------------------------------------------------

  private error(path: Path, message: string): void {
    this.issues.push({ severity: "error", path, message });
  }

  private warn(path: Path, message: string): void {
    this.issues.push({ severity: "warning", path, message });
  }

  private unsupported(path: Path, subject: string): void {
    this.error(path, `${subject} supported yet. Remove this line for now.`);
  }

  private checkUniqueIds(): void {
    const check = (list: { id: string }[], key: string, seen = new Set<string>()) => {
      list.forEach(({ id }, i) => {
        if (seen.has(id)) this.error([key, i, "id"], `The id "${id}" is already in use`);
        seen.add(id);
      });
      return seen;
    };
    // Actions can target both spots and entities, so those share one set of names.
    check(this.script.entities, "entities", check(this.script.spots, "spots"));
    check(this.script.shots, "shots");
  }

  /** Reports an id that doesn't exist, suggesting a similar one. */
  private checkId(id: string, kind: "actor" | "spot" | "target", path: Path): boolean {
    const known = [
      ...(kind === "spot" ? [] : this.entityIds),
      ...(kind === "actor" ? [] : this.spotIds),
    ];
    if (known.includes(id)) return true;
    const noun = { actor: "character", spot: "spot", target: "character or spot" }[kind];
    const hint = didYouMean(id, known) || (known.length ? ` Known: ${known.join(", ")}` : "");
    this.error(path, `There is no ${noun} called "${id}".${hint}`);
    return false;
  }

  // --- Setting the scene ------------------------------------------------------------------

  private place(place: Placement, path: Path, allowSpot: boolean): Position | undefined {
    if (place.type === "center") return { x: 0, z: 0 };
    if (place.type === "at" && place.x !== undefined && place.z !== undefined) {
      return { x: place.x, z: place.z };
    }
    if (place.type === "at_spot" && allowSpot) {
      this.checkId(place.spot, "spot", [...path, "spot"]);
      return this.spots.get(place.spot);
    }
    const name = place.type === "at" ? 'Placing "at" a target' : `"${place.type}" here`;
    const options = allowSpot ? "center, at (x and z) or at_spot" : "center or at (x and z)";
    this.error([...path, "type"], `${name} isn't supported yet. Use ${options} for now.`);
    return undefined;
  }

  private addActor(entity: Entity, path: Path): void {
    if (entity.archetype !== "character") {
      this.error(
        [...path, "archetype"],
        `"${entity.archetype}" isn't supported yet. Use "character" for now.`,
      );
      return;
    }
    if (entity.body) this.unsupported([...path, "body"], "Body types aren't");
    if (entity.variant) this.unsupported([...path, "variant"], "Variants aren't");
    if (entity.outfit && entity.outfit !== "casual") {
      this.error([...path, "outfit"], 'Only the "casual" outfit is supported for now.');
    }
    if (entity.look?.hair && entity.look.hair !== "short") {
      this.error([...path, "look", "hair"], 'Only "short" hair is supported for now.');
    }

    const position = this.place(entity.place, [...path, "place"], true);
    // A stand-in position lets us go on to check the rest of the script.
    this.actors.set(entity.id, {
      id: entity.id,
      look: resolveLook(entity.look),
      start: { x: 0, z: 0, ...position, yaw: 0 },
      moves: [],
      turns: [],
      clips: [],
      idleOffset: this.actors.size * 0.7,
    });
  }

  private setFacing({ id, facing }: Entity, path: Path): void {
    const actor = this.actors.get(id);
    if (!actor || facing === undefined) return;
    if (typeof facing === "number") {
      actor.start.yaw = radians(facing);
    } else if (facing === id) {
      this.error(path, `"${id}" can't face themselves`);
    } else if (this.checkId(facing, "target", path)) {
      const target = this.locate(facing, 0);
      if (target) actor.start.yaw = heading(actor.start, target) ?? 0;
    }
  }

  /** Where a spot or character is at a moment, if it is something we can place. */
  private locate(id: string, t: number): Position | undefined {
    const actor = this.actors.get(id);
    return actor ? positionAt(actor, t) : this.spots.get(id);
  }

  // --- Shots ------------------------------------------------------------------------------

  private compileShot(shot: Shot, shotStart: number, path: Path): void {
    this.checkCamera(shot, path);

    const queues = new Map<string, Queue>();
    shot.actions.forEach((action, index) => {
      const actionPath = [...path, "actions", index];
      if (action.actor !== undefined) {
        if (!this.checkId(action.actor, "actor", [...actionPath, "actor"])) return;
      }
      if (!isSupported(action)) {
        this.error(
          [...actionPath, "do"],
          `"${action.do}" isn't supported yet. Use ${SUPPORTED.join(", ")} for now.`,
        );
        return;
      }
      const actor = this.actors.get(action.actor);
      if (!actor) return; // not a character, which has already been reported
      const queue = queues.get(actor.id) ?? {
        actor,
        items: [],
        bookings: [],
        last: { index: -1, start: 0, end: 0, loops: false },
      };
      queue.items.push({ action, index });
      queues.set(actor.id, queue);
    });

    // Work in time order across the whole cast. By the time one character heads for another,
    // we already know where that other character is.
    for (;;) {
      const next = [...queues.values()]
        .filter((queue) => queue.items.length > 0)
        .map((queue) => ({ queue, start: nextStart(queue) }))
        .sort((a, b) => a.start - b.start)[0];
      if (!next) break;
      const { action, index } = next.queue.items.shift()!;
      this.schedule(next.queue, action, index, next.start, shot, shotStart, [
        ...path,
        "actions",
        index,
      ]);
    }
  }

  private checkCamera({ camera, transition }: Shot, path: Path): void {
    for (const key of ["subject", "other", "a", "b"] as const) {
      const id = (camera as Partial<Record<typeof key, string>>)[key];
      if (id !== undefined) this.checkId(id, "actor", [...path, "camera", key]);
    }
    if (camera.type === "static_at" && typeof camera.look_at === "string") {
      this.checkId(camera.look_at, "target", [...path, "camera", "look_at"]);
    }
    if (camera.type !== "wide") {
      this.warn(
        [...path, "camera", "type"],
        `The "${camera.type}" camera isn't ready yet, so this shot uses "wide".`,
      );
    }
    if (camera.move !== "none" && camera.move !== "slow_push_in") {
      this.warn(
        [...path, "camera", "move"],
        `The "${camera.move}" move isn't ready yet, so the camera stays still.`,
      );
    }
    if (transition !== "cut") {
      this.warn(
        [...path, "transition"],
        `The "${transition}" transition isn't ready yet, so this shot starts with a cut.`,
      );
    }
  }

  private schedule(
    queue: Queue,
    action: Action,
    index: number,
    start: number,
    shot: Shot,
    shotStart: number,
    path: Path,
  ): void {
    const { actor, last } = queue;
    const parallel = action.parallel ?? false;
    const timePath = action.t === undefined ? path : [...path, "t"];

    if (!parallel && start < last.start - EPSILON) {
      this.error(timePath, `List ${actor.id}'s actions in the order they happen.`);
      return;
    }
    if (!parallel && start < last.end - EPSILON) {
      this.error(
        timePath,
        `This starts at ${secs(start)}, but ${actor.id} is busy with action ${last.index + 1} ` +
          `until ${secs(last.end)}. Remove "t" to start right after it, or use a later time.`,
      );
      return;
    }
    if (start >= shot.duration - EPSILON) {
      this.error(
        timePath,
        action.t === undefined && last.loops
          ? `This never starts, because action ${last.index + 1} loops until the shot ends. ` +
              `Give this action a "t" to say when the loop should stop.`
          : `This would start at ${secs(start)}, but the shot ends at ${secs(shot.duration)}. ` +
              `Make the shot longer or start this sooner.`,
      );
      return;
    }

    const loops = action.do === "play" && action.loop === true;
    // A loop runs until the actor's next action that has a set time.
    const following = queue.items.find((item) => !item.action.parallel)?.action;
    const loopEnd = Math.min(shot.duration, Math.max(start, following?.t ?? shot.duration));
    const planned = this.plan(actor, action, shotStart + start, shotStart + loopEnd, path);
    if (!planned) return;

    const booking: Booking = {
      index,
      start,
      end: planned.end - shotStart,
      parallel,
      uses: planned.uses,
    };
    for (const other of queue.bookings) {
      const overlaps = booking.start < other.end - EPSILON && other.start < booking.end - EPSILON;
      if (!overlaps || !booking.uses.some((use) => other.uses.includes(use))) continue;
      this.error(
        path,
        `This can't run at the same time as action ${other.index + 1}, ` +
          `because both control how ${actor.id} moves.`,
      );
      return;
    }
    if (booking.end > shot.duration + EPSILON) {
      this.warn(
        path,
        `This needs until ${secs(booking.end)}, but the shot ends at ${secs(shot.duration)}, ` +
          `so it gets cut off.`,
      );
    }

    planned.commit(shotStart + shot.duration);
    queue.bookings.push(booking);
    if (!parallel) queue.last = { index, start, end: booking.end, loops };
  }

  /** Works out what an action does. Nothing changes until `commit` is called. */
  private plan(
    actor: ActorTrack,
    action: Action,
    start: number,
    loopEnd: number,
    path: Path,
  ): { end: number; uses: Channel[]; commit(cutoff: number): void } | undefined {
    switch (action.do) {
      case "wait":
        return { end: start + action.duration, uses: [], commit() {} };

      case "emote":
        this.warn([...path, "face"], "Faces don't change yet, so this has no effect.");
        return { end: start, uses: [], commit() {} };

      case "play": {
        // Plain objects inherit names like "constructor", so check that this one is ours.
        const info = Object.hasOwn(HUMANOID_CLIPS, action.clip)
          ? HUMANOID_CLIPS[action.clip]
          : undefined;
        if (!info || info.strideLength !== undefined) {
          const names = Object.keys(HUMANOID_CLIPS).filter(
            (name) => HUMANOID_CLIPS[name]!.strideLength === undefined,
          );
          this.error(
            [...path, "clip"],
            info
              ? `"${action.clip}" only works while moving. Use "walk_to" instead.`
              : `Unknown clip "${action.clip}".` +
                  (didYouMean(action.clip, names) || ` Use one of: ${names.join(", ")}`),
          );
          return undefined;
        }
        const end = action.loop ? loopEnd : start + info.duration * (action.times ?? 1);
        return {
          end,
          uses: ["legs", "body"],
          commit: (cutoff) =>
            insert(actor.clips, { clip: action.clip, start, end: Math.min(end, cutoff) }),
        };
      }

      case "face": {
        const yaw =
          action.angle !== undefined
            ? radians(action.angle)
            : this.headingTo(actor, action.target!, start, [...path, "target"]);
        if (yaw === undefined) return undefined;
        const turn = planTurn(actor, yaw, start);
        return { end: turn.end, uses: ["turn"], commit: turn.commit };
      }

      case "walk_to": {
        const speed =
          typeof action.speed === "number" ? action.speed : SPEEDS[action.speed ?? "walk"];
        if (speed < WALK_SPEED.min || speed > WALK_SPEED.max) {
          this.error(
            [...path, "speed"],
            `Walking works from ${WALK_SPEED.min} to ${WALK_SPEED.max} m/s, and this is ` +
              `${speed} m/s. Use slow, walk, brisk, or a number in that range.`,
          );
          return undefined;
        }
        const yaw = this.headingTo(actor, action.target, start, [...path, "target"]);
        if (yaw === undefined) return undefined;

        const from = positionAt(actor, start);
        const target = this.locate(action.target, start)!;
        const gap = Math.hypot(target.x - from.x, target.z - from.z);
        const stop = action.stop_distance ?? (this.actors.has(action.target) ? PERSONAL_SPACE : 0);
        const distance = gap - stop;
        const turn = planTurn(actor, yaw, start);
        if (distance < 0.01) return { end: turn.end, uses: ["turn"], commit: turn.commit };

        const end = turn.end + walkDuration(distance, speed);
        const to = {
          x: from.x + ((target.x - from.x) * distance) / gap,
          z: from.z + ((target.z - from.z) * distance) / gap,
        };
        return {
          end,
          uses: ["legs", "turn", "body"],
          commit: (cutoff) => {
            turn.commit(cutoff);
            if (turn.end >= cutoff) return;
            const move: MoveSegment = {
              start: turn.end,
              end: Math.min(end, cutoff),
              from,
              to,
              distance,
              speed,
            };
            const clip: ClipSegment = { clip: "walk", start: move.start, end: move.end, move };
            insert(actor.moves, move);
            insert(actor.clips, clip);
          },
        };
      }

      default:
        return undefined; // isSupported() has already filtered these out
    }
  }

  /** The yaw that faces a target. Keeps the current yaw when standing right on top of it. */
  private headingTo(actor: ActorTrack, target: string, t: number, path: Path): number | undefined {
    if (target === actor.id) {
      this.error(path, `"${actor.id}" can't be their own target`);
      return undefined;
    }
    if (!this.checkId(target, "target", path)) return undefined;
    const position = this.locate(target, t);
    if (!position) return undefined; // its own error has already been reported
    return heading(positionAt(actor, t), position) ?? yawAt(actor, t);
  }

  // --- Staging ----------------------------------------------------------------------------

  /** Warns about things that would play but look wrong. Each is reported once. */
  private checkStaging({ actors, duration }: Timeline): void {
    const reported = new Set<string>();
    const once = (key: string, id: string, message: string) => {
      if (reported.has(key)) return;
      reported.add(key);
      this.warn(["entities", this.script.entities.findIndex((e) => e.id === id)], message);
    };

    for (let t = 0; t <= duration; t += 0.1) {
      const positions = actors.map((actor) => positionAt(actor, t));
      actors.forEach(({ id }, i) => {
        const a = positions[i]!;
        if (a.x < STAGE.minX || a.x > STAGE.maxX || a.z < STAGE.minZ || a.z > STAGE.maxZ) {
          once(
            id,
            id,
            `${id} is off the stage at ${secs(t)}. Keep x between ${STAGE.minX} and ` +
              `${STAGE.maxX}, and z between ${STAGE.minZ} and ${STAGE.maxZ}.`,
          );
        }
        for (let j = i + 1; j < actors.length; j++) {
          const b = positions[j]!;
          if (Math.hypot(a.x - b.x, a.z - b.z) > 0.35) continue;
          const other = actors[j]!.id;
          once(`${id} ${other}`, other, `${other} bumps into ${id} at ${secs(t)}.`);
        }
      });
    }
  }
}

/** The actions that can be played so far. */
export const SUPPORTED = ["walk_to", "face", "play", "wait", "emote"] as const;
type SupportedAction = Extract<Action, { do: (typeof SUPPORTED)[number] }>;

function isSupported(action: Action): action is SupportedAction {
  return (SUPPORTED as readonly string[]).includes(action.do);
}

/** When a character's next action begins, in seconds from the shot's start. */
function nextStart({ items, last }: Queue): number {
  const { t, parallel } = items[0]!.action;
  return t ?? (parallel ? last.start : last.end);
}

/** Keeps segments in time order. Parallel actions can be scheduled out of order. */
function insert<T extends { start: number }>(segments: T[], segment: T): void {
  segments.push(segment);
  segments.sort((a, b) => a.start - b.start);
}

function heading(from: Position, to: Position): number | undefined {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return Math.hypot(dx, dz) < 0.01 ? undefined : Math.atan2(dx, dz);
}

function planTurn(actor: ActorTrack, yaw: number, start: number) {
  const from = yawAt(actor, start);
  const by = Math.atan2(Math.sin(yaw - from), Math.cos(yaw - from)); // the shorter way round
  const needed = Math.abs(by) > radians(1);
  const duration = needed ? Math.max(MIN_TURN, Math.abs(by) / TURN_SPEED) : 0;
  const end = start + duration;
  return {
    end,
    commit(cutoff: number) {
      if (needed) insert(actor.turns, { start, end: Math.min(end, cutoff), from, by, duration });
    },
  };
}

function resolveLook(look: Look = {}): ActorLook {
  const hex = (color?: string) =>
    color && Object.hasOwn(COLORS, color) ? COLORS[color as keyof typeof COLORS] : color;
  return {
    skin: look.skin_tone === undefined ? undefined : SKIN_TONES[look.skin_tone - 1],
    hair: hex(look.hair_color),
    top: hex(look.top_color),
    bottom: hex(look.bottom_color),
    shoes: hex(look.shoe_color),
  };
}
