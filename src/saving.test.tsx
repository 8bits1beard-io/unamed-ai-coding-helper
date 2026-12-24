// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Saving a conversation as it happens (features F-PROJ-1 and F-PROJ-2),
// with a pretend engine connection and a pretend backend. The database
// itself is tested in src-tauri/src/turns.rs.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import {
  agentToStart,
  type ChatAgent,
  createChat,
  type Saver,
  type Turn,
  Turns,
  Usage,
  usageOf,
} from "./chat";
import {
  type Conversations,
  ReplyFailed,
  type ReplyEvent,
  type Tokens,
} from "./conversation";
import { inFlight, loadWhenSettled, saverFor } from "./saving";

const agents: ChatAgent[] = [
  { name: "first", model: "maker/model-one" },
  { name: "second", model: "maker/model-two" },
];

const tokens = (input: number, output: number): Tokens => ({
  input,
  output,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
});

/** Everything that happened, in the order it happened. */
function world(
  answer: (show: (event: ReplyEvent) => void) => Promise<string> = () =>
    Promise.resolve("Fine."),
) {
  const log: string[] = [];
  const saved: Turn[] = [];
  let refuseBegin: string | null = null;
  let refuseSave: string | null = null;
  let refuseSession: string | null = null;
  let refuseNotes: string | null = null;
  let engineHas = true;

  const conversations: Conversations = {
    startSession: () => Promise.reject(new Error("not used by the screen")),
    startAgentSession: (agent) => {
      log.push(`engine: start ${agent}`);
      return Promise.resolve("ses_new");
    },
    hasSession: (sessionID) => {
      log.push(`engine: has ${sessionID}`);
      return Promise.resolve(engineHas);
    },
    addNotes: (sessionID, notes) => {
      log.push(`engine: notes ${sessionID} ${notes}`);
      return refuseNotes === null
        ? Promise.resolve()
        : Promise.reject(new Error(refuseNotes));
    },
    switchAgent: (sessionID, agent) => {
      log.push(`engine: switch ${sessionID} ${agent}`);
      return Promise.resolve();
    },
    ask: (sessionID, text, show) => {
      log.push(`engine: ask ${sessionID} ${text}`);
      return answer(show);
    },
  };
  const saver: Saver = {
    begin: (turn) => {
      if (refuseBegin !== null) {
        return Promise.reject(new Error(refuseBegin));
      }
      log.push(`save: begin ${turn.agent} ${turn.question}`);
      return Promise.resolve(41);
    },
    save: (id, turn) => {
      if (refuseSave !== null) {
        return Promise.reject(new Error(refuseSave));
      }
      log.push(
        `save: ${id} ${turn.done ? "ended" : "arriving"} "${turn.reply}"`,
      );
      saved.push({ ...turn });
      return Promise.resolve();
    },
    session: (id, agent) => {
      if (refuseSession !== null) {
        return Promise.reject(new Error(refuseSession));
      }
      log.push(`save: session ${id} ${agent}`);
      return Promise.resolve();
    },
  };

  return {
    conversations,
    saver,
    log,
    saved,
    refuseBegin: (reason: string) => {
      refuseBegin = reason;
    },
    refuseSave: (reason: string) => {
      refuseSave = reason;
    },
    refuseSession: (reason: string | null) => {
      refuseSession = reason;
    },
    refuseNotes: (reason: string | null) => {
      refuseNotes = reason;
    },
    engineLostItsSessions: () => {
      engineHas = false;
    },
  };
}

test("a message is saved before the engine is asked, and the reply when it ends", async () => {
  const { conversations, saver, log, saved } = world((show) => {
    show({ type: "piece", text: "Fine." });
    show({ type: "tokens", tokens: tokens(200, 40) });
    return Promise.resolve("Fine.");
  });
  const chat = createChat(conversations, agents, () => {}, { saver });

  await chat.send("How are you?", "first");

  expect(log.indexOf("save: begin first How are you?")).toBe(0);
  expect(log.indexOf("save: begin first How are you?")).toBeLessThan(
    log.indexOf("engine: ask ses_new How are you?"),
  );
  expect(log.at(-1)).toBe('save: 41 ended "Fine."');
  expect(saved.at(-1)).toMatchObject({
    reply: "Fine.",
    done: true,
    error: null,
    tokens: { input: 200, output: 40 },
  });
});

