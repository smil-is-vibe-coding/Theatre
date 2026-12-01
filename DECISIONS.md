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

## Phase 4, interaction and reels

This also covers the interactions from Phase 6 (apart from physics), and the speech, lip sync and
subtitles from Phase 10. They replace earlier notes that say paths are straight, gestures can't be
layered, faces don't change, there is no speech, and shots need a duration.

### Bodies and interaction

- **`packages/rig` works out every pose.** It is plain math, so tests can check that hands really
  touch. It takes the clips' poses, then adds posture, looking, and arms. It solves everyone
  together, with arms last, because hands can only meet once shoulders have stopped moving.
- **Each body part has its own list of changes.** Each change blends from the one before, so
  `pose`, holding hands and carrying can all be added to walking or sitting. Short contacts, such
  as hugs, go back to whatever came before.
- **Contact depends on distance.** If people move apart, they let go instead of stretching.
- **Sitting clips are made for one height of seat.** The rig moves the hips for other heights, and
  keeps the feet on the floor.
- **Faces move small bones** instead of using blendshapes, so they work in every style. `loving` and
  `shy` were added to the list in section 7.1.
- **Objects follow the hands that hold them.** There is no physics yet, so `drop` puts them down
  gently, and `throw` isn't supported. Objects with a `grip` point are held there in one hand.
- **Only people can act.** Animals can be carried, but can't move by themselves.

### Layout and paths

- **Paths are found with our own code,** not Recast. Recast uses WebAssembly, which the checker
  can't run inside Go. Everything here is a rectangle on flat ground, so the shortest path only
  turns at corners. That makes a small, exact search possible.
- **Left and right are from the viewer's side,** looking at the front of the target. Section 8.1
  only says "relative to target facing", and this is what people usually mean.
- **`distance` is the gap between edges,** so a small value never makes things overlap.
- **Exact positions are placed first,** and everything else keeps clear of them.
- **`held_by` was added,** because AI often wanted a character to start out holding something.
- **`scatter` uses named areas,** which never block the view. It doesn't need `archetype`, because
  the entity already has one.

### Timing

- **`duration` is optional for shots.** A trial run measures how long the actions need, then
  everything it changed is undone. It's a minimum for shots with speech, because recordings can
  be longer than expected. Recording a line should never break a script that worked.
- **Lines never overlap.** They wait their turn, so recordings of any length still work.

### Speech and subtitles

- **Videos use Kokoro, and the studio can too.** Gemini's free tier turned out to be 10 lines a
  day on its main speech model, which is far too few for reels. Kokoro is free, has no limits, and
  runs in both the browser and Node. Both use the 92 MB version, to keep their timing close.
- **The browser's own voice is the default in the studio.** It's instant and downloads nothing.
  It can't be saved, so videos always use Kokoro.
- **We convert Hindi to sounds ourselves.** Kokoro has four Hindi voices, but its JavaScript package
  only converts English. The main difficulty is the vowels that are written but silent. As a
  check, the Whisper speech recognition model understood all six of our test sentences in both
  voices that we tried. It made small mistakes, such as hearing "गर" for "घर".
- **Kokoro can't act.** It doesn't follow style directions, so `style` only changes the speed. It
  can't laugh or gasp either, so those are removed from what it reads.
- **The voice engine's files come from our own site.** By default they come from a public CDN, which
  would mean running another site's code. Only the model and voices come from Hugging Face.
- **The voice engine is excluded from Vite's pre-bundling.** Otherwise, `pnpm dev` replaces the
  addresses of its files with their contents, and HD voices can't start.
- **Gemini voices are optional,** with `--voices gemini`, for other languages. Google doesn't label
  its voices by gender, so we measured them: 189 to 250 Hz for the female voices, and 109 to
  150 Hz for the male ones.
