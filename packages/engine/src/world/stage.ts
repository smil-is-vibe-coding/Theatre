import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateRibbon } from "@babylonjs/core/Meshes/Builders/ribbonBuilder";
import type { Scene } from "@babylonjs/core/scene";

/** The floor's texture covers `tile` meters each way, and repeats. */
const FLOOR = { width: 24, depth: 16, z: 5, tile: { width: 16, depth: 8 }, plankWidth: 0.25 };
const CURTAIN = { z: -2.6, height: 7, foldWidth: 0.42, foldDepth: 0.13 };

export interface Stage {
  castShadow(mesh: AbstractMesh): void;
  /** Tapes a cross on the floor at each position, replacing any that are already there. */
  setMarks(marks: { x: number; z: number }[]): void;
}

/** A small theatre stage: plank floor, curtain, and stage lighting. */
export function buildStage(scene: Scene): Stage {
  scene.clearColor = new Color4(0.035, 0.022, 0.03, 1);

  const floor = CreateGround("floor", { width: FLOOR.width, height: FLOOR.depth }, scene);
  floor.position.z = FLOOR.z;
  const wood = matte(scene, "wood", Color3.White());
  wood.diffuseTexture = plankTexture(scene);
  wood.specularColor = new Color3(0.06, 0.05, 0.04);
  wood.specularPower = 24;
  floor.material = wood;

  const curtain = createCurtain(scene);
  curtain.material = matte(scene, "velvet", Color3.FromHexString("#a3182b"));
  curtain.material.backFaceCulling = false;

  // Crossed strips of tape, like the spike marks that show actors where to stand.
  const tape = matte(scene, "tape", Color3.FromHexString("#f4ead2"));
  let strips: AbstractMesh[] = [];

  // StandardMaterial clamps its total light to 1 before applying colour. If the lights on the
  // floor add up to more than that even in shade, shadows disappear.
  const ambient = new HemisphericLight("ambient", new Vector3(0, 1, 0.4), scene);
  ambient.intensity = 0.42;
  ambient.diffuse = Color3.FromHexString("#ffe9d2");
  ambient.groundColor = Color3.FromHexString("#5a4048");
  ambient.specular = Color3.Black();

  const key = new DirectionalLight("key", new Vector3(0.45, -1, -0.65).normalize(), scene);
  key.position = new Vector3(-3, 7, 5);
  key.intensity = 0.75;
  key.diffuse = Color3.FromHexString("#fff1dc");
  // A fixed shadow volume: fitting it to the actor every frame makes shadow edges shimmer.
  key.autoUpdateExtends = false;
  key.autoCalcShadowZBounds = false;
  key.orthoLeft = -7;
  key.orthoRight = 7;
  key.orthoTop = 5;
  key.orthoBottom = -5;
  key.shadowMinZ = 0.5;
  key.shadowMaxZ = 18;

  const wash = new SpotLight(
    "wash",
    new Vector3(0, 5.5, 3.5),
    new Vector3(0, -0.55, -1).normalize(),
    2.6,
    3,
    scene,
  );
  wash.intensity = 0.7;
  wash.diffuse = Color3.FromHexString("#ffc9a0");
  wash.specular = Color3.Black();
  wash.includedOnlyMeshes = [curtain];

  const shadows = new ShadowGenerator(2048, key);
  shadows.usePercentageCloserFiltering = true;
  shadows.bias = 0.002;
  shadows.normalBias = 0.01;
  shadows.setDarkness(0.25);
  floor.receiveShadows = true;

  return {
    castShadow(mesh) {
      shadows.addShadowCaster(mesh);
      mesh.receiveShadows = true;
    },
    setMarks(marks) {
      for (const strip of strips) strip.dispose();
      strips = marks.flatMap(({ x, z }) =>
        [Math.PI / 4, -Math.PI / 4].map((angle) => {
          const strip = CreateBox("mark", { width: 0.34, height: 0.004, depth: 0.045 }, scene);
          strip.position.set(x, 0.002, z);
          strip.rotation.y = angle;
          strip.material = tape;
          strip.receiveShadows = true;
          return strip;
        }),
      );
    },
  };
}

function matte(scene: Scene, name: string, color: Color3): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = color;
  material.specularColor = Color3.Black();
  return material;
}

/** Repeatable value in 0..1 for an integer. */
function hash(n: number): number {
  const x = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  const y = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((y ^ (y >>> 15)) >>> 0) / 0xffffffff;
}

/** Planks running across the stage, each with its own shade and staggered end joints. */
function plankTexture(scene: Scene): RawTexture {
  const width = 1024;
  const height = 1024;
  const planks = FLOOR.tile.depth / FLOOR.plankWidth;
  const rows = height / planks;
  const board = 256; // pixels between end joints
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const plank = Math.floor(y / rows);
    const shift = Math.floor(hash(plank + 11) * board);
    for (let x = 0; x < width; x++) {
      const along = (x + shift) % width;
      const id = plank * 16 + Math.floor(along / board);
      const grain = hash(y * 131 + Math.floor(along / 48) * 7) * 0.07;
      const seam = y % rows < 1 || along % board < 1 ? 0.5 : 1;
      const shade = (0.8 + 0.2 * hash(id + 101) + grain) * seam;
      const i = (y * width + x) * 4;
      data[i] = Math.min(255, 168 * shade);
      data[i + 1] = Math.min(255, 112 * shade);
      data[i + 2] = Math.min(255, 70 * shade);
      data[i + 3] = 255;
    }
  }

  const texture = RawTexture.CreateRGBATexture(
    data,
    width,
    height,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.uScale = FLOOR.width / FLOOR.tile.width;
  texture.vScale = FLOOR.depth / FLOOR.tile.depth;
  texture.anisotropicFilteringLevel = 8;
  return texture;
}

function createCurtain(scene: Scene): AbstractMesh {
  const columns = 720;
  const path = (y: number, flare: number) =>
    Array.from({ length: columns + 1 }, (_, i) => {
      const x = (i / columns - 0.5) * FLOOR.width;
      const fold = (x / CURTAIN.foldWidth) * Math.PI * 2;
      const depth = Math.sin(fold + 0.6 * Math.sin(x * 1.7)) * CURTAIN.foldDepth * flare;
      return new Vector3(x, y, CURTAIN.z + depth);
    });
  return CreateRibbon(
    "curtain",
    { pathArray: [path(0.01, 1.15), path(CURTAIN.height, 0.7)] },
    scene,
  );
}
