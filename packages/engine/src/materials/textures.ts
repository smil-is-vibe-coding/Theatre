import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { Scene } from "@babylonjs/core/scene";

/** Repeatable value in 0..1 for an integer. */
export function hash(n: number): number {
  const x = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  const y = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((y ^ (y >>> 15)) >>> 0) / 0xffffffff;
}

/** Makes a repeating texture from a function that gives each pixel's colour, from 0 to 1. */
export function paintTexture(
  scene: Scene,
  width: number,
  height: number,
  pixel: (x: number, y: number) => [number, number, number],
  pixelated = false,
): Texture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = pixel(x, y);
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.max(0, color[c]! * 255));
      data[i + 3] = 255;
    }
  }
  const texture = RawTexture.CreateRGBATexture(
    data,
    width,
    height,
    scene,
    !pixelated,
    false,
    pixelated ? Texture.NEAREST_SAMPLINGMODE : Texture.TRILINEAR_SAMPLINGMODE,
  );
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.anisotropicFilteringLevel = pixelated ? 1 : 8;
  return texture;
}
