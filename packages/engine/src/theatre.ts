import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  CAMERA_FOV,
  FrameClock,
  holdFor,
  sampleTimeline,
  type ActorState,
  type Hands,
  type Placement,
  type PropPlan,
  type Timeline,
} from "@theatre/director";
import {
  add,
  bookPose,
  mix,
  mul,
  rotate,
  rotX,
  rotY,
  slerp,
  solvePeople,
  type HandHold,
  type Quat,
  type Side,
  type SolvedPerson,
  type Vec3,
} from "@theatre/rig";
import { Humanoid, loadHumanoidModel } from "./actors/humanoid";
import { Prop } from "./actors/prop";
import { Style } from "./materials/style";
import { Effects } from "./world/effects";
import { BlockWorld } from "./world/blocks";
import { buildIndoors } from "./world/indoor";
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
  /** Each prop, with the parts it was built from. */
  props: Map<string, { parts: string; prop: Prop }>;
  /** Rebuilt whenever the props change. `key` says what it was built for. */
  blocks?: { key: string; world: BlockWorld };
  effects?: { key: string; effects: Effects };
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

    const actors = [...timeline.actors, ...timeline.extras.actors];
    const plans = [...timeline.props, ...timeline.extras.props];
    removeMissing(cast, actors, (actor) => actor.dispose());
    for (const { id, look, shape } of actors) {
      const shapeKey = JSON.stringify(shape);
      let actor = cast.get(id);
      if (actor?.shapeKey !== shapeKey) {
        actor?.dispose();
        actor = new Humanoid(this.model, this.scene, style, set, id, shape);
        cast.set(id, actor);
      }
      actor.setLook(look);
    }

    removeMissing(props, plans, ({ prop }) => prop.dispose());
    for (const plan of plans) {
      const parts = JSON.stringify(plan.parts);
      const existing = props.get(plan.id);
      if (existing?.parts === parts) continue;
      existing?.prop.dispose();
      props.set(plan.id, { parts, prop: new Prop(plan, this.scene, style, set) });
    }

    const key = JSON.stringify([
      timeline.effects,
      timeline.props.map(({ id, parts, life }) => [id, parts, life]),
    ]);
    const production = this.production!;
    const blocksKey = JSON.stringify([timeline.seed, timeline.blocks]);
    if (production.blocks?.key !== blocksKey) {
      production.blocks?.world.dispose();
      const { world } = timeline;
      const needed =
        timeline.blocks.length > 0 || (world.environment === "outdoor" && world.biome !== "none");
      production.blocks = needed
        ? { key: blocksKey, world: new BlockWorld(this.scene, timeline, set) }
        : undefined;
    }
    if (production.effects?.key !== key) {
      production.effects?.effects.dispose();
      const built = new Map([...props].map(([id, { prop }]) => [id, prop]));
      production.effects = { key, effects: new Effects(this.scene, timeline, built) };
    }
  }

  /** Reuses the current style and set if they still fit, and otherwise builds new ones. */
  private prepare({ pack, world, props: plans }: Timeline): Production {
    const hasFire = plans.some(({ life }) => (life.flame?.size ?? 0) > 0.6);
    const key = JSON.stringify([pack, world, hasFire]);
    if (this.production?.key === key) return this.production;

    if (this.production) {
      const { cast, props, set, style, effects } = this.production;
      effects?.effects.dispose();
      this.production.blocks?.world.dispose();
      for (const actor of cast.values()) actor.dispose();
      for (const { prop } of props.values()) prop.dispose();
      set.dispose();
      style.dispose();
    }
    const style = new Style(this.scene, pack);
    const set =
      world.environment === "stage"
        ? buildStage(this.scene)
        : world.environment === "indoor"
          ? buildIndoors(this.scene, world)
          : buildOutdoors(this.scene, world, style, hasFire);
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
    const { cast, props, effects, blocks } = this.production!;
    const {
      actors,
      props: propStates,
      camera,
      time,
    } = sampleTimeline(this.timeline, this.clock.timeOf(frame));

    // Everyone is solved together, because people can look at and touch each other.
    const solved = solvePeople(
      actors.map((state) => ({ ...state, time, pose: cast.get(state.id)!.sampleClips(state) })),
    );
    for (const state of actors) cast.get(state.id)!.apply(state, solved.get(state.id)!.pose);

    propStates.forEach((state, i) => {
      const { prop } = props.get(state.id)!;
      prop.tie();
      prop.swing(state.open, state.doors);
      prop.read();
      if (!state.held) {
        const { x, y, z, yaw, rotation, rolled = 0, spun = 0 } = state;
        prop.roll(rolled);
        prop.spin(spun);
        if (rotation) prop.tumble(x, y, z, rotation, yaw, time);
        else prop.place(x, y, z, yaw, time);
        return;
      }
      const holder = actors.find(({ id }) => id === state.actor)!;
      const body = solved.get(holder.id)!;
      const plan = this.timeline.props[i]!;
      if (state.kite) {
        prop.fly(gripPoint(body, holder, plan, state.hands), state.kite, plan, holder.yaw, time);
        return;
      }

      let pose = heldPose(body, holder, plan, state.hands);
      if (state.handover) {
        const { place, amount } = state.handover;
        const other = "actor" in place ? actors.find(({ id }) => id === place.actor)! : undefined;
        const there =
          "actor" in place
            ? heldPose(solved.get(place.actor)!, other!, plan, place.hands)
            : placedPose(place);
        pose = blendPose(pose, there, amount);
      }
      const { reading } = holder;
      if (reading && plan.readings) {
        prop.read(reading);
        const { at, turn } = bookPose(reading, body.body.scale);
        const facing = rotY(holder.yaw);
        const chest = add(body.locate("Spine2"), rotate(facing, at));
        pose = blendPose(pose, { at: chest, turn: mul(facing, turn) }, reading.amount);
      }
      const [x, y, z] = pose.at;
      prop.tumble(x, y, z, pose.turn, holder.yaw, time);
    });
    blocks?.world.update(time);
    effects?.effects.update(time, camera.position);
    this.camera.position.set(...camera.position);
    this.camera.setTarget(new Vector3(...camera.target));
  }
}