- **Sarvam and Indic Parler-TTS aren't used.** Sarvam's site offers ₹100 of free credit once, and
  then charges ₹3 for 1,000 characters (November 2026). It could still be added to
  `internal/voice` for better Hindi or other Indian languages. Indic Parler-TTS has about 938M
  parameters, which is too many for a small Go server.
- **Word times are estimated.** The voices don't provide them. We share out the parts of a recording
  that have sound by the length of each word, so subtitles pause when the speaker does. They can
  still be slightly off.
- **The mouth opens with the loudness of the speech.** It doesn't make the shape of each sound.
- **Subtitles are drawn on a 2D canvas,** which the renderer adds to each frame. The studio uses the
  same code. They use Poppins (OFL), which is included so that they look the same everywhere.
- **There is no music yet.**

### AI

- **The debug log led to several changes.** Most of the AI's failed drafts broke rules that were
  stricter than real life. Lines now take turns, people wait for others to arrive, a hug only
  needs one free arm, and faces can change at any time. Turn on this log with `DEBUG=1`. It's off
  by default, because it can include parts of people's scenes.
- **The checker asks for more scenery** in new outdoor scenes that look empty.

## Phase 5, cameras, living scenes and the new studio

### Cameras

- **`auto` is the default camera.** It edits like a film editor: the group, whoever is speaking, a
  reaction during long lines, then the speaker again. Cameras are planned last, once it's known who
  looks at whom, so that faces are filmed from the front.
- **Framing uses people's real head positions,** including when they sit. It looks for an angle that
  isn't blocked by objects or other people. Wide groups in tall videos show more sky than ground.
- **`medium` and `close_up` cut to whoever answers.** The AI often kept the camera on one person while
  someone else spoke. If the subject only listens, the camera stays on them for their reaction.
- **`dissolve` fades in from black for now.** A real dissolve needs two scenes drawn at once.

### Living scenes

- **Fire, smoke, stars, clouds, petals and fireflies only depend on the time,** so every render is
  identical. The sky is larger than the stars' distance, or it hides them when the camera is far away.
- **Cups tip when people drink, and laptops rest on people's laps.** `lap` is a separate way of holding
  something, which leaves both hands free. People pick the laptop up before they stand.
- **Actions without a fixed time wait for conflicts to end,** such as a hug that someone else started.
  Otherwise, a recording with a different length could break a scene that had worked.

### Length and dialogue

- **Speech estimates were about 18% too long.** They allowed too much for pauses. For 12 lines, they
  now come to 63.7 seconds, and the HD recordings come to 62.3. Other voices and styles can differ.
- **The length is fitted in code before asking the AI again.** Language models are bad at timing.
- **Dialogue in quotes is checked in code.** Capitals and punctuation are ignored, and a line can be
  split up. The old limit of 2,000 characters cut off long requests without saying so. It's now
  12,000, and longer requests are refused instead of cut.

### Studio

- **There are three screens:** Create, Examples and Studio. The address uses `#`, so the Go server
  doesn't need to know about them.
- **Playing and downloading wait for HD voices.** Until then, the timing is only an estimate. You can
  choose to watch without waiting, but not to download. If a line can't be recorded, both are
  allowed, and that line is silent.
- **MP4s are made in the browser with Mediabunny** and WebCodecs, so videos need no server and stay
  private. This uses the same drawing, overlay and sound code as the renderer, but the browser's own
  video encoder, so files aren't identical between computers. An AAC encoder is only downloaded if
  the browser doesn't have one. Our test browser didn't, and made H.264 with AAC.
- **`mp4-muxer` isn't used,** because it's deprecated in favour of Mediabunny.

### Places

- **Too many scenes had campfires, for three reasons.** A complete campfire script was the last thing
  the AI read, the prompt gave exact positions for logs around a fire, and asking for a new story in
  the studio's change box kept the old place. With the old prompt, 2 of 3 requests about people
  sitting and talking got one, though none mentioned a fire. Six other requests had none.
