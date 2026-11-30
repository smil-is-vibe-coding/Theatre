import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { Part } from "@theatre/assets";
import type { PropPlan } from "@theatre/director";
import type { Style } from "../materials/style";
import { hash } from "../materials/textures";
import type { SetDesign } from "../world/set";

/** An object on the set, built from its parts. */
export class Prop {
  private readonly root: TransformNode;
  /** These move by themselves, so they can't be joined to the rest. */
  private readonly flames: { mesh: Mesh; seed: number }[] = [];
  private readonly flameAt: Vector3;
  private readonly sways: boolean;
  private readonly seed: number;

  constructor(
    plan: Pick<PropPlan, "id" | "parts" | "life">,
    scene: Scene,
    style: Style,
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
      const key = `${part.color} ${part.glow ?? false} ${part.alpha ?? 1}`;
      surfaces.set(key, [...(surfaces.get(key) ?? []), part]);
    }
    for (const parts of surfaces.values()) {
      const pieces = parts.flatMap((part) => buildPart(part, scene, style.boxy));
      const mesh = Mesh.MergeMeshes(pieces, true, true);
      if (!mesh) throw new Error(`Could not build ${plan.id}`);
      const { color, glow, alpha } = parts[0]!;
      mesh.name = plan.id;
      mesh.material = style.material({ color, glow, alpha });
      mesh.parent = this.root;
      if (glow || (alpha ?? 1) < 1) continue; // light sources and glass don't cast shadows
      set.castShadow(mesh);
      style.finish(mesh);
    }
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
    const yaw = this.root.rotation.y;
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
    this.root.dispose();
  }
}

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
