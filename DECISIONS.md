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

## Phase 2

These replace the Phase 1 notes about what `hello.json` contains, and about `director` and
`assets` being empty.

- **`t` is optional.** PLAN.md says that a character's actions are sequential, and also gives each
  one a time. Leaving out `t` starts an action when the previous one ends. A `t` that overlaps the
  previous action is an error.
- **Unbuilt features are errors.** Camera types and moves, transitions and `emote` are warnings,
  because the scene still plays properly without them.
- **An action that gets cut off is a warning. One that never starts is an error.**
- **Parallel actions can't control the same thing.** A character can turn during a gesture, but
  can't turn while walking. Layering a gesture over a walk needs partial-body blending.
- **Characters turn before they walk.** They head for where the target is when the action starts,
  in a straight line. Paths around obstacles come in Phase 4. For now, collisions are a warning.
- **There is one camera.** It faces the stage and fits everyone's movement in the shot, as far as
  the set allows. `slow_push_in` is included because the hello demo uses it. The rest is Phase 5.
- **Shots already play in sequence and keep everyone's positions.** PLAN.md puts this in Phase 5,
  but the templates need it. Every change of shot is a cut.
- **The script format has some additions:** `meta.description`, for the template picker, and
  `look.top_color`, `bottom_color` and `shoe_color`. Section 7.1 asks for outfit colors, but
  section 8 doesn't name the fields. Most other fields now have defaults.
- **Seven clips were added:** `nod`, `shake_head`, `bow`, `cheer`, `clap`, `jump` and `dance`.
  All but `bow` are in section 6.
- **The studio has a JSON editor and template picker.** PLAN.md puts editing in Phase 11. The
  editor doesn't have autocomplete or MP4 export yet.
- **The compiled timeline is plain data.** The command line compiles the script once and sends the
  result to the headless browser. The studio uses the same compiler.
- **No LLM vocabulary.** Section 14 asks for it with every new action, but AI work hasn't started.

## Phase 3, sound and AI

These replace earlier notes that say there are no AI packages, that `api` is empty, that
`meta.pack` is left out, and that the LLM vocabulary is missing.

### Assets and styles

- **Placeholders are lists of simple parts.** They are plain data, so their bounds always match
  their shape, and the Go server can use them to find collisions. The engine builds the meshes.
- **The manifest is built in code.** `assets/manifest.json` is a copy for other tools. `asset-check`
  fails if it is out of date. Nothing loads GLB objects yet, because there aren't any.
- **No pack means the default look,** which can use every object. Packs replace a missing object
  with a similar one or a plain box, and show a warning.
- **The humanoid has a round body and a boxy one** on the same skeleton. The boxy one is for the
  voxel style, and works with every animation.
- **Voxel has its own look.** It uses plain characters and neat two-tone tiles instead of speckled
  pixel textures, to stay clear of existing games (PLAN.md section 2).
- **We draw outlines ourselves.** Babylon's are missing from early frames, because its ready check
  doesn't wait for their shader. They also hide small details, such as eyes.
- **The renderer stops at the first browser error.** A shader that failed to compile used to make
  it wait forever.
- **Outdoor scenes were added,** because most objects don't belong on a stage. Terrain is flat,
  and there is no weather. `time_of_day` isn't used, because `sky` covers it.
- **Realism is a starting point.** It has PBR materials and ACES tone mapping, but no HDRI
  lighting, depth of field or detailed models.
- **Scripts can be up to 5 minutes long,** because sound is mixed in memory.

### Sound (part of Phase 10)

- **Sounds are made in code** instead of using recordings. They are the same every time, and need
  no licenses. They were checked with tests and level measurements, but not by ear.
- **Clips say when they make sounds,** and tests compare those times with the motion.
- **The soundtrack is added while the video is encoded.** PLAN.md suggests a second ffmpeg pass,
  but one pass is simpler.
- **`sfx` is an action,** and `audio` sets the volumes. Section 8.4 asks for sound events, but
  doesn't define them. There is no music or speech yet.

### AI and the Go server (part of Phase 8)

- **The server is in Go,** not Node as in PLAN.md. It has two direct dependencies: goja, which runs
  JavaScript, and godotenv. AI code is in `apps/api`, so there is no `packages/llm`.
- **Go runs the TypeScript checker** using goja. Rewriting the rules in Go would create a second
  copy that could drift. `compiler.js` is generated, so it isn't in Git.
- **It uses Gemini's Interactions API,** which Google recommends for new projects. It considers
  `generateContent` to be legacy. Only Gemini is supported, so there is no Anthropic adapter.
- **Models are tried in order:** `gemini-4-hydrogen`, then `gemini-3.5-flash-lite`. In our tests,
  Hydrogen was always busy (503 errors), and Gemini 3.6 and 3.8 Flash timed out. **Only Flash-Lite
  has been tested writing scenes.** A model that fails is skipped for two minutes.
- **Each correction is a complete request.** Resuming a conversation means returning the model's
  thought signatures, which might not work with a different model.
- **One request writes the whole script.** PLAN.md has separate story, shot list and script
  stages, but these short scenes don't need them. There is no `runs/<id>/` log, because prompts
  are private. There is no `pnpm story` command, because the studio covers it.
- **The AI chooses coordinates.** PLAN.md prefers relations, such as "next to the house", but
  those need the Phase 4 layout solver. Until then, the checker reports collisions and objects
  that hide characters, and the AI fixes them.
- **An access code and an hourly limit protect the API key.** The hourly limit covers everyone
  together, because limits for each address are easy to get around. Other websites can't use the
  API through a visitor's browser.
