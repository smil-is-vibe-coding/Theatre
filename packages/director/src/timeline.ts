import {
  HUMANOID_CLIPS,
  type Bounds,
  type Life,
  type Part,
  type Travel,
  type Vec3,
} from "@theatre/assets";
import { MOTION_STEP, yawOf, type Rotation } from "./physics";
import type { HAIRSTYLES, OUTFITS, Pack, SFX, Subtitles, VoiceName } from "@theatre/schema";
import {
  PART_NAMES,
  type Blend,
  type Body,
  type BodyType,
  type FaceName,
  type FaceState,
  type Holds,
  type PartBlends,
  type PartGoals,
  type PartName,
  type Reading,
} from "@theatre/rig";
import { heightAlong, type Heights } from "./climb";
import type { PropGrip } from "./grip";
import { holdsAt, readingAt, SETTLE } from "./holding";
import { kiteAt, type KiteChange, type KiteState } from "./kite";
import { laughFaceAt, type LaughVoice } from "./laughter";
import { vehicleAt, type DriveSegment, type Pose, type VehiclePose } from "./drive";
import { lerp, smoothstep, walkedBy } from "./easing";
import { toWorld, type Position } from "./footprint";
import { headingAlong, pathLength, pointAlong, turnBetween } from "./nav";
import { hashText } from "./random";
import { mouthAt, type Word } from "./speech";
import type { Biome, BlockChange } from "./voxels";

export type { Position } from "./footprint";

/*
 * A timeline is a finished plan: plain data that can be sampled at any time, in any order.
 * Times are seconds from the start of the video, and angles are radians. Yaw 0 faces +Z.
 */

/** Resolved colours, as hex codes. Parts left out keep the model's own colours. */
export interface ActorLook {
  skin?: string;
  hair?: string;
  top?: string;
  bottom?: string;
  shoes?: string;
}

/** Which shapes someone is made of. */
export interface ActorShape {
  type: BodyType;
  hairstyle: (typeof HAIRSTYLES)[number];
  outfit: (typeof OUTFITS)[number];
  beard: boolean;
  glasses: boolean;
}

interface Segment {
  start: number;
  /** When it finishes, or is cut off by the end of the shot. */
  end: number;
}

export interface MoveSegment extends Segment {
  /** For climbing. Without this, they stay on the ground. */
  heights?: Heights;
  /** Uses stairs, rather than blocks. */
  stairs?: boolean;
  path: Position[];
  /** The direction faced just before setting off. */
  fromYaw: number;
  distance: number;
  /** Meters per second, for a steady walk or run. */
  speed: number;
  /** For following someone: the distance covered by the end of each step of time. */
  steps?: number[];
}

/** How long each of a move's `steps` lasts, in seconds. */
export const STEP = 0.05;

export interface TurnSegment extends Segment {
  from: number;
  /** The change in yaw, taking the shorter way round. */
  by: number;
  /** How long the whole turn takes, even if the shot cuts it off. */
  duration: number;
}

export interface ClipSegment extends Segment {
  clip: string;
  /** For walking and running: the move whose distance drives the clip, instead of time. */
  move?: MoveSegment;
}

/** A change to one part of the body. It stays that way until the next change. */
export interface PartKey<T> {
  start: number;
  duration: number;
  /** Null goes back to following the animation. */
  goal: T | null;
}
export type PartTracks = { [P in PartName]?: PartKey<PartGoals[P]>[] };

export interface SeatSegment extends Segment {
  /** How high the seat is, in meters. */
  height: number;
}

/** A time when someone is in or on a vehicle, including getting in and out. */
export interface RideSegment extends Segment {
  vehicle: string;
  /** Where their hips are, relative to the vehicle. */
  seat: Vec3;
  /** How far their feet are above the ground. */
  y: number;
  /** Where the vehicle was when they got in, and everywhere that it has gone since. */
  base: Pose;
  drives: DriveSegment[];
  /** Where they get in from, and out to. */
  from: Pose;
  to?: Pose;
  /** How high they hop, in meters. It's lower when there's a door. */
  hop?: number;
}

/** How long it takes to get into or out of a vehicle, in seconds. The sitting clips match it. */
export const HOP = 1.3;

