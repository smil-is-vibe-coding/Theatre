import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { Scene } from "@babylonjs/core/scene";
import { ROOM, type Room, type Sky, type World } from "@theatre/director";
import { hash, paintTexture } from "../materials/textures";
import { SceneryBuilder } from "./builder";
import { createLighting, matte, type Lighting, type SetDesign } from "./set";

type Indoors = Extract<World, { environment: "indoor" }>;

const { halfWidth, back, front, height } = ROOM;
const depth = front - back;
const middle = (front + back) / 2;

/** Each room's walls, the lower part of its walls if that's different, and its floor. */
const COLORS: Record<Room, { wall: string; lower?: string; floor: string; tiles?: boolean }> = {
  cafe: { wall: "#dcb995", lower: "#6f4a34", floor: "#8f6242" },
  classroom: { wall: "#efe6c9", lower: "#8fb3a0", floor: "#c08f5c" },
  office: { wall: "#dde4e8", floor: "#77828d" },
  living_room: { wall: "#d8c3a5", floor: "#a0724a" },
  bedroom: { wall: "#c3cde6", floor: "#b98d66" },
  kitchen: { wall: "#f1ead8", lower: "#b9d6d0", floor: "#ddd8cc", tiles: true },
  library: { wall: "#7d5a41", floor: "#69462f" },
};

/** The view outside the windows. */
const OUTSIDE: Record<Sky, [top: string, bottom: string]> = {
  day_clear: ["#7fbdf0", "#d8eefa"],
  day_cloudy: ["#aebdc8", "#dfe6ea"],
  sunrise: ["#b7b4e3", "#ffd3a6"],
  sunset: ["#86689f", "#ffa56b"],
  night: ["#0e1738", "#26365f"],
};

const DAYLIGHT: Omit<Lighting, "reach"> = {
  ambient: { intensity: 0.56, color: "#fff6e8", ground: "#85786f" },
  key: { intensity: 0.58, color: "#fff1d8", from: [-5, 11, 10] },
  shadow: 0.35,
};
/** Warm lamps, for when it's dark outside. */
const LAMPLIGHT: Omit<Lighting, "reach"> = {
  ambient: { intensity: 0.6, color: "#ffe0b8", ground: "#75605c" },
  key: { intensity: 0.6, color: "#ffcf98", from: [3, 11, 9] },
  shadow: 0.3,
};

const BOOKS = ["#a6493f", "#3f6f8f", "#d2a24c", "#4f7d5b", "#6d5588", "#d8cfbd"];
const LAMP = "#ffe2a3";

