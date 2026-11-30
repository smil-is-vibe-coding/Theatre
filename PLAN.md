# Reel Engine: AI Scripted 3D Story Video Engine

> Working name: `reel-engine` (rename later).
> This file is the master plan. Claude Code: read this whole file first, then build ONE phase at a time. Do not jump ahead. At the end of each phase, stop, summarize what was built, and list anything that deviated from this plan.

---

## 1. What we are building

A user types a story prompt like:

> "A kid finds a lost puppy in the village, carries it home, and his mom lets him keep it."

The system:

1. Uses an LLM (Claude or Gemini) to turn the prompt into a **story**, then a **shot list**, then a **scene script** (JSON).
2. Runs that script inside a **3D sandbox** with pre-built, rigged assets (characters, props, vehicles, terrain).
3. Characters walk, sit, talk, pick things up, drive, etc. The camera films it like a director would.
4. The sandbox is stepped frame by frame and captured to an **MP4**.

The same script can be rendered in different **skin packs** (visual styles) without changing the story.

### Why this approach

- Movement is scripted, so output is deterministic and repeatable. Same script = same video.
- Characters and objects stay consistent across the whole video.
- Users can edit the script ("walk slower", "camera behind her") and re-render cheaply.
- No GPU video model needed. Cost is one LLM call plus normal rendering.

### Non goals (for now)

- Photoreal generative video. We are not competing with diffusion video models.
- Real time multiplayer or a playable game.
- Users uploading their own rigs (later, maybe).

---

## 2. Skin packs (visual styles)

Five styles. Every pack must provide models for the **same archetypes** (see section 7) so any script works in any style.

| Pack id   | Inspired by (genre only)      | Look and rules                                                                                                     |
| --------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `voxel`   | Blocky sandbox survival games | Everything made of cubes. Pixel textures with nearest filtering. Terrain is a block grid. Square heads, box limbs. |
| `brick`   | Blocky avatar platform games  | Smooth plastic look, simple cylinder/box body parts, bright solid colours, studs on build pieces.                  |
| `urban`   | Open world crime / city games | Stylized semi-real city. Cars, roads, traffic lights, shops, gritty colour grade.                                  |
| `realism` | Realistic film / modern games | PBR materials, HDRI lighting, realistic proportions, soft shadows.                                                 |
| `anime`   | Japanese animation            | Toon (cel) shader, ink outlines, big expressive eyes, pastel skies, speed lines optional.                          |

### IP rules (very important)

- **All assets must be original.** Do not copy, rip, or trace models, textures, logos, fonts, characters, or names from Minecraft, Roblox, GTA, or any anime.
- We copy a **general style** (blocky, toon shaded, etc.), never specific characters, items, UI, or branding.
- Do not use those game names in user-facing product UI or marketing as if affiliated. Internally we use the generic pack ids above.
- Licenses: only use assets that are CC0 or that we made ourselves, or licenses that allow commercial use. Track every third party asset in `assets/LICENSES.md`.

---

## 3. Tech stack