/** A line of speech. Without an actor, the narrator says it. */
export interface SpeechLine extends Segment {
  actor?: string;
  /** Identifies the recording. */
  key: string;
  text: string;
  voice: VoiceName;
  style: string;
  /** How loud the recording is over time. Left out until the line is recorded. */
  levels?: number[];
  /** Whether the speaker moves their hands. */
  gesture: boolean;
}

export interface ActorTrack {
  id: string;
  look: ActorLook;
  shape: ActorShape;
  body: Body;
  start: Position & { yaw: number };
  /** Each list is in time order. */
  moves: MoveSegment[];
  turns: TurnSegment[];
  clips: ClipSegment[];
  /** Clips for the upper body only. They are added on top of `clips`. */
  gestures: ClipSegment[];
  seats: SeatSegment[];
  parts: PartTracks;
  faces: { start: number; face: FaceName }[];
  lines: SpeechLine[];
  /** Who they look at by themselves, when the script doesn't say where to look. */
  attention: { start: number; of: string | null }[];
  /** When they're drinking, which tips the cup. */
  sips: Segment[];
  /** When they're on the ground, from the start of the fall until they're back on their feet. */
  falls: Segment[];
  rides: RideSegment[];
  /** How they laugh. People passing by in the background don't need this. */
  laugh?: LaughVoice;
  /** Offsets the idle loop, so that a group doesn't breathe in unison. */
  idleOffset: number;
}

/** `lap` leaves both hands free. */
export type Hands = "left" | "right" | "both" | "lap";

/** Where an object is from a certain time, until its next stay or hold. */
export interface PropStay extends Position {
  start: number;
  y: number;
  yaw: number;
  /** How it's tipped and turned, for something that has been moved by physics. */
  rotation?: Rotation;
}

/** Movement that was worked out by physics. At the end, the object stays where it stopped. */
export interface PropFlight {
  start: number;
  /** A position and a rotation (7 numbers) for every `MOTION_STEP` seconds. */
  motion: number[];
}

/** A time when something with a hinge starts to open or close. */
export interface Swing {
  start: number;
  /** 0 is closed and 1 is open. Doors use -1 to open the other way, away from whoever opens them. */
  to: number;
  /** Which seat's door it is, on a vehicle. */
  seat?: string;
}

/** A short visual effect, such as a puff of smoke. */
export interface EffectPlan {
  start: number;
  type: EffectType;
  at: Vec3;
}
export type EffectType = "smoke" | "sparkle" | "explosion_cartoon";

/** A time when someone is holding an object. */
export interface PropHold {
  start: number;
  actor: string;
  hands: Hands;
}

/** A time when someone reads a book, including raising and lowering it. */
export interface BookReading extends Segment {
  actor: string;
  /** When it has finished opening, and when it starts to close. */
  opened: number;
  closes: number;
  /** When each page starts to turn. */
  turns: number[];
}

export type PropHistory = PropStay | PropFlight | PropHold | DriveSegment;

export interface PropPlan {
  id: string;
  parts: Part[];
  bounds: Bounds;
  /** Whether walking through it would look wrong. */
  obstacle: boolean;
  life: Life;
  /** Whether its front faces whoever is holding it, like a laptop's screen. */
  facesHolder: boolean;
  /** How far above its base it's held, in meters. */
  gripHeight: number;
  /** How hands hold it. */
  grip: PropGrip;
  /** Where it is, or who has it. This is in time order, and starts with a stay at 0. */
  history: PropHistory[];
  /** How tightly it can turn, in meters, if it can be driven. */
  turning?: number;
  travel: Travel;
  /** When its door or lid moves, in time order. It starts closed. */
  swings: Swing[];
  /** When people read it, in time order. Only books have this. */
  readings?: BookReading[];
  /** When a kite goes up and comes down, in time order. */
  kite?: KiteChange[];
  /** Where its string is tied on, above its base. */
  stringHeight?: number;
}

/** Where an object starts out. */
export function firstStay({ history }: PropPlan): PropStay {
  return history[0] as PropStay;
}

export type Ground =
  "wood" | "grass" | "dirt" | "sand" | "snow" | "stone" | "road_asphalt" | "water";
export type Sky = "day_clear" | "day_cloudy" | "sunrise" | "sunset" | "night";
export type Street = "none" | "straight" | "crossroads";
/** How many cars or people pass by in the background. */
export type Amount = "none" | "light" | "busy";
export type Weather = "none" | "rain" | "snow";
export type Backdrop = "none" | "hills" | "mountains" | "forest" | "city" | "sea";
export type Room =
  "cafe" | "classroom" | "office" | "living_room" | "bedroom" | "kitchen" | "library";