- **Better instructions weren't enough.** One request, about friends sharing their fears at night,
  still got a campfire 3 times out of 3. The checker now asks for another place unless the request
  mentions fire or camping, in English or Hindi. After that, it was 0 out of 3. These are small
  samples from one model (`gemini-3.5-flash-lite`), and repeated requests can still get the same
  place. For requests in other languages, the AI decides if they ask for a fire.
- **The AI's examples must have different places, and none can have a campfire.** A test checks this.
- **Rooms are closed boxes that are all the same size,** set in one place. Their ceiling can only be
  seen from below, so `top_down` can look through it. Rooms that are objects, such as
  `room_office`, still work outdoors.
- **Backdrops are flat, like painted scenery.** With real depth, far mountains poked through near ones.
  Beside the sea, everything has to stay on the beach.

### More camera fixes

- **Indoors, the camera stays inside the room.** If it would go through a wall, it moves closer. Tests
  try almost every camera with several moves, shapes and positions, including beside the walls.
  `top_down` has its own test. We turned the protection off to check that the tests fail without it.
- **Clear views are checked where the camera will really be.** The check used one wide view of a whole
  walk, while the real camera stayed close, so someone else's head could fill the picture.
- **Cameras that show one person avoid filming them from behind,** except `follow` and `pov`. `medium` and
  `close_up` also cut when someone arrives, if the best direction has changed by more than 30°.
- **People stand beside things that are farther back,** if there's room, so that their face can be seen.
- **People who get up to use something now turn to face it.** They were still treated as sitting, so
  they skipped the turn.
- **When someone is inside a building or room object, each of its parts is checked separately.**
  Otherwise, every direction looks equally blocked.

## Phase 6, physics and interaction

- **`cannon-es` replaces Havok, which the plan asked for.** Havok has to run from the start, so skipping
  around a video would show the wrong positions. It's also WebAssembly, which the AI server's
  JavaScript engine can't run, so the checker couldn't tell where things land. `cannon-es` is
  MIT-licensed plain JavaScript. In our test, Node and the server's engine agreed to 6 decimal
  places. It was last updated in 2022, so the version is pinned.
- **Physics runs once, while compiling, and the result is saved in the timeline.** It's slow in the
  server's engine (5.5 seconds for our first test), so results are reused, untouched things stay
  asleep, and only the 10 nearest loose things can move. An explosion with 8 loose things now takes
  about 1 second, and a repeat takes 0.13. Throws take less than 0.1.
- **Loose things are much lighter than in real life.** With realistic weights, a football moved a
  crate by 4 cm, which isn't fun.
- **People are solid, but physics doesn't move them.** Those that are walking count as standing where
  they were when it started. Something that's already moving can't be hit by something else.
- **Falling over is animated, instead of using a ragdoll.** It's predictable, looks better on cartoon
  characters, and leads smoothly into getting up. People always fall backward.
- **Actions that use the same object happen in the order they're written,** unless they have a `t`.
  Otherwise, someone could throw a ball again before it had been thrown back.
- **Group shots include flying things and effects,** up to 4.5 m from someone. Tall videos don't follow
  things to the side, because that makes people tiny. `auto` uses a group shot for big moments.
- **None of the AI's examples use physics.** After the campfires, we were worried that it would copy
  it. In our small test with `gemini-3.5-flash-lite`, all 4 action stories used physics, and none of
  the 3 quiet ones did. The checker warns if an explosion can't reach any of the loose things.
- **Not done yet:** speed lines, fog, falling leaves, and `lie_on`, `fight`, `spawn` and `despawn`.
  Vehicles and blocks are part of Phase 7.

## Phase 7, vehicles and worlds made of blocks

### Vehicles and streets

- **Vehicles follow Dubins paths,** which are the shortest routes for something that can't turn on the
  spot. Each one is tested with 300 random pairs of positions. If every normal route is blocked,
  vehicles try a tighter turn, so that they can turn around in a narrow street.
