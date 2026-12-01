import { formatIssue } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import {
  CAMERA_FOV,
  compileScript,
  ROOM,
  ROOM_NAMES,
  sampleTimeline,
  type Timeline,
} from "../src/index";
import { headAt } from "../src/camera";

type Vec3 = [number, number, number];
const at = (x: number, z = 0) => ({ type: "at", x, z });
const person = (id: string, x: number, z = 0, extra: object = {}) => ({
  id,
  archetype: "character",
  place: at(x, z),
  ...extra,
});

function compile(camera: object, actions: object[] = [], extra: object = {}): Timeline {
  const script = {
    version: 1,
    meta: { title: "Test", resolution: [1080, 1920] },
    world: { environment: "outdoor" },
    entities: [person("a", -0.9), person("b", 0.9)],
    shots: [{ id: "s1", duration: 4, camera, actions }],
    ...extra,
  };
  const { timeline, issues } = compileScript(script);
  expect(issues.map((issue) => formatIssue(script, issue))).toEqual([]);
  return timeline!;
}

/** Where a point is on screen. Both values are from -1 to 1 when it's in the picture. */
function project({ resolution, ...timeline }: Timeline, t: number, point: Vec3) {
  const { position, target } = sampleTimeline({ resolution, ...timeline }, t).camera;
  const minus = (a: Vec3, b: Vec3) => a.map((v, i) => v - b[i]!) as Vec3;
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a: Vec3) => a.map((v) => v / Math.hypot(...a)) as Vec3;
  const forward = unit(minus(target, position));
  const right = unit([-forward[2], 0, forward[0]]);
  const up: Vec3 = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  const to = minus(point, position);
  const depth = dot(to, forward);
  const tan = Math.tan((CAMERA_FOV * Math.PI) / 360);
  const aspect = resolution[0] / resolution[1];
  return {
    x: dot(to, right) / (depth * tan * aspect),
    y: dot(to, up) / (depth * tan),
    depth,
    /** How much of the picture's height a head takes up. */
    size: 0.34 / (2 * depth * tan),
  };
}

const head = (timeline: Timeline, id: string, t: number) =>
  project(
    timeline,
    t,
    headAt(
      timeline.actors.find((actor) => actor.id === id)!,
      t,
    ),
  );

function expectVisible(timeline: Timeline, id: string, t: number) {
  const { x, y, depth } = head(timeline, id, t);
  expect(depth).toBeGreaterThan(0);
  expect(Math.abs(x)).toBeLessThan(0.95);
  expect(Math.abs(y)).toBeLessThan(0.95);
}

describe("framing", () => {
  const sizes = (type: string) => head(compile({ type, subject: "a" }), "a", 2).size;

  it.each(["medium", "close_up", "extreme_close_up", "low_angle", "high_angle", "orbit"])(
    "%s keeps the subject's face in the picture",
    (type) => {
      for (const resolution of [
        [1080, 1920],
        [1920, 1080],
        [1080, 1080],
      ]) {
        const timeline = compile({ type, subject: "a" }, [], {
          meta: { title: "Test", resolution },
        });
        for (const t of [0, 2, 3.9]) expectVisible(timeline, "a", t);
      }
    },
  );

  it("gets closer with each kind of shot", () => {
    expect(sizes("medium")).toBeGreaterThan(sizes("tracking") * 1.5);
    expect(sizes("close_up")).toBeGreaterThan(sizes("medium") * 1.3);
    expect(sizes("extreme_close_up")).toBeGreaterThan(sizes("close_up") * 1.3);
  });

  it("shows everyone in group shots, and keeps faces clear of the subtitles", () => {
    for (const camera of [{ type: "wide" }, { type: "two_shot", a: "a", b: "b" }]) {
      const timeline = compile(camera);
      for (const id of ["a", "b"]) {
        expectVisible(timeline, id, 2);
        expect(head(timeline, id, 2).y).toBeGreaterThan(-0.2);
      }
    }
  });

  it("looks at faces, even when people are sitting down", () => {
    const entities = [
      person("a", 0, 2),
      { id: "bench", archetype: "bench", place: at(0, -1), facing: 20 },
    ];
    const shots = [
      { id: "sit", actions: [{ actor: "a", do: "sit_on", target: "bench" }] },
      { id: "close", duration: 3, camera: { type: "close_up", subject: "a" } },
    ];
    const timeline = compile({ type: "wide" }, [], { entities, shots });
    const t = timeline.duration - 1.5;
    expect(headAt(timeline.actors[0]!, t)[1]).toBeCloseTo(1.27, 1);
    expectVisible(timeline, "a", t);
    expect(Math.abs(head(timeline, "a", t).x)).toBeLessThan(0.3);
  });

  it("films faces from the front, not from behind", () => {
    for (const facing of [0, 60, -60, 90, -90]) {
      const timeline = compile({ type: "close_up", subject: "a" }, [], {
        entities: [person("a", 0, 0, { facing })],
      });
      const { position } = sampleTimeline(timeline, 2).camera;
      const angle = Math.atan2(position[0], position[2]) - (facing * Math.PI) / 180;
      expect(Math.cos(angle)).toBeGreaterThan(0.7);
    }
  });
});

