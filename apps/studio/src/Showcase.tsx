import { useRef, useState } from "react";
import { TEMPLATES, type Template } from "./templates";

/**
 * The examples that have a video, and what each one shows. The videos and their pictures are in
 * `public/showcase`, named after the example. "Example videos" in the README says how to make them.
 */
const VIDEOS = [
  { id: "the-worst-joke", shows: "Everyone's own laugh" },
  { id: "ready-or-not", shows: "Counting on fingers" },
  { id: "one-more-page", shows: "Turning pages" },
  { id: "great-coffee", shows: "Holding a mug" },
] as const;

/**
 * Keeps the keyboard's place when a video replaces its play button. React's `autoFocus` doesn't work
 * on videos. This is out here so that it only runs when a video first appears.
 */
const focus = (video: HTMLVideoElement | null) => video?.focus();

interface Props {
  onOpen(template: Template): void;
}

/** Example videos that can be watched here, or opened in the studio. */
export function Showcase({ onOpen }: Props) {
  const list = useRef<HTMLUListElement>(null);
  /** The videos that have been played. Browsers show a spinner on any that haven't loaded yet. */
  const [started, setStarted] = useState<readonly string[]>([]);

  /** Two videos playing at once would talk over each other. */
  const pauseOthers = (playing: HTMLVideoElement) => {
    for (const video of list.current?.querySelectorAll("video") ?? []) {
      if (video !== playing) video.pause();
    }
  };

  return (
    <section className="showcase" aria-labelledby="showcase-title">
      <h2 id="showcase-title">Characters that feel real</h2>
      <p className="ai-message">
        Everyone laughs in their own way, to suit their age, gender, build and voice. They also
        count on their fingers, hold things by their handles, and turn the pages of a book. Watch an
        example, or open it in the Studio and make it your own.
      </p>
      <ul ref={list}>
        {VIDEOS.map(({ id, shows }) => {
          const scene = TEMPLATES.find((template) => template.id === id);
          if (!scene) return null;
          return (
            <li key={id}>
              {started.includes(id) ? (
                // The words that are said are already part of the picture.
                <video
                  controls
                  ref={focus}
                  autoPlay
                  playsInline
                  poster={`/showcase/${id}.jpg`}
                  src={`/showcase/${id}.mp4`}
                  aria-label={`${scene.title}. ${scene.description}`}
                  onPlay={({ currentTarget }) => pauseOthers(currentTarget)}
                />
              ) : (
                <button
                  className="poster"
                  aria-label={`Play ${scene.title}`}
                  onClick={() => setStarted((ids) => [...ids, id])}
                >
                  <img src={`/showcase/${id}.jpg`} alt="" width={1280} height={720} />
                  <span aria-hidden="true">▶</span>
                </button>
              )}
              <em>{shows}</em>
              <h3>{scene.title}</h3>
              <p>{scene.description}</p>
              <button
                aria-label={`Open ${scene.title} in the Studio`}
                onClick={() => onOpen(scene)}
              >
                Open in Studio
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