- **They drive on the left,** because the driver's seat is on the right.
- **Each ride has its own copy of the vehicle's trips,** so a person's position still only depends on
  the time. People hopped in and out until Phase 8 added doors.
- **Cars have real cabins now.** The old ones were solid, and shorter than a person.
- **The street's size and posts are each set in one place,** for drawing, driving, walking and cameras.
  At first, cameras didn't know about the traffic lights, and one filled a shot.
- **Background traffic and people use the same data as the story,** and the same random numbers every
  time. A car that would hit someone or something in the story is left out. Background cars are
  empty, so their windows are dark. They ignore the traffic lights, which never change.
- **Boats, planes, helicopters and trains** couldn't be driven until Phase 8.

### Worlds made of blocks

- **The look is our own:** 8 by 8 large pixels, in our own colors. Nothing is copied from any game.
- **The middle is always flat,** and hills start outside it. Climbing came in Phase 8.
- **Greedy meshing joins matching faces into bigger ones.** Tests compare it with a simple method that
  can't miss any. In a forest, it needs less than half as many. Only chunks that change are rebuilt.
- **Tests didn't notice that faces pointed the wrong way.** We only saw it in a render.
- **`build` makes a whole building,** because one can need more than 80 blocks, which is too many
  separate actions for the AI to get right. Builders work from the front corners, so that they can
  be seen.
- **Caves aren't included.** The plan says that they're optional.

### Checking speed

- **Some of the AI's driving scenes took more than 10 seconds to check, and were stopped.** Cameras did
  the same work again for every direction that they tried, and matching a scene's length planned
  its cameras three times. They now reuse that work, skip directions that can't win, and only plan
  cameras once. A harder scene than most went from over 10 seconds to 3.6, and is now a test. Of 33
  scenes, 32 stayed exactly the same, and one moved by about 1 mm.
- **None of the AI's examples use vehicles or blocks.** In our small test with
  `gemini-3.5-flash-lite`, all 4 requests for them used them, and none of the 3 quiet stories did.

## Phase 8, characters and stories

### Characters

- **`body` is a mix of age, gender, build and height.** PLAN.md had a short list of body types, but
  that couldn't describe someone like a tall, heavy, elderly woman. It was never supported, so no
  scripts needed to change.
- **A body scales the whole skeleton.** It also changes the size of the head and the width of the
  shoulders and hips. Animations still fit, because they only use rotations and the hips' position.
  Reaching is worked out at the normal size, after dividing by the scale.
- **Everyone's hips go in the same place on a seat.** Smaller people are moved back and up when
  they're drawn, and their feet don't reach the floor. Children get booster seats in vehicles with
  floors. Tall people sink into vehicle seats, so that their heads fit.
- **Much taller people bend down** to touch someone. Where hands meet depends on both people's arms.
- **The engine builds the body, hair and clothes.** There are too many combinations to keep in the
  model file, which now only has the skeleton, the animations and a hidden triangle that makes the
  skeleton load. Babylon needs triangles in code-built meshes in the opposite order from glTF.
- **Scenes that don't use `body` are the same as before.** I compared every pose, prop and camera in 33
  scenes, every half second, before and after adding bodies. Later changes to cars, such as doors
  and where people stand beside them, do change scenes that use those.
- **Children use women's voices,** because there are no child voices.

### Stories

- **The story is planned and edited before the script is written.** Writing everything at once led
  to simple plots, and dialogue that explained them.
- **Code finds weak spots before the edit.** It's free and reliable. It never criticises lines from
  the user's request.
