import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import type { Sky, World } from "@theatre/director";
import type { Style } from "../materials/style";
import { hash, paintTexture } from "../materials/textures";
import { buildBackdrop } from "./backdrop";
import { buildStreet } from "./street";
import { createLighting, matte, type Lighting, type SetDesign } from "./set";

type Outdoors = Extract<World, { environment: "outdoor" }>;

const GROUND_SIZE = 240;
/** The ground's texture repeats after this many meters. */
const TILE = 8;

/** Each ground's colour, and how much its shade varies. */
const GROUNDS: Record<Outdoors["ground"], { color: string; vary: number; slabs?: boolean }> = {
  grass: { color: "#79ab55", vary: 0.2 },
  dirt: { color: "#9a7350", vary: 0.18 },
  sand: { color: "#e3cf9c", vary: 0.09 },
  snow: { color: "#edf3f8", vary: 0.05 },
  stone: { color: "#a3a5a6", vary: 0.1, slabs: true },
  road_asphalt: { color: "#5b5e63", vary: 0.16 },
  water: { color: "#4a97c4", vary: 0.1 },
};

const SKIES: Record<
  Sky,
  { top: string; horizon: string } & Pick<Lighting, "ambient" | "key" | "shadow">
> = {
  day_clear: {
    top: "#4f9be0",
    horizon: "#cfe8f7",
    ambient: { intensity: 0.5, color: "#e6f1ff", ground: "#75806a" },
    key: { intensity: 0.68, color: "#fff3d9", from: [-9, 17, 12] },
    shadow: 0.2,
  },
  day_cloudy: {
    top: "#9fb0bd",
    horizon: "#dbe2e6",
    ambient: { intensity: 0.66, color: "#eaf0f5", ground: "#7c8084" },
    key: { intensity: 0.34, color: "#f4f6f8", from: [-7, 19, 10] },
    shadow: 0.35,
  },
  sunrise: {
    top: "#8fa9dd",
    horizon: "#ffd9b3",
    ambient: { intensity: 0.6, color: "#ffeadf", ground: "#8b8492" },
    key: { intensity: 0.74, color: "#ffe0b0", from: [13, 12, 11] },
    shadow: 0.28,
  },
  sunset: {
    top: "#5b5a9c",
    horizon: "#ffb072",
    ambient: { intensity: 0.46, color: "#ffd0ba", ground: "#6b5468" },
    key: { intensity: 0.66, color: "#ffa563", from: [-15, 10, 10] },
    shadow: 0.2,
  },
  night: {
    top: "#101a45",
    horizon: "#2d3d6e",
    ambient: { intensity: 0.66, color: "#b3c1f2", ground: "#4a527d" },
    key: { intensity: 0.62, color: "#cddaff", from: [8, 15, 14] },
    shadow: 0.25,
  },
};

/** Cool, dim moonlight, so that warm firelight stands out. */
const FIRELIT_NIGHT: (typeof SKIES)[Sky] = {
  top: "#070c24",
  horizon: "#182348",
  ambient: { intensity: 0.4, color: "#8fa3e6", ground: "#2a3157" },
  key: { intensity: 0.34, color: "#a9c0ff", from: [-8, 15, 6] },
  shadow: 0.3,
};

/** Dim, but bright enough to see faces. Crystals and lava stand out. */
const CAVE: (typeof SKIES)[Sky] = {
  top: "#10131d",
  horizon: "#171b28",
  ambient: { intensity: 0.62, color: "#b9c6e6", ground: "#4d4a58" },
  key: { intensity: 0.6, color: "#ffe2b8", from: [6, 12, 16] },
  shadow: 0.35,
};

/** Open ground under a sky. */
export function buildOutdoors(
  scene: Scene,
  { ground, sky, backdrop, weather, street, biome }: Outdoors,
  style: Style,
  /** Whether a fire lights the scene. At night, everything else is then darker. */
  hasFire: boolean,
): SetDesign {
  // It can't rain or snow from a clear daytime sky.
  const cloudy = weather !== "none" && sky !== "night" && sky !== "sunset";
  const { top, horizon, ...light } =
    biome === "cave"
      ? CAVE
      : hasFire && sky === "night"
        ? FIRELIT_NIGHT
        : SKIES[cloudy ? "day_cloudy" : sky];
  const haze = Color3.FromHexString(horizon);
  scene.clearColor = Color4.FromColor3(haze);
  // Fades the far edge of the ground into the sky.
  scene.fogMode = Scene.FOGMODE_LINEAR;
  scene.fogColor = haze;
  scene.fogStart = 35;
  scene.fogEnd = 110;

  const { color, vary, slabs } = GROUNDS[ground];
  const plane = CreateGround("ground", { width: GROUND_SIZE, height: GROUND_SIZE }, scene);
  const earth = matte(scene, "ground", Color3.FromHexString(color));
  // Voxel ground has 8 pixels per meter, so that each one is easy to see.
  const pixels = style.boxy ? TILE * 8 : 512;
  const texture = paintTexture(
    scene,
    pixels,
    pixels,
    (x, y) => {
      const at = (size: number) => {
        const cells = pixels / size;
        return hash(
          (Math.floor(y / size) % cells) * 977 + (Math.floor(x / size) % cells) * 13 + size,
        );
      };
      const meter = pixels / TILE;
      const edge = slabs && (x % meter < meter / 24 || y % meter < meter / 24);
      // Voxel ground is laid out in large two-tone tiles, like the rest of that style.
      const tile = (Math.floor(x / 4) + Math.floor(y / 4)) % 2;
      const noise = style.boxy ? tile * 0.5 : at(1) * 0.5 + at(4) * 0.3 + at(8) * 0.2;
      const shade = (1 - vary * noise) * (edge ? 0.72 : 1);
      return [shade, shade, shade];
    },
    style.boxy,
  );
  texture.uScale = GROUND_SIZE / TILE;
  texture.vScale = GROUND_SIZE / TILE;
  earth.diffuseTexture = texture;
  // Block worlds have their own ground. This one is under it, to hide the edge of the world.
  if (biome !== "none") plane.position.y = -6.5;
  plane.material = earth;
  plane.receiveShadows = true;

  const dome = CreateSphere(
    "sky",
    { diameter: 520, segments: 24, sideOrientation: Mesh.BACKSIDE },
    scene,
  );
  const [high, low] = [Color3.FromHexString(top), haze];
  const gradient = paintTexture(scene, 4, 512, (_, y) => {
    // The horizon is halfway up the texture. The colour changes fastest just above it.
    const height = Math.abs(y / 511 - 0.5) * 2;
    const mixed = Color3.Lerp(low, high, Math.min(1, height * 1.7) ** 0.75);
    return [mixed.r, mixed.g, mixed.b];
  });
  const air = new StandardMaterial("sky", scene);
  air.disableLighting = true;
  air.emissiveTexture = gradient;
  air.fogEnabled = false;
  dome.material = air;
  dome.infiniteDistance = true;
  dome.isPickable = false;

  const distance = buildBackdrop(scene, backdrop, sky, haze);
  const lighting = createLighting(scene, { ...light, reach: [13, 11] });
  const roads = buildStreet(scene, street, sky, lighting.castShadow);

  return {
    castShadow: lighting.castShadow,
    setMarks() {}, // tape belongs on a stage
    dispose() {
      for (const item of [plane, dome, earth, air, texture, gradient, distance, roads, lighting]) {
        item.dispose();
      }
    },
  };
}
