import { blackoutAt, captionAt, type Timeline, type Title, type Word } from "@theatre/director";

/*
 * Draws subtitles, titles and fades on a 2D canvas. The studio shows that canvas over the preview, and the
 * renderer adds it to each frame, so both always look the same.
 */

/** The fonts in order. Letters that the first one lacks come from the next. */
const FONTS = [
  { family: "Captions Latin", file: "poppins-latin-800-normal.woff2" },
  { family: "Captions Latin Extended", file: "poppins-latin-ext-800-normal.woff2" },
  { family: "Captions Devanagari", file: "poppins-devanagari-800-normal.woff2" },
] as const;

export const CAPTION_FONT_FILES = FONTS.map(({ file }) => file);
export type CaptionFontFile = (typeof FONTS)[number]["file"];

/** Loads the fonts. Until this finishes, captions would be drawn in the wrong one. */
export async function loadCaptionFonts(urls: Record<CaptionFontFile, string>): Promise<void> {
  await Promise.all(
    FONTS.map(async ({ family, file }) => {
      const font = new FontFace(family, `url("${urls[file]}")`);
      document.fonts.add(await font.load());
    }),
  );
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const FAMILIES = `${FONTS.map(({ family }) => `"${family}"`).join(", ")}, sans-serif`;

/** Text heights, as fractions of the shorter side of the video. */
const SIZES = { small: 0.052, medium: 0.066, large: 0.084 };
/** Where the middle of the text goes. Vertical videos leave room for an app's own buttons. */
const POSITIONS = {
  tall: { top: 0.2, middle: 0.5, bottom: 0.71 },
  wide: { top: 0.14, middle: 0.5, bottom: 0.85 },
};
const OUTLINE = "#15101a";

interface PlacedWord {
  word: Word;
  text: string;
  x: number;
  y: number;
  width: number;
}

export interface Strip {
  top: number;
  height: number;
}

/**
 * Draws everything that goes over the picture at one moment, on a clear canvas that is the size
 * of the video. Returns the rows that it used, or null if there is nothing to show.
 */
export function drawOverlay(context: Context, timeline: Timeline, time: number): Strip | null {
  const [width, height] = timeline.resolution;
  const strips: Strip[] = [];
  const black = blackoutAt(timeline, time);
  if (black > 0) {
    // This goes under the words, so that a title can stay on a black screen.
    context.fillStyle = `rgba(0, 0, 0, ${black})`;
    context.fillRect(0, 0, width, height);
    strips.push({ top: 0, height });
  }
  const title = timeline.titles.findLast(({ start, end }) => time >= start && time < end);
  if (title) strips.push(drawTitle(context, timeline, title, time));
  const caption = drawCaption(context, timeline, time);
  if (caption) strips.push(caption);
  if (strips.length === 0) return null;
  const top = Math.min(...strips.map((strip) => strip.top));
  return { top, height: Math.max(...strips.map((strip) => strip.top + strip.height)) - top };
}

/** Each part of a title rises into place a moment after the one before. */
function drawTitle(
  context: Context,
  { resolution: [width, height], subtitles }: Timeline,
  { start, end, lines, position }: Title,
  time: number,
): Strip {
  const tall = height > width;
  const maxWidth = width * 0.86;
  context.save();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  let em = Math.min(width, height) * (tall ? 0.078 : 0.075);
  const font = () => (context.font = `800 ${em}px ${FAMILIES}`);
  font();

  // The parts share a row in wide videos if they fit. Otherwise, each one starts a new row.
  const texts = lines.map((line) => line.toLocaleUpperCase());
  const gap = em * 1.3;
  const widths = texts.map((text) => context.measureText(text).width);
  const total = widths.reduce((sum, w) => sum + w, gap * (texts.length - 1));
  const placed: { text: string; part: number; x: number; y: number }[] = [];
  const dots: { part: number; x: number }[] = [];
  let rows = 1;
  if (!tall && texts.length > 1 && total <= maxWidth) {
    let x = (width - total) / 2;
    texts.forEach((text, part) => {
      if (part > 0) dots.push({ part, x: x - gap / 2 });
      placed.push({ text, part, x: x + widths[part]! / 2, y: 0 });
      x += widths[part]! + gap;
    });
  } else {
    const words = texts.flatMap((text) => text.split(/\s+/));
    const widest = Math.max(...words.map((word) => context.measureText(word).width));
    if (widest > maxWidth) {
      em *= maxWidth / widest;
      font();
    }
    rows = 0;
    texts.forEach((text, part) => {
      for (const row of wrap(context, text, maxWidth)) {
        placed.push({ text: row, part, x: width / 2, y: rows++ });
      }
    });
  }

  const lineHeight = em * 1.3;
  // If the subtitles are in the same place, the title moves out of their way.
  const where =
    position === subtitles.position ? (position === "top" ? "middle" : "top") : position;
  const middle = height * (where === "middle" ? 0.5 : tall ? 0.135 : 0.13);
  // All the parts have appeared by the time the title is half over.
  const step = Math.min(0.6, (end - start) / 2 / texts.length);
  const leaving = Math.min(1, Math.max(0, (end - time) / 0.35));
  const arrival = (part: number) => {
    const age = Math.min(1, Math.max(0, (time - start - part * step) / 0.45));
    return 1 - (1 - age) ** 3;
  };
  for (const { text, part, x, y } of placed) {
    const shown = arrival(part);
    const top = middle + (y - (rows - 1) / 2) * lineHeight + (1 - shown) * em * 0.4;
    context.globalAlpha = shown * leaving;
    context.strokeStyle = OUTLINE;
    context.lineWidth = em * 0.2;
    context.strokeText(text, x, top);
    context.fillStyle = part % 2 === 1 ? subtitles.highlight : "#ffffff";
    context.fillText(text, x, top);
  }
  for (const { part, x } of dots) {
    context.globalAlpha = arrival(part) * leaving;
    context.fillStyle = subtitles.highlight;
    context.beginPath();
    context.arc(x, middle, em * 0.12, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();

  const reach = (rows * lineHeight) / 2 + em;
  const top = Math.max(0, Math.floor(middle - reach));
  return { top, height: Math.min(height, Math.ceil(middle + reach)) - top };
}

function wrap(context: Context, text: string, maxWidth: number): string[] {
  const rows: string[] = [];
  for (const word of text.split(/\s+/)) {
    const longer = rows.length > 0 ? `${rows[rows.length - 1]} ${word}` : word;
    if (rows.length > 0 && context.measureText(longer).width <= maxWidth) {
      rows[rows.length - 1] = longer;
    } else {
      rows.push(word);
    }
  }
  return rows;
}

function drawCaption(context: Context, timeline: Timeline, time: number): Strip | null {
  const caption = captionAt(timeline, time);
  if (!caption) return null;
  const [width, height] = timeline.resolution;
  const { style, position, size, color, highlight, uppercase } = timeline.subtitles;
  const classic = style === "classic";
  const em = Math.min(width, height) * SIZES[size] * (classic ? 0.72 : 1);

  context.save();
  context.font = `800 ${em}px ${FAMILIES}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";

  const lineHeight = em * 1.42;
  // Outlines and boxes stick out from each word, so those styles need wider spaces.
  const space =
    context.measureText(" ").width + em * { reel: 0.2, box: 0.36, classic: 0, none: 0 }[style];
  const maxWidth = width * (height > width ? 0.8 : 0.76);
  const lines = layOut(context, caption.words, { uppercase, maxWidth, space });
  const middle = height * POSITIONS[height > width ? "tall" : "wide"][position];
  lines.forEach((line, i) => {
    for (const word of line) {
      word.x += width / 2;
      word.y = middle + (i - (lines.length - 1) / 2) * lineHeight;
    }
  });

  // Each caption pops in, growing slightly past its full size and back again.
  const age = Math.min(1, (time - caption.start) / 0.16);
  const pop = classic ? 1 : 0.82 + 0.18 * (1 - (1 - age) ** 3) + 0.05 * Math.sin(Math.PI * age);
  context.translate(width / 2, middle);
  context.scale(pop, pop);
  context.translate(-width / 2, -middle);

  if (classic) {
    const widest = Math.max(
      ...lines.map((line) => {
        const last = line[line.length - 1]!;
        return last.x + last.width / 2 - (line[0]!.x - line[0]!.width / 2);
      }),
    );
    const boxWidth = widest + em * 1.1;
    const boxHeight = lines.length * lineHeight + em * 0.4;
    context.fillStyle = "rgba(12, 9, 14, 0.72)";
    context.beginPath();
    context.roundRect(
      width / 2 - boxWidth / 2,
      middle - boxHeight / 2,
      boxWidth,
      boxHeight,
      em * 0.3,
    );
    context.fill();
  }

  const words = lines.flat();
  // The word being said is drawn last, so that nothing covers it when it grows.
  const active = classic ? undefined : words.findLast(({ word }) => word.start <= time);
  for (const word of [...words.filter((w) => w !== active), ...(active ? [active] : [])]) {
    const isActive = word === active;
    context.save();
    context.translate(word.x, word.y);
    if (isActive) {
      const since = Math.min(1, (time - word.word.start) / 0.1);
      context.scale(1 + 0.09 * since, 1 + 0.09 * since);
    }
    const boxed = isActive && style === "box";
    if (boxed) {
      context.fillStyle = highlight;
      context.beginPath();
      context.roundRect(
        -word.width / 2 - em * 0.2,
        -em * 0.62,
        word.width + em * 0.4,
        em * 1.24,
        em * 0.24,
      );
      context.fill();
    } else if (!classic) {
      context.strokeStyle = OUTLINE;
      context.lineWidth = em * 0.24;
      context.strokeText(word.text, 0, 0);
    }
    context.fillStyle = boxed ? readableOn(highlight) : isActive ? highlight : color;
    context.fillText(word.text, 0, 0);
    context.restore();
  }
  context.restore();

  const reach = (lines.length * lineHeight * 1.15) / 2 + em;
  const top = Math.max(0, Math.floor(middle - reach));
  return { top, height: Math.min(height, Math.ceil(middle + reach)) - top };
}

/** Splits words into lines that fit. Each word's `x` is measured from the middle of its line. */
function layOut(
  context: Context,
  words: readonly Word[],
  { uppercase, maxWidth, space }: { uppercase: boolean; maxWidth: number; space: number },
): PlacedWord[][] {
  const lines: PlacedWord[][] = [];
  let line: PlacedWord[] = [];
  let used = 0;
  for (const word of words) {
    const text = uppercase ? word.text.toLocaleUpperCase() : word.text;
    const { width } = context.measureText(text);
    if (line.length > 0 && used + space + width > maxWidth) {
      lines.push(line);
      line = [];
      used = 0;
    }
    if (line.length > 0) used += space;
    line.push({ word, text, width, x: used + width / 2, y: 0 });
    used += width;
  }
  lines.push(line);
  for (const placed of lines) {
    const last = placed[placed.length - 1]!;
    const total = last.x + last.width / 2;
    for (const word of placed) word.x -= total / 2;
  }
  return lines;
}

/** Black or white, whichever is easier to read on a colour. */
function readableOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 150 ? OUTLINE : "#ffffff";
}
