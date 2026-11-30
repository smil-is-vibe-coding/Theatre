import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { Backdrop, Sky } from "@theatre/director";
import { hash } from "../materials/textures";
import { SceneryBuilder } from "./builder";

/** How far around the scene it goes, each way from straight back. Cameras can film at an angle. */
const SPREAD = 1.9;
/** How bright things look in each kind of light. */
const LIGHT: Record<Sky, string> = {
  day_clear: "#ffffff",
  day_cloudy: "#c3ccd4",
  sunrise: "#f0c9bb",
  sunset: "#e6b8b0",
  night: "#34406b",
};

const SNOW: Record<Sky, string> = {
  day_clear: "#ffffff",
  day_cloudy: "#ffffff",
  sunrise: "#fff6f0",
  sunset: "#ffdccb",
  night: "#8797c9",
};

/**
 * What can be seen far away. Like the layers of a painting, each one is a flat colour, and is
 * closer to the colour of the sky the farther away it is.
 */
export function buildBackdrop(
  scene: Scene,
  backdrop: Backdrop,
  sky: Sky,
  haze: Color3,
): { dispose(): void } {
  const build = new SceneryBuilder(scene);
  const shade = (hex: string, far: number) =>
    Color3.Lerp(
      Color3.FromHexString(hex).multiply(Color3.FromHexString(LIGHT[sky])),
      haze,
      far,
    ).toHexString();
  const flat = { glow: true, fog: false };

  /** Puts things in a curve around the back, each a little out of line. */
  const around = (
    count: number,
    distance: number,
    seed: number,
    place: (x: number, z: number, random: (n: number) => number, angle: number) => void,
  ) => {
    for (let i = 0; i < count; i++) {
      const random = (n: number) => hash(seed * 1000 + i * 17 + n);
      const angle = ((i + 0.5 + (random(1) - 0.5) * 0.7) / count - 0.5) * 2 * SPREAD;
      const away = distance * (0.94 + random(2) * 0.12);
      place(Math.sin(angle) * away, -Math.cos(angle) * away, random, angle);
    }
  };

  switch (backdrop) {
    case "none":
      break;
    case "hills":
      for (const [distance, height, color, far, seed] of [
        [92, 11, "#6f9f67", 0.62, 1],
        [74, 7, "#669a58", 0.38, 2],
      ] as const) {
        around(17, distance, seed, (x, z, random, angle) => {
          const size = height * (0.7 + random(3) * 0.7);
          // Thin, like painted scenery, so that far rows can't poke through near ones.
          build.ball(shade(color, far), [size * 5, size * 2, 1], [x, -0.4, z], flat).rotation.y =
            -angle;
        });
      }
      break;
    case "mountains": {
      // Snow has to stand out from a pale sky, so the distance hardly changes it.
      const snow = SNOW[sky];
      for (const [distance, height, lit, shady, far, seed] of [
        [102, 22, "#6f86a8", "#4f668a", 0.36, 3],
        [84, 13, "#5d7390", "#40566f", 0.16, 4],
      ] as const) {
        around(19, distance, seed, (x, z, random, angle) => {
          const tall = height * (0.65 + random(3) * 0.6);
          const wide = tall * (0.85 + random(4) * 0.25);
          const peak = (random(5) - 0.5) * wide * 0.3;
          const [left, right, base] = [-wide, wide, -0.5];
          const ridge = peak + (random(6) - 0.5) * wide * 0.35;
          /** Moves toward the middle of the scene, so that nearer parts cover farther ones. */
          const at = (nearer: number): [number, number, number] => [
            x * (1 - nearer),
            0,
            z * (1 - nearer),
          ];
          /** A point partway from the peak down to a point on the base. */
          const down = (to: number, u: number): [number, number] => [
            peak + (to - peak) * u,
            tall + (base - tall) * u,
          ];
          const top: [number, number] = [peak, tall];
          // One side is in the light, and the other is in the shade.
          const light: [number, number][] = [top, [left, base], [ridge, base]];
          const dark: [number, number][] = [top, [ridge, base], [right, base]];
          // Each side's snow ends at a different height, which makes a jagged edge.
          const brightSnow = [top, down(left, 0.3), down(left * 0.45, 0.21), down(ridge, 0.36)];
          const shadySnow = [top, down(ridge, 0.36), down(right * 0.5, 0.2), down(right, 0.27)];
          for (const [color, points, nearer] of [
            [shade(lit, far), light, 0],
            [shade(shady, far), dark, 0],
            [snow, brightSnow, 0.002],
            [Color3.Lerp(Color3.FromHexString(snow), haze, 0.12).toHexString(), shadySnow, 0.002],
          ] as const) {
            build.flat(color, points, at(nearer), flat).rotation.y = -angle;
          }
        });
      }
      break;
    }
    case "forest":
      for (const [distance, height, color, far, count, seed] of [
        [60, 12, "#3f6b50", 0.58, 60, 5],
        [44, 9.5, "#35614a", 0.34, 52, 6],
        [32, 7.5, "#2d5640", 0.14, 40, 7],
      ] as const) {
        around(count, distance, seed, (x, z, random) => {
          const tall = height * (0.75 + random(3) * 0.5);
          const green = shade(color, far);
          build.box(shade("#4d3a2c", far), [0.4, 2, 0.4], [x, 0.8, z], flat);
          build.cone(green, [tall * 0.48, tall * 0.62], [x, tall * 0.42, z], 7, flat);
          build.cone(green, [tall * 0.34, tall * 0.5], [x, tall * 0.75, z], 7, flat);
        });
      }
      break;
    case "city": {
      const lit = sky === "night" || sky === "sunset";
      for (const [distance, height, color, far, count, seed] of [
        [96, 34, "#8391a6", 0.58, 34, 8],
        [72, 20, "#75839a", 0.32, 26, 9],
      ] as const) {
        around(count, distance, seed, (x, z, random, angle) => {
          const tall = height * (0.4 + random(3) * 0.75);
          const wide = 5 + random(4) * 4.5;
          const facing = -angle;
          build.box(shade(color, far), [wide, tall, 4], [x, tall / 2, z], flat).rotation.y = facing;
          const glass = lit ? "#ffd98a" : shade("#b9d3e8", far);
          const columns = Math.floor(wide / 1.6);
          const rows = Math.min(12, Math.floor(tall / 2));
          for (let i = 0; i < columns * rows; i++) {
            // Only some of the lights are on.
            if (hash(seed * 77 + Math.round(x * 13) + i * 5) > (lit ? 0.4 : 0.75)) continue;
            const across = ((i % columns) - (columns - 1) / 2) * 1.5;
            const up = tall - 1.4 - Math.floor(i / columns) * 2;
            // Just in front of the side that faces the scene.
            const [cos, sin] = [Math.cos(facing), Math.sin(facing)];
            build.box(
              glass,
              [0.7, 0.95, 0.1],
              [x + across * cos + 2.05 * sin, up, z - across * sin + 2.05 * cos],
              flat,
            ).rotation.y = facing;
          }
        });
      }
      break;
    }
    case "sea": {
      // The beach ends at z = -16, with a line of foam. Farther water is closer to the sky.
      build.box(shade("#f4fbfb", 0), [240, 0.04, 0.5], [0, 0.02, -15.9], flat);
      for (const [front, back, color, far] of [
        [-16, -21, "#5fc4c8", 0.06],
        [-21, -34, "#3fa3bd", 0.1],
        [-34, -62, "#2f86ad", 0.2],
        [-62, -118, "#2f7aa5", 0.42],
      ] as const) {
        build.box(
          shade(color, far),
          [240, 0.04, front - back],
          [0, 0.015, (front + back) / 2],
          flat,
        );
      }
      break;
    }
  }
  return build.finish();
}
