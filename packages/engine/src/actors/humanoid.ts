import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { GLTFLoaderAnimationStartMode } from "@babylonjs/loaders/glTF/glTFFileLoader";
import "@babylonjs/loaders/glTF/2.0/glTFLoader";
import { ClipBlender } from "../animation/clipBlender";

/** PBR surfaces come out darker than the stage's standard materials under the same lights. */
const PBR_LIGHT_BOOST = 2.3;

export interface Humanoid {
  /** Placed at the character's feet, facing +Z. */
  root: TransformNode;
  meshes: AbstractMesh[];
  clips: ClipBlender;
}

export async function loadHumanoid(scene: Scene, url: string): Promise<Humanoid> {
  const container = await LoadAssetContainerAsync(url, scene, {
    pluginExtension: ".glb",
    pluginOptions: { gltf: { animationStartMode: GLTFLoaderAnimationStartMode.NONE } },
  });
  container.addAllToScene();

  const root = new TransformNode("actor", scene);
  for (const node of container.rootNodes) node.parent = root;
  for (const mesh of container.meshes) {
    // Skinning moves vertices outside the rest-pose bounds that culling would use.
    mesh.alwaysSelectAsActiveMesh = true;
  }
  for (const material of container.materials) {
    if (material instanceof PBRMaterial) material.directIntensity = PBR_LIGHT_BOOST;
  }
  return { root, meshes: container.meshes, clips: new ClipBlender(container.animationGroups) };
}
