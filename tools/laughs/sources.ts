/*
 * Where each laugh comes from. They're all recordings of real people, shared on Freesound under CC0,
 * so anyone can use them for anything, including in videos, without giving credit. FSD50K has copies
 * of them with their details: https://zenodo.org/records/4060432
 */

export interface Take {
  /** The recording's id, which is the same on Freesound and in FSD50K. */
  clip: number;
  /** Which half of FSD50K it's in. */
  split: "dev" | "eval";
  /** The part to use, in seconds. */
  from: number;
  to: number;
}

/** One real person. They can have several laughs, so that a character doesn't repeat the same one. */
export interface Laugher {
  id: string;
  age: "small_kid" | "kid" | "teen" | "adult" | "elderly";
  gender: "female" | "male";
  /** Suits big people and deep voices. */
  deep?: boolean;
  /** Who recorded it, and what they said about it. */
  by: string;
  about: string;
  takes: readonly Take[];
}

const take = (clip: number, from: number, to: number, split: Take["split"] = "dev"): Take => ({
  clip,
  split,
  from,
  to,
});

export const LAUGHERS: readonly Laugher[] = [
  {
    id: "little_girl_1",
    age: "small_kid",
    gender: "female",
    by: "AlucardsBride",
    about: "A little girl is giggling a sweet giggle",
    takes: [
      take(179671, 3.62, 5.6, "eval"),
      take(179671, 8.1, 9.7, "eval"),
      take(179671, 1.54, 2.62, "eval"),
    ],
  },
  {
    id: "little_girl_2",
    age: "small_kid",
    gender: "female",
    by: "FunWithSound",
    about: "A little girl giggling",
    takes: [take(367493, 1.08, 2.53)],
  },
  {
    id: "little_boy",
    age: "small_kid",
    gender: "male",
    by: "LanDub",
    about: "My nephew giving one of his cute giggles",
    takes: [take(209210, 0.44, 1.53)],
  },
  {
    id: "girl",
    age: "kid",
    gender: "female",
    by: "morningfrost",
    about: "A young girl laughing out loud while interviewed",
    takes: [take(118487, 0.02, 1.88), take(118487, 2.1, 3.58), take(118487, 12.22, 13.66)],
  },
  {
    id: "boy",
    age: "kid",
    gender: "male",
    by: "Santiaro99",
    about: "Risa niño (a boy's laugh)",
    takes: [take(428504, 0, 2.1)],
  },
  {
    id: "teen_girl",
    age: "teen",
    gender: "female",
    by: "SpliceSound",
    about: "Teenage girl laughing",
    takes: [take(218308, 2.98, 3.9), take(218308, 4.94, 5.72), take(218308, 6.74, 7.54)],
  },
  {
    id: "teen_boy",
    age: "teen",
    gender: "male",
    by: "ecfike",
    about: "A dude laughing (tagged as a boy)",
    takes: [take(154507, 0.05, 1.98), take(154510, 0.03, 1.38), take(154504, 0.03, 1.3)],
  },
  {
    id: "woman_1",
    age: "adult",
    gender: "female",
    by: "Reitanna",
    about: "Real laugh taken from narration screw ups",
    takes: [take(235101, 0.03, 2.2), take(235103, 0.03, 1.98), take(235099, 0.03, 1.64)],
  },
  {
    id: "woman_2",
    age: "adult",
    gender: "female",
    by: "monosfera",
    about: "Laughing woman (tagged as happy)",
    takes: [take(319346, 0.11, 2.1), take(319347, 0.09, 1.54)],
  },
  {
    id: "woman_3",
    age: "adult",
    gender: "female",
    by: "Kalibrk",
    about: "Female laugh (tagged as happiness and joy)",
    takes: [take(433921, 0.27, 2.11)],
  },
  {
    id: "man_1",
    age: "adult",
    gender: "male",
    by: "SilentStrikeZ",
    about: "Had a friend laugh",
    takes: [take(389640, 0.7, 2.92), take(389640, 4.04, 5.92)],
  },
  {
    id: "man_2",
    age: "adult",
    gender: "male",
    by: "bwav",
    about: "Laughing male (tagged as fun)",
    takes: [take(203719, 0.09, 1.56)],
  },
  {
    id: "deep_man",
    age: "adult",
    gender: "male",
    deep: true,
    by: "Eneasz",
    about: "A man laughing (me, actually), tagged as deep",
    takes: [take(119459, 3.02, 4.96), take(119459, 0.07, 2.25)],
  },
  {
    id: "old_man",
    age: "elderly",
    gender: "male",
    by: "chrillz3r",
    about: "Slightly raw laughter (tagged as an old man)",
    takes: [take(336534, 0.64, 2.75), take(336534, 3, 5.1)],
  },
];
