import type { Vec3 } from "@theatre/assets";
import type { VoiceName } from "@theatre/schema";
import type { Position } from "./footprint";
import { seatsOf } from "./layout";
import type {
  ActorTrack,
  EffectPlan,
  Hands,
  PropPlan,
  PropStay,
  SfxPlan,
  SpeechLine,
  Title,
} from "./timeline";
import { propAt } from "./timeline";
import type { BlockChange } from "./voxels";

/** What the director needs to know about an object, as well as what is in the timeline. */
export interface SceneProp extends PropPlan {
  attach: Record<string, Vec3>;
  /** Moves when something hits it. */
  loose: boolean;
}

/** Everything that actions can change. */
export class Scene {
  readonly actors = new Map<string, ActorTrack>();
  readonly props = new Map<string, SceneProp>();
  readonly spots = new Map<string, Position>();
  readonly voices = new Map<string, VoiceName>();
  sfx: SfxPlan[] = [];
  speech: SpeechLine[] = [];
  titles: Title[] = [];
  effects: EffectPlan[] = [];
  /** In time order. */
  blocks: BlockChange[] = [];
  /** What each person is holding. */
  holding = new Map<string, { prop: string; hands: Hands }>();
  /** When a script last chose an exact direction for someone to face. */
  faced = new Map<string, number>();
  /** Where each person is sitting. */
  seated = new Map<string, { prop: string; seat: number }>();
  /** Pairs of people and objects that are meant to touch, as "actor prop". */
  readonly contacts = new Set<string>();

  /** Saves the current state, and returns a function that goes back to it. */
  save(): () => void {
    const actors = [...this.actors.values()].map((actor) => ({ actor, copy: copyTrack(actor) }));
    const props = [...this.props.values()].map((prop) => ({
      prop,
      history: [...prop.history],
      swings: [...prop.swings],
      kite: prop.kite && [...prop.kite],
      readings: prop.readings && [...prop.readings],
    }));
    const { sfx, speech, titles, effects, blocks, holding, seated, faced } = this;
    const lists = {
      sfx: [...sfx],
      speech: [...speech],
      titles: [...titles],
      effects: [...effects],
      blocks: [...blocks],
      holding: new Map(holding),
      seated: new Map(seated),
      faced: new Map(faced),
    };
    return () => {
      for (const { actor, copy } of actors) Object.assign(actor, copy);
      for (const { prop, ...lists } of props) Object.assign(prop, lists);
      Object.assign(this, lists);
    };
  }

  /** The seats on an object, as points relative to its base. */
  static seats({ attach }: SceneProp): Vec3[] {
    return seatsOf(attach) as Vec3[];
  }

  /** Where an object is, unless someone is holding it. */
  stay(prop: PropPlan, t: number): PropStay | undefined {
    const state = propAt(prop, t);
    if (state.held) return undefined;
    const { x, y, z, yaw, rotation } = state;
    return { start: t, x, y, z, yaw, rotation };
  }
}

/** Copies the lists in a track. Most of their contents never change, so those are shared. */
function copyTrack(track: ActorTrack): Partial<ActorTrack> {
  return {
    moves: [...track.moves],
    turns: [...track.turns],
    clips: [...track.clips],
    gestures: [...track.gestures],
    // Standing up changes when a seat ends, so these need real copies.
    seats: track.seats.map((seat) => ({ ...seat })),
    sips: [...track.sips],
    falls: [...track.falls],
    // Driving and getting out change these.
    rides: track.rides.map((ride) => ({ ...ride, drives: [...ride.drives] })),
    faces: [...track.faces],
    lines: [...track.lines],
    parts: Object.fromEntries(Object.entries(track.parts).map(([name, keys]) => [name, [...keys]])),
  };
}
