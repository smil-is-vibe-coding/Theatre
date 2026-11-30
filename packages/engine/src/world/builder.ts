import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import { matte } from "./set";

type Size = [number, number, number];

interface Look {
  /** Gives off its own light, so lights and shadows don't change it. */
  glow?: boolean;
  /** Whether mist in the distance covers it. */
  fog?: boolean;
}

/** Builds scenery from simple shapes. Shapes that look the same become one mesh, to draw fast. */
export class SceneryBuilder {
  private readonly groups = new Map<string, { look: Look; color: string; meshes: Mesh[] }>();

  constructor(private readonly scene: Scene) {}

  box(color: string, [width, height, depth]: Size, at: Size, look: Look = {}): Mesh {
    return this.add(color, CreateBox("scenery", { width, height, depth }, this.scene), at, look);
  }

  /** Pointed at the top. With few `sides`, it looks like a mountain. */
  cone(color: string, [width, height]: [number, number], at: Size, sides: number, look: Look = {}) {
    const mesh = CreateCylinder(
      "scenery",
      { height, diameterTop: 0, diameterBottom: width, tessellation: sides },
      this.scene,
    );
    return this.add(color, mesh, at, look);
  }

  ball(color: string, [width, height, depth]: Size, at: Size, look: Look = {}): Mesh {
    const mesh = CreateSphere(
      "scenery",
      { diameterX: width, diameterY: height, diameterZ: depth, segments: 12 },
      this.scene,
    );
    return this.add(color, mesh, at, look);
  }

  /** A flat shape that can be seen from both sides. Its points go around a shape with no dents. */
  flat(color: string, points: readonly [x: number, y: number][], at: Size, look: Look = {}): Mesh {
    const mesh = new Mesh("scenery", this.scene);
    const data = new VertexData();
    data.positions = points.flatMap(([x, y]) => [x, y, 0]);
    data.normals = points.flatMap(() => [0, 0, 1]);
    data.uvs = points.flatMap(() => [0, 0]);
    data.indices = points.slice(2).flatMap((_, i) => [0, i + 1, i + 2, 0, i + 2, i + 1]);
    data.applyToMesh(mesh);
    return this.add(color, mesh, at, look);
  }

  private add(color: string, mesh: Mesh, at: Size, look: Look): Mesh {
    mesh.position.set(...at);
    const key = JSON.stringify([color, look]);
    const group = this.groups.get(key) ?? { look, color, meshes: [] };
    group.meshes.push(mesh);
    this.groups.set(key, group);
    return mesh;
  }

  /** Call this once everything has been added. */
  finish(): { meshes: Mesh[]; dispose(): void } {
    const meshes: Mesh[] = [];
    const materials: StandardMaterial[] = [];
    for (const { color, look, meshes: parts } of this.groups.values()) {
      const material = matte(this.scene, "scenery", Color3.FromHexString(color));
      if (look.glow) {
        material.emissiveColor = material.diffuseColor;
        material.disableLighting = true;
      }
      material.fogEnabled = look.fog ?? true;
      const merged = Mesh.MergeMeshes(parts, true, true);
      if (!merged) continue;
      merged.material = material;
      merged.isPickable = false;
      merged.receiveShadows = !look.glow;
      meshes.push(merged);
      materials.push(material);
    }
    return {
      meshes,
      dispose() {
        for (const item of [...meshes, ...materials]) item.dispose();
      },
    };
  }
}