/**
 * The stage is always wood, lit by its own lights. Rooms have walls, and a sky outside the
 * windows. Outdoors has open ground, a sky, and something in the distance.
 */
export type World =
  | { environment: "stage"; ground: "wood" }
  | { environment: "indoor"; room: Room; ground: "wood" | "stone"; sky: Sky }
  | {
      environment: "outdoor";
      ground: Exclude<Ground, "wood">;
      sky: Sky;
      backdrop: Backdrop;
      weather: Weather;
      street: Street;
      traffic: Amount;
      crowd: Amount;
      /** If it's made of blocks, what kind of place it is. */
      biome: Biome | "none";
    };

/** A sound that the script asks for, rather than one made by an animation. */
export interface SfxPlan {
  time: number;
  sound: (typeof SFX)[number] | "clap";
  volume: number;
  /** Who it comes from. Without this, it comes from the middle. */
  actor?: string;
}

/** A few words that are on screen together. */
export interface Caption extends Segment {
  /** Word times are in seconds from the start of the video. */
  words: Word[];
}

/** Words shown in the picture. They aren't spoken. */
export interface Title extends Segment {
  /** Each one appears a moment after the one before. */
  lines: string[];
  position: "top" | "middle";
}

export interface CameraPose {
  position: Vec3;
  target: Vec3;
}

export interface CameraKey extends CameraPose {
  t: number;
}

/** One unbroken piece of filming. The camera glides between its keys. */
export interface CameraCut extends Segment {
  /** Who it's meant to show. */
  people: string[];
  keys: CameraKey[];
}

export interface ShotPlan extends Segment {
  id: string;
  cuts: CameraCut[];
  /** Whether it fades in from black, and out to black. */
  fadeIn: boolean;
  fadeOut: boolean;
}

export interface Timeline {
  fps: number;
  duration: number;
  resolution: [number, number];
  seed: number;
  /** The visual style. Left out, it is the plain default look. */
  pack?: Pack;
  world: World;
  audio: { effects: number; ambience: number; speech: number; pace: number };
  /** Colours are hex codes. */
  subtitles: Subtitles;
  captions: Caption[];
  titles: Title[];
  /** Every line, including the narrator's, in time order. */
  speech: SpeechLine[];
  props: PropPlan[];
  sfx: SfxPlan[];
  effects: EffectPlan[];
  /** Blocks that are placed and removed, in time order. */
  blocks: BlockChange[];
  /** Places to mark on the stage floor. */
  marks: Position[];
  actors: ActorTrack[];
  /** Passing cars and people. They aren't part of the story, so cameras and sounds ignore them. */
  extras: { props: PropPlan[]; actors: ActorTrack[] };
  shots: ShotPlan[];
}

export interface WeightedClip {
  name: string;
  /** Seconds into the clip. */
  time: number;
  weight: number;
}

export interface ActorState extends Position {
  id: string;
  body: Body;
  /** How far their feet are above the ground. */
  y: number;
  yaw: number;
  /** Clips to blend for the whole body. Their weights sum to 1. */
  clips: WeightedClip[];
  /** Clips to then blend over the upper body, in order. */
  gestures: WeightedClip[];
  /** How much higher than usual the seat is, in meters. */
  lift: number;
  parts: PartBlends;
  /** What's in each hand. */
  holds?: Holds;
  /** The book that they're reading. */
  reading?: Reading;
  face: FaceState;
}

/** Where something is when nobody is holding it. */
export interface Placement extends Position {
  y: number;
  yaw: number;
  rotation?: Rotation;
}

/** Moves something smoothly between someone's hand and somewhere else. */
export interface Handover {
  /** Another place, or another person's hands. */
  place: Placement | Pick<PropHold, "actor" | "hands">;
  /** How close it is to that place, from 0 (in this person's hand) to 1. */
  amount: number;
}

/** `open` is how far its door or lid has opened. It is 0 when closed, and 1 or -1 when open. */
export type PropState = {
  id: string;
  open: number;
  /** How far each of a vehicle's doors has opened, by seat. */
  doors?: Record<string, number>;
} & (
  | {
      held: false;
      x: number;
      y: number;
      z: number;
      yaw: number;
      rotation?: Rotation;
      rolled?: number;
      spun?: number;
    }
  | { held: true; actor: string; hands: Hands; kite?: KiteState; handover?: Handover }
);