- **Code adds the planned characters to the script.** Models often leave out bodies and clothes.
- **Up to 20% of the planned lines can be cut,** so that a long script can be made to fit.
- **Planning is optional, and limited to 100 seconds.** A review only starts in the first 60 seconds.
- **A plan that can't be used gets one more try.** Models sometimes make mistakes in the JSON.
- **Plans list their objects by name, and code checks them.** Before, a story about flying a kite was
  made without one, because we had no kite. Objects also have to exist in the chosen style. The
  editor is now given the list, and a story gets a second edit if it still needs something that
  doesn't exist. Anything left after that is taken off the list, so the script isn't asked for it.
  This can't find things that are only mentioned in the text, so it relies on the list being complete.
- **How the stories were tested.** The first test, while the code was still changing, gave one good
  story out of five. The second ran all five on one version, only using Gemini's backup model
  (`gemini-3.5-flash-lite`). It took seven tries, because Gemini was overloaded twice. All five were
  planned and gave working scripts, and the kite story flies a kite. Three were within 8% of the
  right length, and only one had no warnings. The puppy story was 10 s short and the kite story was
  5 s long. Four had someone bumping into a person or a door. One line mentions a poster that
  isn't there. These were checked by reading the scripts and looking at four frames from each video.
  Most of these problems have been fixed since. See "Length" below for the latest tests.
- **There's no Claude version or provider interface yet.** PLAN.md lists both, but Claude needs a paid
  key, and nobody has asked for it. `writer.Generator` is already a small interface that another
  provider could use.
- **`pnpm story` runs the Go writer, then the renderer.** The AI code is only in Go.

### Climbing, vehicles, caves and kites

- **A walk can also say how high someone is along the way.** They stay up there after climbing. Before
  they walk anywhere else, they come back down.
- **Vehicle doors each belong to a seat,** so they move separately. `open` and `close` don't use them.
- **Aircraft height only depends on the trip and the time.** Helicopters go straight up and down, and
  planes climb as they move. They don't tilt yet.
- **Boats, planes, helicopters and trains were rebuilt,** because riders were inside solid parts.
- **Caves keep the same space clear as other block worlds,** so people can build in them. Cameras stay
  below the roof.
- **A flying kite is still held,** by its string. Its place compared with the hand only depends on the
  time, so people can walk or pass on the string. It comes down before they use that hand for
  something else, but if they fall over, they keep hold of it.

### The list of what people can use

- **The studio's object list uses the director's own checks,** such as whether something can be picked
  up or kicked. A test tries to pick up, push, kick and open every object, and to sit on everything
  except vehicles, so the list can't disagree with what really happens. Another test makes sure that
  every action is included. The descriptions of physics are written by hand.
- **It follows the chosen style,** so it never suggests an object that the style doesn't have.

### Who the camera shows

I measured 45 scenes in wide and tall videos, ten times a second, before and after these changes.

| Problem                                | Before          | After              |
| -------------------------------------- | --------------- | ------------------ |
| Walking outside the picture, wide      | 0.5% of walking | 0%                 |
| Walking outside the picture, tall      | 10.4%           | 6.3%               |
| Speakers with their back to the camera | 15.0% to 15.8%  | 3.9% to 4.4%       |
| Speakers outside the picture           | 0.6%            | 0% wide, 0.7% tall |

- **After planning a shot, the camera checks who should be seen,** and cuts to anyone who speaks or
  walks outside the picture. Being too small to notice counts as outside it. When this replaces part
  of a group shot, the rest of that shot is framed again. Before, it stayed far enough away to show
  everywhere that people walked, so they were tiny.
- **What's left in tall videos** is mostly two people walking at once, too far apart to fit, so it shows
  one and then the other. The rest is someone walking while somebody far away talks. It shows up to
  1.8 seconds of the arrival, and then whoever is talking. That's also why speakers are off screen
  slightly more often in tall videos.
- **People have to be at least 20% of a tall picture's height** to count as seen, and 15% of a wide
  one. This means that fewer pairs of people fit together, so walking off screen went from 5.0% to
  6.3% in tall videos. But nobody is too small to see on a phone.