test("the session is saved when it is opened and when it changes agent", async () => {
  const { conversations, saver, log } = world();
  const chat = createChat(conversations, agents, () => {}, { saver });

  await chat.send("One.", "first");
  await chat.send("Two.", "second");

  expect(log).toContain("save: session ses_new first");
  expect(log).toContain("save: session ses_new second");
  expect(log.indexOf("save: session ses_new first")).toBeLessThan(
    log.indexOf("engine: ask ses_new One."),
  );
});

test("a reply is saved while it arrives, but not at every piece", async () => {
  let time = 0;
  const { conversations, saver, saved } = world(async (show) => {
    for (const piece of ["a", "b", "c", "d", "e", "f"]) {
      time += 200;
      show({ type: "piece", text: piece });
      await Promise.resolve();
    }
    return "abcdef";
  });
  const chat = createChat(conversations, agents, () => {}, {
    saver,
    now: () => time,
  });

  await chat.send("Spell it.", "first");

  const arriving = saved.filter((turn) => !turn.done);
  // Six pieces in 1.2 seconds: saved more than once, and less than six times.
  expect(arriving.length).toBeGreaterThanOrEqual(1);
  expect(arriving.length).toBeLessThan(6);
  // The saves are in order, and the last one is the whole reply.
  const lengths = saved.map((turn) => turn.reply.length);
  expect(lengths).toEqual([...lengths].sort((one, other) => one - other));
  expect(saved.at(-1)).toMatchObject({ reply: "abcdef", done: true });
  expect(saved.filter((turn) => turn.done)).toHaveLength(1);
});

test("a reply that failed is saved as failed, with what had arrived", async () => {
  const { conversations, saver, saved } = world((show) => {
    show({ type: "piece", text: "Half" });
    return Promise.reject(new ReplyFailed("The connection was lost.", "Half"));
  });
  const chat = createChat(conversations, agents, () => {}, { saver });

  await chat.send("Hello.", "first");

  expect(saved.at(-1)).toMatchObject({
    reply: "Half",
    done: true,
    error: "The connection was lost.",
    tokens: null,
  });
});

test("a message that cannot be saved is not sent", async () => {
  const { conversations, saver, log, refuseBegin } = world();
  refuseBegin("The app cannot use its database file.");
  const views: Turn[][] = [];
  const chat = createChat(conversations, agents, (turns) => views.push(turns), {
    saver,
  });

  await chat.send("Hello.", "first");

  expect(log.filter((line) => line.startsWith("engine:"))).toEqual([]);
  const turn = views.at(-1)?.at(-1);
  expect(turn?.done).toBe(true);
  expect(turn?.error).toContain("could not be saved, so it was not sent");
  expect(turn?.error).toContain("database");
});

test("a reply that cannot be saved is still shown, and says it was not saved", async () => {
  const { conversations, saver, refuseSave } = world();
  refuseSave("The disk is full.");
  const views: Turn[][] = [];
  const chat = createChat(conversations, agents, (turns) => views.push(turns), {
    saver,
  });

  await chat.send("Hello.", "first");

  const turn = views.at(-1)?.at(-1);
  expect(turn).toMatchObject({ reply: "Fine.", done: true, error: null });
  expect(turn?.notes.join(" ")).toContain("could not be saved");
  expect(turn?.notes.join(" ")).toContain("The disk is full.");
});

test("a conversation that was saved is shown again and carried on in its session", async () => {
  const { conversations, saver, log } = world();
  const earlier: Turn[] = [
    {
      agent: "first",
      model: "maker/model-one",
      question: "Earlier question.",
      reply: "Earlier reply.",
      notes: [],
      tokens: tokens(100, 20),
      error: null,
      done: true,
    },
  ];
  const views: Turn[][] = [];
  const chat = createChat(conversations, agents, (turns) => views.push(turns), {
    saver,
    earlier: { turns: earlier, session: { id: "ses_kept", agent: "first" } },
  });

  await chat.send("And now?", "second");

  // No new session: the kept one is handed to the other agent.
  expect(log.filter((line) => line.startsWith("engine:"))).toEqual([
    "engine: has ses_kept",
    "engine: switch ses_kept second",
    "engine: ask ses_kept And now?",
  ]);
  expect(views.at(-1)?.map((turn) => turn.question)).toEqual([
    "Earlier question.",
    "And now?",
  ]);
});