describe("clear views", () => {
  it("moves to see past people and things in the way", () => {
    const entities = [
      person("a", 0, 0),
      person("blocker", 0.25, 1.3),
      { id: "sign", archetype: "sign", place: at(-0.4, 1) },
    ];
    const plain = compile({ type: "medium", subject: "a" }, [], { entities: [person("a", 0, 0)] });
    const moved = compile({ type: "medium", subject: "a" }, [], { entities });
    const angle = (timeline: Timeline) => {
      const { position } = sampleTimeline(timeline, 2).camera;
      return Math.atan2(position[0], position[2]);
    };
    expect(Math.abs(angle(moved) - angle(plain))).toBeGreaterThan(0.1);
    expectVisible(moved, "a", 2);
  });

  it("never goes below the floor", () => {
    const timeline = compile({ type: "low_angle", subject: "a", move: "pull_out" });
    for (let t = 0; t < 4; t += 0.1) {
      expect(sampleTimeline(timeline, t).camera.position[1]).toBeGreaterThan(0.1);
    }
  });
});

describe("movement", () => {
  const moves = [
    "none",
    "slow_push_in",
    "pull_out",
    "pan_left",
    "pan_right",
    "tilt_up",
    "tilt_down",
    "orbit_slow",
  ];

  it.each(moves)("%s is smooth, and keeps the subject in the picture", (move) => {
    const timeline = compile({ type: "medium", subject: "a", move });
    const speed: number[] = [];
    let previous = sampleTimeline(timeline, 0).camera.position;
    for (let t = 1 / 30; t < 3.95; t += 1 / 30) {
      const { position } = sampleTimeline(timeline, t).camera;
      speed.push(Math.hypot(...position.map((v, i) => v - previous[i]!)) * 30);
      previous = position;
      expectVisible(timeline, "a", t);
    }
    speed.slice(1).forEach((v, i) => expect(Math.abs(v - speed[i]!)).toBeLessThan(0.12));
    // Starts and ends gently.
    expect(speed[0]).toBeLessThan(0.1);
    expect(speed.at(-1)).toBeLessThan(0.1);
  });

  it("moves in the direction it says", () => {
    const distance = (move: string, t: number) =>
      head(compile({ type: "medium", subject: "a", move }), "a", t).depth;
    expect(distance("slow_push_in", 3.9)).toBeLessThan(distance("slow_push_in", 0) * 0.9);
    expect(distance("pull_out", 3.9)).toBeGreaterThan(distance("pull_out", 0) * 1.2);
    const pan = compile({ type: "medium", subject: "a", move: "pan_right" });
    expect(head(pan, "a", 3.9).x).toBeLessThan(head(pan, "a", 0).x);
  });

  it("glides along with someone who is walking", () => {
    const timeline = compile(
      { type: "tracking", subject: "a" },
      [{ t: 0, actor: "a", do: "walk_to", target: "far" }],
      {
        entities: [person("a", -3)],
        spots: [{ id: "far", relation: at(0.5) }],
      },
    );
    let previous = sampleTimeline(timeline, 0).camera.position;
    for (let t = 1 / 30; t < 3.95; t += 1 / 30) {
      const { position } = sampleTimeline(timeline, t).camera;
      expect(Math.hypot(...position.map((v, i) => v - previous[i]!)) * 30).toBeLessThan(2);
      previous = position;
      expectVisible(timeline, "a", t);
    }
  });
});

