import { PLACES } from "@theatre/director";
import { PACKS } from "@theatre/schema";
import { HD_DOWNLOAD_MB } from "@theatre/tts/text";
import { useEffect, useRef, useState } from "react";
import { AccessCode, fits, LengthPicker, PromptCount, validLength } from "./AiFields";
import type { AiRequest } from "./ai";
import { Showcase } from "./Showcase";
import { Steps } from "./Steps";
import type { Template } from "./templates";
import { Toolbox } from "./Toolbox";
import { aiProblem, type Ai } from "./useAi";

/** What someone has typed and chosen. It's kept while they look at other screens. */
export interface Idea {
  prompt: string;
  length: number | null;
  format: NonNullable<AiRequest["format"]>;
  /** A key of `PLACES`, or "" to let the AI decide. */
  place: string;
  pack: string;
  hd: boolean;
}

export const NEW_IDEA: Idea = {
  prompt: "",
  length: 30,
  format: "vertical",
  place: "",
  pack: "",
  hd: true,
};

const STARTERS = [
  {
    title: "A big debate",
    prompt:
      "Two roommates argue in the kitchen about whether pineapple belongs on pizza. One is very " +
      "dramatic, and the other stays calm. In the end, the dramatic one takes a bite and " +
      "secretly loves it.",
  },
  {
    title: "A shy confession",
    prompt:
      "Two friends sit together on a park bench under cherry blossoms. One has been trying to " +
      "confess their feelings all day. They keep getting nervous, then finally say it, and the " +
      "other takes their hand.",
  },
  {
    title: "Count it out",
    prompt:
      "A proud little kid shows their grandmother that they can count to ten on their fingers. " +
      "They get all the way there, then ask for ten cookies. She holds up two fingers.",
  },
  {
    title: "Explain an idea",
    prompt:
      "A cheerful teacher explains why the sky is blue to a curious student in a sunny park. " +
      "Use simple words, a funny question from the student, and show the key words on screen.",
  },
];

interface Props {
  ai: Ai;
  idea: Idea;
  onChange(idea: Idea): void;
  /** Called with the script's text, and a note about its length if it's shorter than expected. */
  onCreated(text: string, idea: Idea, note?: string): void;
  /** Opens an example in the studio. */
  onOpen(template: Template): void;
}

/** Where a new video starts: one large box for describing it. */
export function Home({ ai, idea, onChange, onCreated, onOpen }: Props) {
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const { prompt, length, format, place, pack, hd } = idea;
  const problem = aiProblem(ai);
  const ready = ai.ready && fits(prompt) && validLength(length);
  const set = (change: Partial<Idea>) => onChange({ ...idea, ...change });

  // The box grows with the text, up to the limit in the styles.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [prompt, ai.task]);

  /** Adds an object's name to the end of the story. */
  const add = (name: string) => {
    const text = prompt.trimEnd();
    const thing = name.charAt(0).toLowerCase() + name.slice(1);
    // Keeps short names that are all capitals, such as ATM.
    const word = /^[A-Z]{2}/.test(name) ? name : thing;
    const list = /Include: [^.\n]*$/.test(text);
    set({
      prompt: text === "" ? `Include: ${word}` : `${text}${list ? ", " : "\n\nInclude: "}${word}`,
    });
    box.current?.focus();
  };

  const submit = async () => {
    if (!ready) return;
    setError(null);
    try {
      const result = await ai.run("create", {
        prompt,
        pack,
        format,
        place: place || undefined,
        duration: length ?? undefined,
      });
      if (result) {
        onCreated(`${JSON.stringify(result.script, null, 2)}\n`, idea, result.note);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  if (ai.task === "create") {
    return (
      <main className="home">
        <Steps
          title="Making your video"
          steps={[
            { label: "Writing the scene and checking every detail", state: "active" },
            { label: hd ? "Recording HD voices" : "Getting the voices ready", state: "waiting" },
            { label: "Setting the stage", state: "waiting" },
          ]}
        >
          <p className="ai-message">Long scripts can take a minute or two.</p>
          <button onClick={() => ai.cancel("create")}>Cancel</button>
        </Steps>
      </main>
    );
  }

  return (
    <main className="home">
      <h2>What story should we tell?</h2>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <textarea
          ref={box}
          autoFocus
          rows={4}
          aria-label="Describe your video"
          placeholder="Describe a scene, or paste a whole script with dialogue, camera directions and on-screen text…"
          value={prompt}
          onChange={(event) => set({ prompt: event.target.value })}
          onKeyDown={(event) => {
            // Enter also confirms a word in some languages' keyboards, which must not send it.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void submit();
          }}
        />
        <div className="options">
          <LengthPicker
            value={length}
            onChange={(next) => set({ length: next })}
            automatic="Automatic"
          />
          <label className="field">
            Place
            <select value={place} onChange={({ target }) => set({ place: target.value })}>
              <option value="">Automatic</option>
              {Object.entries(PLACES).map(([id, { label }]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Format
            <select
              value={format}
              onChange={({ target }) => set({ format: target.value as Idea["format"] })}
            >
              <option value="vertical">Vertical reel (9:16)</option>
              <option value="horizontal">Wide (16:9)</option>
            </select>
          </label>
          <label className="field">
            Style
            <select value={pack} onChange={({ target }) => set({ pack: target.value })}>
              {["", ...PACKS].map((name) => (
                <option key={name} value={name}>
                  {name || "default"}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Voices
            <select
              value={hd ? "hd" : "browser"}
              onChange={({ target }) => set({ hd: target.value === "hd" })}
            >
              <option value="hd">HD voices</option>
              <option value="browser">Quick browser voices</option>
            </select>
          </label>
          <AccessCode ai={ai} />
          <button type="submit" className="primary" disabled={!ready}>
            Create video
          </button>
        </div>
        <PromptCount prompt={prompt} />
      </form>
      <p className={error ? "ai-message error" : "ai-message"} role="status">
        {error ??
          problem ??
          (hd
            ? `HD voices can be saved in your video. The first time, they download ${HD_DOWNLOAD_MB} MB.`
            : "Browser voices are instant, but can't be saved in a downloaded video.")}
      </p>
      <div className="starters">
        {STARTERS.map((starter) => (
          <button
            key={starter.title}
            onClick={() => {
              set({ prompt: starter.prompt });
              box.current?.focus();
            }}
          >
            {starter.title}
          </button>
        ))}
        <a href="#/examples">Browse examples →</a>
      </div>
      <Showcase onOpen={onOpen} />
      <Toolbox pack={pack} onAdd={add} />
    </main>
  );
}