test("the project's usage is the sum of its replies' tokens", () => {
  const turn = (used: Tokens | null): Turn => ({
    agent: "first",
    model: "maker/model-one",
    question: "Q",
    reply: "R",
    notes: [],
    tokens: used,
    error: null,
    done: true,
  });
  const turns = [turn(tokens(100, 20)), turn(null), turn(tokens(200, 40))];

  expect(usageOf(turns)).toMatchObject({ input: 300, output: 60 });
  const html = renderToString(<Usage turns={turns} />);
  expect(html).toContain("300");
  expect(html).toContain("60");
  expect(html).toContain("in this project");
  // The conversation itself is unchanged by showing its usage.
  expect(renderToString(<Turns turns={turns} />)).toContain("R");
});

test("the saver sends each thing to the backend by name, for its own project", async () => {
  const calls: string[] = [];
  const saver = saverFor((command, args) => {
    calls.push(`${command} ${JSON.stringify(args)}`);
    return Promise.resolve(command === "turn_begin" ? 7 : null);
  }, 3);

  const id = await saver.begin({
    agent: "first",
    model: "maker/model-one",
    question: "Hello.",
  });
  await saver.save(id, {
    agent: "first",
    model: "maker/model-one",
    question: "Hello.",
    reply: "Hi.",
    notes: ["a note"],
    tokens: tokens(1, 2),
    error: null,
    done: true,
  });
  await saver.session("ses_1", "first");

  expect(id).toBe(7);
  expect(calls).toEqual([
    'turn_begin {"project":3,"agent":"first","model":"maker/model-one","question":"Hello."}',
    'turn_save {"turn":7,"progress":{"reply":"Hi.","notes":["a note"],"tokens":{"input":1,"output":2,"reasoning":0,"cacheRead":0,"cacheWrite":0},"error":null,"done":true}}',
    'session_remember {"project":3,"session":"ses_1","agent":"first"}',
  ]);
});

test("a session that could not be saved is saved before the next message is asked", async () => {
  const { conversations, saver, log, refuseSession } = world();
  const views: Turn[][] = [];
  const chat = createChat(conversations, agents, (turns) => views.push(turns), {
    saver,
  });

  refuseSession("The disk is full.");
  await chat.send("One.", "first");
  // Not asked: a reply in a session the app cannot find again would be
  // cut off from the conversation the next time the project is opened.
  expect(log.filter((line) => line.startsWith("engine: ask"))).toEqual([]);
  expect(views.at(-1)?.at(-1)?.error).toContain("The disk is full.");

  refuseSession(null);
  await chat.send("Two.", "first");
  await chat.send("Three.", "second");

  // The session opened for the first message is used, not a second one.
  expect(log.filter((line) => line === "engine: start first")).toHaveLength(1);
  expect(log.indexOf("save: session ses_new first")).toBeGreaterThan(-1);
  expect(log.indexOf("save: session ses_new first")).toBeLessThan(
    log.indexOf("engine: ask ses_new Two."),
  );
  expect(log.indexOf("save: session ses_new second")).toBeLessThan(
    log.indexOf("engine: ask ses_new Three."),
  );
});

test("a handover that could not be saved is saved before the next message is asked", async () => {
  const { conversations, saver, log, refuseSession } = world();
  const chat = createChat(conversations, agents, () => {}, { saver });
  await chat.send("One.", "first");

  refuseSession("The disk is full.");
  await chat.send("Two.", "second");
  refuseSession(null);
  await chat.send("Three.", "second");

  expect(log.filter((line) => line.startsWith("engine: ask"))).toEqual([
    "engine: ask ses_new One.",
    "engine: ask ses_new Three.",
  ]);
  expect(log.indexOf("save: session ses_new second")).toBeGreaterThan(-1);
  expect(log.indexOf("save: session ses_new second")).toBeLessThan(
    log.indexOf("engine: ask ses_new Three."),
  );
  // The engine was told of the handover once.
  expect(
    log.filter((line) => line === "engine: switch ses_new second"),
  ).toHaveLength(1);
});

