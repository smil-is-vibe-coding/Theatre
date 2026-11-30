import { decodeSpeech, type Recording } from "@theatre/audio";
import type { SpeechClip, SpeechRequest } from "@theatre/director";
import { HD_VERSION } from "@theatre/tts/text";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HdRecorder } from "./hdVoices";
import { findRecording, saveRecording } from "./recordings";

type Line = SpeechRequest & { key: string };

const SETTING = "theatre:hd-voices";
/** Waits for a pause in editing, so that half-typed lines aren't recorded. */
const EDIT_PAUSE = 1200;

export type VoiceProgress =
  { step: "downloading"; fraction: number } | { step: "recording"; done: number; total: number };

function loadSetting(): boolean {
  try {
    return localStorage.getItem(SETTING) === "on";
  } catch {
    return false;
  }
}

/**
 * The lines that have been recorded with HD voices. While HD voices are off, there are none,
 * and the browser's own voice is used instead.
 */
export function useVoices() {
  const [hd, setHdState] = useState(loadSetting);
  const [recordings, setRecordings] = useState<ReadonlyMap<string, Recording>>(new Map());
  const [progress, setProgress] = useState<VoiceProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<HdRecorder>(null);

  useEffect(() => {
    const current = new HdRecorder((fraction) =>
      setProgress(fraction < 1 ? { step: "downloading", fraction } : null),
    );
    recorder.current = current;
    return () => current.dispose();
  }, []);

  const setHd = useCallback((on: boolean) => {
    setHdState(on);
    setError(null);
    try {
      localStorage.setItem(SETTING, on ? "on" : "off");
    } catch {
      // The choice just won't be remembered.
    }
  }, []);

  /** Records any of these lines that haven't been. Returns a function that stops it. */
  const prepare = useCallback((lines: readonly Line[]) => {
    let stopped = false;
    const run = async () => {
      const failures: string[] = [];
      const ready: [string, Recording][] = [];
      for (const [i, line] of lines.entries()) {
        const id = `${HD_VERSION} ${line.key}`;
        try {
          const saved = await findRecording(id);
          if (stopped) return;
          if (!saved) setProgress({ step: "recording", done: i, total: lines.length });
          const wav = saved ?? (await recorder.current!.record(line));
          const recording = decodeSpeech(wav);
          // Saved even if it's no longer needed, because it has already been made.
          if (!saved) void saveRecording(id, wav);
          if (stopped) return;
          ready.push([line.key, recording]);
        } catch (reason) {
          if (stopped) return;
          // One line that can't be read shouldn't stop the others.
          failures.push(reason instanceof Error ? reason.message : String(reason));
        }
      }
      setProgress(null);
      setError(failures[0] ?? null);
      // All at once, because new recordings change the timing, which starts this again. If
      // nothing new is ready, then nothing changes, so lines that fail aren't retried forever.
      if (ready.length > 0) setRecordings((all) => new Map([...all, ...ready]));
    };
    const timer = setTimeout(() => void run(), EDIT_PAUSE);
    return () => {
      stopped = true;
      clearTimeout(timer);
      setProgress(null);
    };
  }, []);

  const library = useMemo(() => {
    const clips: Record<string, SpeechClip> = {};
    if (hd) for (const [key, { clip }] of recordings) clips[key] = clip;
    return clips;
  }, [hd, recordings]);
  const samples = useMemo(
    () => new Map(hd ? [...recordings].map(([key, { samples }]) => [key, samples]) : []),
    [hd, recordings],
  );

  return { hd, setHd, library, samples, progress, error, prepare };
}