| Layer             | Choice                                                           | Notes                                                                            |
| ----------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Language          | TypeScript everywhere                                            | strict mode                                                                      |
| Monorepo          | pnpm workspaces                                                  |                                                                                  |
| 3D engine         | **Babylon.js**                                                   | scene graph, skeletal animation, clip blending, glTF loading, materials, shadows |
| Physics           | **Havok** via `@babylonjs/havok` (Babylon Physics V2)            | rigid bodies, collisions, ragdoll, vehicle-ish setups                            |
| Navigation        | recast-navigation-js (or Babylon's navigation plugin if simpler) | navmesh + crowd/agent pathfinding                                                |
| Schema validation | Zod                                                              | scene script schema is the source of truth                                       |
| Web app           | Vite + React                                                     | studio / preview / editor                                                        |
| Headless render   | Playwright (Chromium, GPU flags)                                 | runs the same engine page headless                                               |
| Video encode      | ffmpeg (frames piped to stdin)                                   | H.264 MP4, `-preset veryfast` by default                                         |
| LLM               | Provider interface with Anthropic and Gemini adapters            | API keys from env                                                                |
| TTS (later)       | Provider interface                                               | voice per character                                                              |
| Asset authoring   | Blender (+ Python scripts for batch export), Mixamo style clips  | export glTF/GLB                                                                  |
| Tests             | Vitest for logic, Playwright for render smoke tests              |                                                                                  |

---

## 4. Repo structure

```
reel-engine/
  PLAN.md
  package.json
  pnpm-workspace.yaml
  packages/
    schema/          # Zod schemas + TS types for scene scripts, asset manifest. Engine agnostic.
    assets/          # Asset manifest loader, archetype registry, skin pack resolution
    engine/          # Babylon runtime: loads a scene script, builds the world, runs the timeline
      src/
        world/       # terrain, environment, lighting, skybox per pack
        actors/      # character, vehicle, prop, animal controllers
        animation/   # clip library, blending, retargeting helpers
        physics/     # Havok setup, body helpers, ragdoll
        nav/         # navmesh build, agent movement
        camera/      # shot types, camera rigs, cuts
        layout/      # spatial relation solver (place X next to Y)
        timeline/    # deterministic clock, action scheduler
        materials/   # per pack shaders (toon, pixel, pbr, plastic)
    director/        # Turns validated script into engine commands. Pure logic where possible.
    renderer/        # Headless frame capture + ffmpeg encode (Node)
    llm/             # Prompt -> story -> shot list -> scene script. Critique loop.
    tts/             # (later) speech + viseme timing
  apps/
    studio/          # Vite React app: prompt box, script editor, live 3D preview, export
    api/             # Node service: render job queue, LLM calls, file storage
  assets/
    shared/          # rigs, animation clips (skin independent)
    packs/
      voxel/
      brick/
      urban/
      realism/
      anime/
    manifest.json    # generated, lists every asset
    LICENSES.md
  tools/
    blender/         # export scripts, rig checks
    asset-check/     # validates every pack has every required archetype
  examples/
    scripts/         # sample scene scripts used in tests
```

Rule: `packages/schema` must never import Babylon. The scene script format stays engine agnostic so we can switch renderers later (Godot/Unreal) by rewriting only `engine` + `director`.

---

## 5. Core architecture

```
User prompt
   |
   v
[llm] story writer  ->  story (beats, characters, setting)
   |
   v
[llm] shot planner  ->  shot list (shot type, duration, who/what)
   |
   v
[llm] script writer ->  scene script JSON (per shot)
   |
   v
[schema] Zod validate + [director] semantic checks (assets exist, actions valid, timing sane)
   |        \__ errors fed back to LLM to fix (max N retries)
   v
[engine] build world -> layout solver -> navmesh -> actors -> timeline
   |
   v
[renderer] fixed timestep stepping -> capture frames -> ffmpeg -> MP4
   |
   v
[llm] critique loop: render keyframes as PNG -> vision model reviews -> patch script -> re-render
```

### Key principles

1. **LLM never writes raw coordinates** unless it has to. It uses relations ("left_of house", "near tree_1") and named spots. The layout solver turns them into positions.
2. **Characters are kinematic, not physics driven.** They follow navmesh paths and play animation clips. Physics is for props, vehicles, falls, and ragdoll moments.
3. **Deterministic time.** The simulation steps exactly `1 / fps` per frame. Never use wall clock time. Same script + same seed = same video.
4. **One skeleton per body type.** All humanoid skins share one rig, so every animation works on every skin.
5. **Engine agnostic script.** Nothing Babylon specific inside the JSON.

---

## 6. Rigs and animation

### Rig types

| Rig id      | Used for                   | Notes                                                                                                                                                                                                                     |
| ----------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `humanoid`  | all people in all packs    | Standard bone names (Mixamo style: Hips, Spine, Spine1, Spine2, Neck, Head, LeftShoulder, LeftArm, LeftForeArm, LeftHand, ... legs, feet). Voxel/brick skins use the same rig with rigid parts weighted 100% to one bone. |
| `quadruped` | dogs, cats, horses, cows   | Shared quadruped bone naming. Size scaled per animal.                                                                                                                                                                     |
| `bird`      | birds                      | simple wing flap rig                                                                                                                                                                                                      |
| `vehicle`   | cars, bikes, trucks, boats | Not skeletal: body + wheel nodes + doors as named child nodes                                                                                                                                                             |
| `none`      | static props               |                                                                                                                                                                                                                           |

### Humanoid clip library (v1 target)

`idle`, `idle_look_around`, `walk`, `run`, `sprint`, `jump`, `fall`, `land`, `sit_down`, `sit_idle`, `stand_up`, `wave`, `point`, `talk` (gesture loop), `nod`, `shake_head`, `laugh`, `cry`, `cheer`, `clap`, `pick_up`, `hold_idle`, `carry_walk`, `throw`, `push`, `punch`, `kick`, `hit_react`, `knocked_down`, `get_up`, `dance`, `climb`, `swim`, `drive_sit`, `enter_vehicle`, `exit_vehicle`, `phone_talk`, `eat`, `drink`, `sleep_lie`, `hug`, `handshake`

Two person clips (`hug`, `handshake`) need alignment points so both actors line up.

### Quadruped clips

`idle`, `walk`, `run`, `sit`, `lie_down`, `eat`, `bark_or_call`, `jump`, `wag` (additive)

### Animation system rules

- Crossfade between clips (default 0.2s).
- Walk/run speed matched to path speed to avoid foot sliding.
- Additive layers for face/head (look_at, blink, mouth/visemes).
- Look-at IK for head turning toward a target.
- Hand attach points (`hand_R`, `hand_L`) for held props.
- Anime pack can add exaggerated variants later, same clip names.

---

## 7. Asset catalog (archetypes)

An **archetype** is a logical thing the script refers to (`tree_oak`, `car_sedan`). Each skin pack provides its own model for it. If a pack lacks one, fallback order: pack model -> closest variant in pack -> neutral placeholder (and log a warning).

Every asset has: `id`, `archetype`, `pack`, `rig`, `file`, `bounds`, `pivot` (feet/bottom center), `tags`, `attachPoints`, `physics` (none | static | dynamic, mass, collider shape), `navObstacle` (bool), `variants` (colours/materials).

### 7.1 Characters (all packs)

- Body: any mix of age (`small_kid`, `kid`, `teen`, `adult`, `elderly`), gender, build (`thin`, `average`, `heavy`, `muscular`) and height
- Outfit sets (swappable meshes or textures): `casual`, `formal`, `school_uniform`, `police`, `doctor`, `chef`, `worker`, `farmer`, `athlete`, `soldier_generic`, `royal`, `villain_dark`, `superhero_generic` (original design only)
- Customizable: skin tone, hair style (6+), hair colour, outfit colours
- Face: neutral, happy, sad, angry, surprised, scared (blendshapes or texture swap per pack)

### 7.2 Animals (all packs)

`dog`, `cat`, `horse`, `cow`, `pig`, `sheep`, `chicken`, `bird`, `fish`, `wolf`

### 7.3 Common props (all packs must have these)

- Furniture: `chair`, `table`, `sofa`, `bed`, `desk`, `shelf`, `wardrobe`, `bench`, `stool`, `lamp_floor`, `tv`, `computer`
- Kitchen: `fridge`, `stove`, `sink`, `plate`, `cup`, `bottle`, `pan`
- Handheld: `phone`, `book`, `bag`, `box_small`, `ball`, `sword_generic`, `torch`, `umbrella`, `flowers`, `gift_box`, `key`, `food_item`, `tool_hammer`, `tool_pickaxe`, `tool_axe`
- Outdoor: `fence`, `gate`, `mailbox`, `bin`, `street_lamp`, `sign`, `crate`, `barrel`, `campfire`, `tent`, `well`, `bridge_small`
- Doors/windows: `door` (openable), `window`
- Light sources: `lamp`, `lantern`, `candle`

### 7.4 Nature (all packs)

`tree_oak`, `tree_pine`, `tree_palm`, `tree_birch`, `bush`, `flower_patch`, `grass_patch`, `rock_small`, `rock_large`, `log`, `mushroom`, `cactus`, `water_plane` (lake/river/sea), `cloud`

### 7.5 Buildings (all packs)

`house_small`, `house_large`, `apartment_block`, `shop`, `school`, `hospital`, `police_station`, `castle`, `barn`, `tower`, `office_building`, `cafe`, `garage`

- Interior rooms (separate scenes): `room_bedroom`, `room_living`, `room_kitchen`, `room_classroom`, `room_office`, `room_shop`
- Each building has named spots: `door_front`, `entrance_inside`, `window_front`, `roof`

### 7.6 Terrain and environment (all packs)

- Ground types: `grass`, `dirt`, `sand`, `snow`, `stone`, `road_asphalt`, `water`
- Terrain shapes: flat, hills, island, cave_entrance
- Sky presets: `day_clear`, `day_cloudy`, `sunset`, `night`, `rain`, `storm`, `snow`
- Weather particles: rain, snow, fog, leaves

### 7.7 Pack specific extras

**voxel**

- Block set (all 1x1x1 grid units): `block_grass`, `block_dirt`, `block_stone`, `block_cobble`, `block_sand`, `block_gravel`, `block_wood_log`, `block_planks`, `block_leaves`, `block_glass`, `block_brick`, `block_water`, `block_lava`, `block_ore_coal`, `block_ore_iron`, `block_ore_gold`, `block_ore_gem`, `block_snow`, `block_ice`, `block_obsidian_dark`, `block_wool` (colour variants), `block_crafting`, `block_furnace`, `block_chest`, `block_torch`, `block_door`, `block_bed`, `block_tnt_generic` (original design)
- Voxel terrain generator: chunks (16x16x64), heightmap noise, biomes (plains, forest, desert, snow, ocean), caves optional, greedy meshing for performance
- Build commands: place/remove blocks over time (for "building a house" scenes)
- Creatures (original designs): `mob_zombie_generic`, `mob_skeleton_generic`, `mob_creeper_like` is NOT allowed (too close to IP), use `mob_slime`, `mob_spider_generic`, `mob_golem_generic`
- Items: blocky `sword`, `pickaxe`, `axe`, `shovel`, `bow`, `apple`, `bread`

**brick**

- Build pieces: `brick_1x1`, `brick_2x2`, `brick_2x4`, `plate_flat`, `slope`, `wedge`, `cylinder`, `baseplate`
- Obby / platform pieces: `platform_static`, `platform_moving`, `kill_brick` (lava coloured), `checkpoint_pad`, `spinner`, `jump_pad`, `ladder`, `conveyor`
- Lobby props: `spawn_pad`, `podium`, `shop_counter`, `coin`, `gem_pickup`, `trophy`
- Simple vehicles: `kart`, `boat_toy`, `plane_toy`

**urban**

- Vehicles (vehicle rig): `car_sedan`, `car_sports`, `car_suv`, `car_taxi`, `car_police`, `ambulance`, `fire_truck`, `bus`, `truck`, `van`, `motorbike`, `bicycle`, `helicopter`, `boat_speed`
- Road kit: `road_straight`, `road_curve`, `road_intersection`, `road_t_junction`, `crosswalk`, `sidewalk`, `traffic_light`, `stop_sign`, `street_sign`, `parking_lot`, `highway_section`, `bridge`, `tunnel`
- City props: `fire_hydrant`, `bus_stop`, `atm`, `vending_machine`, `phone_booth`, `newspaper_stand`, `dumpster`, `cone`, `barrier`, `billboard` (blank/original ads only), `neon_sign`, `palm_tree_street`
- Buildings: `skyscraper`, `gas_station`, `diner`, `nightclub`, `bank`, `warehouse`, `motel`, `beach_house`
- Systems: traffic lanes with simple AI cars following splines, pedestrians wandering on sidewalks (background crowd)

**realism**

- PBR versions of all common props and nature
- Extra: `car_sedan` (realistic), `office_interior` set, `kitchen_modern` set, `forest_dense` scatter, `mountain_terrain`
- Lighting: HDRI environments, volumetric fog (if perf allows), depth of field on camera

**anime**

- Japanese school kit: `school_building_jp`, `classroom_jp` (desks, blackboard), `school_rooftop` (fence), `shoe_lockers`
- Town kit: `cherry_blossom_tree` (with petal particles), `vending_machine_jp`, `train_platform`, `train_car`, `shrine_gate`, `shrine_small`, `ramen_stall`, `convenience_store`, `power_lines` (iconic background), `bicycle_city`
- Effects: speed lines overlay, sparkle, sweat drop, anger mark, blush, impact frames, sakura petals
- Toon shader with outline pass on everything

### 7.8 Placeholder assets (Phase 1 to 3)

Before real art exists, generate placeholders procedurally (boxes, capsules, cylinders) with the correct bounds, pivot, attach points, and archetype id. Every archetype must have a placeholder so the whole pipeline works without art. A free rigged humanoid (CC0 or Mixamo with commercial-OK terms) is used for animation testing.

---

## 8. Scene script schema (v1)

Engine agnostic JSON. Units: meters, seconds, degrees. Y is up. Lives in `packages/schema`.

```json
{
  "version": 1,
  "meta": {
    "title": "The Lost Puppy",
    "pack": "voxel",
    "fps": 30,
    "resolution": [1920, 1080],
    "seed": 42
  },
  "world": {
    "environment": "village",
    "ground": "grass",
    "terrain": "hills_gentle",
    "sky": "day_clear",
    "weather": "none",
    "time_of_day": "morning"
  },
  "spots": [
    {
      "id": "home_door",
      "relation": { "type": "at", "target": "house_1", "spot": "door_front" }
    },
    {
      "id": "park",
      "relation": { "type": "near", "target": "tree_1", "distance": 3 }
    }
  ],
  "entities": [
    {
      "id": "house_1",
      "archetype": "house_small",
      "place": { "type": "center" }
    },
    {
      "id": "tree_1",
      "archetype": "tree_oak",
      "place": { "type": "left_of", "target": "house_1", "distance": 15 }
    },
    {
      "id": "kid",
      "archetype": "character",
      "body": { "age": "kid", "gender": "male" },
      "outfit": "casual",
      "look": { "hair": "short", "hair_color": "brown", "skin_tone": 3 },
      "place": { "type": "at_spot", "spot": "park" },
      "facing": "tree_1"
    },
    {
      "id": "mom",
      "archetype": "character",
      "body": { "gender": "female" },
      "outfit": "casual",
      "place": { "type": "at_spot", "spot": "home_door" }
    },
    {
      "id": "puppy",
      "archetype": "dog",
      "variant": "small",
      "place": { "type": "near", "target": "tree_1", "distance": 1 }
    }
  ],
  "shots": [
    {
      "id": "s1",
      "duration": 4,
      "camera": { "type": "wide", "subject": "kid", "move": "slow_push_in" },
      "actions": [
        {
          "t": 0,
          "actor": "kid",
          "do": "walk_to",
          "target": "puppy",
          "speed": "walk",
          "stop_distance": 0.8
        },
        { "t": 0, "actor": "puppy", "do": "play", "clip": "sit" }
      ]
    },
    {
      "id": "s2",
      "duration": 3,
      "camera": { "type": "close_up", "subject": "kid" },
      "actions": [
        { "t": 0, "actor": "kid", "do": "emote", "face": "surprised" },
        {
          "t": 0.5,
          "actor": "kid",
          "do": "say",
          "text": "Hey little guy, are you lost?",
          "voice": "kid_1"
        }
      ]
    },
    {
      "id": "s3",
      "duration": 6,
      "camera": { "type": "follow", "subject": "kid", "side": "behind" },
      "actions": [
        {
          "t": 0,
          "actor": "kid",
          "do": "pick_up",
          "target": "puppy",
          "hand": "both"
        },
        {
          "t": 1.5,
          "actor": "kid",
          "do": "walk_to",
          "target": "home_door",
          "speed": "walk"
        }
      ]
    }
  ]
}
```

### 8.1 Placement types (layout solver)

`center`, `at` (x,z, escape hatch), `at_spot`, `near` (target, distance), `left_of` / `right_of` / `in_front_of` / `behind` (target, distance, relative to target facing), `on_top_of`, `inside` (building/room), `between` (a, b), `around` (target, radius, count, for crowds/scatter), `along` (path or road), `scatter` (area, count, archetype, for forests/grass).

Solver rules: snap to ground height, avoid overlaps using bounds, keep inside world bounds, respect building footprints, deterministic using `seed`.

### 8.2 Action vocabulary (v1)

| Action                           | Params                                     | Notes                                                           |
| -------------------------------- | ------------------------------------------ | --------------------------------------------------------------- |
| `walk_to` / `run_to`             | target (entity/spot), speed, stop_distance | navmesh path, clip speed matched                                |
| `follow`                         | target, distance                           | keeps distance while target moves                               |
| `face`                           | target or angle                            | smooth turn                                                     |
| `look_at`                        | target                                     | head IK only                                                    |
| `play`                           | clip, loop, times                          | any clip from the library                                       |
| `emote`                          | face                                       | facial expression                                               |
| `say`                            | text, voice                                | subtitle + TTS + talk gesture + visemes (later)                 |
| `pick_up`                        | target, hand                               | attach prop to hand                                             |
| `drop` / `place_on`              | target                                     | detach, optional physics drop                                   |
| `give`                           | item, to                                   | two actor handoff                                               |
| `throw`                          | item, at                                   | physics impulse                                                 |
| `sit_on` / `stand_up`            | target                                     | uses seat attach point                                          |
| `lie_on`                         | target                                     | bed etc                                                         |
| `open` / `close`                 | door/box/chest                             | animated hinge                                                  |
| `enter_vehicle` / `exit_vehicle` | vehicle, seat                              |                                                                 |
| `drive_to`                       | target, speed, route                       | vehicle follows road spline or navmesh                          |
| `interact`                       | target, clip                               | generic "use thing"                                             |
| `fight`                          | target, style                              | scripted punch/kick + hit_react on target                       |
| `knock_down`                     | actor                                      | ragdoll then get_up                                             |
| `place_block` / `break_block`    | pos, block (voxel only)                    | for build scenes                                                |
| `spawn` / `despawn`              | entity                                     | appear/disappear with optional effect                           |
| `effect`                         | type, target                               | particles: smoke, sparkle, explosion_cartoon, rain, speed_lines |
| `wait`                           | duration                                   |                                                                 |

Actions on the same actor are sequential unless `"parallel": true`. `t` is seconds from shot start. Director warns if an action can't finish before the shot ends.

### 8.3 Camera vocabulary

- Types: `wide`, `establishing` (very wide, high), `medium`, `close_up`, `extreme_close_up`, `over_shoulder` (subject + other), `two_shot` (a + b), `pov`, `follow` (behind/side/front), `orbit`, `top_down`, `low_angle`, `high_angle`, `tracking` (moves alongside), `static_at` (escape hatch with position)
- Moves: `none`, `slow_push_in`, `pull_out`, `pan_left`, `pan_right`, `tilt_up`, `tilt_down`, `orbit_slow`, `shake` (impact)
- Transitions between shots: `cut` (default), `fade`, `dissolve`
- Camera system frames subjects automatically from bounds (rule of thirds), avoids clipping through walls (raycast + push in), smooth damping.

### 8.4 Audio (later)

`music` track per shot range (mood tags), `sfx` events (footsteps auto from walk clips, door, car engine), dialogue from TTS. Mixed in ffmpeg.

---

## 9. Physics usage rules

- Havok plugin initialised once, fixed substep tied to frame step.
- Static colliders: terrain, buildings, large props.
- Dynamic bodies: small props (balls, boxes, thrown items), dropped items, barrels.
- Characters: kinematic capsule (moved by director, pushes dynamic props). Not dynamic.
- Ragdoll: only during `knock_down` / `fall` moments, then blend back to animation for `get_up`.
- Vehicles v1: kinematic along spline/navmesh with wheel spin and simple body roll. Real raycast vehicle physics is a later upgrade.
- Voxel: blocks are static colliders built from chunk meshes. Breaking a block rebuilds that chunk.
- Physics must be deterministic for a given seed: fixed timestep, fixed solver iterations, no wall clock.

---

## 10. Deterministic rendering pipeline

1. `renderer` launches headless Chromium via Playwright with WebGL/GPU enabled.
2. Loads the `engine` page in "render mode" with the script.
3. Engine stops its normal render loop. For each frame `i`: advance timeline clock to `i / fps`, step physics, update animations, `scene.render()`.
4. Read pixels from the canvas (or render target) and send to Node.
5. Node pipes raw frames into ffmpeg stdin: `ffmpeg -f rawvideo -pix_fmt rgba -s WxH -r FPS -i - -c:v libx264 -preset veryfast -pix_fmt yuv420p out.mp4`.
6. Audio track (later) muxed in a second ffmpeg pass.
7. Also support `--keyframes` mode: render only the first/middle/last frame of each shot as PNG for the critique loop and fast previews.

Acceptance: rendering the same script twice gives byte-identical frames (or near identical, within tolerance, if GPU differences exist).

---

## 11. LLM pipeline (`packages/llm`)

- Provider interface: `generate(messages, { json_schema?, images? })`. Adapters: `anthropic`, `gemini`. Keys from `.env` (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`). Never commit keys.
- Stages, each with its own prompt template in `packages/llm/prompts/`:
  1. **Story**: prompt -> title, logline, characters (name, body, outfit, personality), setting, 4 to 10 beats.
  2. **Shot list**: beats -> shots with type, duration, subjects, intent.
  3. **Script**: shot list + **asset catalog for the chosen pack** + action/camera vocabulary -> scene script JSON. Use structured output / JSON mode with the Zod-derived JSON schema.
  4. **Validate**: Zod + director semantic checks. Errors returned as a readable list to the LLM for a fix pass (max 3 retries).
  5. **Critique** (optional): keyframe PNGs + script -> vision model lists problems (overlap, off screen, wrong facing, bad framing, empty shot) -> returns a JSON patch -> re-render keyframes. Max 2 loops.
- The catalog sent to the LLM is compact: archetype ids + short descriptions + named spots, not file paths.
- Log every stage input/output to `runs/<id>/` for debugging.

---

## 12. Build phases

Each phase ends with a working demo and tests. Do them in order.

### Phase 0: Repo setup

- pnpm monorepo, TypeScript strict, ESLint, Prettier, Vitest.
- Packages and apps from section 4 created as empty shells with build scripts.
- `apps/studio` shows an empty Babylon canvas with ground, light, and orbit camera.
- **Done when:** `pnpm dev` opens the studio with a 3D ground plane.

### Phase 1: Hello world video

- Load one rigged humanoid GLB (CC0) and 3 clips (idle, walk, wave).
- Hard coded: character walks from A to B in a straight line, waves.
- Deterministic timeline clock.
- `renderer` captures frames headless and writes `out.mp4`.
- **Done when:** `pnpm render examples/scripts/hello.json` outputs a 5 second MP4 of the character walking and waving, and running it twice gives the same frames.

### Phase 2: Scene script v1 + validator

- Zod schemas for section 8 (meta, world, spots, entities, shots, actions, camera).
- Director turns script into timeline commands. Supports `walk_to`, `face`, `play`, `wait`, `emote` (stub).
- Semantic checks: unknown ids, unknown clips, actions past shot end, overlapping actions on same actor.
- **Done when:** the hello world is driven entirely by JSON, invalid scripts produce clear error messages, and schema tests pass.

### Phase 3: Asset system + skin packs (placeholders)

- Asset manifest format + loader + archetype registry.
- Procedural placeholders for every archetype in section 7 (correct bounds, pivots, attach points).
- Pack resolution with fallback chain.
- Per pack material stubs: `voxel` (nearest filter pixel material), `brick` (glossy plastic), `urban` (stylized), `realism` (PBR), `anime` (toon shader + outline).
- `tools/asset-check`: reports missing archetypes per pack.
- **Done when:** the same script renders in all 5 packs (placeholder shapes, different materials) and asset-check runs in CI.

### Phase 4: Layout solver + navigation

- Implement placement types from 8.1 with overlap avoidance and seed determinism.
- Build navmesh from static geometry after layout.
- `walk_to` / `run_to` / `follow` use navmesh paths, with turn smoothing and speed matched clips.
- **Done when:** a scene with a house, trees, and 3 characters lays out cleanly, and characters path around obstacles to targets.

### Phase 5: Camera director

- Shot types and moves from 8.3, auto framing from subject bounds, wall avoidance, cuts and fades.
- Shots play in sequence; world state carries across shots (continuity).
- **Done when:** a 3 shot script renders with wide, close_up, and follow shots that frame subjects correctly.

### Phase 6: Interaction + physics

- Havok setup. Static/dynamic colliders from asset metadata.
- `pick_up`, `drop`, `place_on`, `give`, `throw`, `sit_on`, `stand_up`, `open`, `close`, `interact`.
- `knock_down` with ragdoll then `get_up`.
- Effects: smoke, sparkle, cartoon explosion, rain, snow.
- **Done when:** a scene where a kid picks up a ball, throws it, it bounces off a wall, and another character sits on a bench all renders correctly and deterministically.

### Phase 7: Vehicles + voxel world

- Vehicle rig handling, `enter_vehicle`, `exit_vehicle`, `drive_to` along road splines (urban road kit snapping).
- Background traffic and pedestrians (simple, seeded).
- Voxel terrain generator (chunks, biomes, greedy meshing) and `place_block` / `break_block`.
- **Done when:** an urban scene with a car driving through an intersection, and a voxel scene where a character builds a small block house over time, both render.

### Phase 8: LLM pipeline

- Provider interface + Anthropic + Gemini adapters.
- Story -> shot list -> script stages with validation retry loop.
- CLI: `pnpm story "a kid finds a lost puppy" --pack voxel` -> MP4.
- **Done when:** 5 different prompts produce valid scripts and watchable videos without manual edits most of the time.

### Phase 9: Critique loop

- Keyframe render mode, vision critique prompt, JSON patch apply, re-render.
- Automatic checks before vision: subject in frame, no overlapping actors, actors not inside walls.
- **Done when:** critique measurably fixes framing/overlap problems on a test set of bad scripts.

### Phase 10: Dialogue, TTS, lip sync, audio

- TTS provider interface, voice per character, timing drives `say` duration.
- Visemes or simple mouth open/close from audio amplitude (blocky styles look fine with this).
- Subtitles burned in (optional), background music by mood, auto footstep SFX.
- **Done when:** characters speak with synced mouths and the MP4 has mixed audio.

### Phase 11: Studio app

- Prompt box, pack picker, generated script shown in a JSON editor with schema autocomplete.
- Live 3D preview with timeline scrubber and shot list.
- Click an entity to edit it, re-render a single shot, export MP4.
- **Done when:** a user can go from prompt to edited video entirely in the browser.

### Phase 12: Render service + real art

- `apps/api`: job queue (BullMQ or similar), workers running headless renders, storage for outputs.
- Replace placeholders with real art pack by pack, starting with `voxel` (cheapest to make), then `brick`, `anime`, `urban`, `realism`.
- Blender export scripts + rig validation in `tools/blender`.

---

## 13. Asset production guide

- Format: GLB, Y up, meters, pivot at bottom center (feet for characters), forward = +Z.
- Naming: `<pack>/<category>/<archetype>[_<variant>].glb`, e.g. `voxel/nature/tree_oak.glb`.
- Triangle budgets (per asset, rough): voxel/brick 500 to 3k, anime 5k to 20k, urban 5k to 30k, realism 20k to 80k (with LODs).
- Textures: voxel 16x16 or 32x32 pixel art (nearest filter), others up to 2k, use texture atlases where possible.
- Characters: must use the shared `humanoid` rig. Run `tools/blender/check_rig.py` before export.
- Attach points as empty nodes named `attach_<name>` (e.g. `attach_seat`, `attach_hand_R`, `attach_door_front`).
- Colliders: simple named meshes `collider_*` or metadata in manifest.
- Every third party asset logged in `assets/LICENSES.md` with source and license.

---

## 14. Conventions for Claude Code

- Build one phase at a time. Write tests for logic (schema, layout, director, timeline).
- Keep `schema` engine agnostic. Keep engine specific code inside `engine`.
- Prefer small pure functions in `director` and `layout` so they can be unit tested without Babylon.
- Add every new action/camera type to: Zod schema, director, engine handler, LLM vocabulary prompt, and an example script. All five, every time.
- Every new feature gets an example script in `examples/scripts/` and a render smoke test.
- Never hard code API keys. Use `.env` and add `.env.example`.
- When unsure between two approaches, pick the simpler one and note it in `DECISIONS.md`.

---

## 15. Open questions (decide later)

- Max video length for v1 (suggest 30 to 60 seconds).
- Resolution and aspect: 16:9 and 9:16 (shorts) both? Camera framing must support both.
- Do we let users upload their own skins later (must fit our rig)?
- Hosting: GPU instances for headless render vs CPU (SwiftShader) for cheap but slow.
- Pricing model and render limits.
- Do we ever add generative AI for textures/assets (e.g. generate a new prop texture from text)?
