import type { Material } from "@babylonjs/core/Materials/material";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { ColorCurves } from "@babylonjs/core/Materials/colorCurves";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { Pack } from "@theatre/schema";
import { createOutlineMaterial } from "./outline";
import { paintTexture } from "./textures";
import { ToonPlugin } from "./toon";

export interface Surface {
  /** An sRGB hex code. */
  color: string;
  /** 0 is mirror-smooth and 1 is completely matte. */
  roughness?: number;
  glow?: boolean;
  alpha?: number;
  /** Part of a person, rather than an object. */
  person?: boolean;
  /** Skin. The anime style keeps hard shadow edges off faces. */
  skin?: boolean;
}

/** PBR surfaces come out darker than standard materials under the same lights. */
const PBR_LIGHT_BOOST = 1.95;
/** The voxel style's texture resolution, in pixels per meter. */
const VOXEL_PIXELS = 8;

/** Decides how every surface looks. There is one for each pack, plus the plain default. */
export class Style {
  /** The voxel style builds everything, including people, out of boxes. */
  readonly boxy: boolean;
  private readonly cache = new Map<string, Material>();
  private readonly outlines = new Map<number, Material>();
  private readonly pixels?: Texture;

  constructor(
    private readonly scene: Scene,
    readonly pack: Pack | undefined,
  ) {
    this.boxy = pack === "voxel";
    if (this.boxy) {
      this.pixels = paintTexture(
        scene,
        VOXEL_PIXELS,
        VOXEL_PIXELS,
        (x, y) => {
          // Neat two-tone tiles, rather than random speckles, are this style's own look.
          const shade = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? 1 : 0.9;
          return [shade, shade, shade];
        },
        true,
      );
    }
    this.gradePicture();
  }

  /** Surfaces that look the same share one material. */
  material(surface: Surface): Material {
    const key = JSON.stringify(surface);
    let material = this.cache.get(key);
    if (!material) {
      material = this.create(surface);
      material.alpha = surface.alpha ?? 1;
      this.cache.set(key, material);
    }
    return material;
  }

  /** Adds the extra meshes that some styles need. Call this once the mesh has its parent. */
  finish(mesh: AbstractMesh, width = 0.012): void {
    if (this.pack !== "anime") return;
    let material = this.outlines.get(width);
    if (!material) {
      material = createOutlineMaterial(this.scene, width);
      this.outlines.set(width, material);
    }
    const outline = mesh.clone(`${mesh.name} outline`, mesh.parent);
    if (!outline) throw new Error(`Could not outline ${mesh.name}`);
    outline.skeleton = mesh.skeleton;
    outline.material = material;
    outline.receiveShadows = false;
    outline.alwaysSelectAsActiveMesh = mesh.alwaysSelectAsActiveMesh;
  }

  dispose(): void {
    for (const material of [...this.cache.values(), ...this.outlines.values()]) {
      material.dispose();
    }
    this.pixels?.dispose();
  }

  private create(surface: Surface): Material {
    const { color: hex, roughness = 0.85, glow = false, person = false, skin = false } = surface;
    const color = Color3.FromHexString(hex);
    if (glow) {
      const material = new StandardMaterial("glow", this.scene);
      material.disableLighting = true;
      material.emissiveColor = color;
      return material;
    }

    if (this.pack === undefined || this.pack === "realism") {
      const material = new PBRMaterial("pbr", this.scene);
      material.albedoColor = color.toLinearSpace();
      material.metallic = 0;
      material.roughness = this.pack === "realism" ? Math.min(roughness, 0.6) : roughness;
      material.directIntensity = PBR_LIGHT_BOOST;
      // So that firelight reaches as far as it does in the other styles.
      material.usePhysicalLightFalloff = false;
      return material;
    }

    const material = new StandardMaterial(this.pack, this.scene);
    material.diffuseColor = color;
    material.specularColor = Color3.Black();
    if (this.pack === "voxel") {
      if (!person) material.diffuseTexture = this.pixels!;
    } else if (this.pack === "brick") {
      // Bright, small highlights look like polished plastic.
      material.specularColor = new Color3(0.75, 0.75, 0.75);
      material.specularPower = 90;
    } else if (this.pack === "urban") {
      material.specularColor = new Color3(0.14, 0.14, 0.15);
      material.specularPower = 28;
    } else {
      new ToonPlugin(material, skin);
    }
    return material;
  }

  /** Colour grading for the whole picture. */
  private gradePicture(): void {
    const picture = this.scene.imageProcessingConfiguration;
    picture.contrast = { urban: 1.3, realism: 1.45, brick: 1.08 }[this.pack as string] ?? 1;
    picture.exposure = { urban: 1.1, realism: 1.05 }[this.pack as string] ?? 1;
    picture.toneMappingEnabled = this.pack === "realism";
    picture.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;

    const saturation = { urban: -38, realism: 8, brick: 22, anime: 14 }[this.pack as string];
    picture.colorCurvesEnabled = saturation !== undefined;
    if (saturation !== undefined) {
      const curves = new ColorCurves();
      curves.globalSaturation = saturation;
      picture.colorCurves = curves;
    }
  }
}
