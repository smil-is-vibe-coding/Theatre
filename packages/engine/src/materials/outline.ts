import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";

/** Moves every vertex outward, along its normal. */
class InflatePlugin extends MaterialPluginBase {
  constructor(
    material: StandardMaterial,
    private readonly width: number,
  ) {
    super(material, "Inflate", 200, undefined, true, true);
  }

  override getClassName(): string {
    return "InflatePlugin";
  }

  override getUniforms() {
    return {
      ubo: [{ name: "inflateBy", size: 1, type: "float" }],
      vertex: "uniform float inflateBy;",
    };
  }

  override bindForSubMesh(buffer: { updateFloat(name: string, value: number): void }): void {
    buffer.updateFloat("inflateBy", this.width);
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType !== "vertex") return null;
    return { CUSTOM_VERTEX_UPDATE_POSITION: "positionUpdated += normalize(normal) * inflateBy;" };
  }
}

/**
 * Draws only the far side of a slightly larger copy of a mesh, so it shows as an outline.
 *
 * Babylon has outlines built in, but they don't suit us. Its ready check doesn't wait for their
 * shader, so early frames can lack them. They also fill in the depth buffer around each mesh,
 * which hides small details close to its surface, such as eyes.
 */
export function createOutlineMaterial(scene: Scene, width: number): StandardMaterial {
  const material = new StandardMaterial("outline", scene);
  // Lighting has no effect on black, but turning it off would also leave out the normals.
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.FromHexString("#2b1f33");
  material.cullBackFaces = false;
  new InflatePlugin(material, width);
  return material;
}
