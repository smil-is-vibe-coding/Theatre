/*
 * Everyone shares one skeleton and one set of animations. A body scales the whole skeleton, then
 * adjusts the size of the head and the width of the shoulders and hips.
 */

export interface BodyType {
  age?: "small_kid" | "kid" | "teen" | "adult" | "elderly";
  gender?: "male" | "female";
  build?: "thin" | "average" | "heavy" | "muscular";
  height?: "short" | "average" | "tall";
}

export interface Body {
  /** How big the whole body is. The animations were made for 1, which is about 1.7 m tall. */
  scale: number;
  /** How big the head is, compared with the rest of the body. */
  head: number;
  /** How much farther out each shoulder and hip joint is, in meters before scaling. */
  shoulders: number;
  hips: number;
  /** How far hanging arms are held away from a wide body, in radians. */
  arms: number;
}

/** Used for anyone whose body isn't described. */
export const DEFAULT_BODY: Body = { scale: 1, head: 1, shoulders: 0, hips: 0, arms: 0 };

const AGE_SIZES = {
  small_kid: { scale: 0.6, head: 1.38 },
  kid: { scale: 0.75, head: 1.22 },
  teen: { scale: 0.93, head: 1.06 },
  adult: { scale: 1, head: 1 },
  elderly: { scale: 0.96, head: 1.02 },
};
const HEIGHT_SCALES = { short: 0.92, average: 1, tall: 1.09 };
const BUILD_WIDTHS = {
  thin: { shoulders: -0.016, hips: -0.008, arms: 0 },
  average: { shoulders: 0, hips: 0, arms: 0 },
  heavy: { shoulders: 0.052, hips: 0.026, arms: 0.1 },
  muscular: { shoulders: 0.05, hips: 0.004, arms: 0.08 },
};

export const isChild = ({ age }: BodyType): boolean => age === "small_kid" || age === "kid";

/** Works out someone's proportions. With nothing described, it's the same as `DEFAULT_BODY`. */
export function bodyOf(type: BodyType = {}): Body {
  const { age = "adult", gender, build = "average", height = "average" } = type;
  const size = AGE_SIZES[age];
  const width = BUILD_WIDTHS[build];
  // Boys and girls are about the same size until they're teenagers.
  const grown = isChild(type) ? 0 : age === "teen" ? 0.5 : 1;
  const [taller, shoulders, hips] = {
    male: [0.02, 0.01, 0],
    female: [-0.04, -0.012, 0.005],
    none: [0, 0, 0],
  }[gender ?? "none"] as [number, number, number];
  return {
    scale: size.scale * HEIGHT_SCALES[height] * (1 + taller * grown),
    head: size.head,
    shoulders: width.shoulders + shoulders * grown,
    hips: width.hips + hips * grown,
    arms: width.arms,
  };
}