export interface FrameState {
  shot: string;
  time: number;
  actors: ActorState[];
  props: PropState[];
  camera: CameraPose;
  /** How far the picture has faded to black, from 0 to 1. */
  fade: number;
}

const CROSSFADE = 0.2;
const FACE_CHANGE = 0.25;
/** How far behind the feet the hips are when sitting. */
const SEAT_BACK = 0.4;
/** The seat height that the sitting clips were made for. */
const CLIP_SEAT_HEIGHT = 0.45;

/** Everything that can be seen at one moment. Depends only on its arguments. */
export function sampleTimeline(timeline: Timeline, t: number): FrameState {
  const shot = shotAt(timeline, t);
  const tipOf = (id: string) =>
    tipAt(
      timeline.actors.find((track) => track.id === id)!,
      t,
    );
  const holds = holdsAt(timeline.props, timeline.actors, t, tipOf);
  const readings = new Map<string, Reading>();
  for (const prop of timeline.props) {
    const found = readingAt(prop, t);
    if (!found) continue;
    const { actor, ...reading } = found;
    readings.set(actor, reading);
  }
  return {
    shot: shot.id,
    time: t,
    actors: [...timeline.actors, ...timeline.extras.actors].map((track) => ({
      id: track.id,
      body: track.body,
      ...standingAt(track, t),
      clips: clipsAt(track, t),
      gestures: gesturesAt(track, t),
      parts: partsAt(track, t),
      holds: holds.get(track.id),
      reading: readings.get(track.id),
      face: faceAt(track, t),
    })),
    props: [...timeline.props, ...timeline.extras.props].map((prop) => ({
      id: prop.id,
      ...propAt(prop, t),
    })),
    camera: cameraAt(shot, t),
    fade: fadeAt(shot, t),
  };
}

/** How far the picture has faded to black, from 0 to 1. */
export function blackoutAt(timeline: Timeline, t: number): number {
  return fadeAt(shotAt(timeline, t), t);
}

/** How far someone has tipped the cup they're drinking from, in radians. */
export function tipAt({ sips }: ActorTrack, t: number): number {
  const sip = sips.find(({ start, end }) => t >= start && t < end);
  if (!sip) return 0;
  const ease = (sip.end - sip.start) / 3;
  return (
    0.7 * smoothstep(sip.start, sip.start + ease, t) * (1 - smoothstep(sip.end - ease, sip.end, t))
  );
}

export function shotAt({ shots }: Pick<Timeline, "shots">, t: number): ShotPlan {
  // Frame times rarely land exactly on a cut, so allow for rounding.
  return shots.find((shot) => t < shot.end - 1e-6) ?? shots[shots.length - 1]!;
}

/** The words to show at a moment, if there are any. */
export function captionAt({ captions }: Timeline, t: number): Caption | undefined {
  return captions.find((caption) => t >= caption.start && t < caption.end);
}

// --- Position -----------------------------------------------------------------------------

export function positionAt(track: ActorTrack, t: number): Position {
  const ride = currentRide(track, t);
  if (ride) {
    const { x, z } = rideAt(ride, t);
    return { x, z };
  }
  const move = latest(track.moves, t);
  if (!move) return { x: track.start.x, z: track.start.z };
  return pointAlong(move.path, travelled(move, t));
}

/** How far someone's feet are above the ground. */
export function heightAt(track: ActorTrack, t: number): number {
  const ride = currentRide(track, t);
  if (ride) return rideAt(ride, t).y;
  const move = latest(track.moves, t);
  return move?.heights ? heightAlong(move.heights, travelled(move, t)) : 0;
}

/** The ride that decides where someone is. Once they walk or turn after it, it no longer does. */
function currentRide({ rides, moves, turns }: ActorTrack, t: number): RideSegment | undefined {
  const ride = latest(rides, t);
  if (!ride || t < ride.end) return ride;
  const moved = Math.max(latest(moves, t)?.start ?? 0, latest(turns, t)?.start ?? 0);
  return moved >= ride.end - 1e-6 ? undefined : ride;
}