describe("automatic editing", () => {
  const say = (actor: string, text: string) => ({ actor, do: "say", text });
  const three = [person("a", -1.2), person("b", 0), person("c", 1.2)];
  const conversation = (lines: object[]) =>
    compile({ type: "auto" }, lines, {
      entities: three,
      shots: [{ id: "s1", actions: lines }],
    });

  it("is what shots use unless they choose something else", () => {
    const timeline = compile({ type: "auto" }, [], { shots: [{ id: "s1", duration: 3 }] });
    expect(timeline.shots[0]!.cuts[0]!.people).toEqual(["a", "b"]);
  });

  it("always shows whoever starts talking", () => {
    const timeline = conversation([
      say("a", "Did you hear what happened last night?"),
      say("c", "No, tell me everything about it."),
      say("b", "I was there, and it was amazing."),
      say("a", "Then you tell the story."),
    ]);
    for (const line of timeline.speech) {
      for (const t of [line.start + 0.15, line.start + 0.8])
        expectVisible(timeline, line.actor!, t);
    }
    const cuts = timeline.shots[0]!.cuts;
    expect(cuts.length).toBeGreaterThanOrEqual(4);
    expect(cuts.some((cut) => cut.people.length === 1)).toBe(true);
  });

  it("shows the speaker with a listener during a long line, and ends on the speaker", () => {
    const timeline = conversation([
      say(
        "b",
        "This is a very long explanation that keeps on going for quite a while, so that " +
          "there is plenty of time to show what somebody else thinks about it.",
      ),
    ]);
    const shown = timeline.shots[0]!.cuts.map((cut) => cut.people.join());
    expect(shown[0]).toBe("a,b,c"); // a video starts with everyone
    expect(shown[1]).toBe("b");
    expect(["b,a", "b,c"]).toContain(shown[2]); // the speaker never leaves the picture
    expect(shown[3]).toBe("b");
  });

  it("fills the shot, with no gaps and no cuts too short to follow", () => {
    const timeline = conversation([
      say("a", "Hi."),
      say("b", "Yes?"),
      say("c", "Hello to you both."),
    ]);
    const { cuts, start, end } = timeline.shots[0]!;
    expect(cuts[0]!.start).toBeCloseTo(start);
    expect(cuts.at(-1)!.end).toBeCloseTo(end);
    cuts.slice(1).forEach((cut, i) => expect(cut.start).toBeCloseTo(cuts[i]!.end));
    for (const cut of cuts) expect(cut.end - cut.start).toBeGreaterThan(0.85);
  });

  it("cuts to whoever speaks, unless it's told to hold", () => {
    const people = (camera: object, lines: object[]) =>
      compile(camera, lines).shots[0]!.cuts.map((cut) => cut.people);
    const camera = { type: "medium", subject: "a" };
    const ask = { actor: "a", do: "say", text: "Have you seen my old red bicycle anywhere?" };
    const answer = { actor: "b", do: "say", text: "It's behind the house, next to the gate." };
    expect(people(camera, [ask, answer])).toEqual([["a"], ["b"]]);
    expect(people(camera, [answer]).flat()).toContain("b");
    expect(people({ ...camera, hold: true }, [answer])).toEqual([["a"]]);
  });

  it("shows the group while people move around, or follows them if they'd be tiny", () => {
    for (const [resolution, people] of [
      [
        [1920, 1080],
        ["a", "b"],
      ],
      [[1080, 1920], ["a"]],
    ]) {
      const timeline = compile(
        { type: "auto" },
        [{ t: 0, actor: "a", do: "walk_to", target: "far" }],
        {
          meta: { title: "Test", resolution },
          spots: [{ id: "far", relation: at(-3, 1) }],
        },
      );
      expect(timeline.shots[0]!.cuts[0]!.people).toEqual(people);
      for (const t of [0.5, 1.5, 3]) expectVisible(timeline, "a", t);
    }
  });
});