- **A speaker behind someone else doesn't count as seen.** Seeing over someone's head isn't enough,
  because their hair can still hide the lower half of the face. The checks used to ignore that, so a
  punchline was said by someone who couldn't be seen. This happened in 0.6% to 0.7% of speech in 50
  scenes, and now it doesn't happen in any of them. People closer together than 0.6 m, as in a hug,
  always overlap, so they aren't checked when deciding whether to cut.
- **A parked car doesn't count as driving,** so the camera moves in on someone who talks in one. While a
  vehicle is moving, the camera follows all of it.
- **Long lines show the speaker with the listener,** instead of only the listener.
- **People "cheat out", as stage actors do.** Nearly every speaker with their back to the camera had
  just walked away from the audience. The camera can't go behind the set, so they turn instead.
- **Two people don't stop in the same spot.** Someone who walks somewhere, or goes to reach something,
  stops beside anyone who is there or on their way. Doors are the exception, because people have to
  stand by the handle.

### Length

- **Short videos used to be stretched by making every shot longer.** That caused most of the empty
  pauses. One 47-second video had 23 seconds when nothing happened. The AI was also told to plan at
  most 10 beats, when 120 seconds needs about 20, and never to add dialogue.
- **Now, empty time is removed instead of added.** On ten saved AI scenes, this cut it from 60 seconds
  to 2.6, and kept every line. Only new scenes are changed, because people who change their own
  scene may want its pauses. Set shot lengths also caused pauses if the real voices were faster than
  estimated.
- **Plans that are too short get a second edit.** This can mean one more Gemini request.
- **Code finds some things that are mentioned but can't be seen,** such as a poster, from a list of
  common ones. It can't find everything.
- **A script that still doesn't work after every try is repaired in code.** Longer scripts have more
  chances for small mistakes, and one was enough to lose a whole video. The repair
  (`tools/compiler/repair.ts`) only changes cameras, transitions and actions. It never removes
  anything that's said. It can't fix a missing person, object or place.
- **Puppies and kittens are made small in code,** because the AI ignored the instruction.
- **A plan that's too short is judged by how much is missing.** Before, a 142-word plan for a
  120-second video lost to a 22-word one, because it had more small problems.

I also tested new AI stories with only Gemini's backup model. These ran while the code was still
changing, so they weren't all on the same version.

| Story                      | Before                  | After                                     |
| -------------------------- | ----------------------- | ----------------------------------------- |
| A parking spot, 60 s, tall | not tested              | 54.6 s, no gaps over 2 s                  |
| A new café, 120 s, tall    | 54 s, in the first test | 123.6 s, with one gap of 3.5 s, now fixed |
| A lost puppy, 40 s, wide   | 29.8 s                  | 36.5 s                                    |

- **The first café video had no gaps,** but was short because the fuller plan was thrown away.
- **The second one needed a repair.** It had mistakes in all four tries, so one action was removed. It's
  121.4 s without its gap, with all 14 lines. The gap was the "idle" gesture, which is only standing
  still, so it's now treated like a wait. An earlier try failed, before repairs were added.
- **`pnpm story` has now made a whole video from one idea.** It took 4.5 minutes without a graphics
  card, for 19.7 seconds of 1080×1920 video with voices. It showed the hidden punchline above, which
  was then fixed. That video hasn't been made again, but its frames have been checked.

## Phase 9, hands

- **Each finger has two bones,** which adds 20 bones. Two are enough to make a fist or hold a handle.
  Each clip has one shape for each hand, stored only at its start and end, so `humanoid.glb` only grew
  from 1.4 MB to 1.5 MB. In the voxel style, fingers are blocks.
- **Grips come from each object's history, not from actions.** `holding.ts` works out who is holding
  what, so catching, giving and dropping all get good grips without any code of their own.
- **How something is held depends on its model.** `grip.ts` uses the part at an object's `grip` point.
  Its size says how far to close the fingers, and its longest side says which way to turn the hand.
  Each finger closes until it touches. Small things without a handle rest on a palm, and large things
  go between two hands. The mug's handle now has a gap for fingers, and tools are held by the handle.
