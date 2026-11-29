# Theatre

Turns scripts into 3D story videos. See [PLAN.md](PLAN.md) for the full plan and
[DECISIONS.md](DECISIONS.md) for choices made along the way.

**Status:** Phases 0 and 1 are done. A hard-coded demo plays in the studio and renders to MP4.
There is no AI yet.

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

| Command                                   | What it does                                                  |
| ----------------------------------------- | ------------------------------------------------------------- |
| `pnpm dev`                                | Opens the studio: live preview, frame slider and orbit camera |
| `pnpm render examples/scripts/hello.json` | Renders to `out.mp4` (`--help` lists the options)             |
| `pnpm render <script> --verify`           | Renders twice and checks that every frame matches             |
| `pnpm test`                               | Unit tests                                                    |
| `pnpm test:render`                        | Renders real videos in headless Chromium                      |
| `pnpm typecheck`, `pnpm lint`             | Static checks                                                 |
| `pnpm gen:humanoid`                       | Rebuilds the character after editing `tools/humanoid`         |

## How a frame is made

1. `FrameClock` turns a frame number into a time. Time is never accumulated.
2. `helloAt(time)` returns where everything is at that moment. It is a pure function.
3. `Theatre.renderFrame(frame)` poses the scene to match and draws it.

The studio and the renderer both call `renderFrame`. The renderer reads back the pixels, sends
them to Node over a WebSocket, hashes them, and streams them into ffmpeg.
