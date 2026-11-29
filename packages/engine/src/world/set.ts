import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

/** Everything around the cast and the props: the ground, the background and the lights. */
export interface SetDesign {
  castShadow(mesh: AbstractMesh): void;
  /** Marks positions on the floor, replacing any marks that are already there. */
  setMarks(marks: { x: number; z: number }[]): void;
  dispose(): void;
}

export interface Lighting {
  ambient: { intensity: number; color: string; ground: string };
  key: {
    intensity: number;
    color: string;
    /** Where the light comes from. It points at the middle of the set. */
    from: [number, number, number];
  };
  /** How dark shadows are: 0 is black and 1 is invisible. */
  shadow: number;
  /** Half the width and half the height of the area that has shadows, in meters. */
  reach: [number, number];
}

/** Main and fill lights, with shadows that cover a fixed area. */
export function createLighting(scene: Scene, { ambient, key, shadow, reach }: Lighting) {
  // StandardMaterial clamps its total light to 1 before applying colour. If the lights on the
  // floor add up to more than that even in shade, shadows disappear.
  const fill = new HemisphericLight("ambient", new Vector3(0, 1, 0.4), scene);
  fill.intensity = ambient.intensity;
  fill.diffuse = Color3.FromHexString(ambient.color);
  fill.groundColor = Color3.FromHexString(ambient.ground);
  fill.specular = Color3.Black();

  const position = new Vector3(...key.from);
  const main = new DirectionalLight("key", position.negate().normalize(), scene);
  main.position = position;
  main.intensity = key.intensity;
  main.diffuse = Color3.FromHexString(key.color);
  // A fixed shadow volume: fitting it to the cast every frame makes shadow edges shimmer.
  main.autoUpdateExtends = false;
  main.autoCalcShadowZBounds = false;
  [main.orthoRight, main.orthoTop] = reach;
  [main.orthoLeft, main.orthoBottom] = [-reach[0], -reach[1]];
  main.shadowMinZ = 0.5;
  main.shadowMaxZ = position.length() * 2.2;

  const shadows = new ShadowGenerator(2048, main);
  shadows.usePercentageCloserFiltering = true;
  shadows.bias = 0.002;
  shadows.normalBias = 0.01;
  shadows.setDarkness(shadow);

  return {
    castShadow(mesh: AbstractMesh) {
      shadows.addShadowCaster(mesh);
      mesh.receiveShadows = true;
    },
    dispose() {
      shadows.dispose();
      main.dispose();
      fill.dispose();
    },
  };
}

export function matte(scene: Scene, name: string, color: Color3): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = color;
  material.specularColor = Color3.Black();
  return material;
}