/** Hops from the ground to the seat, moves with the vehicle, and then hops out. */
function rideAt(ride: RideSegment, t: number) {
  const { start, end, seat, y, base, drives, from, to, hop: height = 0.5 } = ride;
  const vehicle = vehicleAt(base, drives, t);
  const spot = toWorld(vehicle, { x: seat[0], z: seat[2] + SEAT_BACK });
  const blend = (a: Pose, b: Pose, u: number): Pose => ({
    x: lerp(a.x, b.x, u),
    z: lerp(a.z, b.z, u),
    yaw: a.yaw + turnBetween(a.yaw, b.yaw) * u,
  });
  const into = smoothstep(start, start + HOP, t);
  const out = to ? smoothstep(end - HOP, end, t) : 0;
  const riding = blend(from, { ...spot, yaw: vehicle.yaw }, into);
  const hop = height * (Math.sin(Math.PI * into) + Math.sin(Math.PI * out));
  return { ...(to ? blend(riding, to, out) : riding), y: (y + vehicle.y) * into * (1 - out) + hop };
}

export function yawAt(track: ActorTrack, t: number): number {
  const ride = currentRide(track, t);
  if (ride) return rideAt(ride, t).yaw;
  const turn = latest(track.turns, t);
  const move = latest(track.moves, t);
  if (move && (!turn || move.start >= turn.start)) {
    const ahead = headingAlong(move.path, travelled(move, t)) ?? move.fromYaw;
    // Eases in from the direction they were facing before.
    const u = smoothstep(0, 0.35, t - move.start);
    return move.fromYaw + turnBetween(move.fromYaw, ahead) * u;
  }
  if (!turn) return track.start.yaw;
  const elapsed = Math.min(t, turn.end) - turn.start;
  return turn.from + turn.by * smoothstep(0, turn.duration, elapsed);
}

function latest<T extends { start: number }>(list: readonly T[], t: number): T | undefined {
  return list.findLast((item) => item.start <= t);
}

/** How far someone has got along a move's path. */
export function travelled(move: MoveSegment, t: number): number {
  const elapsed = Math.min(t, move.end) - move.start;
  if (!move.steps) return walkedBy(elapsed, move.distance, move.speed);
  const at = Math.max(0, elapsed / STEP);
  const i = Math.floor(at);
  const before = i === 0 ? 0 : (move.steps[i - 1] ?? move.distance);
  return lerp(before, move.steps[i] ?? move.distance, at - i);
}

/** The seat that someone is on, including while they sit down and stand up. */
export function seatAt({ seats }: ActorTrack, t: number): SeatSegment | undefined {
  const seat = latest(seats, t);
  return seat && t < seat.end ? seat : undefined;
}

/** How far someone has sat down, from 0 to 1, and how high their seat is. */
export function seatAmount({ seats }: ActorTrack, t: number): { amount: number; height: number } {
  const seat = latest(seats, t);
  if (!seat) return { amount: 0, height: CLIP_SEAT_HEIGHT };
  const change = HUMANOID_CLIPS.sit_down!.duration;
  const down = smoothstep(seat.start, seat.start + change, t);
  const up = smoothstep(seat.end - change, seat.end, t);
  return { amount: down * (1 - up), height: seat.height };
}

/** How far someone has fallen over, from 0 (standing) to 1 (lying down). */
export function fallAmount({ falls }: ActorTrack, t: number): number {
  const fall = latest(falls, t);
  if (!fall || t >= fall.end) return 0;
  const down = smoothstep(fall.start + 0.25, fall.start + 0.8, t);
  return down * (1 - smoothstep(fall.end - 1.5, fall.end - 0.2, t));
}

/** How far small people's legs can stretch toward the floor from a seat, in meters. */
const LEG_STRETCH = 0.05;

/**
 * Where to put someone's body, which bends around their feet, and how far to lift their hips.
 * `positionAt` gives the same place for everyone, 0.4 m in front of a seat. Their hips have to
 * stay on the seat, so smaller people move back and up, and their feet don't reach the floor.
 */
function standingAt(track: ActorTrack, t: number) {
  const { x, z } = positionAt(track, t);
  const yaw = yawAt(track, t);
  const y = heightAt(track, t);
  const { amount, height } = seatAmount(track, t);
  const { scale } = track.body;
  const usual = CLIP_SEAT_HEIGHT * scale;
  const rise = Math.max(0, CLIP_SEAT_HEIGHT - usual - LEG_STRETCH);
  const lift = (height - usual - rise) * amount;
  if (scale === 1 || amount === 0) return { x, z, y, yaw, lift };
  const back = SEAT_BACK * (1 - scale) * amount;
  return {
    x: x - Math.sin(yaw) * back,
    z: z - Math.cos(yaw) * back,
    y: y + rise * amount,
    yaw,
    lift,
  };
}

