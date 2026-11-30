import { useEffect, useState } from "react";

export interface Step {
  label: string;
  state: "done" | "active" | "waiting";
  /** From 0 to 1, if it's known. */
  fraction?: number;
}

/** Shows what's happening while the user waits, and for how long it has been going on. */
export function Steps({
  title,
  steps,
  children,
}: {
  title: string;
  steps: Step[];
  children?: React.ReactNode;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = performance.now();
    const timer = setInterval(
      () => setSeconds(Math.floor((performance.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="steps">
      <span className="spinner" aria-hidden="true" />
      <h2>{title}</h2>
      <ol role="status">
        {steps.map(({ label, state, fraction }) => (
          <li key={label.replace(/\d+/g, "")} className={state}>
            {label}
            {state === "active" && fraction !== undefined && (
              <progress value={fraction} max={1} aria-label={label} />
            )}
          </li>
        ))}
      </ol>
      <p className="ai-message">{seconds}s</p>
      {children}
    </div>
  );
}