interface HeldPose {
  at: Vec3;
  turn: Quat;
}

function blendPose(a: HeldPose, b: HeldPose, u: number): HeldPose {
  return { at: mix(a.at, b.at, u), turn: slerp(a.turn, b.turn, u) };
}

function placedPose({ x, y, z, yaw, rotation }: Placement): HeldPose {
  return { at: [x, y, z], turn: rotation ?? rotY(yaw) };
}

/** How each of the hands that has something holds it. */
function gripsOf({ holds, body }: ActorState, plan: PropPlan, hands: Hands): [Side, HandHold][] {
  return (["Left", "Right"] as const)
    .filter((side) => hands === "both" || hands === side.toLowerCase())
    .map((side) => [
      side,
      holds?.[side] ?? {
        ...holdFor(plan, side, hands, body.scale),
        tip: 0,
        amount: 1,
        closed: 1,
      },
    ]);
}

/** The point that an object is held by. With both hands, it's halfway between them. */
function gripPoint(
  { locate }: SolvedPerson,
  holder: ActorState,
  plan: PropPlan,
  hands: Hands,
): Vec3 {
  const points = gripsOf(holder, plan, hands).map(([side, { offset }]) =>
    locate(`${side}Hand`, offset),
  );
  return points.length > 1 ? mix(points[0]!, points[1]!, 0.5) : points[0]!;
}

/** Where an object is while someone holds it. */
function heldPose(body: SolvedPerson, holder: ActorState, plan: PropPlan, hands: Hands): HeldPose {
  const facing = rotY(holder.yaw);
  if (hands === "lap") {
    // Turned to face the person whose lap it's on.
    return { at: body.locate("Hips", [0, 0.075, 0.27]), turn: mul(facing, rotY(Math.PI)) };
  }
  const [, { toBase, turn, tip }] = gripsOf(holder, plan, hands)[0]!;
  // It tips along with the hand that's holding it.
  const tipped = mul(facing, rotX(-tip));
  const grip = gripPoint(body, holder, plan, hands);
  return { at: add(grip, rotate(tipped, toBase)), turn: mul(tipped, turn) };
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
