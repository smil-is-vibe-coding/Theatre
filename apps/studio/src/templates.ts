import campfire from "../../../examples/scripts/campfire.json?raw";
import theGift from "../../../examples/scripts/the-gift.json?raw";
import blank from "../../../examples/scripts/blank.json?raw";
import cherryBlossoms from "../../../examples/scripts/cherry-blossoms.json?raw";
import cityNights from "../../../examples/scripts/city-nights.json?raw";
import curtainCall from "../../../examples/scripts/curtain-call.json?raw";
import danceParty from "../../../examples/scripts/dance-party.json?raw";
import greatCoffee from "../../../examples/scripts/great-coffee.json?raw";
import oneMorePage from "../../../examples/scripts/one-more-page.json?raw";
import readyOrNot from "../../../examples/scripts/ready-or-not.json?raw";
import theWorstJoke from "../../../examples/scripts/the-worst-joke.json?raw";
import freeCoffee from "../../../examples/scripts/free-coffee.json?raw";
import messageInABottle from "../../../examples/scripts/message-in-a-bottle.json?raw";
import treasureTest from "../../../examples/scripts/treasure-test.json?raw";
import higherEcho from "../../../examples/scripts/higher-echo.json?raw";
import holdOnTight from "../../../examples/scripts/hold-on-tight.json?raw";
import homeBeforeDark from "../../../examples/scripts/home-before-dark.json?raw";
import smallTeacher from "../../../examples/scripts/small-teacher.json?raw";
import wrongTaxi from "../../../examples/scripts/wrong-taxi.json?raw";
import hello from "../../../examples/scripts/hello.json?raw";
import jumpContest from "../../../examples/scripts/jump-contest.json?raw";
import niceToMeetYou from "../../../examples/scripts/nice-to-meet-you.json?raw";
import picnic from "../../../examples/scripts/picnic.json?raw";
import stageFright from "../../../examples/scripts/stage-fright.json?raw";
import treasureHunt from "../../../examples/scripts/treasure-hunt.json?raw";
import winnersPodium from "../../../examples/scripts/winners-podium.json?raw";

/** A scene to start from: one of the examples, or one that AI made. */
export interface Template {
  id: string;
  title: string;
  description: string;
  text: string;
  /** Made by AI, so it can be deleted. */
  custom?: boolean;
}

/** Reads a scene's title and description from its script, which must be valid. */
export function template(id: string, text: string, custom?: boolean): Template {
  const { meta } = JSON.parse(text) as { meta: { title: string; description?: string } };
  return { id, title: meta.title, description: meta.description ?? "", text, custom };
}

/** The example scripts, in the order the studio shows them. */
export const TEMPLATES: readonly Template[] = [
  template("the-worst-joke", theWorstJoke),
  template("ready-or-not", readyOrNot),
  template("one-more-page", oneMorePage),
  template("great-coffee", greatCoffee),
  template("hold-on-tight", holdOnTight),
  template("small-teacher", smallTeacher),
  template("higher-echo", higherEcho),
  template("wrong-taxi", wrongTaxi),
  template("home-before-dark", homeBeforeDark),
  template("treasure-test", treasureTest),
  template("free-coffee", freeCoffee),
  template("message-in-a-bottle", messageInABottle),
  template("cherry-blossoms", cherryBlossoms),
  template("the-gift", theGift),
  template("campfire", campfire),
  template("hello", hello),
  template("picnic", picnic),
  template("treasure-hunt", treasureHunt),
  template("city-nights", cityNights),
  template("winners-podium", winnersPodium),
  template("dance-party", danceParty),
  template("stage-fright", stageFright),
  template("nice-to-meet-you", niceToMeetYou),
  template("jump-contest", jumpContest),
  template("curtain-call", curtainCall),
  template("blank", blank),
];