- **The palm goes to the object, instead of the wrist.** The object then moves smoothly into place,
  instead of jumping. The same thing happens in reverse when they put it down.
- **People make sure they can reach.** Before, they leaned by a rough guess. When taking a mug from the
  middle of a table, their hand stopped up to 34 cm away, and the mug jumped the rest of the way. Now
  the lean and crouch are worked out using the skeleton, and they choose a side of the table that's
  close enough. If they can, they avoid turning their back to the audience, even if it means walking
  behind the table. Adults now get within 2 cm of everything tested on a table, apart from a shelf
  that's too high. Balls, boxes and bags on the floor are just as close.
- **Some things are still too far to reach.** Small children stop up to 28 cm short of the middle of a
  table, and older children stop 11 cm short. Adults stop 9 cm short of a mug on the floor, and 6 cm
  short of an umbrella. Those things still move smoothly into their hands, but across a gap.
- **A camera test ignores small heads.** Walking behind a table makes the person look smaller, so
  someone nearer can look over 1.35 times bigger, even if both look small. Heads under 15% of the
  picture's height now pass. The largest one over the old limit was 14%.
- **Books have two halves that turn around the spine,** and the page is seven strips, so that it bends.
  While someone reads, the book's place depends on their chest, and their hands follow the book. The
  right hand opens the cover and turns each page, letting go once it's past the middle. Both pages
  always show the same lines, because nobody could read real text at that size.
- **`count` says its own numbers,** so each finger can go up as its word is said. If it were separate
  from `say`, the AI would have to match their times. Word times are worked out from how loud the
  recording is, so they're close but not exact. If a repair has to remove a count, it's still said.

### Laughing

- **Laughs used to be silent,** because the clip had no sound and Kokoro can't laugh.
- **They're recordings of real people,** unlike every other sound, which is made in code. The first
  version was made in code too, by modelling a voice. Its pitch, rhythm and brightness all measured
  well, but it sounded like someone possessed, so it was deleted. Measurements can't tell whether a
  voice sounds human, so someone has to listen to any new one.
- **The recordings have to be CC0,** because they end up in people's videos. That ruled out VocalSound,
  which is labelled by age and gender but is CC BY-SA. Under that licence, using a recording in a video
  counts as adapting it, so the video might need the same licence. It also has no children.
- **They come from Freesound, through FSD50K,** which lists each clip's licence. It has 458 laughs under
  CC0. There are 28 laughs from 14 people here, chosen using what the recordists said about them and
  FSD50K's labels, background noise and clipping. Nothing labelled as speech was used. Sources are in
  `tools/laughs/sources.ts`, and thanks to the recordists are in `assets/shared/laughs/README.md`.
- **An AI model couldn't choose them.** CLAP called most of the generated laughs scary, but also "My
  daughter laughing" (99%) and most of the other real laughs, so its answers weren't used.
- **Age, gender, build and voice decide whose laugh someone has** (`packages/director/src/laughter.ts`).
  Deep voices and big men get the deep laugh. People in the same scene get different laughs if there
  are enough. Each person keeps the same one, and uses its different recordings in turn.
- **A recording's speed never changes by more than 7%.** Bigger changes make people sound strange.
- **No older woman was found.** The only CC0 recording is a witch. Grandmothers use a younger woman's
  laugh, about 5% slower and lower. Small boys, older boys and older men only have one person each.
- **The mouth follows how loud the recording is,** and the eyes stay squeezed throughout, whatever the
  expression. The body still shakes at its own steady speed.
- **Laughs follow the `speech` volume,** get quieter under other people's recorded lines, and stop for
  the person's own lines. They work with browser voices too.
- **The sounds are 1.4 MB of text in the studio's code,** so mixing doesn't have to wait for downloads.
- **`cry` is still silent.**
