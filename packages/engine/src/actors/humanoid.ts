import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { GLTFLoaderAnimationStartMode } from "@babylonjs/loaders/glTF/glTFFileLoader";
import "@babylonjs/loaders/glTF/2.0/glTFLoader";
import type { ActorLook, ActorState } from "@theatre/director";
import { ClipBlender } from "../animation/clipBlender";
import type { Stage } from "../world/stage";

/** PBR surfaces come out darker than the stage's standard materials under the same lights. */
const PBR_LIGHT_BOOST = 2.3;

/**
 * Which of the model's materials each part of a look recolours. Each material has a tint that
 * multiplies the new colour, so blush and trim stay related to the surface they sit on.
 */
const LOOK_MATERIALS: Record<keyof ActorLook, Record<string, Color3>> = {
  skin: { skin: Color3.White(), blush: new Color3(1, 0.68, 0.74) },
  hair: { hair: Color3.White() },
  top: { hoodie: Color3.White(), trim: new Color3(0.7, 0.7, 0.7) },
  bottom: { trousers: Color3.White() },
  shoes: { shoes: Color3.White() },
};

/** Loads the model once. Any number of characters can then be made from it instantly. */
export function loadHumanoidModel(scene: Scene, url: string): Promise<AssetContainer> {
  return LoadAssetContainerAsync(url, scene, {
    pluginExtension: ".glb",
    pluginOptions: { gltf: { animationStartMode: GLTFLoaderAnimationStartMode.NONE } },
  });
}

/** One character on stage, with its own skeleton and materials. */
export class Humanoid {
  /** Placed at the character's feet, facing +Z. */
  private readonly root: TransformNode;
  private readonly entries;
  private readonly materials = new Map<string, { material: PBRMaterial; original: Color3 }>();
  private readonly clips: ClipBlender;

  constructor(model: AssetContainer, scene: Scene, stage: Stage, id: string) {
    this.root = new TransformNode(`actor ${id}`, scene);
    // Clones keep their original names, so clips and materials can be found by name.
    this.entries = model.instantiateModelsToScene((name) => name, true, {
      doNotInstantiate: true,
    });
    for (const node of this.entries.rootNodes) node.parent = this.root;

    for (const mesh of this.root.getChildMeshes()) {
      // Skinning moves vertices outside the rest-pose bounds that culling would use.
      mesh.alwaysSelectAsActiveMesh = true;
      stage.castShadow(mesh);
      if (mesh.material instanceof PBRMaterial) {
        const { material } = mesh;
        material.directIntensity = PBR_LIGHT_BOOST;
        this.materials.set(material.name, { material, original: material.albedoColor.clone() });
      }
    }
    this.clips = new ClipBlender(this.entries.animationGroups);
  }

  setLook(look: ActorLook): void {
    for (const part of Object.keys(LOOK_MATERIALS) as (keyof ActorLook)[]) {
      const hex = look[part];
      for (const [name, tint] of Object.entries(LOOK_MATERIALS[part])) {
        const entry = this.materials.get(name);
        if (!entry) throw new Error(`The humanoid has no material called ${name}`);
        entry.material.albedoColor = hex
          ? Color3.FromHexString(hex).toLinearSpace().multiply(tint)
          : entry.original.clone();
      }
    }
  }

  pose({ x, z, yaw, clips }: ActorState): void {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = yaw;
    this.clips.apply(clips);
  }

  dispose(): void {
    this.entries.dispose();
    this.root.dispose();
    for (const { material } of this.materials.values()) material.dispose();
  }
}
