import blank from "../../../examples/scripts/blank.json?raw";
import curtainCall from "../../../examples/scripts/curtain-call.json?raw";
import danceParty from "../../../examples/scripts/dance-party.json?raw";
import hello from "../../../examples/scripts/hello.json?raw";
import jumpContest from "../../../examples/scripts/jump-contest.json?raw";
import niceToMeetYou from "../../../examples/scripts/nice-to-meet-you.json?raw";
import stageFright from "../../../examples/scripts/stage-fright.json?raw";

export interface Template {
  id: string;
  title: string;
  description: string;
  text: string;
}

function template(id: string, text: string): Template {
  const { title, description } = (JSON.parse(text) as { meta: Omit<Template, "id" | "text"> }).meta;
  return { id, title, description, text };
}

/** The example scripts, in the order the studio shows them. */
export const TEMPLATES: readonly Template[] = [
  template("hello", hello),
  template("nice-to-meet-you", niceToMeetYou),
  template("dance-party", danceParty),
  template("stage-fright", stageFright),
  template("jump-contest", jumpContest),
  template("curtain-call", curtainCall),
  template("blank", blank),
];
