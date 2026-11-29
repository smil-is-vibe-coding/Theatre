/**
 * The parts of Theatre that the Go server needs. `build.ts` bundles this into one JavaScript
 * file, which the server runs. That keeps a single copy of the rules for scripts.
 */
import { compileText, describeVocabulary } from "@theatre/director";
import { formatIssue } from "@theatre/schema";
import example from "../../examples/scripts/picnic.json";

interface Report {
  /** Whether the script can be played. */
  ok: boolean;
  errors: string[];
  warnings: string[];
}

Object.assign(globalThis, {
  theatre: {
    /** Checks a script. If `pack` is given, the script must use it ("" means no pack). */
    check(text: string, pack?: string): string {
      const { input, timeline, issues } = compileText(text);
      const list = (severity: string) =>
        issues.filter((i) => i.severity === severity).map((i) => formatIssue(input, i));
      const errors = list("error");
      if (timeline && pack !== undefined && (timeline.pack ?? "") !== pack) {
        errors.push(pack ? `meta, pack: Must be "${pack}".` : "meta, pack: Leave this out.");
      }
      const report: Report = { ok: errors.length === 0, errors, warnings: list("warning") };
      return JSON.stringify(report);
    },
    vocabulary: describeVocabulary,
    example: () => JSON.stringify(example),
  },
});
