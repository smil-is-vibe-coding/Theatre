import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { CAMERA_FOV, FrameClock, sampleTimeline, type Timeline } from "@theatre/director";
import { Humanoid, loadHumanoidModel } from "./actors/humanoid";
import { Prop } from "./actors/prop";
import { Style } from "./materials/style";
import { buildOutdoors } from "./world/outdoor";
import type { SetDesign } from "./world/set";
import { buildStage } from "./world/stage";

/** Everything that has to be rebuilt when the style or the surroundings change. */
interface Production {
  /** Identifies the style and surroundings that this was built for. */
  key: string;
  style: Style;
  set: SetDesign;
  cast: Map<string, Humanoid>;
  /** Each prop, with the plan it was built from. */
  props: Map<string, { plan: string; prop: Prop }>;
}

export interface TheatreOptions {
  canvas: HTMLCanvasElement;
  timeline: Timeline;
  /** Where to fetch the shared humanoid GLB. */
  humanoidUrl: string;
}

/**
 * A stage that can draw any frame of a timeline. It never runs a loop of its own: the studio
 * and the renderer both decide which frame to draw, so they always show the same pictures.
 */
export class Theatre {
  private production?: Production;
  private timeline!: Timeline;
  private currentClock!: FrameClock;

  private constructor(
    readonly engine: Engine,
    readonly scene: Scene,
    /** The camera the script controls. */
    readonly camera: UniversalCamera,
    private readonly model: AssetContainer,
  ) {}

  static async load({ canvas, timeline, humanoidUrl }: TheatreOptions): Promise<Theatre> {
    // The drawing buffer is preserved so that frames can be read back after rendering.
    const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false });
    try {
      const scene = new Scene(engine);
      // Match glTF (Y up, +Z forward), so assets load without a mirrored root node.
      scene.useRightHandedSystem = true;
      // All motion comes from the timeline; nothing may advance with elapsed time.
      scene.animationsEnabled = false;

      const camera = new UniversalCamera("script", new Vector3(0, 1.5, 6), scene);
      camera.fov = (CAMERA_FOV * Math.PI) / 180;
      camera.minZ = 0.1;
      camera.maxZ = 300;

      const model = await loadHumanoidModel(scene, humanoidUrl);
      const theatre = new Theatre(engine, scene, camera, model);
      theatre.setTimeline(timeline);
      theatre.pose(0);
      // Shaders and textures load in the background; wait, or early frames would lack them.
      await scene.whenReadyAsync();
      return theatre;
    } catch (error) {
      engine.dispose();
      throw error;
    }
  }

  get clock(): FrameClock {
    return this.currentClock;
  }

  /** Switches to another timeline. Nothing is reloaded, so this works during playback. */
  setTimeline(timeline: Timeline): void {
    this.timeline = timeline;
    this.currentClock = new FrameClock(timeline.fps, timeline.duration);
    const { style, set, cast, props } = this.prepare(timeline);
    set.setMarks(timeline.marks);

    removeMissing(cast, timeline.actors, (actor) => actor.dispose());
    for (const { id, look } of timeline.actors) {
      let actor = cast.get(id);
      if (!actor) {
        actor = new Humanoid(this.model, this.scene, style, set, id);
        cast.set(id, actor);
      }
      actor.setLook(look);
    }

    removeMissing(props, timeline.props, ({ prop }) => prop.dispose());
    for (const plan of timeline.props) {
      const key = JSON.stringify(plan);
      const existing = props.get(plan.id);
      if (existing?.plan === key) continue;
      existing?.prop.dispose();
      props.set(plan.id, { plan: key, prop: new Prop(plan, this.scene, style, set) });
    }
  }

  /** Reuses the current style and set if they still fit, and otherwise builds new ones. */
  private prepare({ pack, world }: Timeline): Production {
    const key = JSON.stringify([pack, world]);
    if (this.production?.key === key) return this.production;

    if (this.production) {
      const { cast, props, set, style } = this.production;
      for (const actor of cast.values()) actor.dispose();
      for (const { prop } of props.values()) prop.dispose();
      set.dispose();
      style.dispose();
    }
    const style = new Style(this.scene, pack);
    const set =
      world.environment === "stage"
        ? buildStage(this.scene)
        : buildOutdoors(this.scene, world, style);
    this.production = { key, style, set, cast: new Map(), props: new Map() };
    return this.production;
  }

  /** Poses the scene for a frame and draws it. */
  renderFrame(frame: number): void {
    this.pose(frame);
    this.scene.render();
  }

  dispose(): void {
    this.engine.dispose();
  }

  private pose(frame: number): void {
    const { actors, camera } = sampleTimeline(this.timeline, this.clock.timeOf(frame));
    for (const state of actors) this.production!.cast.get(state.id)!.pose(state);
    this.camera.position.set(...camera.position);
    this.camera.setTarget(new Vector3(...camera.target));
  }
}

function removeMissing<T>(
  current: Map<string, T>,
  wanted: { id: string }[],
  remove: (item: T) => void,
): void {
  const ids = new Set(wanted.map(({ id }) => id));
  for (const [id, item] of current) {
    if (ids.has(id)) continue;
    remove(item);
    current.delete(id);
  }
}
