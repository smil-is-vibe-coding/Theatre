import { Vector4 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { Part } from "@theatre/assets";
import type { PropPlan } from "@theatre/director";
import type { Style } from "../materials/style";
import type { SetDesign } from "../world/set";

/** An object on the set, built from its parts. */
export class Prop {
  private readonly root: TransformNode;

  constructor(plan: PropPlan, scene: Scene, style: Style, set: SetDesign) {
    this.root = new TransformNode(`prop ${plan.id}`, scene);

    // Parts with the same surface become one mesh, which is much faster to draw.
    const surfaces = new Map<string, Part[]>();
    for (const part of plan.parts) {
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
    this.root.position.set(plan.x, 0, plan.z);
    this.root.rotation.y = plan.yaw;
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
