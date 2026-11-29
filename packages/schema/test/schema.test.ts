import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseScript } from "../src/index";

const hello = JSON.parse(
  readFileSync(new URL("../../../examples/scripts/hello.json", import.meta.url), "utf8"),
);

describe("parseScript", () => {
  it("accepts the example script", () => {
    expect(parseScript(hello).demo).toBe("hello");
  });

  it("names the field that is wrong", () => {
    const odd = { ...hello, meta: { ...hello.meta, resolution: [1921, 1080] } };
    expect(() => parseScript(odd)).toThrow(/meta\.resolution\[0\]/);
    expect(() => parseScript({ ...hello, demo: "nope" })).toThrow(/demo/);
    expect(() => parseScript({ ...hello, extra: 1 })).toThrow(/extra/);
  });
});