// --- Animation ----------------------------------------------------------------------------

/**
 * How far a clip has got, in loops. Walks and runs are driven by distance, not time, and smaller
 * people take more steps.
 */
export function loopsAt({ body }: ActorTrack, segment: ClipSegment, t: number): number {
  const info = HUMANOID_CLIPS[segment.clip]!;
  // Driving these by distance keeps the feet matched to the ground at any speed.
  return segment.move && info.strideLength
    ? travelled(segment.move, t) / (info.strideLength * body.scale)
    : (t - segment.start) / info.duration;
}

/** How much of the pose a clip controls, as it fades in and out. */
export function weightAt(segment: ClipSegment, t: number): number {
  const { start, end, move } = segment;
  const fade = Math.min(CROSSFADE, (end - start) / 2);
  const weight = smoothstep(start, start + fade, t) * (1 - smoothstep(end - fade, end, t));
  if (!move?.steps) return weight;
  // Someone who is following may stop and start, so the walk fades with their speed.
  const speed = (travelled(move, t + 0.1) - travelled(move, t - 0.1)) / 0.2;
  return weight * smoothstep(0.05, 0.5, speed);
}

function layer(track: ActorTrack, segment: ClipSegment, t: number, weight: number): WeightedClip {
  const { duration } = HUMANOID_CLIPS[segment.clip]!;
  return { name: segment.clip, time: (loopsAt(track, segment, t) % 1) * duration, weight };
}

function clipsAt(track: ActorTrack, t: number): WeightedClip[] {
  const seat = latest(track.seats, t);
  // The change from standing to sitting happens while the sit_down clip is in full control.
  const change = HUMANOID_CLIPS.sit_down!.duration / 2;
  const sitting = seat && t >= seat.start + change && t < seat.end - change;
  const fall = latest(track.falls, t);
  const lying =
    fall &&
    t >= fall.start + HUMANOID_CLIPS.fall_back!.duration / 2 &&
    t < fall.end - HUMANOID_CLIPS.get_up!.duration / 2;
  const rest = lying ? "lie" : sitting ? "sit_idle" : "idle";
  const { duration } = HUMANOID_CLIPS[rest]!;
  const restLayer = { name: rest, time: (t + track.idleOffset) % duration };

  const segment = latest(track.clips, t);
  const weight = segment && t < segment.end ? weightAt(segment, t) : 0;
  if (!segment || weight <= 0) return [{ ...restLayer, weight: 1 }];
  return [{ ...restLayer, weight: 1 - weight }, layer(track, segment, t, weight)].filter(
    (clip) => clip.weight > 0,
  );
}

function gesturesAt(track: ActorTrack, t: number): WeightedClip[] {
  const layers: WeightedClip[] = [];
  const line = latest(track.lines, t);
  if (line?.gesture && t < line.end) {
    const clip = latest(track.clips, t);
    // Speaking shouldn't take over from a gesture that the script asks for.
    const busy = clip && !clip.move && t < clip.end ? weightAt(clip, t) : 0;
    const fade = Math.min(0.4, (line.end - line.start) / 2);
    const weight =
      0.8 *
      smoothstep(line.start, line.start + fade, t) *
      (1 - smoothstep(line.end - fade, line.end, t)) *
      (1 - busy);
    // Starting each line at a different point makes its gestures look different.
    const { duration } = HUMANOID_CLIPS.talk!;
    const offset = (hashText(line.key) % 100) / 100;
    const time = (((t - line.start) / duration + offset) % 1) * duration;
    layers.push({ name: "talk", time, weight });
  }
  const gesture = latest(track.gestures, t);
  if (gesture && t < gesture.end) layers.push(layer(track, gesture, t, weightAt(gesture, t)));
  return layers.filter(({ weight }) => weight > 0);
}