test("a conversation whose reply is still arriving is shown as it grows, and handed over only when it has ended", async () => {
  const saved = (reply: string, done: boolean) => ({
    turns: [
      {
        id: 1,
        agent: "first",
        model: "maker/model-one",
        question: "Hello.",
        reply,
        notes: [],
        tokens: done ? tokens(10, 2) : null,
        error: null,
        done,
      },
    ],
    session: { id: "ses_1", agent: "first" },
  });
  const answers = [
    saved("Go", false),
    saved("Good d", false),
    saved("Good day.", true),
  ];
  let loads = 0;
  let waits = 0;
  const seen: string[] = [];

  const earlier = await loadWhenSettled(
    () => Promise.resolve(answers[Math.min(loads++, answers.length - 1)]),
    3,
    {
      show: (turns) => seen.push(turns.at(-1)?.reply ?? ""),
      wait: () => {
        waits += 1;
        return Promise.resolve();
      },
      gone: () => false,
      live: () => true,
    },
  );

  expect(seen).toEqual(["Go", "Good d"]);
  expect(waits).toBe(2);
  expect(earlier?.turns.at(-1)).toMatchObject({
    reply: "Good day.",
    done: true,
    tokens: { input: 10, output: 2 },
  });
  expect(earlier?.session).toEqual({ id: "ses_1", agent: "first" });
});

test("waiting for a reply to end stops when the project is left", async () => {
  let loads = 0;
  let left = false;
  const earlier = await loadWhenSettled(
    () => {
      loads += 1;
      return Promise.resolve({
        turns: [
          {
            id: 1,
            agent: "first",
            model: "maker/model-one",
            question: "Hello.",
            reply: "",
            notes: [],
            tokens: null,
            error: null,
            done: false,
          },
        ],
        session: null,
      });
    },
    3,
    {
      show: () => {},
      wait: () => {
        left = true;
        return Promise.resolve();
      },
      gone: () => left,
      live: () => true,
    },
  );

  expect(earlier).toBeNull();
  expect(loads).toBe(1);
});

test("the end of a reply is saved again when saving it failed", async () => {
  const { conversations, saver, saved, refuseSave } = world();
  const views: Turn[][] = [];
  let failures = 0;
  const flaky: Saver = {
    ...saver,
    save: (id, turn) => {
      if (turn.done && failures < 2) {
        failures += 1;
        return Promise.reject(new Error("The database is busy."));
      }
      return saver.save(id, turn);
    },
  };
  const chat = createChat(conversations, agents, (turns) => views.push(turns), {
    saver: flaky,
  });

  await chat.send("Hello.", "first");

  expect(failures).toBe(2);
  expect(saved.at(-1)).toMatchObject({ reply: "Fine.", done: true });
  expect(views.at(-1)?.at(-1)?.notes).toEqual([]);

  // One that never can be saved is given up after a few tries.
  let tries = 0;
  refuseSave("The disk is full.");
  const counting: Saver = {
    ...saver,
    save: (id, turn) => {
      tries += 1;
      return saver.save(id, turn);
    },
  };
  await createChat(conversations, agents, (turns) => views.push(turns), {
    saver: counting,
  }).send("Hello.", "first");
  expect(tries).toBe(3);
  expect(views.at(-1)?.at(-1)?.notes.join(" ")).toContain("could not be saved");
});

test("the chat says when a reply is under way and when it is over, however it ends", async () => {
  const said: boolean[] = [];
  const good = world();
  await createChat(good.conversations, agents, () => {}, {
    saver: good.saver,
    underWay: (yes) => said.push(yes),
  }).send("Hello.", "first");
  expect(said).toEqual([true, false]);

  const failing = world(() => Promise.reject(new Error("The model failed.")));
  failing.refuseSave("The disk is full.");
  await createChat(failing.conversations, agents, () => {}, {
    saver: failing.saver,
    underWay: (yes) => said.push(yes),
  }).send("Hello.", "first");
  expect(said).toEqual([true, false, true, false]);

  // A message that could not be saved is under way while it is being
  // saved, and over when saving it has failed.
  const unsent = world();
  unsent.refuseBegin("The disk is full.");
  await createChat(unsent.conversations, agents, () => {}, {
    saver: unsent.saver,
    underWay: (yes) => said.push(yes),
  }).send("Hello.", "first");
  expect(said).toEqual([true, false, true, false, true, false]);
});

