import {
  ACTION_GROUPS,
  BIOMES,
  BLAST_RADIUS,
  BLOCKS,
  FARTHEST_THROW,
  gestureNames,
  listObjects,
  PLACES,
  SKIES,
  STRUCTURES,
  USES,
  WEATHER,
  type GuideObject,
  type Use,
} from "@theatre/director";
import {
  FACES,
  HAIRSTYLES,
  HAND_SIGNS,
  OUTFITS,
  PACKS,
  SFX,
  VOICES,
  type Pack,
} from "@theatre/schema";
import { useMemo, useState, type ReactNode } from "react";

const TABS = ["Objects", "Physics", "Actions", "Characters", "Places and sound"] as const;

/** The titles of the object groups, in the order to show them. */
const CATEGORIES: Record<GuideObject["category"], string> = {
  handheld: "Things to hold",
  furniture: "Furniture",
  kitchen: "Kitchen",
  light: "Lights",
  vehicle: "Vehicles",
  animal: "Animals (they can't move by themselves)",
  nature: "Nature",
  outdoor: "Outdoors",
  building: "Buildings",
  opening: "Doors and windows",
  city: "City",
  road: "Roads",
  room: "Room pieces",
  set: "Large scenery",
  item: "Items",
  creature: "Creatures (they can't move by themselves)",
  block: "Block objects",
  build_piece: "Building pieces",
  platform: "Platforms and game pieces",
};

/** What physics does, and what it doesn't. */
const PHYSICS: readonly { title: string; does: string }[] = [
  {
    title: "Gravity and collisions",
    does: "Loose things fall, bounce, roll, slide, tip over and knock into each other, with sounds.",
  },
  {
    title: "Throw",
    does:
      `People can throw anything they can pick up, up to ${FARTHEST_THROW} m. Another person can ` +
      "catch it, have it bounce off them, or be knocked over by it.",
  },
  { title: "Kick", does: "Small loose things on the ground, such as a ball." },
  { title: "Push", does: "Shove loose things, or tip over a stack of them." },
  { title: "Drop and stack", does: "Let things fall, or pile them up and knock them down." },
  {
    title: "Cartoon explosions",
    does: `They throw loose things within ${BLAST_RADIUS} m, but never people.`,
  },
];

const ANIMATED: readonly { title: string; does: string }[] = [
  {
    title: "Hands and fingers",
    does:
      "Fingers close around handles, small things rest on a palm, and large things take two " +
      "hands. Hands also change shape for waves, handshakes, high fives and typing.",
  },
  {
    title: "Books",
    does: "Readers open the cover, turn the pages by hand, and close the book at the end.",
  },
  {
    title: "Laughing",
    does:
      "These are recordings of real people, from little children to grandfathers. They suit each " +
      "character's age, gender, build and voice, and their face and mouth move with the sound.",
  },
  { title: "Catches", does: "They follow an exact path, so they always work." },
  { title: "People falling over", does: "They fall back, lie there, and get up by themselves." },
  {
    title: "Vehicles",
    does: "They steer, speed up and slow down smoothly, and go around things. They never crash.",
  },
  { title: "Kites", does: "They drift in the wind on a string, and can be passed on in the air." },
  { title: "Doors and lids", does: "They swing open and closed on hinges." },
  { title: "Rain, snow and fire", does: "They move by themselves, but don't affect anything." },
];

