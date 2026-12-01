/**
 * The parts of Theatre that the Go server needs. `build.ts` bundles this into one JavaScript
 * file, which the server runs. That keeps a single copy of the rules for scripts.
 */
import { CATALOG } from "@theatre/assets";
import { compileText, describeVocabulary, PLACES } from "@theatre/director";
import { formatIssue } from "@theatre/schema";
import blossoms from "../../examples/scripts/cherry-blossoms.json";
import coffee from "../../examples/scripts/free-coffee.json";
import bottle from "../../examples/scripts/message-in-a-bottle.json";
import {
  applyCast,
  compare,
  missingObjects,
  shrinkYoung,
  tighten,
  fit,
  hasUnwantedFire,
  type Brief,
} from "./brief";
import { repair } from "./repair";

interface Report {
  /** Whether the script can be played. */
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** How long the video is, in seconds. */
  duration: number;
  /** The script, which may have been made changed slightly to match the brief. */
  script: string;
  /** How many broken actions were removed, if it was repaired. */
  removed: number;
}

Object.assign(globalThis, {
  theatre: {
    /** Checks a script against a brief, which is JSON. */
    check(draft: string, briefJson: string): string {
      const brief = JSON.parse(briefJson) as Brief;
      const repaired = brief.repair ? repair(draft) : undefined;
      const { pack } = brief;
      const start = repaired?.text ?? draft;
      const cast = brief.cast ? applyCast(start, brief.cast) : start;
      // Someone who is changing their own scene may want its pauses.
      const whole = brief.isNew ? tighten(shrinkYoung(cast, brief.prompt)) : cast;
      const text = brief.duration === undefined ? whole : fit(whole, brief.duration);
      const { input, timeline, issues } = compileText(text);
      const list = (severity: string) =>
        issues.filter((i) => i.severity === severity).map((i) => formatIssue(input, i));
      const errors = list("error");
      if (timeline && pack !== undefined && (timeline.pack ?? "") !== pack) {
        errors.push(pack ? `meta, pack: Must be "${pack}".` : "meta, pack: Leave this out.");
      }
      const warnings = list("warning");
      // This isn't wrong, but models often forget the scenery. `pack` is only given for new
      // scenes, so this never asks for more in a scene that someone has changed.
      const least = { outdoor: 5, indoor: 3, stage: 0 }[timeline?.world.environment ?? "stage"];
      if (pack !== undefined && timeline && timeline.props.length < least) {
        warnings.push(
          `entities: The set looks empty. Add at least ${least} objects that show where this ` +
            `is, such as furniture and small things indoors, or trees (with scatter), plants ` +
            `and buildings outdoors.`,
        );
      }
      if (timeline) warnings.push(...compare(timeline, brief));
      if (timeline) warnings.push(...missingObjects(input, brief));
      if (timeline && hasUnwantedFire(input, brief)) {
        warnings.push(
          "world: The request doesn't seem to mention a campfire or camping, so choose a " +
            "different kind of place, with its own world, seats and objects. Keep the story and " +
            "dialogue, apart from any mention of the fire. If the request does ask for a fire " +
            "in another language, keep the fire instead.",
        );
      }
      const report: Report = {
        ok: errors.length === 0,
        errors,
        warnings,
        duration: timeline?.duration ?? 0,
        script: text,
        removed: repaired?.removed ?? 0,
      };
      return JSON.stringify(report);
    },
    vocabulary: describeVocabulary,
    places: () => JSON.stringify(PLACES),
    /** Which styles have each object. An empty list means all of them. */
    objects: () =>
      JSON.stringify(
        Object.fromEntries(
          [...CATALOG.values()].map(({ id, packs }) => [id, packs === "all" ? [] : packs]),
        ),
      ),
    // Each one has a different place and layout, because models copy what the examples share.
    examples: () => [blossoms, coffee, bottle].map((script) => JSON.stringify(script)).join("\n\n"),
  },
});
