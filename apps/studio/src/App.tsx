import type { SpeechLibrary } from "@theatre/director";
import { useEffect, useState } from "react";
import { Examples } from "./Examples";
import { Home, NEW_IDEA } from "./Home";
import { Studio } from "./Studio";
import type { Template } from "./templates";
import { useAi } from "./useAi";
import { useScript } from "./useScript";
import { useVoices } from "./useVoices";

const SCREENS = [
  { id: "create", label: "Create" },
  { id: "examples", label: "Examples" },
  { id: "studio", label: "Studio" },
] as const;

type Screen = (typeof SCREENS)[number]["id"];

const currentScreen = (): Screen =>
  SCREENS.find(({ id }) => location.hash === `#/${id}`)?.id ?? "create";

/** The screen is part of the address, so that the browser's Back button works. */
function useScreen(): [Screen, (screen: Screen) => void] {
  const [screen, setScreen] = useState(currentScreen);
  useEffect(() => {
    const update = () => setScreen(currentScreen());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return [screen, (next) => (location.hash = `#/${next}`)];
}

export function App() {
  const [screen, go] = useScreen();
  const [idea, setIdea] = useState(NEW_IDEA);
  const [note, setNote] = useState<string>();
  const ai = useAi();
  const voices = useVoices();
  const script = useScript(voices.library satisfies SpeechLibrary);
  const open = (template: Template) => {
    setNote(undefined);
    script.choose(template);
    go("studio");
  };

  return (
    <div className="app">
      <header>
        <h1>
          <a href="#/create">Theatre</a>
        </h1>
        <nav aria-label="Screens">
          {SCREENS.map(({ id, label }) => (
            <a key={id} href={`#/${id}`} aria-current={id === screen ? "page" : undefined}>
              {label}
            </a>
          ))}
        </nav>
      </header>
      {screen === "create" && (
        <Home
          ai={ai}
          idea={idea}
          onChange={setIdea}
          onOpen={open}
          onCreated={(text, { hd }, newNote) => {
            setNote(newNote);
            voices.setHd(hd);
            script.addScene(text);
            setIdea((current) => ({ ...current, prompt: "" }));
            go("studio");
          }}
        />
      )}
      {screen === "examples" && (
        <Examples templates={script.templates} isEdited={script.isEdited} onOpen={open} />
      )}
      {screen === "studio" && (
        <Studio
          ai={ai}
          voices={voices}
          script={script}
          note={note}
          onDismissNote={() => setNote(undefined)}
          onClose={() => go("examples")}
          onNewScene={(prompt) => {
            if (prompt) setIdea((current) => ({ ...current, prompt }));
            go("create");
          }}
        />
      )}
    </div>
  );
}