const words = (name: string) => {
  const text = name.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

interface Props {
  /** The style that's chosen, or "" for the default. */
  pack: string;
  /** Adds an object to the story. */
  onAdd(name: string): void;
}

/** Everything that people can use in their videos. */
export function Toolbox({ pack, onAdd }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Objects");
  const style = PACKS.find((name) => name === pack);
  return (
    <section className="toolbox" aria-labelledby="toolbox-title">
      <h2 id="toolbox-title">What you can use</h2>
      <div className="tabs" role="group" aria-label="What to show">
        {TABS.map((name) => (
          <button key={name} aria-pressed={name === tab} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      {tab === "Objects" && <Objects style={style} onAdd={onAdd} />}
      {tab === "Physics" && <Physics style={style} onAdd={onAdd} />}
      {tab === "Actions" && (
        <Facts items={ACTION_GROUPS.map(({ title, does }) => ({ title, does }))} />
      )}
      {tab === "Characters" && <Characters />}
      {tab === "Places and sound" && <Places />}
    </section>
  );
}

function Objects({ style, onAdd }: { style: Pack | undefined; onAdd: Props["onAdd"] }) {
  const [search, setSearch] = useState("");
  const [use, setUse] = useState<Use | "">("");
  const all = useMemo(() => listObjects(style), [style]);
  const wanted = search.trim().toLowerCase();
  const found = all.filter(
    ({ id, label, category, uses }) =>
      (use === "" || uses.includes(use)) &&
      [id, label, CATEGORIES[category]].some((text) => text.toLowerCase().includes(wanted)),
  );
  return (
    <>
      <p className="ai-message">
        {all.length} objects in the {style ?? "default"} style. Choose another style above to see
        what it has. Click an object to add it to your story.
      </p>
      <div className="options">
        <label className="field">
          Search
          <input
            type="search"
            placeholder="Such as kite or car"
            value={search}
            onChange={({ target }) => setSearch(target.value)}
          />
        </label>
        <label className="field">
          What people can do with it
          <select value={use} onChange={({ target }) => setUse(target.value as Use | "")}>
            <option value="">Anything</option>
            {Object.entries(USES).map(([name, label]) => (
              <option key={name} value={name}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <output className="ai-message">
          {found.length} {found.length === 1 ? "object" : "objects"}
        </output>
      </div>
      {found.length === 0 && (
        <p className="ai-message">Nothing matches. Try another word, or a different style.</p>
      )}
      {Object.entries(CATEGORIES).map(([category, title]) => {
        const group = found.filter((object) => object.category === category);
        return group.length > 0 && <Group key={category} {...{ title, group, onAdd }} />;
      })}
    </>
  );
}

function Group({
  title,
  group,
  onAdd,
}: {
  title: string;
  group: readonly GuideObject[];
  onAdd: Props["onAdd"];
}) {
  return (
    <section>
      <h3>
        {title} <small>{group.length}</small>
      </h3>
      <ul className="things">
        {group.map(({ id, label, uses }) => (
          <li key={id}>
            <button
              title={`Add it to your story. In scripts, it's called "${id}".`}
              onClick={() => onAdd(label)}
            >
              <strong>{label}</strong>
              {uses.length > 0 && <span>{uses.map((name) => USES[name]).join(" · ")}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Physics({ style, onAdd }: { style: Pack | undefined; onAdd: Props["onAdd"] }) {
  const loose = useMemo(
    () => listObjects(style).filter(({ uses }) => uses.includes("physics")),
    [style],
  );
  return (
    <>
      <h3>Real physics</h3>
      <Facts items={PHYSICS} />
      <h3>Animated, without physics</h3>
      <Facts items={ANIMATED} />
      <p className="ai-message">
        Physics never moves people. Things that aren't loose, such as small animals, only move if
        someone drops or throws them. Water doesn't flow, and nothing floats, bends or breaks.
        Blocks stay where they're placed. Up to 10 nearby loose things can move at once, plus
        whatever is dropped or thrown.
      </p>
      <Group
        title={`Loose things in the ${style ?? "default"} style`}
        group={loose}
        onAdd={onAdd}
      />
    </>
  );
}

function Characters() {
  return (
    <>
      <p className="ai-message">
        Mix these however you like. Their actions fit their size, such as an adult kneeling to hug a
        small child. Children use women's voices unless you choose another.
      </p>
      <Chips title="Ages" items={["Small kid", "Kid", "Teen", "Adult", "Elderly"]} />
      <Chips title="Gender" items={["Male", "Female"]} />
      <Chips title="Builds" items={["Thin", "Average", "Heavy", "Muscular"]} />
      <Chips title="Heights" items={["Short", "Average", "Tall"]} />
      <Chips title="Hair" items={HAIRSTYLES.map(words)} />
      <Chips title="Clothes" items={OUTFITS.map(words)} />
      <Chips title="Also" items={["Beard", "Glasses", "6 skin tones", "Hair and clothes colors"]} />
      <Chips title="Faces" items={FACES.map(words)} />
      <Chips title="Gestures" items={gestureNames().map(words)} />
      <Chips
        title="Hand signs"
        items={HAND_SIGNS.map((sign) => (sign === "ok" ? "OK" : words(sign)))}
      />
      <Chips title="Counting" items={["1 to 10, out loud or in silence"]} />
      <Chips
        title="Voices (English and Hindi)"
        items={Object.entries(VOICES).map(
          ([name, sound]) => `${name.startsWith("female") ? "Female" : "Male"}: ${sound}`,
        )}
      />
    </>
  );
}

function Places() {
  return (
    <>
      <Chips title="Places" items={Object.values(PLACES).map(({ label }) => label)} />
      <Chips title="Skies" items={SKIES.map(words)} />
      <Chips title="Weather (outdoors only)" items={WEATHER.map(words)} />
      <Chips title="Block worlds" items={BIOMES.map(words)} />
      <Chips title="Blocks to build with" items={Object.keys(BLOCKS).map(words)} />
      <Chips title="Things to build" items={STRUCTURES.map(words)} />
      <Chips title="Effects" items={["Smoke", "Sparkle", "Cartoon explosion"]} />
      <Chips title="Sound effects" items={SFX.map(words)} />
      <Chips title="Visual styles" items={["Default", ...PACKS.map(words)]} />
    </>
  );
}

function Facts({ items }: { items: readonly { title: string; does: string }[] }) {
  return (
    <ul className="facts">
      {items.map(({ title, does }) => (
        <li key={title}>
          <strong>{title}</strong>
          <span>{does}</span>
        </li>
      ))}
    </ul>
  );
}

function Chips({ title, items }: { title: ReactNode; items: readonly string[] }) {
  return (
    <section>
      <h3>{title}</h3>
      <ul className="chips">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}