function partsAt({ parts, attention }: ActorTrack, t: number): PartBlends {
  const blends: Record<string, unknown> = {};
  for (const name of PART_NAMES) {
    const keys: PartKey<unknown>[] = parts[name] ?? [];
    const index = keys.findLastIndex((key) => key.start <= t);
    if (index < 0) continue;
    const key = keys[index]!;
    const from = keys[index - 1]?.goal ?? null;
    const u = smoothstep(key.start, key.start + key.duration, t);
    if (u >= 1 && key.goal === null) continue; // back to following the animation
    blends[name] = { from, to: key.goal, u };
  }
  blends.head ??= attentionAt(attention, t);
  if (!blends.head) delete blends.head;
  return blends as PartBlends;
}

function attentionAt(
  attention: ActorTrack["attention"],
  t: number,
): Blend<PartGoals["head"]> | undefined {
  const index = attention.findLastIndex(({ start }) => start <= t);
  if (index < 0) return undefined;
  const goal = (of: string | null | undefined): PartGoals["head"] | null =>
    of ? { look: { type: "face", of } } : null;
  const { start, of } = attention[index]!;
  const u = smoothstep(start, start + 0.6, t);
  if (u >= 1 && !of) return undefined;
  return { from: goal(attention[index - 1]?.of), to: goal(of), u };
}

function faceAt(track: ActorTrack, t: number): FaceState {
  const index = track.faces.findLastIndex((change) => change.start <= t);
  const current = track.faces[index];
  const line = latest(track.lines, t);
  const speech = line && t < line.end ? mouthAt(t - line.start, line.levels) : 0;
  const laughing = laughFaceAt(track, t);
  return {
    from: track.faces[index - 1]?.face ?? "neutral",
    to: current?.face ?? "neutral",
    u: current ? smoothstep(current.start, current.start + FACE_CHANGE, t) : 1,
    speech: Math.max(speech, laughing.open),
    laugh: laughing.amount,
    blink: blinkAt(track.id, t),
  };
}

/** Everyone blinks every few seconds, at their own times. */
function blinkAt(id: string, t: number): number {
  const period = 3.4;
  const seed = hashText(id);
  const shifted = t + (seed % 1000) / 300;
  const turn = Math.floor(shifted / period);
  const start = 0.3 + (hashText(`${seed} ${turn}`) % 1000) / 400;
  const elapsed = shifted - turn * period - start;
  return smoothstep(0, 0.06, elapsed) * (1 - smoothstep(0.08, 0.17, elapsed));
}

// --- Objects and camera ---------------------------------------------------------------------

export function propAt(
  { history, swings, kite: changes }: PropPlan,
  t: number,
): PropState extends infer S ? (S extends unknown ? Omit<S, "id"> : never) : never {
  const index = Math.max(
    0,
    history.findLastIndex((item) => item.start <= t),
  );
  const entry = history[index]!;
  const open = opennessAt(
    swings.filter(({ seat }) => seat === undefined),
    t,
  );
  if ("actor" in entry) {
    const kite = changes && kiteAt(changes, t);
    const handover = handoverAt(history, index, t);
    const { actor, hands } = entry;
    return { held: true, actor, hands, open, ...(kite && { kite }), ...(handover && { handover }) };
  }
  if ("motion" in entry) return { held: false, ...flightAt(entry, t), open };
  const doors = doorsAt(swings, t);
  if ("path" in entry) return { held: false, ...drivenTo(history, t), open, ...doors };
  const { x, y, z, yaw, rotation } = entry;
  return { held: false, x, y, z, yaw, ...(rotation && { rotation }), open, ...doors };
}

/** How something moves between its place in someone's hand and where it was, or is going. */
function handoverAt(history: PropPlan["history"], index: number, t: number): Handover | undefined {
  const { start } = history[index]!;
  const next = history[index + 1];
  if (next) {
    const amount = smoothstep(next.start - SETTLE, next.start, t);
    if (amount > 0) {
      if ("actor" in next) return { place: next, amount };
      const place = placementAt(next, next.start);
      if (place) return { place, amount };
    }
  }
  const before = history[index - 1];
  // Something passed between people has already moved. Something they start with hasn't moved.
  if (!before || "actor" in before || start <= 0) return undefined;
  const amount = 1 - smoothstep(start, start + SETTLE, t);
  const place = amount > 0 ? placementAt(before, start) : undefined;
  return place && { place, amount };
}

function placementAt(entry: PropHistory, t: number): Placement | undefined {
  if ("motion" in entry) return flightAt(entry, t);
  return "x" in entry ? entry : undefined;
}