describe("fades", () => {
  it("fades in and out when asked", () => {
    const shots = [{ id: "s1", duration: 4, transition: "fade", fade_out: true }];
    const timeline = compile({}, [], { shots });
    const fade = (t: number) => sampleTimeline(timeline, t).fade;
    expect(fade(0)).toBe(1);
    expect(fade(2)).toBe(0);
    expect(fade(3.95)).toBe(1);
  });
});

describe("indoors", () => {
  const indoor = (room: string) => ({ environment: "indoor", room });
  const CAMERAS = [
    { type: "auto" },
    { type: "wide" },
    { type: "establishing" },
    { type: "medium", subject: "a" },
    { type: "close_up", subject: "a" },
    { type: "extreme_close_up", subject: "a" },
    { type: "low_angle", subject: "a" },
    { type: "high_angle", subject: "a" },
    { type: "orbit", subject: "a" },
    { type: "tracking", subject: "a" },
    { type: "two_shot", a: "a", b: "b" },
    { type: "over_shoulder", subject: "a", other: "b" },
    { type: "pov", subject: "a" },
    ...["behind", "side", "front"].map((side) => ({ type: "follow", subject: "a", side })),
    { type: "static_at", position: [20, 9, 30], look_at: "a" },
  ];
  const MOVES = ["none", "slow_push_in", "pull_out", "orbit_slow", "pan_left", "tilt_up", "shake"];
  const expectInside = (timeline: Timeline) => {
    for (let t = 0; t < timeline.duration; t += 0.1) {
      const [x, y, z] = sampleTimeline(timeline, t).camera.position;
      expect(Math.abs(x)).toBeLessThan(ROOM.halfWidth - 0.1);
      expect(y).toBeGreaterThan(0.1);
      expect(y).toBeLessThan(ROOM.height - 0.1);
      expect(z).toBeGreaterThan(ROOM.back + 0.1);
      expect(z).toBeLessThan(ROOM.front - 0.1);
    }
  };

  it.each(CAMERAS)("$type never goes through a wall, floor or ceiling", (camera) => {
    const resolutions = [
      [1080, 1920],
      [1920, 1080],
      [1080, 1080],
    ];
    // People stand in the middle, and as close to the walls as they can.
    const places = [
      [person("a", -0.8), person("b", 0.8)],
      [person("a", -4.8, -2.6, { facing: 90 }), person("b", -3.4, -2.6, { facing: -90 })],
      [person("a", 4.8, 3, { facing: -90 }), person("b", 3.4, 3, { facing: 90 })],
    ];
    for (const resolution of resolutions) {
      for (const entities of places) {
        for (const move of MOVES) {
          expectInside(
            compile({ ...camera, move }, [], {
              world: indoor("office"),
              meta: { title: "Test", resolution },
              entities,
            }),
          );
        }
      }
    }
  });

  it("still shows faces when people stand beside a wall", () => {
    for (const x of [-4.8, 4.8]) {
      const entities = [person("a", x, 1, { facing: x > 0 ? -60 : 60 }), person("b", 0)];
      for (const type of ["medium", "close_up", "low_angle", "high_angle", "tracking"]) {
        const timeline = compile({ type, subject: "a" }, [], { world: indoor("cafe"), entities });
        for (const t of [0, 2, 3.9]) expectVisible(timeline, "a", t);
      }
    }
  });

  it("looks down through the ceiling for top_down, but stays between the walls", () => {
    const entities = [person("a", 4.8, 3), person("b", 3.4, 3)];
    const timeline = compile({ type: "top_down" }, [], { world: indoor("library"), entities });
    const [x, y, z] = sampleTimeline(timeline, 2).camera.position;
    expect(y).toBeGreaterThan(ROOM.height);
    expect(Math.abs(x)).toBeLessThan(ROOM.halfWidth);
    expect(z).toBeLessThan(ROOM.front);
    for (const id of ["a", "b"]) expectVisible(timeline, id, 2);
  });

  it("keeps its view clear of the walls of a room that people are inside", () => {
    // This room is an object, so it has its own walls. Turned this far, its side wall is between
    // the people inside and the usual camera.
    for (const facing of [62, -62]) {
      const entities = [
        { id: "room", archetype: "room_office", place: at(0, -2), facing },
        { id: "a", archetype: "character", place: { type: "inside", target: "room" } },
      ];
      const timeline = compile({ type: "medium", subject: "a" }, [], { entities });
      expectVisible(timeline, "a", 2);
      const [x, , z] = sampleTimeline(timeline, 2).camera.position;
      const actor = timeline.actors[0]!.start;
      // Only the front is open, so the camera has to look in from there.
      const angle = (facing * Math.PI) / 180;
      const ahead = (x - actor.x) * Math.sin(angle) + (z - actor.z) * Math.cos(angle);
      expect(ahead).toBeGreaterThan(0.5);
    }
  });
});

