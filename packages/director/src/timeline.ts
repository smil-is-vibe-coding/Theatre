import { HUMANOID_CLIPS, type Bounds, type Part } from "@theatre/assets";
import type { Pack, SFX } from "@theatre/schema";
import { lerp, smoothstep, walkedBy } from "./easing";

/*
 * A timeline is a finished plan: plain data that can be sampled at any time, in any order.
 * Times are seconds from the start of the video, and angles are radians. Yaw 0 faces +Z.
 */

export type Vec3 = [number, number, number];

export interface Position {
  x: number;
  z: number;
}

/** Resolved colours, as hex codes. Parts left out keep the model's own colours. */
export interface ActorLook {
  skin?: string;
  hair?: string;
  top?: string;
  bottom?: string;
  shoes?: string;
}

interface Segment {
  start: number;
  /** When it finishes, or is cut off by the end of the shot. */
  end: number;
}

export interface MoveSegment extends Segment {
  from: Position;
  to: Position;
  distance: number;
  speed: number;
}

export interface TurnSegment extends Segment {
  from: number;
  /** The change in yaw, taking the shorter way round. */
  by: number;
  /** How long the whole turn takes, even if the shot cuts it off. */
  duration: number;
}

export interface ClipSegment extends Segment {
  clip: string;
  /** For walking: the move whose distance drives the clip, instead of time. */
  move?: MoveSegment;
}

export interface ActorTrack {
  id: string;
  look: ActorLook;
  start: Position & { yaw: number };
  /** Each list is in time order, and nothing in it overlaps. */
  moves: MoveSegment[];
  turns: TurnSegment[];
  clips: ClipSegment[];
  /** Offsets the idle loop, so that a group doesn't breathe in unison. */
  idleOffset: number;
}

export interface CameraPose {
  position: Vec3;
  target: Vec3;
}

export interface ShotPlan extends Segment {
  id: string;
  /** The camera eases from the first pose to the second during the shot. */
  camera: { from: CameraPose; to: CameraPose };
}

/** Something that stays where it is put. */
export interface PropPlan extends Position {
  id: string;
  yaw: number;
  parts: Part[];
  bounds: Bounds;
  /** Whether walking through it would look wrong. */
  obstacle: boolean;
}

export type Ground = "wood" | "grass" | "dirt" | "sand" | "snow" | "stone" | "road_asphalt";
export type Sky = "day_clear" | "day_cloudy" | "sunset" | "night";

/** The stage is always wood, lit by its own lights. Outdoors has open ground and a sky. */
export type World =
  | { environment: "stage"; ground: "wood" }
  | { environment: "outdoor"; ground: Exclude<Ground, "wood">; sky: Sky };

/** A sound that the script asks for, rather than one made by an animation. */
export interface SfxPlan {
  time: number;
  sound: (typeof SFX)[number];
  volume: number;
  /** Who it comes from. Without this, it comes from the middle. */
  actor?: string;
}

export interface Timeline {
  fps: number;
  duration: number;
  resolution: [number, number];
  seed: number;
  /** The visual style. Left out, it is the plain default look. */
  pack?: Pack;
  world: World;
  audio: { effects: number; ambience: number };
  props: PropPlan[];
  sfx: SfxPlan[];
  /** Places to mark on the stage floor. */
  marks: Position[];
  actors: ActorTrack[];
  shots: ShotPlan[];
}

export interface ActorState extends Position {
  id: string;
  yaw: number;
  /** Clips to blend: each one's local time and its share of the pose. Weights sum to 1. */
  clips: { name: string; time: number; weight: number }[];
}

export interface FrameState {
  shot: string;
  actors: ActorState[];
  camera: CameraPose;
}

const CROSSFADE = 0.2;

/** Everything that can be seen at one moment. Depends only on its arguments. */
export function sampleTimeline(timeline: Timeline, t: number): FrameState {
  const shot = shotAt(timeline, t);
  return {
    shot: shot.id,
    actors: timeline.actors.map((track) => ({
      id: track.id,
      ...positionAt(track, t),
      yaw: yawAt(track, t),
      clips: clipsAt(track, t),
    })),
    camera: cameraAt(shot, t),
  };
}

export function shotAt({ shots }: Timeline, t: number): ShotPlan {
  // Frame times rarely land exactly on a cut, so allow for rounding.
  return shots.find((shot) => t < shot.end - 1e-6) ?? shots[shots.length - 1]!;
}

export function positionAt(track: ActorTrack, t: number): Position {
  const move = latest(track.moves, t);
  if (!move) return { x: track.start.x, z: track.start.z };
  const u = walked(move, t) / move.distance;
  return { x: lerp(move.from.x, move.to.x, u), z: lerp(move.from.z, move.to.z, u) };
}

export function yawAt(track: ActorTrack, t: number): number {
  const turn = latest(track.turns, t);
  if (!turn) return track.start.yaw;
  const elapsed = Math.min(t, turn.end) - turn.start;
  return turn.from + turn.by * smoothstep(0, turn.duration, elapsed);
}

function latest<T extends Segment>(segments: T[], t: number): T | undefined {
  return segments.findLast((segment) => segment.start <= t);
}

function walked(move: MoveSegment, t: number): number {
  return walkedBy(Math.min(t, move.end) - move.start, move.distance, move.speed);
}

/** How far a walk has got, in loops of its clip. Other clips are driven by time alone. */
export function loopsAt(segment: ClipSegment, t: number): number {
  const info = HUMANOID_CLIPS[segment.clip]!;
  // Driving a walk by distance keeps the feet matched to the ground at any speed.
  return segment.move && info.strideLength
    ? walked(segment.move, t) / info.strideLength
    : (t - segment.start) / info.duration;
}

/** How much of the pose a clip controls, as it fades in and out. */
export function weightAt({ start, end }: ClipSegment, t: number): number {
  const fade = Math.min(CROSSFADE, (end - start) / 2);
  return smoothstep(start, start + fade, t) * (1 - smoothstep(end - fade, end, t));
}

function clipsAt(track: ActorTrack, t: number): ActorState["clips"] {
  const idle = HUMANOID_CLIPS.idle!;
  const idleLayer = { name: "idle", time: (t + track.idleOffset) % idle.duration };
  const segment = latest(track.clips, t);
  if (!segment || t >= segment.end) return [{ ...idleLayer, weight: 1 }];

  const info = HUMANOID_CLIPS[segment.clip]!;
  const weight = weightAt(segment, t);
  const loops = loopsAt(segment, t);

  return [
    { ...idleLayer, weight: 1 - weight },
    { name: segment.clip, time: (loops % 1) * info.duration, weight },
  ].filter((layer) => layer.weight > 0);
}

function cameraAt({ start, end, camera: { from, to } }: ShotPlan, t: number): CameraPose {
  const u = smoothstep(0.24, 0.84, (t - start) / (end - start));
  const mix = (a: Vec3, b: Vec3): Vec3 => [
    lerp(a[0], b[0], u),
    lerp(a[1], b[1], u),
    lerp(a[2], b[2], u),
  ];
  return { position: mix(from.position, to.position), target: mix(from.target, to.target) };
}
