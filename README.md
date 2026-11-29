# Theatre

Turns scripts into 3D story videos. See [PLAN.md](PLAN.md) for the full plan and
[DECISIONS.md](DECISIONS.md) for choices made along the way.

**Status:** Phases 0 to 2 are done. Scenes are JSON scripts that you can edit with a live preview
in the studio, then render to MP4. There is no AI yet.

## Setup

Needs Node 20.19+ and ffmpeg (with ffprobe, for the render tests).

```sh
corepack enable pnpm
pnpm install
pnpm --filter @theatre/renderer exec playwright install chromium
```

On WSL, `which pnpm` should not start with `/mnt/c`. The Windows version of pnpm can't install
into the Linux filesystem. `corepack enable pnpm` fixes this; open a new terminal afterwards.

## Commands

| Command                                   | What it does                                              |
| ----------------------------------------- | --------------------------------------------------------- |
| `pnpm dev`                                | Opens the studio: templates, live JSON editor and preview |
| `pnpm render examples/scripts/hello.json` | Renders to `out.mp4` (`--help` lists the options)         |
| `pnpm render <script> --verify`           | Renders twice and checks that every frame matches         |
| `pnpm test`                               | Unit tests                                                |
| `pnpm test:render`                        | Renders real videos in headless Chromium                  |
| `pnpm typecheck`, `pnpm lint`             | Static checks                                             |
| `pnpm gen:humanoid`                       | Rebuilds the character after editing `tools/humanoid`     |

## Writing a script

The templates are in `examples/scripts`. To try them, pick one in the studio and edit its JSON.
The preview updates when you pause typing. Edits are saved in your browser; **Reset** restores
the original.

To make a video of an edited script, click **Download JSON**, then run
`pnpm render path/to/script.json`.

- **`spots`** are named places, marked with tape on the stage floor.
- **`entities`** are the characters: where they start, which way they face and their colors.
- **`shots`** play in order, and everyone stays where the last shot left them.
- **`actions`** can be `walk_to`, `face`, `play`, `wait` or `emote` (which has no effect yet).
  - **With `t`**, an action starts that many seconds into its shot.
  - **Without `t`**, it starts when that character's previous action ends. If you change an
    earlier action, later ones without a `t` move to match.

`x` goes from -5 to 5, left to right as the audience sees it. `z` goes from -2 at the curtain to 3
at the front. Angles are in degrees: 0 faces the audience and 90 faces the audience's right.

The format covers everything in PLAN.md section 8. Features that aren't built yet give an error,
so a video never silently leaves something out. Camera types and moves, transitions and `emote`
give a warning instead.

## How a frame is made

1. `schema` checks that the script is well formed.
2. `director` checks that it makes sense and compiles it into a `Timeline`, which is plain data.
3. `sampleTimeline(timeline, time)` works out where everything is. It is a pure function.
4. `Theatre.renderFrame(frame)` turns the frame number into a time, then poses and draws the scene.

The studio and the renderer share all four steps. The renderer then reads back the pixels, sends
them to Node over a WebSocket, hashes them, and streams them into ffmpeg. For live edits, the
studio calls `Theatre.setTimeline`, which switches timelines without reloading the model.