describe("following someone past other people", () => {
  /** How much of the picture's height someone's head fills, if it can be seen. */
  const sizeOnScreen = (timeline: Timeline, id: string, t: number) => {
    const { x, y, depth, size } = head(timeline, id, t);
    return depth > 0 && Math.abs(x) < 1.3 && Math.abs(y) < 1.3 ? size : 0;
  };

  it.each(["medium", "close_up"])("never lets someone else fill a %s", (type) => {
    for (const world of [{ environment: "outdoor" }, { environment: "indoor", room: "cafe" }]) {
      for (const side of [1, -1]) {
        // They get up, walk past the other person to a table, and pick something up.
        const entities = [
          { id: "table", archetype: "table", place: at(0, -1) },
          { id: "left", archetype: "stool", place: at(-0.7 * side), facing: 45 * side },
          { id: "right", archetype: "stool", place: at(0.7 * side), facing: -45 * side },
          { id: "a", archetype: "character", place: { type: "seated_on", target: "left" } },
          { id: "b", archetype: "character", place: { type: "seated_on", target: "right" } },
          { id: "food", archetype: "food_item", place: { type: "on_top_of", target: "table" } },
        ];
        const actions = [
          { actor: "a", do: "pick_up", target: "food" },
          { actor: "a", do: "eat" },
          { actor: "a", do: "say", text: "Fine, I will try it." },
        ];
        const timeline = compile({ type, subject: "a" }, actions, {
          world,
          entities,
          shots: [{ id: "s1", camera: { type, subject: "a" }, actions }],
        });
        for (let t = 0; t < timeline.duration; t += 0.25) {
          expectVisible(timeline, "a", t);
          const subject = head(timeline, "a", t).size;
          // Walking behind the table takes them farther away, so both heads can be small. One that's
          // less than 15% of the picture's height doesn't fill it, whatever the other's size.
          expect(sizeOnScreen(timeline, "b", t)).toBeLessThan(Math.max(subject * 1.35, 0.15));
        }
        // By the end they've stopped, so their face should be in view. The front of a head is
        // closer to the camera than its middle.
        const end = timeline.duration - 0.3;
        const { x, z, yaw } = sampleTimeline(timeline, end).actors.find(({ id }) => id === "a")!;
        const [cx, , cz] = sampleTimeline(timeline, end).camera.position;
        expect((cx - x) * Math.sin(yaw) + (cz - z) * Math.cos(yaw)).toBeGreaterThan(0.2);
      }
    }
  });
});

describe("a whole scene", () => {
  it.each([
    { environment: "outdoor", backdrop: "city" },
    { environment: "indoor", room: "cafe" },
  ])("frames people in wide, close-up and follow shots: %o", (world) => {
    const script = {
      version: 1,
      meta: { title: "Test", resolution: [1080, 1920] },
      world,
      entities: [person("a", -0.8), person("b", 0.8)],
      spots: [{ id: "far", relation: at(2.6, 1.6) }],
      shots: [
        { id: "everyone", duration: 3, camera: { type: "wide" } },
        { id: "face", duration: 3, camera: { type: "close_up", subject: "b" } },
        {
          id: "walk",
          camera: { type: "follow", subject: "b", side: "side" },
          actions: [{ actor: "b", do: "walk_to", target: "far" }],
        },
      ],
    };
    const { timeline, issues } = compileScript(script);
    expect(issues.map((issue) => formatIssue(script, issue))).toEqual([]);
    for (const id of ["a", "b"]) expectVisible(timeline!, id, 1.5);
    const times = [0.1, 1.5, 2.9, 3.1, 4.5, 5.9];
    for (let t = 6.1; t < timeline!.duration; t += 0.2) times.push(t);
    for (const t of times) expectVisible(timeline!, "b", t);
    expect(head(timeline!, "b", 4.5).size).toBeGreaterThan(head(timeline!, "b", 1.5).size * 2);
  });
});