/** A closed room, with furniture and decorations along the back and side walls. */
export function buildIndoors(scene: Scene, { room, sky }: Indoors): SetDesign {
  const { wall, lower, floor: floorColor, tiles } = COLORS[room];
  scene.clearColor = Color4.FromColor3(Color3.FromHexString(wall));
  scene.fogMode = Scene.FOGMODE_NONE;

  const floor = CreateGround("floor", { width: halfWidth * 2, height: depth }, scene);
  floor.position.z = middle;
  const surface = matte(scene, "floor", Color3.FromHexString(floorColor));
  const pattern = paintTexture(scene, 512, 512, (x, y) => {
    if (tiles) {
      const joint = x % 128 < 3 || y % 128 < 3;
      const light = (Math.floor(x / 128) + Math.floor(y / 128)) % 2;
      const shade = joint ? 0.72 : light ? 1 : 0.86;
      return [shade, shade, shade];
    }
    // Planks that run from side to side, each with its own shade and ends.
    const plank = Math.floor(y / 32);
    const along = (x + Math.floor(hash(plank + 5) * 256)) % 512;
    const joint = y % 32 < 1 || along % 256 < 1;
    const shade =
      (0.82 + 0.18 * hash(plank * 8 + Math.floor(along / 256))) * (joint ? 0.72 : 1) +
      0.03 * hash(y * 37 + Math.floor(along / 24));
    return [shade, shade, shade];
  });
  pattern.uScale = (halfWidth * 2) / 2;
  pattern.vScale = depth / 2;
  surface.diffuseTexture = pattern;
  floor.material = surface;
  floor.receiveShadows = true;

  // It faces down, so a camera above it can see into the room.
  const ceiling = CreateGround("ceiling", { width: halfWidth * 2, height: depth }, scene);
  ceiling.position.set(0, height, middle);
  ceiling.rotation.z = Math.PI;
  const plaster = matte(scene, "ceiling", Color3.FromHexString("#efe9de"));
  plaster.emissiveColor = Color3.FromHexString("#4a4642");
  ceiling.material = plaster;

  const build = new SceneryBuilder(scene);
  const thick = 0.2;
  build.box(wall, [halfWidth * 2, height, thick], [0, height / 2, back - thick / 2]);
  build.box(wall, [halfWidth * 2, height, thick], [0, height / 2, front + thick / 2]);
  for (const side of [-1, 1]) {
    const x = side * (halfWidth + thick / 2);
    build.box(wall, [thick, height, depth + thick * 2], [x, height / 2, middle]);
  }
  const trim = lower ?? "#f4efe4";
  const trimHeight = lower ? 1.05 : 0.14;
  build.box(trim, [halfWidth * 2, trimHeight, 0.04], [0, trimHeight / 2, back + 0.02]);
  for (const side of [-1, 1]) {
    build.box(trim, [0.04, trimHeight, depth], [side * (halfWidth - 0.02), trimHeight / 2, middle]);
  }
  decorate(build, room, sky);
  const scenery = build.finish();

  const dark = sky === "night" || sky === "sunset";
  const lighting = createLighting(scene, { ...(dark ? LAMPLIGHT : DAYLIGHT), reach: [9, 8] });

  return {
    castShadow: lighting.castShadow,
    setMarks() {}, // tape belongs on a stage
    dispose() {
      for (const item of [floor, ceiling, surface, plaster, pattern, scenery, lighting]) {
        item.dispose();
      }
    },
  };
}