test("a message is under way from before it is saved, so a reader never finds it unattended", async () => {
  const { conversations, saver } = world();
  let underWay = false;
  const seenWhileSaving: boolean[] = [];
  const watching: Saver = {
    ...saver,
    begin: (turn) => {
      seenWhileSaving.push(underWay);
      return saver.begin(turn);
    },
  };

  await createChat(conversations, agents, () => {}, {
    saver: watching,
    underWay: (yes) => {
      underWay = yes;
    },
  }).send("Hello.", "first");

  expect(seenWhileSaving).toEqual([true]);
  expect(underWay).toBe(false);
});

test("replies under way are counted by project", () => {
  const flights = inFlight();
  expect(flights.has(1)).toBe(false);
  flights.mark(1)(true);
  flights.mark(1)(true);
  flights.mark(2)(true);
  flights.mark(1)(false);
  expect(flights.has(1)).toBe(true);
  flights.mark(1)(false);
  expect(flights.has(1)).toBe(false);
  expect(flights.has(2)).toBe(true);
});

test("a reply saved as arriving that no screen is working on is not waited for", async () => {
  let loads = 0;
  let waits = 0;
  const earlier = await loadWhenSettled(
    () => {
      loads += 1;
      return Promise.resolve({
        turns: [
          {
            id: 1,
            agent: "first",
            model: "maker/model-one",
            question: "Hello.",
            reply: "Half",
            notes: ["a note"],
            tokens: null,
            error: null,
            done: false,
          },
        ],
        session: { id: "ses_1", agent: "first" },
      });
    },
    3,
    {
      show: () => {},
      wait: () => {
        waits += 1;
        return Promise.resolve();
      },
      gone: () => false,
      live: () => false,
    },
  );

  expect([loads, waits]).toEqual([1, 0]);
  const turn = earlier?.turns[0];
  // It is shown as ended, and marked as not a complete reply.
  expect(turn).toMatchObject({ reply: "Half", done: true, notes: ["a note"] });
  expect(turn?.error).toContain("was not saved to its end");
  expect(earlier?.session).toEqual({ id: "ses_1", agent: "first" });
});

test("a reply that ends while the conversation is being read is read again, not marked as incomplete", async () => {
  const saved = (reply: string, done: boolean) => ({
    turns: [
      {
        id: 1,
        agent: "first",
        model: "maker/model-one",
        question: "Hello.",
        reply,
        notes: [],
        tokens: done ? tokens(10, 2) : null,
        error: null,
        done,
      },
    ],
    session: null,
  });
  let underWay = true;
  let loads = 0;

  const earlier = await loadWhenSettled(
    () => {
      loads += 1;
      if (loads === 1) {
        // The answer was made while the reply was arriving, and the reply
        // ends before the answer is delivered.
        const stale = saved("Good d", false);
        underWay = false;
        return Promise.resolve(stale);
      }
      return Promise.resolve(saved("Good day.", true));
    },
    3,
    {
      show: () => {},
      wait: () => Promise.resolve(),
      gone: () => false,
      live: () => underWay,
    },
  );

  expect(loads).toBe(2);
  expect(earlier?.turns[0]).toMatchObject({
    reply: "Good day.",
    done: true,
    error: null,
    tokens: { input: 10, output: 2 },
  });
});

const kept = (agent: string) => ({
  turns: [],
  session: { id: "ses_kept", agent },
});

test("a saved session is looked for once, before its first use", async () => {
  const { conversations, saver, log } = world();
  const chat = createChat(conversations, agents, () => {}, {
    saver,
    earlier: kept("first"),
  });

  await chat.send("One.", "first");
  await chat.send("Two.", "first");

  expect(log.filter((line) => line.startsWith("engine:"))).toEqual([
    "engine: has ses_kept",
    "engine: ask ses_kept One.",
    "engine: ask ses_kept Two.",
  ]);
});

