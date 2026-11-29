/**
 * Checks that every pack has every archetype it needs, and that the manifest is up to date.
 * `pnpm asset-check` only reports. `pnpm gen:manifest` (--write) updates the manifest first.
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildManifest, CATALOG, ManifestSchema } from "@theatre/assets";
import { PACKS } from "@theatre/schema";

const MANIFEST = new URL("../../assets/manifest.json", import.meta.url);
const PACK_FILES = new URL("../../assets/packs/", import.meta.url);

const manifest = ManifestSchema.parse(buildManifest());
// One asset per line keeps the file compact and its diffs readable.
const text = `[\n${manifest.map((asset) => JSON.stringify(asset)).join(",\n")}\n]\n`;
if (process.argv.includes("--write")) await writeFile(MANIFEST, text);

const problems: string[] = [];
const saved = existsSync(MANIFEST) ? await readFile(MANIFEST, "utf8") : "";
if (saved !== text) {
  problems.push("assets/manifest.json is out of date. Run `pnpm gen:manifest`.");
}

for (const pack of PACKS) {
  const assets = manifest.filter((asset) => asset.pack === pack);
  const provided = new Set(assets.map((asset) => asset.archetype));
  const required = [...CATALOG.values()].filter(
    ({ packs }) => packs === "all" || packs.includes(pack),
  );
  for (const { id } of required) {
    if (!provided.has(id)) problems.push(`${pack} is missing ${id}`);
  }
  for (const { id, file } of assets) {
    if (file && !existsSync(fileURLToPath(new URL(file, PACK_FILES)))) {
      problems.push(`${id} points to a missing file: ${file}`);
    }
  }
  const placeholders = assets.filter((asset) => asset.file === null).length;
  console.log(
    `${pack.padEnd(8)} ${provided.size}/${required.length} archetypes, ${placeholders} placeholders`,
  );
}

for (const { id, similar } of CATALOG.values()) {
  if (similar && !CATALOG.has(similar)) {
    problems.push(`${id} falls back to ${similar}, which doesn't exist`);
  }
}

for (const problem of problems) console.error(`error: ${problem}`);
if (problems.length > 0) process.exitCode = 1;