function decorate(build: SceneryBuilder, room: Room, sky: Sky): void {
  /** A box against the back wall, `deep` meters deep, with its middle at (x, y). */
  const onWall = (
    color: string,
    x: number,
    y: number,
    [wide, tall, deep]: [number, number, number],
    from = 0,
    glow = false,
  ) => build.box(color, [wide, tall, deep], [x, y, back + from + deep / 2], { glow });

  const window = (x: number, wide: number, tall: number, view: "garden" | "city" = "garden") => {
    const y = 1.85;
    const [top, bottom] = OUTSIDE[sky].map((color) => Color3.FromHexString(color)) as [
      Color3,
      Color3,
    ];
    onWall("#f7f3ea", x, y, [wide + 0.2, tall + 0.2, 0.06]);
    const bands = 6;
    for (let i = 0; i < bands; i++) {
      const color = Color3.Lerp(bottom, top, i / (bands - 1)).toHexString();
      const band = tall / bands;
      onWall(color, x, y - tall / 2 + band * (i + 0.5), [wide, band, 0.02], 0.06, true);
    }
    const dark = sky === "night";
    const count = view === "city" ? 6 : 5;
    for (let i = 0; i < count; i++) {
      const random = (n: number) => hash(Math.round(x * 10) * 31 + i * 7 + n);
      const w = wide / count;
      const h = tall * (view === "city" ? 0.25 + random(1) * 0.45 : 0.14 + random(1) * 0.13);
      const left = x - wide / 2 + w * (i + 0.5);
      const color = view === "city" ? (dark ? "#1d2847" : "#8fa3b8") : dark ? "#16273a" : "#79a56c";
      onWall(color, left, y - tall / 2 + h / 2, [w * 1.01, h, 0.015], 0.08, true);
      for (let n = 0; view === "city" && dark && n < 5; n++) {
        const up = y - tall / 2 + h * (0.15 + random(n + 2) * 0.7);
        const across = left + (random(n + 8) - 0.5) * w * 0.7;
        onWall("#ffd98a", across, up, [0.05, 0.06, 0.01], 0.096, true);
      }
    }
    onWall("#f7f3ea", x, y, [0.05, tall, 0.05], 0.06);
    onWall("#f7f3ea", x, y, [wide, 0.05, 0.05], 0.06);
    onWall("#efe8da", x, y - tall / 2 - 0.12, [wide + 0.4, 0.07, 0.24]);
  };

  const curtains = (x: number, wide: number, color: string) => {
    for (const side of [-1, 1]) {
      for (let fold = 0; fold < 3; fold++) {
        const at = x + side * (wide / 2 + 0.12 + fold * 0.13);
        onWall(color, at, 1.7, [0.12, 2.3, 0.1 + (fold % 2) * 0.06], 0.08);
      }
    }
    onWall("#6b4a34", x, 2.88, [wide + 1.3, 0.05, 0.05], 0.14);
  };

  const picture = (x: number, y: number, wide: number, tall: number, colors: string[]) => {
    onWall("#5a3d2b", x, y, [wide + 0.12, tall + 0.12, 0.05]);
    const band = tall / colors.length;
    colors.forEach((color, i) => {
      onWall(color, x, y + tall / 2 - band * (i + 0.5), [wide, band, 0.02], 0.05);
    });
  };

  /** A full bookcase, against the back wall. */
  const bookcase = (x: number, wide: number, tall: number, seed: number) => {
    const wood = "#5b3b28";
    const deep = 0.4;
    onWall("#432b1e", x, tall / 2, [wide, tall, 0.04]);
    for (const side of [-1, 1]) {
      onWall(wood, x + side * (wide / 2 - 0.03), tall / 2, [0.06, tall, deep]);
    }
    const rows = Math.floor(tall / 0.42);
    const gap = tall / rows;
    for (let row = 0; row <= rows; row++) {
      onWall(wood, x, Math.min(tall - 0.025, row * gap + 0.025), [wide, 0.05, deep]);
    }
    for (let row = 0; row < rows; row++) {
      let left = x - wide / 2 + 0.08;
      for (let i = 0; left < x + wide / 2 - 0.16; i++) {
        const random = (n: number) => hash(seed * 503 + row * 61 + i * 11 + n);
        const w = 0.05 + random(1) * 0.05;
        const h = gap * (0.58 + random(2) * 0.25);
        // A few gaps make it look used.
        if (random(3) > 0.08) {
          const color = BOOKS[Math.floor(random(4) * BOOKS.length)]!;
          onWall(color, left + w / 2, row * gap + 0.05 + h / 2, [w * 0.92, h, 0.28], 0.05);
        }
        left += w;
      }
    }
  };

  const plant = (x: number) => {
    onWall("#b5654a", x, 0.22, [0.42, 0.44, 0.42], 0.15);
    for (const [dx, y, size] of [
      [0, 0.95, 0.8],
      [-0.2, 0.75, 0.55],
      [0.2, 0.8, 0.55],
    ] as const) {
      build.ball("#4f8a55", [size, size * 1.1, size * 0.8], [x + dx, y, back + 0.5]);
    }
  };

  /** Hangs from the ceiling, above everyone's heads. */
  const hangingLamp = (x: number, z: number) => {
    build.box("#2e2523", [0.02, 0.5, 0.02], [x, height - 0.25, z]);
    build.cone("#3c4a4a", [0.46, 0.26], [x, height - 0.58, z], 16);
    build.ball(LAMP, [0.17, 0.17, 0.17], [x, height - 0.73, z], { glow: true });
  };

  const rug = (color: string, edge: string, wide: number, deep: number) => {
    build.box(edge, [wide, 0.008, deep], [0, 0.004, 0]);
    build.box(color, [wide - 0.3, 0.01, deep - 0.3], [0, 0.006, 0]);
  };

  switch (room) {
    case "cafe": {
      onWall("#5c3a27", -3.3, 0.52, [3.8, 1.04, 0.62]);
      onWall("#e8d8bd", -3.3, 1.07, [3.95, 0.07, 0.72]);
      onWall("#b9bec4", -4.2, 1.32, [0.75, 0.44, 0.42], 0.1);
      onWall("#2c2c30", -4.2, 1.2, [0.5, 0.06, 0.1], 0.52);
      for (const y of [1.8, 2.3]) {
        onWall("#5c3a27", -3.3, y, [3, 0.06, 0.3]);
        for (let i = 0; i < 12; i++) {
          const color = ["#f0e8da", "#c96f4a", "#5e8f8a", "#e0b04e"][Math.floor(hash(i + y) * 4)]!;
          onWall(color, -4.65 + i * 0.245, y + 0.1, [0.12, 0.14, 0.12], 0.08);
        }
      }
      onWall("#4b3325", 0.25, 2.1, [1.9, 1.25, 0.05]);
      onWall("#2b3230", 0.25, 2.1, [1.76, 1.11, 0.02], 0.05);
      for (let i = 0; i < 5; i++) {
        const long = 0.6 + hash(i + 3) * 0.35;
        const y = 2.5 - i * 0.19;
        onWall("#eee6d2", -0.5 + long / 2, y, [long, 0.035, 0.01], 0.07);
        onWall("#eab65c", 0.93, y, [0.2, 0.035, 0.01], 0.07);
      }
      window(3.3, 2.5, 1.7, "city");
      for (const x of [-3.4, 0, 3.4]) hangingLamp(x, -2.2);
      break;
    }
    case "classroom": {
      onWall("#8a5f3c", -0.4, 1.95, [4.4, 1.6, 0.06]);
      onWall("#2f5d4c", -0.4, 1.95, [4.2, 1.4, 0.02], 0.06);
      onWall("#8a5f3c", -0.4, 1.12, [4.4, 0.06, 0.16]);
      for (let i = 0; i < 4; i++) {
        const long = 0.7 + hash(i + 21) * 0.9;
        onWall("#e9f0e8", -2.1 + long / 2, 2.4 - i * 0.25, [long, 0.03, 0.01], 0.08);
      }
      // A drawing of a triangle, made of three straight chalk lines.
      for (const [x, y, angle] of [
        [0.8, 1.63, 0],
        [0.58, 1.97, 1],
        [1.02, 1.97, -1],
      ] as const) {
        onWall("#f4d778", x, y, [0.86, 0.03, 0.01], 0.08).rotation.z = angle;
      }
      build.ball("#f7f4ea", [0.5, 0.5, 0.08], [-0.4, 3.08, back + 0.04]);
      build.box("#2d2d33", [0.02, 0.17, 0.02], [-0.4, 3.14, back + 0.1]);
      build.box("#2d2d33", [0.12, 0.02, 0.02], [-0.35, 3.08, back + 0.1]);
      picture(-3.35, 2.1, 0.8, 1.05, ["#e07a5f", "#f2cc8f", "#81b29a"]);
      bookcase(-4.6, 1.3, 1.5, 4);
      window(3.8, 2.2, 1.7);
      break;
    }
    case "office":
      window(-2.5, 3.7, 1.9, "city");
      onWall("#aab3ba", 1.5, 1.9, [2.3, 1.35, 0.05]);
      onWall("#fbfcfd", 1.5, 1.9, [2.18, 1.23, 0.02], 0.05);
      for (const [x, y, color] of [
        [0.8, 2.2, "#f2cc5b"],
        [1.1, 2.2, "#7cc6a4"],
        [0.8, 1.9, "#ef8d7b"],
      ] as const) {
        onWall(color, x, y, [0.2, 0.2, 0.01], 0.07);
      }
      for (const [x, y, long] of [
        [1.9, 2.25, 0.9],
        [1.8, 2.05, 0.7],
        [1.95, 1.85, 1],
      ] as const) {
        onWall("#4b6fa5", x, y, [long, 0.03, 0.01], 0.07);
      }
      for (const x of [3.7, 4.3]) {
        onWall("#8f9aa3", x, 0.62, [0.56, 1.24, 0.5]);
        for (const y of [0.25, 0.65, 1.05]) onWall("#5d6870", x, y, [0.2, 0.04, 0.03], 0.5);
      }
      plant(5);
      plant(-5);
      for (const x of [-2.4, 2.4]) {
        build.box("#fbfaf2", [1.6, 0.04, 0.4], [x, height - 0.03, -1], { glow: true });
      }
      break;
    case "living_room":
      window(-2.6, 2.4, 1.7);
      curtains(-2.6, 2.4, "#b6604c");
      picture(0.9, 2.1, 1.5, 0.95, ["#f1c27d", "#e08e6d", "#7a6a8a", "#3f5d78"]);
      bookcase(3.6, 1.9, 2.2, 8);
      plant(-5);
      rug("#c98b6b", "#f0e0c4", 4.6, 2.8);
      break;
    case "bedroom":
      window(2.6, 2.2, 1.6);
      curtains(2.6, 2.2, "#8f7fb8");
      picture(-3.6, 2.05, 0.7, 0.9, ["#f4b6a6", "#f7dfb5"]);
      picture(-2.6, 2.2, 0.6, 0.6, ["#9ac7c0", "#4f7f8a"]);
      for (let i = 0; i < 17; i++) {
        const u = i / 16;
        const y = 3.12 - Math.sin(((u * 4) % 1) * Math.PI) * 0.2;
        build.ball(LAMP, [0.07, 0.07, 0.07], [-4.8 + u * 5.6, y, back + 0.08], { glow: true });
      }
      onWall("#f0e7d8", -0.4, 0.45, [1.5, 0.9, 0.5]);
      for (const y of [0.3, 0.65]) onWall("#b89d7c", -0.4, y, [0.3, 0.04, 0.03], 0.5);
      rug("#a9b8dd", "#f3eee4", 4, 2.6);
      break;
    case "kitchen":
      onWall("#5f8f8a", -0.9, 0.43, [7.8, 0.86, 0.62]);
      onWall("#efeadf", -0.9, 0.9, [7.9, 0.08, 0.68]);
      for (let x = -4.4; x < 2.9; x += 0.87) {
        onWall("#527d78", x, 0.43, [0.78, 0.7, 0.02], 0.62);
        onWall("#e4c26a", x + 0.28, 0.68, [0.04, 0.16, 0.03], 0.64);
      }
      for (const x of [-4, -2.95, 2.1]) {
        onWall("#6d9d98", x, 2.35, [1, 0.95, 0.36]);
        onWall("#e4c26a", x + 0.36, 2.05, [0.04, 0.16, 0.03], 0.36);
      }
      window(-0.6, 2.2, 1.3);
      onWall("#9aa4ab", -0.6, 0.95, [0.9, 0.03, 0.42], 0.12);
      onWall("#c6ced3", -0.6, 1.13, [0.05, 0.34, 0.05], 0.1);
      onWall("#c6ced3", -0.6, 1.3, [0.05, 0.05, 0.26], 0.1);
      onWall("#e9edf0", 4.1, 1, [1, 2, 0.66]);
      onWall("#b7c0c6", 4.1, 1.28, [1, 0.03, 0.02], 0.66);
      for (const y of [0.9, 1.6]) onWall("#8d979e", 3.72, y, [0.05, 0.42, 0.06], 0.66);
      for (const [x, color] of [
        [-4.2, "#d9694f"],
        [-3.9, "#e8b84f"],
        [-3.6, "#6fae8d"],
      ] as const) {
        onWall(color, x, 1.07, [0.2, 0.26, 0.2], 0.16);
      }
      hangingLamp(-1.6, -1.8);
      hangingLamp(1.6, -1.8);
      break;
    case "library": {
      for (let i = 0; i < 5; i++) bookcase(-4.3 + i * 2.15, 2.1, 3, 20 + i);
      const wood = "#b07d4f";
      for (const side of [-0.24, 0.24]) {
        const rail = build.box(wood, [0.06, 3, 0.06], [1.1 + side, 1.45, back + 0.75]);
        rail.rotation.x = -0.12;
      }
      for (let i = 0; i < 8; i++) {
        const y = 0.3 + i * 0.34;
        build.box(wood, [0.5, 0.05, 0.06], [1.1, y, back + 0.75 - (y - 1.45) * 0.12]);
      }
      for (const x of [-3.4, 0, 3.4]) hangingLamp(x, -2.3);
      rug("#8a3f3a", "#d7b377", 4.8, 3);
      break;
    }
  }
}
