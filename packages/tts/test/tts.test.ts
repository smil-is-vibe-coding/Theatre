import { VOICE_NAMES } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { hindiToPhonemes } from "../src/hindi";
import { kokoroVoice, speakableText, speedFor, unsupportedReason } from "../src/voices";

const convert = async (text: string) =>
  (await hindiToPhonemes(text, (words) => Promise.resolve(`[${words}]`))).replace(/ˈ/g, "");

describe("hindiToPhonemes", () => {
  it.each([
    ["घर", "ɡʰəɾ"], // the last vowel is silent
    ["करती", "kəɾtiː"], // and so is this one, in the middle
    ["मौसम", "mɔːsəm"],
    ["बहुत", "bəhʊt"],
    ["प्यार", "pjaːɾ"],
    ["माँ", "maː̃"], // a nasal vowel
    ["हिंदी", "hɪndiː"], // a nasal consonant that matches the next one
    ["लंबा", "ləmbaː"],
    ["लड़का", "ləɽkaː"], // a dot below changes the consonant
    ["ज़रा", "zəɾaː"],
    ["यह", "jeː"], // an exception
  ])("reads %s as %s", async (word, phonemes) => {
    expect(await convert(word)).toBe(phonemes);
  });

  it("reads letters the same way, however they're encoded", async () => {
    expect(await convert("लड़का".normalize("NFC"))).toBe(await convert("लड़का".normalize("NFD")));
  });

  it("keeps punctuation, and reads numbers and English words", async () => {
    expect(await convert("घर।")).toBe("ɡʰəɾ.");
    expect(await convert("२")).toBe("doː");
    expect(await convert("यह phone है")).toBe("jeː [phone] hɛː");
  });

  it("only uses symbols that Kokoro knows", async () => {
    const known = new Set(" ;:,.!?ˈːʰabcdefhijklmnopqrstuvwxyzɑæɔəɛɡɪŋɲɳɖɽɾʃʈʊʋʧʤɣ\u0303");
    const text =
      "क्या तुम मेरे साथ चलोगे? जन्मदिन मुबारक हो मेरे दोस्त! ज्ञान, ऋतु, ढूँढ़ना, विज्ञान, संसार, अंग्रेज़ी।";
    const unknown = [...(await convert(text))].filter((symbol) => !known.has(symbol));
    expect(unknown).toEqual([]);
  });
});

describe("voices", () => {
  it("matches every voice's gender, in both languages", () => {
    for (const name of VOICE_NAMES) {
      const gender = name.startsWith("female") ? "f" : "m";
      expect(kokoroVoice(name, "Hello")).toMatch(new RegExp(`^[ab]${gender}_`));
      expect(kokoroVoice(name, "नमस्ते")).toMatch(new RegExp(`^h${gender}_`));
    }
  });

  it("gives every script voice its own English voice", () => {
    expect(new Set(VOICE_NAMES.map((name) => kokoroVoice(name, "Hi"))).size).toBe(8);
  });

  it("changes speed to suit the style", () => {
    expect(speedFor("low, slow and spooky")).toBeLessThan(1);
    expect(speedFor("bright and excited")).toBeGreaterThan(1);
    expect(speedFor("")).toBe(1);
  });

  it("never reads out directions", () => {
    expect(speakableText("<laugh> Wait... <short pause> what?")).toBe("Wait... what?");
    expect(speakableText("One <long pause> two")).toBe("One ... two");
  });

  it("says when it can't read a line", () => {
    expect(unsupportedReason("Café, यह अच्छा है!")).toBeUndefined();
    expect(unsupportedReason("こんにちは")).toMatch(/only read English and Hindi/);
    expect(unsupportedReason("<laugh>")).toMatch(/nothing to say/);
  });
});
