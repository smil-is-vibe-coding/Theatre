import laughers from "../../../assets/shared/laughs/laughs.json";
import clips from "../../../assets/shared/rigs/humanoid.clips.json";

export { CATALOG, type Archetype, type Category } from "./catalog";
export {
  buildManifest,
  ManifestSchema,
  resolveModel,
  variantsOf,
  type Asset,
  type Life,
  type ResolvedModel,
  type Travel,
} from "./manifest";
export { STAIR } from "./recipes";
export { boundsOf, type Bounds, type Hinge, type Part, type Vec3 } from "./parts";

/** A moment in a clip that makes a sound. */
export interface ClipCue {
  /** How far through the clip it happens, from 0 to 1. */
  at: number;
  sound: "footstep" | "clap" | "jump" | "land" | "swish";
  /** Loudness, from 0 to 1. */
  volume: number;
}

export interface ClipInfo {
  /** Seconds. */
  duration: number;
  /** Whether the clip is made to repeat. */
  loop: boolean;
  /** Ground covered by one loop, in meters. Locomotion clips only. */
  strideLength?: number;
  cues?: ClipCue[];
  /** Needs the legs, so it can't be done while sitting or walking. */
  legs?: boolean;
}

/** Every animation the shared humanoid rig can play. */
export const HUMANOID_CLIPS = clips as Readonly<Record<string, ClipInfo>>;

export interface LaughRecording {
  id: string;
  /** Where it came from on Freesound. */
  clip: number;
  /** Seconds. */
  duration: number;
  /** How loud it is, with 50 values from 0 to 1 for each second. */
  levels: readonly number[];
}

/** A real person who has been recorded laughing. */
export interface Laugher {
  id: string;
  age: "small_kid" | "kid" | "teen" | "adult" | "elderly";
  gender: "female" | "male";
  /** Suits big people and deep voices. */
  deep?: boolean;
  laughs: readonly LaughRecording[];
}

/** Everyone who has been recorded. The sounds themselves are only in the audio package. */
export const LAUGHERS = laughers as readonly Laugher[];
