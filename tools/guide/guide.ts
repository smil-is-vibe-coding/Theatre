/**
 * Builds instructions for writing scenes as JSON, to give to an AI chat such as Gemini. The fields,
 * limits and lists come from the same code that checks scenes.
 */
import { readFileSync } from "node:fs";
import { CATALOG, variantsOf } from "@theatre/assets";
import {
  describeVocabulary,
  listObjects,
  SUPPORTED_ACTIONS,
  USES,
  type Use,
} from "@theatre/director";
import { describeFields, PACKS } from "@theatre/schema";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

/** The part of a Markdown file from one heading up to another. */
function between(text: string, from: string, to: string): string {
  const start = text.indexOf(`\n${from}\n`);
  const end = text.indexOf(`\n${to}\n`);
  if (start < 0 || end < start) throw new Error(`Could not find "${from}" and then "${to}"`);
  return text.slice(start, end).trim();
}

/** Which objects people can do each thing with. The vocabulary doesn't say what can be carried. */
function describeUses(): string {
  const objects = listObjects();
  return (Object.keys(USES) as Use[])
    .map((use) => {
      const ids = objects.filter(({ uses }) => uses.includes(use)).map(({ id }) => id);
      return `- **${USES[use]}**: ${ids.join(", ")}`;
    })
    .join("\n");
}

/** Which objects can have a color as their "variant". Any others only come in one form. */
function describeColors(): string {
  const painted = [...CATALOG.values()].filter((object) => variantsOf(object).includes("red"));
  return painted.map(({ id }) => id).join(", ");
}