test("when the engine no longer has the saved session, a new one is opened, saved, and the turn says so", async () => {
  const { conversations, saver, log, engineLostItsSessions } = world();
  engineLostItsSessions();
  const views: Turn[][] = [];
  const chat = createChat(conversations, agents, (turns) => views.push(turns), {
    saver,
    earlier: kept("first"),
  });

  await chat.send("One.", "second");
  await chat.send("Two.", "second");

  expect(log.filter((line) => line.startsWith("engine:"))).toEqual([
    "engine: has ses_kept",
    "engine: start second",
    "engine: ask ses_new One.",
    "engine: ask ses_new Two.",
  ]);
  expect(log).toContain("save: session ses_new second");
  const [one, two] = views.at(-1) ?? [];
  expect(one).toMatchObject({ reply: "Fine.", done: true, error: null });
  expect(one?.notes.join(" ")).toContain("new session");
  expect(one?.notes.join(" ")).toContain("does not know");
  // Said once, on the turn where it happened.
  expect(two?.notes).toEqual([]);
});

test("the agent offered first is the one that answered last, when it still exists", () => {
  expect(agentToStart(agents, kept("second"))).toBe("second");
  expect(agentToStart(agents, kept("removed-since"))).toBe("first");
  expect(agentToStart(agents, { turns: [], session: null })).toBe("first");
  expect(agentToStart(agents, undefined)).toBe("first");
  expect(agentToStart([], undefined)).toBe("");
});

test("a new session is given the project's notes once, before its first message", async () => {
  const { conversations, saver, log } = world();
  let notes = "  Goal: ship it.\n";
  const chat = createChat(conversations, agents, () => {}, {
    saver,
    notes: () => Promise.resolve(notes),
  });

  await chat.send("One.", "first");
  notes = "Changed since.";
  await chat.send("Two.", "second");

  expect(log.filter((line) => line.startsWith("engine:"))).toEqual([
    "engine: start first",
    "engine: notes ses_new Goal: ship it.",
    "engine: ask ses_new One.",
    "engine: switch ses_new second",
    "engine: ask ses_new Two.",
  ]);
});

test("a project with no notes sends none, and a kept session is not given them again", async () => {
  const blank = world();
  await createChat(blank.conversations, agents, () => {}, {
    notes: () => Promise.resolve(" \n "),
  }).send("One.", "first");
  expect(blank.log.filter((line) => line.includes("notes"))).toEqual([]);

  const carried = world();
  await createChat(carried.conversations, agents, () => {}, {
    notes: () => Promise.resolve("Goal: ship it."),
    earlier: kept("first"),
  }).send("One.", "first");
  expect(carried.log.filter((line) => line.includes("notes"))).toEqual([]);
});

test("a session opened because the engine lost the old one is given the notes", async () => {
  const { conversations, log, engineLostItsSessions } = world();
  engineLostItsSessions();
  await createChat(conversations, agents, () => {}, {
    notes: () => Promise.resolve("Goal: ship it."),
    earlier: kept("first"),
  }).send("One.", "first");

  expect(log.filter((line) => line.startsWith("engine:"))).toEqual([
    "engine: has ses_kept",
    "engine: start first",
    "engine: notes ses_new Goal: ship it.",
    "engine: ask ses_new One.",
  ]);
});

test("when the notes cannot be given, the message is not asked, and the next one gives them first", async () => {
  const { conversations, log, refuseNotes } = world();
  const views: Turn[][] = [];
  const chat = createChat(conversations, agents, (turns) => views.push(turns), {
    notes: () => Promise.resolve("Goal: ship it."),
  });

  refuseNotes("The engine refused.");
  await chat.send("One.", "first");
  expect(log.filter((line) => line.startsWith("engine: ask"))).toEqual([]);
  expect(views.at(-1)?.at(-1)?.error).toContain("The engine refused.");

  refuseNotes(null);
  await chat.send("Two.", "first");
  expect(log.filter((line) => line.startsWith("engine:")).slice(-2)).toEqual([
    "engine: notes ses_new Goal: ship it.",
    "engine: ask ses_new Two.",
  ]);
  expect(log.filter((line) => line === "engine: start first")).toHaveLength(1);
});

test("the window knows whether any reply at all is arriving", () => {
  const flights = inFlight();
  expect(flights.any()).toBe(false);

  const one = flights.mark(1);
  const two = flights.mark(2);
  one(true);
  two(true);
  expect(flights.any()).toBe(true);
  one(false);
  expect(flights.any()).toBe(true);
  two(false);
  expect(flights.any()).toBe(false);
});