/** Where a vehicle is, after every trip that it has started by now. */
function drivenTo(history: PropPlan["history"], t: number): VehiclePose {
  const drives = history.filter((entry) => "path" in entry);
  const base = history.findLast((entry) => "x" in entry) ?? { x: 0, z: 0, yaw: 0 };
  return vehicleAt(base, drives, t);
}

/** When something stops moving by itself, or 0 if it isn't moving. */
export function restsAt({ history }: Pick<PropPlan, "history">, t: number): number {
  const entry = latest(history, t);
  if (entry && "path" in entry) return entry.end;
  if (!entry || !("motion" in entry)) return 0;
  return entry.start + (entry.motion.length / 7 - 1) * MOTION_STEP;
}

function flightAt({ start, motion }: PropFlight, t: number) {
  const last = motion.length / 7 - 1;
  const at = Math.min(last, Math.max(0, (t - start) / MOTION_STEP));
  const i = Math.min(Math.floor(at), Math.max(0, last - 1));
  const u = at - i;
  const value = (sample: number, n: number) => motion[Math.min(sample, last) * 7 + n]!;
  // A rotation and its opposite look the same, so this blends whichever pair is closer.
  const dot = [3, 4, 5, 6].reduce((sum, n) => sum + value(i, n) * value(i + 1, n), 0);
  const sign = dot < 0 ? -1 : 1;
  const mixed = (n: number) => lerp(value(i, n), value(i + 1, n) * (n < 3 ? 1 : sign), u);
  const parts = [mixed(3), mixed(4), mixed(5), mixed(6)] as Rotation;
  const length = Math.hypot(...parts) || 1;
  const rotation = parts.map((part) => part / length) as Rotation;
  return { x: mixed(0), y: mixed(1), z: mixed(2), yaw: yawOf(rotation), rotation };
}

/** How long a door or lid takes to open or close, in seconds. */
export const SWING_TIME = 0.9;

/** How far each of a vehicle's doors has opened, if any have been used. */
function doorsAt(swings: readonly Swing[], t: number): { doors?: Record<string, number> } {
  const seats = new Set(swings.flatMap(({ seat }) => (seat === undefined ? [] : [seat])));
  if (seats.size === 0) return {};
  const open = (seat: string) =>
    opennessAt(
      swings.filter((swing) => swing.seat === seat),
      t,
    );
  return { doors: Object.fromEntries([...seats].map((seat) => [seat, open(seat)])) };
}

function opennessAt(swings: readonly Swing[], t: number): number {
  const index = swings.findLastIndex(({ start }) => start <= t);
  if (index < 0) return 0;
  const { start, to } = swings[index]!;
  return lerp(swings[index - 1]?.to ?? 0, to, smoothstep(start, start + SWING_TIME, t));
}

function cameraAt({ cuts }: ShotPlan, t: number): CameraPose {
  const cut = cuts.find(({ end }) => t < end - 1e-6) ?? cuts[cuts.length - 1]!;
  const { keys } = cut;
  const index = keys.findLastIndex((key) => key.t <= t + 1e-9);
  const key = (i: number) => keys[Math.min(keys.length - 1, Math.max(0, i))]!;
  const [k0, k1, k2, k3] = [key(index - 1), key(index), key(index + 1), key(index + 2)];
  const u = k2.t > k1.t ? Math.min(1, Math.max(0, (t - k1.t) / (k2.t - k1.t))) : 0;
  // A curve through the keys. Straight lines would make a small jolt at each one.
  const curve = (a: number, b: number, c: number, d: number) =>
    b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
  const blend = (part: "position" | "target"): Vec3 => [
    curve(k0[part][0], k1[part][0], k2[part][0], k3[part][0]),
    curve(k0[part][1], k1[part][1], k2[part][1], k3[part][1]),
    curve(k0[part][2], k1[part][2], k2[part][2], k3[part][2]),
  ];
  return { position: blend("position"), target: blend("target") };
}

function fadeAt({ start, end, fadeIn, fadeOut }: ShotPlan, t: number): number {
  const into = fadeIn ? 1 - smoothstep(start, start + 0.6, t) : 0;
  const out = fadeOut ? smoothstep(end - 1.2, end - 0.1, t) : 0;
  return Math.max(into, out);
}

export { pathLength };
