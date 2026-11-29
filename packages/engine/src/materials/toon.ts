import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";

/** Tells Babylon that skin needs its own compiled shader. */
class ToonDefines extends MaterialDefines {
  TOON_SKIN = false;
}

/**
 * Turns smooth shading into flat bands, like a cartoon. It is added to a standard material,
 * so skinning, shadows and fog all keep working.
 */
export class ToonPlugin extends MaterialPluginBase {
  constructor(
    material: StandardMaterial,
    /** Skin has one lit tone and a gentle shadow, so that faces stay readable. */
    private readonly skin: boolean,
  ) {
    super(material, "Toon", 200, new ToonDefines(), true, true);
  }

  override getClassName(): string {
    return "ToonPlugin";
  }

  override prepareDefines(defines: ToonDefines): void {
    defines.TOON_SKIN = this.skin;
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FOG: `
        float toonLight = max(diffuseBase.r, max(diffuseBase.g, diffuseBase.b));
        // Narrow blends keep the edges of the bands from looking jagged.
        #ifdef TOON_SKIN
          float toonBand = mix(0.86, 1.04, smoothstep(0.34, 0.37, toonLight));
        #else
          float toonBand = mix(0.62, 0.84, smoothstep(0.50, 0.53, toonLight));
          toonBand = mix(toonBand, 1.06, smoothstep(0.80, 0.83, toonLight));
        #endif
        // Shadows lean toward blue, as they do in painted backgrounds.
        vec3 toonTint = mix(vec3(0.90, 0.92, 1.10), vec3(1.0), smoothstep(0.62, 1.0, toonBand));
        vec3 toonHue = diffuseBase / max(toonLight, 0.001);
        color.rgb = baseColor.rgb * diffuseColor * toonBand * toonTint * mix(vec3(1.0), toonHue, 0.6);
      `,
    };
  }
}
