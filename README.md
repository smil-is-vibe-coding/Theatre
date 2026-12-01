# Theatre

[![CI](https://github.com/smil-is-vibe-coding/Theatre/actions/workflows/ci.yml/badge.svg)](https://github.com/smil-is-vibe-coding/Theatre/actions/workflows/ci.yml)

![Eight different characters, a father kneeling to hug his daughter, a boy in a crystal cave, and a helicopter in flight](docs/scenes.jpg)

Theatre turns an idea, or a script, into a 3D story video with voices, subtitles and sound.
Describe a story and choose its length, or write the scene as JSON. Then preview it in your browser
and download it as an MP4.

## What it can do

- **Characters** of different ages, builds and heights, with 10 hairstyles, 6 outfits, beards and
  glasses. They talk, show emotions, hug, hold hands, sit, carry things, eat, drink, type and dance,
  and their actions fit their size. Their fingers grip handles, count out loud and make signs, and
  they open books and turn the pages. Everyone laughs in a way that suits their age, gender, build
  and voice.
- **AI stories** that are planned and edited before they're turned into scenes. This needs a Gemini
  API key. Everything else works without one.
- **Places:** furnished rooms, outdoor scenes with weather, city streets with traffic and crowds, a
  theatre stage, and worlds made of blocks, including caves.
- **Vehicles:** cars with doors that open, buses, bikes, boats, trains, planes and helicopters.
- **Action:** real physics for throwing, kicking and pushing things, plus climbing, building with
  blocks, and effects such as smoke and sparkles.
- **Six looks:** the default, `voxel`, `brick`, `urban`, `realism` and `anime`.
- **Wide videos and vertical reels,** with automatic cameras, styled subtitles, sound effects, and
  voices in English and Hindi.
- **Repeatable rendering:** on the same setup, `pnpm render` makes the same frames every time. Use
  `--verify` to check.

Four examples show laughing and what hands can do. You can watch them on the **Create** screen:

![A girl counting to six on her fingers, a father turning a page of a bedtime story, and a man drinking from a mug that he's holding by its handle](docs/hands.jpg)

| Example                                                          | What it shows                                    |
| ---------------------------------------------------------------- | ------------------------------------------------ |
| [The Worst Joke](apps/studio/public/showcase/the-worst-joke.mp4) | Five people, who each laugh in their own way     |
| [Ready or Not](apps/studio/public/showcase/ready-or-not.mp4)     | Counting to 10 on both hands, and a thumbs up    |
| [One More Page](apps/studio/public/showcase/one-more-page.mp4)   | Opening a book, turning its pages and closing it |
| [Great Coffee](apps/studio/public/showcase/great-coffee.mp4)     | Picking up a mug, drinking and an OK sign        |

The laughs are recordings of real people, shared under CC0, so you can use them in any video without
giving credit. [Here's who shared them](assets/shared/laughs/README.md).

Here's the campfire example:

![Four moments from the campfire example, with subtitles and an on-screen title](docs/campfire.jpg)

**New here?** Scroll down on the **Create** screen to see **What you can use**. It lists every object
in the style you've chosen, what people can do with each one, what has real physics, and all the
actions, characters, places and sounds. Click an object to add it to your story. The objects, and
what people can do with them, come from the same rules that make the videos
(`packages/director/src/guide.ts`).

## Status

Phases 0 to 7 are built, except for dissolves, which fade in from black for now. From Phase 8,
characters, climbing, the new vehicles and caves are built. **AI story writing works, but it's still
being improved.** See [PLAN.md](PLAN.md) for the full plan and [DECISIONS.md](DECISIONS.md) for
choices made along the way.

Known limits:

- **AI stories vary.** In the latest tests, on versions that were still changing, 60- and 120-second
  ideas gave videos of 55 and 124 seconds. One try at the 120-second idea failed, before broken scripts
  could be repaired. If there isn't enough story, the video is shorter, and the studio says why. Some
  lines can still be bland, and a story can still mention something that isn't there.
- **Not everyone always fits in tall videos.** If two people walk at once, too far apart to fit, it
  shows one and then the other. The same goes for someone who walks in while somebody else talks.
- **Gemini's free tier is small,** and its models are sometimes overloaded. If planning fails, the AI
  writes the script without a plan, and the dialogue is usually more basic.
- There are no child voices, so children use women's voices by default.
- Aircraft don't tilt as they fly, and traffic lights are always green.
- Animals can't move by themselves. After climbing, people can't hug or use objects until they
  come back down.

## Setup

Needs Node 20.19+, Go 1.27+ and ffmpeg (with ffprobe, for the render tests).

```sh
git clone https://github.com/smil-is-vibe-coding/Theatre.git
cd Theatre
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
| `pnpm story "an idea"`                    | Writes a story with AI and makes the video (`--help`)    |
| `pnpm json-guide`                         | Saves instructions for writing scenes with an AI chat    |
| `pnpm test`                               | TypeScript unit tests                                    |
| `pnpm test:api`                           | Go tests                                                 |
| `pnpm test:render`                        | Renders real videos in headless Chromium                 |
| `pnpm asset-check`                        | Checks that every style has every object it needs        |
| `pnpm typecheck`, `pnpm lint`             | Static checks                                            |
| `pnpm gen:humanoid`                       | Rebuilds the character after editing `tools/humanoid`    |
| `pnpm gen:laughs`                         | Rebuilds the laughs after editing `tools/laughs`         |
| `pnpm gen:manifest`                       | Updates `assets/manifest.json` after editing the catalog |
| `pnpm build:compiler`                     | Rebuilds the script checker that the Go server uses      |

`pnpm dev` and `pnpm test:api` rebuild the checker for you. Run `pnpm build:compiler` yourself
before using `go` commands directly. If you change the script rules while `pnpm dev` is running,
restart it.

### Example videos

The videos on the **Create** screen are in `apps/studio/public/showcase`, named after their scripts.
They're saved in the repo, so nothing needs to be rendered to run the studio. If you change one of
their scripts, make its video and picture again:

```sh
name=ready-or-not
pnpm render examples/scripts/$name.json -o out/$name.mp4
ffmpeg -i out/$name.mp4 -c:v libx264 -preset slow -crf 25 -c:a aac -b:a 96k \
  -movflags +faststart -y apps/studio/public/showcase/$name.mp4
ffmpeg -ss 5 -i out/$name.mp4 -frames:v 1 -q:v 4 -y apps/studio/public/showcase/$name.jpg
```

Use a moment that shows the action clearly for the picture (`-ss` is in seconds). To add another
video, also add it to the list in `apps/studio/src/Showcase.tsx`.

## Writing a script

The examples are in `examples/scripts`. To try them, open one from the **Examples** screen, then edit
its JSON in the **Studio**.
The preview updates when you pause typing. Edits are saved in your browser; **Reset** restores
the original.

Click **Download video (MP4)** to make the video in your browser. Nothing is uploaded. The result is
H.264 with AAC sound if the browser can make H.264. If it can't, the studio uses another format and
says so. Speech is only included with HD voices on. You can also click **Download JSON**, then
run `pnpm render path/to/script.json`, whose frames can be checked with `--verify`.

- **`meta`**: `resolution` is `[1920, 1080]` for a wide video or `[1080, 1920]` for a reel. `pack` is
  the visual style: `voxel`, `brick`, `urban`, `realism` or `anime`. Leave it out for the default.
- **`world`** is the theatre stage unless you set its `environment`:
  - `"outdoor"`, with a `ground`, a `sky` and a `backdrop` in the distance: `none`, `hills`,
    `mountains`, `forest`, `city` or `sea`. `weather` can be `rain` or `snow`.
  - `"indoor"`, with a `room`: `cafe`, `classroom`, `office`, `living_room`, `bedroom`, `kitchen` or
    `library`. `sky` sets the view from the windows, and whether lamps light the room.
  - A city road: outdoors, with `"street": "straight"` or `"crossroads"`. `traffic` and `crowd` can be
    `light` or `busy`.
  - A world made of blocks: outdoors, with a `biome` (`plains`, `forest`, `desert`, `snow`, `ocean` or `cave`)
    instead of a `ground` and `backdrop`.
- **`subtitles`** has a `style` (`reel`, `box`, `classic` or `none`), and a `position`, `size`,
  `color`, `highlight` and `uppercase`.
- **`spots`** are named places. On the stage, they're marked with tape.
- **`entities`** are the characters and objects. Characters can have a `voice`, `body`, `outfit` and
  `look` (see [Characters](#characters)). Objects can use
  `variant` for a color, and animals can be `small` or `large`.
- **`shots`** play in order, and everything stays as the last shot left it. Leave out `duration`
  and a shot lasts as long as it needs to. A shot with speech always has room for it.
- **A shot's `camera`** is `auto` if you leave it out, which edits the shot by itself: it shows who is
  talking, and everyone when people move. `"transition": "fade"` fades a shot in, and `"fade_out":
true` fades it to black.
- **Most cameras cut to anyone who speaks or walks outside the picture,** and follow people as they
  walk. If two people are too far apart to fit, it shows one and then the other. To stay on one
  view, such as someone's reaction, add `"hold": true`. `static_at`, `pov` and `top_down` always stay.
- **People turn partway toward the audience before they speak,** if they've walked or turned away from
  it. They don't turn if they're busy, or if `face` gave them an exact `angle`.
- **`audio`** sets how loud `effects`, `ambience` and `speech` are, from 0 to 1, and the `pace` of
  speech, from 0.8 to 1.25.

### Characters

Everything is optional, and anything left out is average:

```json
{
  "body": { "age": "elderly", "gender": "female", "build": "heavy", "height": "short" },
  "outfit": "dress",
  "look": { "hair": "bun", "glasses": true, "skin_tone": 5, "top_color": "purple" }
}
```

- **`body`**: `age` is `small_kid`, `kid`, `teen`, `adult` or `elderly`. `gender` is `male` or `female`.
  `build` is `thin`, `average`, `heavy` or `muscular`. `height` is `short`, `average` or `tall`.
- **`outfit`**: `casual`, `tshirt`, `shorts`, `sporty`, `dress` or `suit`.
- **`look`**: `hair` is `short`, `buzz`, `spiky`, `curly`, `bob`, `long`, `ponytail`, `pigtails`, `bun` or
  `bald`. It also has `beard`, `glasses`, `skin_tone` and colors.

Everyone shares one skeleton and set of animations, scaled to fit them. Their proportions are in
`packages/rig/src/body.ts`, and their shapes, hair and clothes are in
`packages/engine/src/actors/mesh.ts`.

### Placing things

Use exact positions (`at`, with `x` and `z`) for one or two things, and describe the rest:
`near`, `left_of`, `right_of`, `in_front_of`, `behind`, `between`, `along`, `on_top_of`, `inside` (a
room), `seated_on` (for characters), `held_by` (a character), and `at` with a building's `spot`. `around` and `scatter` make copies
called `id_1`, `id_2` and so on. `distance` is the gap between edges. Left and right are as you see
them when you look at the front of something. Change `meta.seed` for a different layout.

On stage, `x` goes from -5 to 5, left to right as the audience sees it, and `z` goes from -2 at
the curtain to 3 at the front. There is more room outdoors. Angles are in degrees: 0 faces the
audience and 90 faces the audience's right.

### Actions

| To do this                           | Use                                                                           |
| ------------------------------------ | ----------------------------------------------------------------------------- |
| Move, going around obstacles         | `walk_to`, `run_to`, `follow`, `face`                                         |
| Use things                           | `sit_on`, `stand_up`, `pick_up`, `place_on`, `drop`, `give`, `reach`          |
| Use what they're holding             | `drink`, `eat`, `read`, and `type` on a laptop or computer                    |
| Fly a kite outdoors                  | `fly_kite` while holding a `kite`. They can walk, or `give` it while it flies |
| Move things with physics             | `throw`, `kick`, `push`, and `drop` with `"fall": true`                       |
| Open and use things                  | `open`, `close`, `interact`                                                   |
| Use vehicles                         | `enter_vehicle`, `drive_to`, `exit_vehicle`                                   |
| Climb stairs or blocks               | `climb`                                                                       |
| Build with blocks                    | `build`, `place_block`, `break_block`                                         |
| Fall over, then get up               | `knock_down`                                                                  |
| Add smoke, sparkles or an explosion  | `effect`                                                                      |
| Do something together                | `hold_hands`, `hug`, `handshake`, `high_five`                                 |
| Use their fingers                    | `count` (says each number), `hand_sign` (such as `thumbs_up`)                 |
| Show feelings                        | `emote` (the face), `look_at`, `play` (a gesture)                             |
| Control any part of the body         | `pose`, then `relax`                                                          |
| Speak, or narrate without an `actor` | `say`                                                                         |
| Show words on screen                 | `show_text`, with " · " between parts that appear one by one                  |
| Anything else                        | `wait`, `sfx`                                                                 |

For something that two characters do together, write the action for only one of them. They walk
up to each other first if they need to.

`throw` at a person has three endings, which `on_hit` chooses: `catch` (the default if their hands are
free), `bounce` and `knock_down`. Only loose things move, such as balls, crates, barrels, chairs and
anything small. Doors, gates, chests and gift boxes can open. An `explosion_cartoon` throws loose
things within 3 m, but doesn't move people.

`pose` moves parts of the body to exact angles, on top of whatever else the character is doing.
It only changes the angles you give, so you can build up a movement in small steps:

```json
{ "actor": "yuki", "do": "pose", "duration": 0.8, "head": { "nod": 14 }, "torso": { "lean": 6 } },
{ "actor": "yuki", "do": "pose", "duration": 0.5, "right_arm": { "forward": 50, "bend": 100 } },
{ "actor": "yuki", "do": "relax" }
```

The parts are `head`, `torso`, `body`, and the `left_` and `right_` `arm`, `hand`, `fingers` and
`leg`. Each finger goes from 0 (straight) to 1 (folded). "Right" is always the character's own right. The studio's **What can I change?** panel lists every option.

### Timing

- **With `t`**, an action starts that many seconds into its shot. **Without `t`**, it starts when
  that character's previous action ends.
- **With `"parallel": true`**, an action runs alongside others, such as waving while walking. Two
  actions can't control the same part of the body at once. `emote` and `look_at` take no time, so
  they can happen during anything if you give them a `t`.
- **People take turns to speak.** A line waits for anyone who is already talking. Anything else
  the speaker does waits for their line, even if the recording is longer than expected.

### Speech

| Where                          | Voice                                                           |
| ------------------------------ | --------------------------------------------------------------- |
| Studio, with **HD voices** off | Your browser's own voice. It's instant, but timing is estimated |
| Studio, with **HD voices** on  | Kokoro, running in your browser. Downloads about 92 MB, once    |
| Videos from the studio         | The studio's HD voices, or no speech if they're off             |
| Videos (`pnpm render`)         | Kokoro, running in Node. Downloads its own copy, once           |
| Videos, with `--voices gemini` | Gemini, through the Go server. More languages, but very limited |

Kokoro is free, has no limits, and reads **English and Hindi**. Browser voices can't be saved, so
videos never use them. Turn on HD voices in the studio's **Reel** panel to hear what the video will
sound like. Its timing should be very close to the video's, but may not be identical. Each line is
only recorded once, and saved in your browser or in `.cache/voices`.

`style` only changes the speed of HD voices, such as "slow and spooky". Use faces, poses and gestures
to show feelings. Lines can include `<short pause>`. Hindi must be in Devanagari script. Lines in
other languages that use the Latin alphabet are read as if they were English. The subtitle font
covers English, most European languages and Hindi.

**Don't publish the built studio or its Docker image with HD voices yet.** They include a copy of
eSpeak NG (GPL v3), and we don't have its matching source. See [assets/LICENSES.md](assets/LICENSES.md).

## Vehicles and streets

Put someone in a vehicle with `enter_vehicle`, or start them there with `in_vehicle`. `on_street` puts a
vehicle in a lane. `drive_to` uses the roads and keeps to the left. Streets add their own places to go
to, such as `street_left`, `junction` and `cross_back`. You can also make roads from pieces in the
`urban` style, which join together with `connected_to`. Routes are in `packages/director/src/drive.ts`,
and the background cars and people are in `city.ts`.

Closed cars have doors that open by themselves. Boats need the `water` ground. Planes and helicopters
take off, fly to the target and land, and planes need at least 14 m to do it. Trains only go straight
forward or back.

## Blocks

Positions are `[x, y, z]` in whole meters, and blocks at `y` 0 stand on the ground. `build` makes a whole
`house`, `tower`, `wall`, `stairs`, `pyramid` or `bridge`, one block at a time. `pos` is the middle of
its front edge. Blocks also work on the stage and in normal outdoor scenes. Landscapes, buildings and
meshes are in `packages/director/src/voxels.ts`.

`climb` takes someone to the top of the block at `pos`, if each block on the way is only 1 higher than
the last. It also works on the `stairs` object, with `target`. People stay up there, and climb back
down before they walk anywhere else. Routes are in `climb.ts`.

## Physics

`packages/director/src/physics.ts` uses `cannon-es`, a physics engine in plain JavaScript. It runs while
the script is compiled, and the timeline keeps the position and rotation of everything that moves,
60 times a second. Frames can then be drawn in any order, and cameras and sounds know what will
happen. Catches don't use the engine. They follow an exact path, so they always work.

## Sound

`packages/audio` makes every sound in code, except for speech and laughs. Laughs are CC0 recordings of real people. Each clip
lists the moments that make a sound, such as a heel landing, in `tools/humanoid/clips.ts`. Tests
check these against the motion. Footsteps also depend on the ground. The studio and the renderer
use the same mix. Browsers only allow sound after a first click or key press.

## AI

The Go server in `apps/api` keeps the API key private. It writes a new video in three steps:

1. **Plan the story**: what each character wants, what's in the way, how they look and talk, and what
   happens, with every line of dialogue.
2. **Edit it.** Code finds problems such as clichés, long lines, too many or too few words, or objects
   that Theatre doesn't have. Then Gemini edits the plan. If it still needs an object that doesn't
   exist, Gemini edits it once more.
3. **Write the script.** The checker gives characters the bodies, clothes and voices from the plan,
   and checks that its objects and at least 80% of its lines are used. The server sends back any problems to
   be fixed, up to three times.

If Gemini replies with a plan that can't be used, the server asks again, if there's time. If
planning still fails, the script is written without a plan. Changes to a scene, and requests of 900
characters or more, skip the first two steps. Each new video uses at least three Gemini requests.
If Gemini is busy, the server waits 20 seconds and tries again, up to three times for each video.

To check scripts, the server runs the same TypeScript code as the studio, bundled into `compiler.js`, so there is only one copy of the rules.
You can choose a length from 5 to 180 seconds, and write up to 12,000 characters. The checker
compares each new scene with the request:

- **Dialogue in double quotes must be used word for word** in new scenes. Anything in quotes with at
  least three words counts.
- **Videos are never padded.** In new scenes, the checker removes set shot lengths, shortens long
  waits and hugs, and closes most gaps of more than 2 seconds when nothing happens. Then it makes
  people talk up to 20% faster or 7% slower, to get closer to the chosen length. If the video is
  still more than 8% too short or too long, the AI is asked to add more story or cut some. Plans for
  longer videos need more events and dialogue. If there still isn't enough story, **the video is
  shorter, and the studio says why**. If your own dialogue doesn't fit, the video is longer, because
  your words are never cut. The studio shows the actual length.

After the last try, the AI's best scene is used, even if it still has warnings. If none of them work,
code repairs the one that needs the fewest changes. It fixes or removes only the broken actions, and
never removes dialogue. It doesn't use any Gemini requests, and tells you if it removed anything. If
it would have to remove more than 30% of the actions, it doesn't repair the scene.

The **Place** menu on the Create screen chooses where the video happens, and the checker makes sure
that the AI uses it. With **Automatic**, the AI picks somewhere that suits the story. If nothing in
the request suggests a place, it's also given a few random ideas. New scenes only have a
campfire if the request mentions a fire or camping, or the campsite is chosen. The places are in
`packages/director/src/places.ts`.

The AI's instructions are in `apps/api/internal/writer`: `story.md` for planning, `review.md` for
editing, `prompt.md` for the script, and `characters.md` for describing people. The lists of actions, objects
and other options are added automatically.

| Package             | What it does                                               |
| ------------------- | ---------------------------------------------------------- |
| `internal/compiler` | Runs the TypeScript script checker                         |
| `internal/gemini`   | Calls Gemini, with time limits, retries and a backup model |
| `internal/writer`   | Plans and edits stories, writes scripts and has them fixed |
| `internal/settings` | Reads the settings that the server and `pnpm story` share  |
| `cmd/story`         | Writes one script for `pnpm story`                         |
| `internal/voice`    | Records lines for `--voices gemini`, and saves them        |
| `internal/web`      | Serves the API and the studio, and applies limits          |

Prompts, and the current script when changing a scene, are sent to Google. Spoken lines are only sent to Google to be recorded if you use `--voices gemini`. Some browser voices work online, so the browser may send lines to its own provider. The server doesn't log
them, and asks Gemini not to store them (`store: false`). **On Gemini's free tier, Google says it
may use content to improve its products. On the paid tier, it says it doesn't.** Check Google's
current terms before letting other people use the app.

### From an idea to a video

```sh
pnpm story "two roommates argue about the last slice of cake" --seconds 30 --format vertical
```

This writes the script, saves it next to the video, and makes the MP4. It needs Go and a
`GEMINI_API_KEY` in `.env`. Add `--script-only` to skip the video, or `--help` for all the options.
Without a graphics card, a 20-second vertical video took about 4.5 minutes.

### Writing scenes in an AI chat

`pnpm json-guide` saves `out/gemini-json-guide.md`. It has every field, limit and allowed value, what
people can do with each object, common mistakes, and an example. Most of it comes from the app's own
code, so run it again after adding features.

1. Give the whole file to an AI chat, such as Gemini, and fill in **My idea** at the end.
2. Open the blank example in the studio, and replace its JSON with the reply.
3. If there are errors, paste them back into the chat and ask for the whole scene again.

This doesn't use the app's Gemini requests. Unlike **Create**, it doesn't plan the story, remove
gaps, adjust the length or repair mistakes.

## Deploying

**Before you share the studio or the Docker image,** read the warning under [Speech](#speech).

The Docker image holds the Go server and the studio. The server doesn't make MP4s. Visitors' own
browsers do, or you can use `pnpm render`. Browsers only allow this over HTTPS or on localhost.

```sh
docker build -t theatre .
docker run -p 8787:8787 -e GEMINI_API_KEY=... -e ACCESS_CODE=... theatre
```

Recordings are kept in a temporary folder that is lost when the container stops. To keep them,
set `SPEECH_DIR` to a folder on a volume that the container's user can write to. Nothing deletes
old recordings, so check its size now and then.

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

## License

Theatre doesn't have a license yet. Other people's packages and assets have their own licenses. See
[assets/LICENSES.md](assets/LICENSES.md) for the main ones, and what needs to be done before launch.
