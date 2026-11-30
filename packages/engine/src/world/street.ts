import type { Scene } from "@babylonjs/core/scene";
import { STREET, streetPosts, type Sky, type Street } from "@theatre/director";
import { SceneryBuilder } from "./builder";
import type { SetDesign } from "./set";

const ROAD = "#4a4d53";
const PAINT = "#ece8d8";
const PAVEMENT = "#b9b6ad";
const CURB = "#8d8b84";

/**
 * Draws the street. Everything is flat, because people walk across it at ground level. Each
 * layer is a little higher than the one below, so that they don't flicker.
 */
export function buildStreet(
  scene: Scene,
  street: Street,
  sky: Sky,
  castShadow: SetDesign["castShadow"],
): { dispose(): void } {
  const build = new SceneryBuilder(scene);
  if (street === "none") return build.finish();
  const { z, crossX, halfWidth, length, front, pavement } = STREET;
  const crossing = street === "crossroads";

  /** A flat rectangle on the ground. */
  const flat = (color: string, x: number, at: number, wide: number, deep: number, layer: number) =>
    build.box(color, [wide, 0.004, deep], [x, 0.004 + layer * 0.005, at]);

  const middle = (front - length) / 2;
  const depth = front + length;
  for (const side of [-1, 1]) {
    const edge = z + side * halfWidth;
    flat(PAVEMENT, 0, edge + (side * pavement) / 2, length * 2, pavement, 0);
    flat(CURB, 0, edge + side * 0.09, length * 2, 0.18, 1);
    if (!crossing) continue;
    const across = crossX + side * halfWidth;
    flat(PAVEMENT, across + (side * pavement) / 2, middle, pavement, depth, 0);
    flat(CURB, across + side * 0.09, middle, 0.18, depth, 1);
  }
  // Lines between the paving stones, every 1.4 m.
  for (const side of [-1, 1]) {
    const at = z + side * (halfWidth + pavement / 2 + 0.09);
    for (let x = -28; x <= 28; x += 1.4) flat("#a6a39a", x, at, 0.04, pavement - 0.2, 1);
  }
  flat(ROAD, 0, z, length * 2, halfWidth * 2, 2);
  if (crossing) flat(ROAD, crossX, middle, halfWidth * 2, depth, 2);

  // Stops before the junction, where there are zebra crossings instead.
  const clear = halfWidth + 3.4;
  for (let x = -length; x < length; x += 3) {
    if (crossing && Math.abs(x + 0.8 - crossX) < clear) continue;
    flat(PAINT, x + 0.8, z, 1.6, 0.14, 3);
  }
  if (crossing) {
    for (let at = -length; at < front; at += 3) {
      if (Math.abs(at + 0.8 - z) >= clear) flat(PAINT, crossX, at + 0.8, 0.14, 1.6, 3);
    }
    for (const side of [-1, 1]) {
      for (let i = -2.5; i <= 2.5; i++) {
        flat(PAINT, crossX + side * (halfWidth + 1.4), z + i * 1.12, 2, 0.55, 3);
        flat(PAINT, crossX + i * 1.12, z + side * (halfWidth + 1.4), 0.55, 2, 3);
      }
    }
  }

  const dark = sky === "night" || sky === "sunset";
  for (const { x, z: at, kind } of streetPosts(street)) {
    if (kind === "lamp") {
      build.box("#3b4048", [0.12, 4.2, 0.12], [x, 2.1, at]);
      build.box("#3b4048", [0.1, 0.1, 1], [x, 4.2, at + 0.45]);
      const lamp = dark ? "#ffe7ae" : "#d9dcd9";
      build.box(lamp, [0.3, 0.1, 0.5], [x, 4.13, at + 0.8], { glow: dark });
      continue;
    }
    build.box("#33363c", [0.12, 3.1, 0.12], [x, 1.55, at]);
    build.box("#24262b", [0.36, 1, 0.28], [x, 3.4, at]);
    for (const [color, y] of [
      ["#4a4038", 3.72],
      ["#4a4038", 3.4],
      // Cars on the main street have a green light, so only the bottom one is on.
      ["#4fc06a", 3.08],
    ] as const) {
      build.ball(color, [0.22, 0.22, 0.1], [x, y, at + 0.15], { glow: y < 3.2 });
    }
  }

  const built = build.finish();
  for (const mesh of built.meshes) {
    if (mesh.receiveShadows) castShadow(mesh);
  }
  return built;
}
