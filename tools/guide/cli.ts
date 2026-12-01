/** Saves the instructions for writing scenes with an AI chat. Run with `pnpm json-guide`. */
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildGuide } from "./guide";

const folder = fileURLToPath(new URL("../../out/", import.meta.url));
const file = `${folder}gemini-json-guide.md`;
const guide = buildGuide();
await mkdir(folder, { recursive: true });
await writeFile(file, guide);
console.log(`Saved ${(guide.length / 1024).toFixed(0)} KB to ${file}`);
