/*
 * Turns Hindi text into the phonetic symbols that Kokoro was trained on.
 *
 * Kokoro has Hindi voices, but its JavaScript package can only convert English text. Hindi is
 * written almost exactly as it sounds. The main exception is the short "a" after a consonant,
 * which isn't written, and is often silent.
 */

// prettier-ignore
const CONSONANTS: Record<string, string> = {
  क: "k", ख: "kʰ", ग: "ɡ", घ: "ɡʰ", ङ: "ŋ",
  च: "ʧ", छ: "ʧʰ", ज: "ʤ", झ: "ʤʰ", ञ: "ɲ",
  ट: "ʈ", ठ: "ʈʰ", ड: "ɖ", ढ: "ɖʰ", ण: "ɳ",
  त: "t", थ: "tʰ", द: "d", ध: "dʰ", न: "n",
  प: "p", फ: "pʰ", ब: "b", भ: "bʰ", म: "m",
  य: "j", र: "ɾ", ल: "l", ळ: "l", व: "ʋ",
  श: "ʃ", ष: "ʃ", स: "s", ह: "h",
};

/** Consonants with a dot below, which are mostly from Persian and English words. */
// prettier-ignore
const DOTTED: Record<string, string> = {
  क: "k", ख: "x", ग: "ɣ", ज: "z", ड: "ɽ", ढ: "ɽʰ", फ: "f", य: "j", न: "n", र: "ɾ",
};

// prettier-ignore
const VOWELS: Record<string, string> = {
  अ: "ə", आ: "aː", इ: "ɪ", ई: "iː", उ: "ʊ", ऊ: "uː", ऋ: "ɾɪ",
  ए: "eː", ऐ: "ɛː", ओ: "oː", औ: "ɔː", ऑ: "ɔ", ऍ: "æ",
};

/** The same vowels, as they're written after a consonant. */
// prettier-ignore
const SIGNS: Record<string, string> = {
  "ा": "aː", "ि": "ɪ", "ी": "iː", "ु": "ʊ", "ू": "uː", "ृ": "ɾɪ",
  "े": "eː", "ै": "ɛː", "ो": "oː", "ौ": "ɔː", "ॉ": "ɔ", "ॅ": "æ",
};

const VIRAMA = "्"; // joins two consonants, with no vowel between them
const NUKTA = "़"; // the dot below
const ANUSVARA = "ं";
const CANDRABINDU = "ँ";
const NASAL = "̃";
const SCHWA = "ə";

interface Sound {
  consonant: string;
  /** Empty if no vowel follows the consonant. */
  vowel: string;
  nasal: "" | "dot" | "moon";
  /** Whether the vowel is the unwritten one, which may be silent. */
  hidden: boolean;
}

/** Common words whose sounds don't follow the rules. */
const EXCEPTIONS: Record<string, string> = {
  यह: "jeː",
  वह: "ʋoː",
  ये: "jeː",
  वे: "ʋeː",
  न: "nə",
  व: "ʋə",
};

function readWord(word: string): Sound[] {
  const letters = [...word.normalize("NFD")];
  const sounds: Sound[] = [];
  for (let i = 0; i < letters.length; i++) {
    const letter = letters[i]!;
    const last = sounds[sounds.length - 1];
    if (letter in CONSONANTS) {
      const dotted = letters[i + 1] === NUKTA;
      if (dotted) i++;
      const consonant = (dotted ? DOTTED[letter] : undefined) ?? CONSONANTS[letter]!;
      sounds.push({ consonant, vowel: SCHWA, nasal: "", hidden: true });
    } else if (letter in VOWELS) {
      sounds.push({ consonant: "", vowel: VOWELS[letter]!, nasal: "", hidden: false });
    } else if (last && letter in SIGNS) {
      last.vowel = SIGNS[letter]!;
      last.hidden = false;
    } else if (last && letter === VIRAMA) {
      last.vowel = "";
      last.hidden = false;
    } else if (last && letter === ANUSVARA) {
      last.nasal = "dot";
    } else if (last && letter === CANDRABINDU) {
      last.nasal = "moon";
    }
  }
  return sounds;
}

/** Removes the unwritten vowels that nobody says, working back from the end of the word. */
function dropSilentVowels(sounds: Sound[]): void {
  const last = sounds[sounds.length - 1];
  const previous = sounds[sounds.length - 2];
  // A final vowel is kept after some joined consonants, which would be hard to say without it.
  const joined = previous?.vowel === "" && /^[jɾlʋmn]/.test(last?.consonant ?? "");
  if (last?.hidden && !last.nasal && sounds.length > 1 && !joined) last.vowel = "";

  for (let i = sounds.length - 2; i > 0; i--) {
    const [before, sound, after] = [sounds[i - 1]!, sounds[i]!, sounds[i + 1]!];
    // Silent between a vowel and a consonant on one side, and the reverse on the other.
    if (sound.hidden && !sound.nasal && before.vowel && after.consonant && after.vowel) {
      sound.vowel = "";
    }
  }
}

/** The nasal sound that is made in the same place as the consonant after it. */
function nasalBefore(next: Sound | undefined): string | undefined {
  const consonant = next?.consonant;
  if (!consonant) return undefined;
  if (/^[kɡ]/.test(consonant)) return "ŋ";
  if (/^[ʧʤ]/.test(consonant)) return "n";
  if (/^[ʈɖ]/.test(consonant)) return "ɳ";
  if (/^[td]/.test(consonant)) return "n";
  if (/^[pb]/.test(consonant)) return "m";
  if (/^[szʃ]/.test(consonant)) return "n";
  return undefined;
}

function wordToPhonemes(word: string): string {
  const known = EXCEPTIONS[word.normalize("NFC")];
  if (known) return known;
  const sounds = readWord(word);
  dropSilentVowels(sounds);

  // Stress falls on the first long vowel, or otherwise on the first vowel.
  const long = sounds.findIndex(({ vowel }) => vowel.endsWith("ː"));
  const stressed = long >= 0 ? long : sounds.findIndex(({ vowel }) => vowel !== "");
  return sounds
    .map(({ consonant, vowel, nasal }, i) => {
      const next = sounds[i + 1];
      // A long vowel with a dot is nasal itself, unless a stop follows it.
      const ending = nasal === "dot" ? (nasalBefore(next) ?? NASAL) : nasal === "moon" ? NASAL : "";
      return consonant + (i === stressed ? "ˈ" : "") + vowel + ending;
    })
    .join("");
}

const DIGITS = ["शून्य", "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ"];

export const isHindi = (text: string): boolean => /\p{Script=Devanagari}/u.test(text);

/**
 * Converts text that has some Hindi in it. `english` converts any English words. Numbers are
 * read one digit at a time.
 */
export async function hindiToPhonemes(
  text: string,
  english: (words: string) => Promise<string>,
): Promise<string> {
  const spelled = text
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .replace(/\d/g, (digit) => ` ${DIGITS[Number(digit)]} `)
    .replace(/[।॥]/g, ".")
    .replace(/\s+/g, " ");
  const pieces = spelled.match(/[ऀ-ॿ]+|[A-Za-z][A-Za-z' ]*|[^ऀ-ॿA-Za-z]+/g);
  const phonemes: string[] = [];
  for (const piece of pieces ?? []) {
    if (isHindi(piece)) phonemes.push(wordToPhonemes(piece));
    else if (/^[A-Za-z]/.test(piece)) {
      const space = piece.endsWith(" ") ? " " : "";
      phonemes.push((await english(piece.trim())) + space);
    } else phonemes.push(piece);
  }
  return phonemes.join("").trim();
}
