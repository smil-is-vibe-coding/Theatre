# Decisions

Choices that PLAN.md left open, and places where we departed from it.

## Phases 0 and 1

- **The project is called Theatre.** Packages are named `@theatre/*`. PLAN.md still uses its
  working name, `reel-engine`.
- **No AI packages yet.** `packages/llm` and `packages/tts` will be created when that work starts.
  `assets`, `director` and `api` are empty shells.
- **We made our own humanoid instead of downloading a CC0 one.** `tools/humanoid` generates it. It
  uses the Mixamo bone names from section 6, and there is no third-party license to track. Its
  rest pose is a T-pose with every bone rotation at identity. Real Mixamo clips use different rest
  rotations, so they will need retargeting.
- **Poses are sampled, not played.** Babylon's animation playback advances with elapsed time.
  `ClipBlender` evaluates clips at an exact time and blends them itself, so any frame can be drawn
  in any order. Physics (Phase 6) depends on earlier frames, so it will need stepping from frame 0.
- **Walking is driven by distance.** The walk clip's position comes from how far the character has
  moved, so feet match the ground even while speeding up or slowing down. Small slips are still
  possible during the 0.2s crossfades and while turning on the spot.
- **The scene is right-handed,** like glTF: Y up, +Z forward. Models load without a mirrored root.
- **Rendering uses software (SwiftShader) by default.** It needs no GPU and gives repeatable
  pixels on one machine. `--gpu` is optional. Matching pixels across different machines or
  Chromium versions has not been tested.
- **We compare raw frames, not MP4 files.** Hashes are taken before compression, so an ffmpeg
  upgrade can't look like a rendering change.
- **Frames travel over a WebSocket.** For one 1080p frame, this took about 75 ms, against about
  1,100 ms for an HTTP POST and 145 ms for base64 through Playwright.
- **`hello.json` holds only output settings and a demo name.** Phase 2 replaces `demo` with the
  real scene script. `meta.pack` and `meta.seed` are left out until something uses them.
- **The studio has a play button and frame slider.** PLAN.md puts the scrubber in Phase 11, but
  a simple one makes it easy to inspect individual frames now.
- **Packages export their TypeScript source.** tsx, Vite and esbuild all read it directly, so
  package `build` scripts only check types. The studio also builds a web bundle.
- **Version limits:** Vitest 4, because 5 needs Node 22. TypeScript 5.9, as a conservative choice
  for typescript-eslint. Playwright is pinned because each version uses a specific Chromium build.