export function buildGuide(): string {
  const prompt = read("apps/api/internal/writer/prompt.md");
  const rules = between(prompt, "# Format", "# What you can use").replace(
    "{{characters}}",
    read("apps/api/internal/writer/characters.md").trim(),
  );
  // Only scenes that Theatre's own AI writes have their gaps removed.
  const cut = "Any longer gaps are cut out, which makes the video shorter.";
  if (!rules.includes(cut)) throw new Error("The rule about gaps has changed");
  const { actions, cameras, places, script } = describeFields(SUPPORTED_ACTIONS);
  return `# Write a Theatre scene as JSON

You write scenes for Theatre, which turns JSON into short 3D animated videos with speech and subtitles. I'll give you an idea. Reply with **one complete JSON scene in a single \`\`\`json code block, and nothing else**.

- It must be strict JSON: double quotes, no comments, no trailing commas, and no "..." placeholders.
- **Only use fields and values from this guide.** Any other field or value is an error, and the scene won't play. The fields that each thing can have are listed in full below.
- If my idea needs something that isn't here, use the closest thing that is, and change the story so that it still makes sense. Nobody can see anything that isn't in "entities".
- If I give you dialogue, use it word for word.
- Keep it suitable for everyone. Don't copy characters, places or stories from existing games, films or shows.
- If I paste error messages, fix every one, change as little else as possible, and reply with the whole scene again. Action numbers in errors start at 1.

# Limits

- 1 to 60 shots, up to 50 entities, and 300 seconds in total. A shot can last up to 120 seconds.
- Each "say" has up to 300 characters, and each "show_text" has up to 120. Keep lines that you write to 14 words or less.
- **People speak about 2.2 words per second,** and most actions take 1 to 3 seconds. The usual mistake is a scene that's much too short, so reach **both** of these minimums:

  | Length      | Shots (at least) | Spoken words in all the "say" lines |
  | ----------- | ---------------- | ----------------------------------- |
  | 15 seconds  | 3                | 18 to 25                            |
  | 30 seconds  | 6                | 40 to 50                            |
  | 60 seconds  | 11               | 85 to 100                           |
  | 90 seconds  | 16               | 130 to 155                          |
  | 120 seconds | 21               | 175 to 205                          |

  For other lengths, use the same proportions. **Count the shots and the spoken words before you reply.** If there are too few, add new problems, attempts, reactions and surprises. If I ask for no speech, use twice as many shots.
- Every shot needs something to see, such as walking, using an object or reacting. Never stop for more than 2 seconds. Nothing fixes this later, so don't use long waits or late "t" times.
- Walking and running speeds are 0.3 to 6 m/s. Driving speeds are 1 to 18 m/s.
- People can throw things 0.9 to 12 m. Explosions only move loose things within 3 m.
- Characters stay between x -8 and 8, and z -6 and 4. For vertical video, start them between x -2.5 and 2.5. Most of their actions should stay there too.
- Styles ("pack"): ${PACKS.join(", ")}. Leave it out for the default, which has every object. If you use one, **don't use objects marked "only:" with other styles**. They turn into a plain box.

# Check these before you reply

These are the most common mistakes:

1. **Carrying.** People can only pick up, hold, throw, drop or give things in the "Pick up" list. Crates and barrels are too big. They can only be pushed, or moved by an explosion or something that hits them.
2. **One thing at a time.** Someone has to pick something up before they use it, and drop it, give it away or place it before they pick up anything else. Everyone still holds the same things in the next shot.
3. **Throwing.** Only use "on_hit" when "at" is a person. To knock over a stack of crates, throw at one of the crates, and leave "on_hit" out.
4. **Kicking.** People can only kick things in the "Kick" list, on the ground, and not while someone is holding them. Leave room behind it to stand, on the side away from where it's going.
5. **Timing.** In each shot, **only give "t" to each person's first action**. Leave it out of all their later actions, which then follow each other by themselves. A "t" before their last action ends is an error. The only exceptions are "emote" and "look_at", which take no time. They can have a later "t", but only if that person's earlier actions have finished by then. "t" starts from 0 in each shot. To make two people do something at the same moment, start a new shot, and make it both people's first action, with the same "t".
6. **"parallel"** only works if the two actions use different parts of the body. Talking while walking works. Playing a whole-body clip while walking doesn't.
7. **Knocked down.** Someone who is knocked down gets up by themselves. Never add "stand_up" after it. Put what they do next in a new shot. They drop whatever they were holding.
8. **Climbing.** Each block can only be 1 higher than the last, so people can't climb towers or walls. They can climb stairs. Things dropped from up high don't fall from there, so do drop tests on the ground.
9. **Building.** Keep the whole area empty, including 2 m on both sides and in front. Nothing else can be there, including trees made by "scatter". Don't use "scatter" in a block world, because it has its own trees.
10. **Cause and effect.** Objects can't set each other off. To make something "cause" an explosion, time the "effect" to match. Animals and objects never move by themselves.
11. **Targets** are always the "id" of an entity or a spot, and never coordinates or an archetype. To send someone to a point, add a spot for it. Only "look_at" and "face" can also use "audience".
12. **Every id is different,** including spots. Ids only use letters, numbers, _ and -.
13. **No "actor"** for "show_text", "sfx", "effect" or narration. All other actions need one, except blocks that appear by themselves.
14. **Space.** Objects can't overlap, and need 1 m between them unless one is "on_top_of" the other. Anything taller than 1 m goes behind the characters.

15. **Sitting.** "seated_on" doesn't have a "seat". People fill the seats in the order they're listed, starting on the left. Someone sitting stands up if they can't reach something, which ends any closeness and makes a later "stand_up" an error. So never use "place_on" with the seat that people are sitting on. Put a "stool" beside each end of a bench, with its x 0.95 m to each side of the bench's x, and its z 0.2 m more than the bench's z. Each person can then put things on the stool at their end.
16. **Holding hands.** Both people need free hands, so put things down first. To talk while holding hands, add "parallel": true to the "say". Otherwise, they hold hands in silence first.
17. **Colors.** Only use the color names in "What you can use", or a hex color such as "#6b7a3a". Names such as "olive" or "beige" are errors.
18. **True claims.** If the scene teaches something, don't make up facts, or make research sound more certain than it is.

# Every field

"?" means it's optional, and "|" means "one of these". "id" is the id of an entity or spot. Numbers show their smallest and largest values. Use the lists in "What you can use" for archetypes, clips, blocks and colors.

## The scene

${script}

"world" can only be one of these. Use the exact values from "What you can use", and leave "world" out for a theatre stage:

- {"environment": "outdoor", "ground"?, "sky"?, "backdrop"?, "weather"?, "street"?: "straight" | "crossroads", "traffic"?: "light" | "busy", "crowd"?: "light" | "busy"}. "traffic" and "crowd" need a "street".
- {"environment": "outdoor", "biome", "sky"?, "weather"?} for a world made of blocks. It can't have a "ground", "backdrop" or "street".
- {"environment": "indoor", "room", "sky"?}

## "place", and the "relation" of a spot

${places}

## Cameras

${cameras}

## Actions

Every action can also have "t"? (0 or more) and "parallel"? (true or false).

${actions}

${rules.replace(cut, "Any longer gaps look as if the video has stopped.")}

# What people can do with each object

This covers every style. **If something isn't in a list, they can't do that with it.** People can throw, drop and give anything that they can pick up. "Physics" means it's loose, so it moves when something hits it.

${describeUses()}

These can have a color as their "variant": ${describeColors()}.

Animals can be "small" or "large". **Leave "variant" out for everything else.**

# What you can use

${describeVocabulary()}

# Example

This scene works. Use it to learn the format, but write a different story, with its own place, people and objects. It lasts 60 seconds with only 9 shots and 76 words, because building, physics and flying the kite fill the rest. Most scenes have less action, so they need the minimums above.

\`\`\`json
${read("examples/gemini-example.json").trim()}
\`\`\`

# My idea

Reply with only the JSON scene for this:

- **Idea:** [describe your story here]
- **Length:** [such as 60 seconds]
- **Format:** [vertical or wide]
- **Style:** [default, ${PACKS.join(", ")}]
- **Place:** [such as a block meadow, a café or a beach, or "you choose"]
- **Characters:** [optional: names, ages, bodies, clothes and voices]
- **Dialogue to use word for word:** [optional]
`;
}
