import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateRibbon } from "@babylonjs/core/Meshes/Builders/ribbonBuilder";
import { Scene } from "@babylonjs/core/scene";
import { hash, paintTexture } from "../materials/textures";
import { createLighting, matte, type SetDesign } from "./set";

/** The floor's texture covers `tile` meters each way, and repeats. */
const FLOOR = { width: 24, depth: 16, z: 5, tile: { width: 16, depth: 8 }, plankWidth: 0.25 };
const CURTAIN = { z: -2.6, height: 7, foldWidth: 0.42, foldDepth: 0.13 };

/** A small theatre stage: plank floor, curtain, and stage lighting. */
export function buildStage(scene: Scene): SetDesign {
  scene.clearColor = new Color4(0.035, 0.022, 0.03, 1);
  scene.fogMode = Scene.FOGMODE_NONE;

  const floor = CreateGround("floor", { width: FLOOR.width, height: FLOOR.depth }, scene);
  floor.position.z = FLOOR.z;
  const wood = matte(scene, "wood", Color3.White());
  const planks = plankTexture(scene);
  wood.diffuseTexture = planks;
  wood.specularColor = new Color3(0.06, 0.05, 0.04);
  wood.specularPower = 24;
  floor.material = wood;
  floor.receiveShadows = true;

  const curtain = createCurtain(scene);
  const velvet = matte(scene, "velvet", Color3.FromHexString("#a3182b"));
  velvet.backFaceCulling = false;
  curtain.material = velvet;

  // Crossed strips of tape, like the spike marks that show actors where to stand.
  const tape = matte(scene, "tape", Color3.FromHexString("#f4ead2"));
  let strips: AbstractMesh[] = [];

  const lighting = createLighting(scene, {
    ambient: { intensity: 0.42, color: "#ffe9d2", ground: "#5a4048" },
    key: { intensity: 0.75, color: "#fff1dc", from: [-3.4, 7.6, 4.9] },
    shadow: 0.25,
    reach: [7, 5],
  });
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

  return {
    castShadow: lighting.castShadow,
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
    dispose() {
      for (const mesh of [floor, curtain, ...strips]) mesh.dispose();
      for (const material of [wood, velvet, tape]) material.dispose();
      planks.dispose();
      wash.dispose();
      lighting.dispose();
    },
  };
}

/** Planks running across the stage, each with its own shade and staggered end joints. */
function plankTexture(scene: Scene): Texture {
  const size = 1024;
  const rows = size / (FLOOR.tile.depth / FLOOR.plankWidth);
  const board = 256; // pixels between end joints
  const texture = paintTexture(scene, size, size, (x, y) => {
    const plank = Math.floor(y / rows);
    const along = (x + Math.floor(hash(plank + 11) * board)) % size;
    const id = plank * 16 + Math.floor(along / board);
    const grain = hash(y * 131 + Math.floor(along / 48) * 7) * 0.07;
    const seam = y % rows < 1 || along % board < 1 ? 0.5 : 1;
    const shade = (0.8 + 0.2 * hash(id + 101) + grain) * seam;
    return [0.66 * shade, 0.44 * shade, 0.275 * shade];
  });
  texture.uScale = FLOOR.width / FLOOR.tile.width;
  texture.vScale = FLOOR.depth / FLOOR.tile.depth;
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
