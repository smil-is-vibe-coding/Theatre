import { Quaternion, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { Hinge, Part, Vec3 } from "@theatre/assets";
import type { KiteState, PropPlan, Rotation } from "@theatre/director";
import { coverAngles, pageAngles, PAGE_STRIPS, type Reading } from "@theatre/rig";
import type { Style } from "../materials/style";
import { hash } from "../materials/textures";
import type { SetDesign } from "../world/set";

/** How fast rotors turn, in radians per second. */
const ROTOR_SPEED = 23;

/** An object on the set, built from its parts. */
export class Prop {
  private readonly root: TransformNode;
  /** These move by themselves, so they can't be joined to the rest. */
  private readonly flames: { mesh: Mesh; seed: number }[] = [];
  /** Doors and lids, which turn around their own hinges. */
  private readonly hinges: { node: TransformNode; hinge: Hinge }[] = [];
  /** Each axle turns by itself. */
  private readonly axles: { node: TransformNode; key: string; radius: number }[] = [];
  private readonly rotors: { node: TransformNode; key: string; axis: "x" | "y" | "z" }[] = [];
  /** A book's covers, and the strips of the page that turns, starting at the spine. */
  private covers?: { front: TransformNode; back: TransformNode };
  private readonly page: TransformNode[] = [];
  /** Only kites have one. */
  private string?: Mesh;
  private yaw = 0;
  private readonly flameAt: Vector3;
  private readonly sways: boolean;
  private readonly seed: number;

  constructor(
    plan: Pick<PropPlan, "id" | "parts" | "life" | "bounds">,
    private readonly scene: Scene,
    private readonly style: Style,
    set: SetDesign,
  ) {
    this.root = new TransformNode(`prop ${plan.id}`, scene);
    this.sways = plan.life.sways ?? false;
    this.flameAt = new Vector3(...(plan.life.flame?.at ?? [0, 0, 0]));
    this.seed = [...plan.id].reduce((sum, c) => sum + c.charCodeAt(0), 0);

    // Parts with the same surface become one mesh, which is much faster to draw.
    const surfaces = new Map<string, Part[]>();
    for (const part of plan.parts) {
      if (part.flame) {
        this.addFlame(part, scene, style);
        continue;
      }
      if (part.leaf === "page") {
        this.addPage(part, plan.bounds, scene, style);
        continue;
      }
      const key = JSON.stringify([
        part.color,
        part.glow,
        part.alpha,
        part.hinge,
        part.leaf,
        part.spin,
        part.wheel && [part.at[1], part.at[2]],
      ]);
      surfaces.set(key, [...(surfaces.get(key) ?? []), part]);
    }
    for (const parts of surfaces.values()) {
      const { hinge, wheel, spin, leaf, at: first } = parts[0]!;
      const pivot: Part["at"] = wheel
        ? [0, first[1], first[2]]
        : leaf
          ? spineOf(plan.bounds)
          : (spin?.at ?? hinge?.at ?? [0, 0, 0]);
      const pieces = parts.flatMap((part) => {
        // Measured from the hinge or axle, so that turning it moves the part around it.
        const at = part.at.map((v, i) => v - pivot[i]!) as Part["at"];
        return buildPart({ ...part, at }, scene, style.boxy);
      });
      const mesh = Mesh.MergeMeshes(pieces, true, true);
      if (!mesh) throw new Error(`Could not build ${plan.id}`);
      const { color, glow, alpha } = parts[0]!;
      mesh.name = plan.id;
      mesh.material = style.material({ color, glow, alpha });
      mesh.parent = wheel
        ? this.axleNode(pivot, parts, scene)
        : spin
          ? this.rotorNode(spin, scene)
          : hinge
            ? this.hingeNode(hinge, scene)
            : leaf === "front" || leaf === "back"
              ? this.coverNode(leaf, pivot, scene)
              : this.root;
      if (glow || (alpha ?? 1) < 1) continue; // light sources and glass don't cast shadows
      set.castShadow(mesh);
      // A normal outline would be thicker than a book's covers.
      style.finish(mesh, leaf ? 0.0025 : undefined);
    }
  }

  private coverNode(side: "front" | "back", spine: Vec3, scene: Scene): TransformNode {
    if (!this.covers) {
      const node = (name: string) => {
        const cover = new TransformNode(`${this.root.name} ${name}`, scene);
        cover.position.set(...spine);
        cover.parent = this.root;
        return cover;
      };
      this.covers = { front: node("front"), back: node("back") };
    }
    return this.covers[side];
  }

  /** Makes a page from strips that are joined in a row, so that it can bend. */
  private addPage(part: Part, bounds: PropPlan["bounds"], scene: Scene, style: Style): void {
    const [width, height, depth] = part.size;
    const strip = width / PAGE_STRIPS;
    let parent = this.root;
    for (let i = 0; i < PAGE_STRIPS; i++) {
      const node = new TransformNode(`${this.root.name} page ${i}`, scene);
      node.position.set(...(i === 0 ? spineOf(bounds) : ([strip, 0, 0] as Vec3)));
      node.parent = parent;
      const size: Vec3 = [strip * 1.03, height, depth];
      const mesh = buildPart({ ...part, size, at: [strip / 2, 0, 0] }, scene, style.boxy)[0]!;
      mesh.material = style.material({ color: part.color });
      mesh.parent = node;
      this.page.push(node);
      parent = node;
    }
    this.page[0]?.setEnabled(false);
  }

  /** Opens a book and turns its page. Without anything, it's closed. */
  read({ open, page }: Pick<Reading, "open" | "page"> = { open: 0, page: 0 }): void {
    if (!this.covers) return;
    const { front, back } = coverAngles(open);
    this.covers.front.rotation.z = front;
    this.covers.back.rotation.z = back;
    this.page[0]?.setEnabled(page > 0 && page < 1);
    let before = 0;
    pageAngles(page).forEach((angle, i) => {
      this.page[i]!.rotation.z = angle - before;
      before = angle;
    });
  }

  private hingeNode(hinge: Hinge, scene: Scene): TransformNode {
    const key = JSON.stringify(hinge);
    const existing = this.hinges.find((item) => JSON.stringify(item.hinge) === key);
    if (existing) return existing.node;
    const node = new TransformNode(`${this.root.name} hinge`, scene);
    node.position.set(...hinge.at);
    node.parent = this.root;
    this.hinges.push({ node, hinge });
    return node;
  }

  private rotorNode({ at, axis }: NonNullable<Part["spin"]>, scene: Scene): TransformNode {
    const key = JSON.stringify([at, axis]);
    let rotor = this.rotors.find((item) => item.key === key);
    if (!rotor) {
      const node = new TransformNode(`${this.root.name} rotor`, scene);
      node.position.set(...at);
      node.parent = this.root;
      rotor = { node, key, axis };
      this.rotors.push(rotor);
    }
    return rotor.node;
  }

  private axleNode(at: Part["at"], parts: readonly Part[], scene: Scene): TransformNode {
    const radius = Math.max(...parts.map(({ size }) => Math.max(...size))) / 2;
    const key = JSON.stringify(at);
    let axle = this.axles.find((item) => item.key === key);
    if (!axle) {
      const node = new TransformNode(`${this.root.name} axle`, scene);
      node.position.set(...at);
      node.parent = this.root;
      axle = { node, key, radius };
      this.axles.push(axle);
    }
    // The tire is the largest part, and it's what touches the ground.
    axle.radius = Math.max(axle.radius, radius);
    return axle.node;
  }

  /** Turns its wheels to match how far it has driven, in meters. */
  roll(distance: number): void {
    for (const { node, radius } of this.axles) node.rotation.x = distance / radius;
  }

  /** Turns its rotors and propellers. `seconds` is how long they have been turning. */
  spin(seconds: number): void {
    for (const { node, axis } of this.rotors) node.rotation[axis] = seconds * ROTOR_SPEED;
  }

  /** Opens its doors or lids. 0 is closed, and 1 or -1 is open. */
  swing(open: number, doors: Record<string, number> = {}): void {
    for (const { node, hinge } of this.hinges) {
      const amount = hinge.seat === undefined ? open : (doors[hinge.seat] ?? 0);
      node.rotation[hinge.axis] = (hinge.angle * amount * Math.PI) / 180;
    }
  }

  /** Moves it into a position and rotation that physics worked out. */
  tumble(x: number, y: number, z: number, rotation: Rotation, yaw: number, time: number): void {
    this.place(x, y, z, yaw, time);
    this.root.rotationQuaternion ??= new Quaternion();
    this.root.rotationQuaternion.set(...rotation);
  }

  /** Flies a kite from someone's hand. As it goes up, it turns to face the audience. */
  fly(
    hand: Vec3,
    { amount, offset, roll }: KiteState,
    { gripHeight, stringHeight = 0 }: Pick<PropPlan, "gripHeight" | "stringHeight">,
    yaw: number,
    time: number,
  ): void {
    const [x, y, z] = hand.map((v, i) => v + offset[i]!) as Vec3;
    this.place(x, y - gripHeight, z, Math.atan2(Math.sin(yaw), Math.cos(yaw)) * (1 - amount), time);
    this.root.rotation.z = roll;
    this.root.rotation.x = -0.35 * amount;
    this.root.computeWorldMatrix(true);
    const knot = Vector3.TransformCoordinates(
      new Vector3(0, stringHeight, 0),
      this.root.getWorldMatrix(),
    );
    this.tie(new Vector3(...hand), knot);
  }

  /** Stretches a string between two points, or hides it. */
  tie(from?: Vector3, to?: Vector3): void {
    if (!from || !to) {
      this.string?.setEnabled(false);
      return;
    }
    if (!this.string) {
      this.string = CreateCylinder(
        `${this.root.name} string`,
        { height: 1, diameter: 0.014, tessellation: 6 },
        this.scene,
      );
      this.string.material = this.style.material({ color: "#f3eee4" });
      this.string.rotationQuaternion = new Quaternion();
    }
    const along = to.subtract(from);
    const length = along.length();
    this.string.setEnabled(true);
    this.string.position.copyFrom(from).addInPlace(along.scale(0.5));
    this.string.scaling.y = length;
    Quaternion.FromUnitVectorsToRef(
      Vector3.Up(),
      along.scale(1 / Math.max(length, 1e-6)),
      this.string.rotationQuaternion!,
    );
  }

  /** Each flame is a few overlapping tongues, which all move differently. */
  private addFlame(part: Part, scene: Scene, style: Style): void {
    const [w, h, d] = part.size;
    const tongues = h > 0.3 ? 4 : 1;
    for (let i = 0; i < tongues; i++) {
      const scale = i === 0 ? 1 : 0.5 + hash(i * 13 + Math.round(h * 100)) * 0.25;
      const angle = (i / Math.max(1, tongues - 1)) * Math.PI * 2;
      const spread = i === 0 ? 0 : w * 0.3;
      const size: Part["size"] = [w * scale, h * scale, d * scale];
      // Built standing on its base, so that stretching it only moves the tip.
      const at: Part["at"] = [0, size[1] / 2, 0];
      const pieces = buildPart({ ...part, size, at }, scene, style.boxy);
      const mesh = Mesh.MergeMeshes(pieces, true, true)!;
      mesh.material = style.material({ color: part.color, glow: true });
      mesh.position.set(
        part.at[0] + Math.cos(angle) * spread,
        part.at[1] - h / 2,
        part.at[2] + Math.sin(angle) * spread,
      );
      mesh.parent = this.root;
      this.flames.push({ mesh, seed: this.flames.length * 2.7 + 1 });
    }
  }

  /** Moves it into place, along with anything that moves by itself. */
  place(x: number, y: number, z: number, yaw: number, time: number, tip = 0): void {
    this.root.position.set(x, y, z);
    this.yaw = yaw;
    // If this were set, the angles below would be ignored.
    this.root.rotationQuaternion = null;
    this.root.rotation.set(tip, yaw, 0);
    if (this.sways) {
      const wind = Math.sin(time * 0.9 + this.seed) + 0.5 * Math.sin(time * 1.7 + this.seed * 2);
      this.root.rotation.z = 0.011 * wind;
      this.root.rotation.x = 0.006 * Math.sin(time * 1.1 + this.seed);
    }
    for (const { mesh, seed } of this.flames) {
      const wave = (rate: number, offset: number) => Math.sin(time * rate + seed * offset);
      mesh.scaling.y = 1 + 0.17 * wave(8.5, 1) + 0.1 * wave(14.3, 2.1);
      mesh.scaling.x = mesh.scaling.z = 1 - 0.08 * wave(8.5, 1) + 0.06 * wave(11.7, 3);
      mesh.rotation.set(0.1 * wave(6.1, 1.6), time * 0.8 + seed, 0.12 * wave(7.3, 2.4));
    }
  }

  /** Where its flame is in the world. */
  flamePosition(result: Vector3): void {
    const { x, y, z } = this.root.position;
    const { yaw } = this;
    const { x: fx, y: fy, z: fz } = this.flameAt;
    result.set(
      x + fx * Math.cos(yaw) + fz * Math.sin(yaw),
      y + fy,
      z - fx * Math.sin(yaw) + fz * Math.cos(yaw),
    );
  }

  basePosition(result: Vector3): void {
    result.copyFrom(this.root.position);
  }

  dispose(): void {
    this.string?.dispose();
    this.root.dispose();
  }
}

/** The line that a book's covers turn around, which is halfway up its left edge. */
const spineOf = ({ min, max }: PropPlan["bounds"]): Vec3 => [min[0], (min[1] + max[1]) / 2, 0];

/** Makes the meshes for a part. They have their final positions, but no material yet. */
function buildPart({ shape, size, at, turn }: Part, scene: Scene, boxy: boolean): Mesh[] {
  const [w, h, d] = size;
  const pieces: Mesh[] = [];
  if (shape === "box" || (boxy && shape !== "cone")) {
    pieces.push(buildBox(w, h, d, scene));
  } else if (boxy) {
    // A cone becomes three steps.
    for (const [i, scale] of [1, 0.66, 0.33].entries()) {
      const step = buildBox(w * scale, h / 3, d * scale, scene);
      step.position.y = ((i - 1) * h) / 3;
      step.bakeCurrentTransformIntoVertices();
      pieces.push(step);
    }
  } else {
    const mesh =
      shape === "sphere"
        ? CreateSphere("part", { segments: 12 }, scene)
        : CreateCylinder(
            "part",
            { diameterTop: shape === "cone" ? 0 : 1, tessellation: 24 },
            scene,
          );
    if (shape !== "sphere") mesh.scaling.y = 0.5; // cylinders start out 2 tall
    mesh.bakeCurrentTransformIntoVertices();
    mesh.scaling.set(w, h, d);
    mesh.bakeCurrentTransformIntoVertices();
    pieces.push(mesh);
  }

  for (const piece of pieces) {
    if (turn) piece.rotation[turn.axis] = (turn.angle * Math.PI) / 180;
    piece.position.set(...at);
    piece.bakeCurrentTransformIntoVertices();
  }
  return pieces;
}

/** A box whose texture stays the same size, however big the box is. */
function buildBox(width: number, height: number, depth: number, scene: Scene): Mesh {
  const side = (u: number, v: number) => new Vector4(0, 0, u, v);
  const faceUV = [
    side(width, height),
    side(width, height),
    side(depth, height),
    side(depth, height),
    side(width, depth),
    side(width, depth),
  ];
  return CreateBox("part", { width, height, depth, faceUV, wrap: true }, scene);
}
