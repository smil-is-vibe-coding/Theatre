/**
 * The parts of Theatre that the Go server needs. `build.ts` bundles this into one JavaScript
 * file, which the server runs. That keeps a single copy of the rules for scripts.
 */
import { compileText, describeVocabulary } from "@theatre/director";
import { formatIssue } from "@theatre/schema";
import campfire from "../../examples/scripts/campfire.json";
import blossoms from "../../examples/scripts/cherry-blossoms.json";
import { compare, fit, type Brief } from "./brief";

interface Report {
  /** Whether the script can be played. */
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** How long the video is, in seconds. */
  duration: number;
  /** The script, which may have been made changed slightly to match the brief. */
  script: string;
}

Object.assign(globalThis, {
  theatre: {
    /** Checks a script against a brief, which is JSON. */
    check(draft: string, briefJson: string): string {
      const brief = JSON.parse(briefJson) as Brief;
      const { pack } = brief;
      const text = brief.duration === undefined ? draft : fit(draft, brief.duration);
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
      const bare = timeline?.world.environment === "outdoor" && timeline.props.length < 5;
      if (pack !== undefined && bare) {
        warnings.push(
          "entities: The set looks empty. Add at least 5 objects that show where this is, " +
            "such as trees (with scatter), buildings, plants and furniture.",
        );
      }
      if (timeline) warnings.push(...compare(timeline, brief));
      const report: Report = {
        ok: errors.length === 0,
        errors,
        warnings,
        duration: timeline?.duration ?? 0,
        script: text,
      };
      return JSON.stringify(report);
    },
    vocabulary: describeVocabulary,
    examples: () => [blossoms, campfire].map((script) => JSON.stringify(script)).join("\n\n"),
  },
});
