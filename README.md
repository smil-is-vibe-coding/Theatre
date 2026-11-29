# Theatre

Turns scripts into 3D story videos. See [PLAN.md](PLAN.md) for the full plan and
[DECISIONS.md](DECISIONS.md) for choices made along the way.

**Status:** Phases 0 to 3 are done, along with sound effects and AI scene writing. You can
describe a scene or write it as JSON, preview it live with sound in six looks, and render it to
MP4.

## Setup

Needs Node 20.19+, Go 1.27+ and ffmpeg (with ffprobe, for the render tests).

```sh
corepack enable pnpm
pnpm install
pnpm --filter @theatre/renderer exec playwright install chromium
cp -n .env.example .env   # then add your GEMINI_API_KEY; everything except AI works without it
```

On WSL, `which pnpm` should not start with `/mnt/c`. The Windows version of pnpm can't install
into the Linux filesystem. `corepack enable pnpm` fixes this; open a new terminal afterwards.

## Commands

| Command                                   | What it does                                             |
| ----------------------------------------- | -------------------------------------------------------- |
| `pnpm dev`                                | Starts the studio and the Go server                      |
| `pnpm render examples/scripts/hello.json` | Renders to `out.mp4` (`--help` lists the options)        |
| `pnpm render <script> --verify`           | Renders twice and checks that the frames and sound match |
| `pnpm test`                               | TypeScript unit tests                                    |
| `pnpm test:api`                           | Go tests                                                 |
| `pnpm test:render`                        | Renders real videos in headless Chromium                 |
| `pnpm asset-check`                        | Checks that every style has every object it needs        |
| `pnpm typecheck`, `pnpm lint`             | Static checks                                            |
| `pnpm gen:humanoid`                       | Rebuilds the character after editing `tools/humanoid`    |
| `pnpm gen:manifest`                       | Updates `assets/manifest.json` after editing the catalog |
| `pnpm build:compiler`                     | Rebuilds the script checker that the Go server uses      |

`pnpm dev` and `pnpm test:api` rebuild the checker for you. Run `pnpm build:compiler` yourself
before using `go` commands directly. If you change the script rules while `pnpm dev` is running,
restart it.

## Writing a script

The templates are in `examples/scripts`. To try them, pick one in the studio and edit its JSON.
The preview updates when you pause typing. Edits are saved in your browser; **Reset** restores
the original.

To make a video of an edited script, click **Download JSON**, then run
`pnpm render path/to/script.json`.

- **`spots`** are named places, marked with tape on the stage floor.
- **`meta.pack`** is the visual style: `voxel`, `brick`, `urban`, `realism` or `anime`. Leave it
  out for the default look.
- **`world`** is the stage unless you set `"environment": "outdoor"`, with a `ground` and a `sky`.
- **`entities`** are the characters and objects. The studio's **What can I change?** panel lists
  all 224 objects. Objects can use `variant` for a color, and animals can be `small` or `large`.
- **`shots`** play in order, and everyone stays where the last shot left them.
- **`actions`** can be `walk_to`, `face`, `play`, `wait`, `sfx` or `emote` (which has no effect
  yet).
  - **With `t`**, an action starts that many seconds into its shot.
  - **Without `t`**, it starts when that character's previous action ends. If you change an
    earlier action, later ones without a `t` move to match. An `sfx` without a `t` plays at the
    start of its shot.
- **`audio`** sets how loud `effects` and `ambience` are, from 0 to 1.

On stage, `x` goes from -5 to 5, left to right as the audience sees it, and `z` goes from -2 at
the curtain to 3 at the front. There is more room outdoors. Angles are in degrees: 0 faces the
audience and 90 faces the audience's right.

Features that aren't built yet give an error, so a video never silently leaves something out.
Camera types and moves, transitions and `emote` give a warning instead. So do objects that a
style doesn't have, collisions, and objects that hide a character.

## Sound

`packages/audio` makes every sound in code, so there are no recordings to license. Each clip
lists the moments that make a sound, such as a heel landing, in `tools/humanoid/clips.ts`. Tests
check these against the motion. Footsteps also depend on the ground. The studio and the renderer
use the same mix. Browsers only allow sound after a first click or key press.

## AI

The Go server in `apps/api` keeps the API key private. It asks Gemini for a script, checks it,
and sends back any problems to be fixed, up to three times. To check scripts, it runs the same
TypeScript code as the studio, bundled into `compiler.js`, so there is only one copy of the rules.
The AI's instructions are in `apps/api/internal/writer/prompt.md`. The lists of actions, objects
and other options are added automatically.

| Package             | What it does                                               |
| ------------------- | ---------------------------------------------------------- |
| `internal/compiler` | Runs the TypeScript script checker                         |
| `internal/gemini`   | Calls Gemini, with time limits, retries and a backup model |
| `internal/writer`   | Writes the request, and asks for corrections               |
| `internal/web`      | Serves the API and the studio, and applies limits          |

Prompts, and the current script when changing a scene, are sent to Google. The server doesn't log
them, and asks Gemini not to store them (`store: false`). **On Gemini's free tier, Google says it
may use content to improve its products. On the paid tier, it says it doesn't.** Check Google's
current terms before letting other people use the app.

## Deploying

The Docker image holds the Go server and the studio. It doesn't render MP4s, which still happens
on your own computer with `pnpm render`.

```sh
docker build -t theatre .
docker run -p 8787:8787 -e GEMINI_API_KEY=... -e ACCESS_CODE=... theatre
```

Set the key as a secret on your host, and always use HTTPS. With an API key set, the server won't
start on a public address unless `ACCESS_CODE` is set too. The code only protects AI requests, so
anyone can still open the studio. It is one shared password, not user accounts. The hourly limit
is kept in memory, so it resets on restart, and each copy of the server has its own. `.env.example`
lists all the settings. Also set a spending limit on your Google account.

## How a frame is made

1. `schema` checks that the script is well formed.
2. `director` checks that it makes sense and compiles it into a `Timeline`, which is plain data.
3. `sampleTimeline(timeline, time)` works out where everything is. It is a pure function.
4. `Theatre.renderFrame(frame)` turns the frame number into a time, then poses and draws the scene.

The studio and the renderer share all four steps. The renderer then reads back the pixels, sends
them to Node over a WebSocket, hashes them, and streams them into ffmpeg. For live edits, the
studio calls `Theatre.setTimeline`, which switches timelines without reloading the model.
