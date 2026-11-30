import type { Template } from "./templates";

interface Props {
  templates: readonly Template[];
  isEdited(id: string): boolean;
  onOpen(template: Template): void;
}

/** The scenes that the user has made, and the examples. */
export function Examples({ templates, isEdited, onOpen }: Props) {
  const group = (title: string, scenes: readonly Template[]) =>
    scenes.length > 0 && (
      <section>
        <h2>{title}</h2>
        <div className="grid">
          {scenes.map((scene) => (
            <button key={scene.id} className="card" onClick={() => onOpen(scene)}>
              <strong>
                {scene.title}
                {isEdited(scene.id) && <em>Edited</em>}
              </strong>
              <span>{scene.description}</span>
            </button>
          ))}
        </div>
      </section>
    );
  return (
    <main className="examples">
      {group(
        "Your scenes",
        templates.filter(({ custom }) => custom),
      )}
      {group(
        "Examples",
        templates.filter(({ custom }) => !custom),
      )}
    </main>
  );
}