describe("places", () => {
  const problems = (world: object) => {
    const script = {
      version: 1,
      meta: { title: "Test" },
      world,
      entities: [person("a", 0)],
      shots: [{ id: "s1" }],
    };
    return compileScript(script)
      .issues.map((issue) => formatIssue(script, issue))
      .join();
  };

  it("has every room, backdrop and sky", () => {
    for (const room of ROOM_NAMES) expect(problems({ environment: "indoor", room })).toBe("");
    for (const backdrop of ["none", "hills", "mountains", "forest", "city", "sea"]) {
      expect(problems({ environment: "outdoor", backdrop, sky: "sunrise" })).toBe("");
    }
  });

  it("explains settings that don't belong together", () => {
    expect(problems({ environment: "indoor" })).toMatch(/Choose a room: cafe/);
    expect(problems({ environment: "indoor", room: "cafe", ground: "sand" })).toMatch(/own ground/);
    expect(problems({ environment: "outdoor", room: "cafe" })).toMatch(/Only indoor scenes/);
    expect(problems({ environment: "stage", backdrop: "sea" })).toMatch(/stage has no backdrop/);
  });
});

describe("action", () => {
  const crate = (id: string, x: number) => ({ id, archetype: "crate", place: at(x) });

  it.each([{ type: "auto" }, { type: "wide" }])(
    "shows things flying and exploding: %o",
    (camera) => {
      const actions = [{ do: "effect", t: 1, type: "explosion_cartoon", target: "box" }];
      const timeline = compile(camera, actions, {
        entities: [person("a", -1.5), crate("box", 0.4), crate("other", 1.3)],
        meta: { title: "Test", resolution: [1920, 1080] },
      });
      const [x, y, z] = timeline.effects[0]!.at;
      expect(Math.abs(project(timeline, 1.2, [x, y, z]).x)).toBeLessThan(0.95);
      let checked = 0;
      for (let t = 1; t < 2; t += 0.1) {
        const box = sampleTimeline(timeline, t).props.find(({ id }) => id === "other")!;
        if (box.held) throw new Error("nobody should be holding it");
        const start = timeline.actors[0]!.start;
        // Things that fly far away aren't followed, because that would make people tiny.
        if (Math.hypot(box.x - start.x, box.z - start.z) > 4.2) continue;
        checked++;
        const spot = project(timeline, t, [box.x, Math.min(2, box.y + 0.4), box.z]);
        expect(Math.abs(spot.x)).toBeLessThan(1);
        expect(Math.abs(spot.y)).toBeLessThan(1);
        expectVisible(timeline, "a", t);
      }
      expect(checked).toBeGreaterThan(3);
    },
  );

  it("keeps people large in tall videos, even when things fly off to the side", () => {
    const size = (actions: object[]) =>
      head(
        compile({ type: "wide" }, actions, {
          entities: [
            person("a", -1.2),
            person("b", 1.2),
            { id: "ball", archetype: "ball", place: { type: "held_by", target: "a" } },
          ],
        }),
        "a",
        2.5,
      ).size;
    const thrown = { actor: "a", do: "throw", item: "ball", at: "b", on_hit: "bounce" };
    expect(size([thrown])).toBeGreaterThan(size([]) * 0.8);
  });

  it("shows both people when one throws to the other, even while someone is talking", () => {
    const actions = [
      { actor: "a", do: "throw", item: "ball", at: "b" },
      { actor: "a", do: "say", text: "Catch it, quick, before it lands in the mud!" },
    ];
    const timeline = compile({ type: "auto" }, actions, {
      entities: [
        person("a", -1.6),
        person("b", 1.6),
        { id: "ball", archetype: "ball", place: { type: "held_by", target: "a" } },
      ],
      shots: [{ id: "s1", camera: { type: "auto" }, actions }],
    });
    const { start } = timeline.props[0]!.history.find((entry) => "motion" in entry)!;
    for (const t of [start, start + 0.4, start + 0.7]) {
      for (const id of ["a", "b"]) expectVisible(timeline, id, t);
    }
  });
});
