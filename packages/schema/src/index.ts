import { z } from "zod";

// yuv420p video needs even dimensions.
const dimension = z.int().min(16).max(4096).multipleOf(2);

export const MetaSchema = z.strictObject({
  title: z.string().min(1),
  fps: z.int().min(1).max(120),
  /** [width, height] in pixels. */
  resolution: z.tuple([dimension, dimension]),
});

/**
 * Phase 1 script: output settings plus the name of a hard-coded demo.
 * Phase 2 replaces `demo` with the world, spots, entities and shots from PLAN.md section 8.
 */
export const DemoScriptSchema = z.strictObject({
  version: z.literal(1),
  meta: MetaSchema,
  demo: z.enum(["hello"]),
});

export type DemoScript = z.infer<typeof DemoScriptSchema>;

/** Validates a parsed script file. Throws an error that lists every problem. */
export function parseScript(input: unknown): DemoScript {
  const result = DemoScriptSchema.safeParse(input);
  if (!result.success) throw new Error(`Invalid script:\n${z.prettifyError(result.error)}`);
  return result.data;
}
