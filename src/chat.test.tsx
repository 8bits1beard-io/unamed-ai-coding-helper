// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The plain chat screen (build plan stage 0.2, seventh point), with a
// pretend engine connection. The real engine is used in the engine tests
// and in the UI test.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import {
  type ChatAgent,
  ChatScreen,
  createChat,
  type Turn,
  Turns,
} from "./chat";
import {
  type AskOptions,
  type Conversations,
  ReplyFailed,
  type ReplyEvent,
} from "./conversation";

const agents: ChatAgent[] = [
  { name: "first", model: "maker/model-one" },
  { name: "second", model: "maker/model-two" },
];

/** A pretend connection that records what it was asked to do. */
function pretend(
  answer: (
    text: string,
    show: (event: ReplyEvent) => void,
  ) => Promise<string> = () => Promise.resolve(""),
) {
  const calls: string[] = [];
  const options: (AskOptions | undefined)[] = [];
  let sessions = 0;
  const conversations: Conversations = {
    startSession: () => Promise.reject(new Error("not used by the screen")),
    startAgentSession: (agent) => {
      sessions += 1;
      calls.push(`start ${agent}`);
      return Promise.resolve(`ses_${sessions}`);
    },
    hasSession: () => Promise.resolve(true),
    addNotes: (sessionID, notes) => {
      NOTES_LOG.push(`engine: notes ${sessionID} ${notes}`);
      return Promise.resolve();
    },
    switchAgent: (sessionID, agent) => {
      calls.push(`switch ${sessionID} ${agent}`);
      return Promise.resolve();
    },
    ask: (sessionID, text, show, asked) => {
      calls.push(`ask ${sessionID} ${text}`);
      options.push(asked);
      return answer(text, show);
    },
  };
  return { conversations, calls, options };
}

/** Notes are tested in saving.test.tsx; here they are only taken. */
const NOTES_LOG: string[] = [];

/** Everything the screen was told to show, in order. */
function shown() {
  const all: Turn[][] = [];
  return { all, show: (turns: Turn[]) => all.push(turns) };
}

test("a message is sent to the agent that was chosen", async () => {
  const { conversations, calls } = pretend();
  const chat = createChat(conversations, agents, () => {});

  await chat.send("Hello there.", "second");

  expect(calls).toEqual(["start second", "ask ses_1 Hello there."]);
});

test("later messages stay in the same session, which is handed over when another agent is chosen", async () => {
  const { conversations, calls } = pretend();
  const chat = createChat(conversations, agents, () => {});

  await chat.send("One.", "first");
  await chat.send("Two.", "first");
  await chat.send("Three.", "second");

  expect(calls).toEqual([
    "start first",
    "ask ses_1 One.",
    "ask ses_1 Two.",
    "switch ses_1 second",
    "ask ses_1 Three.",
  ]);
});

test("the reply appears as it arrives, and the token count when it finishes", async () => {
  const { conversations } = pretend(async (_text, show) => {
    show({ type: "piece", text: "Good " });
    await Promise.resolve();
    show({ type: "piece", text: "day." });
    show({
      type: "tokens",
      tokens: {
        input: 200,
        output: 40,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
      },
    });
    return "Good day.";
  });
  const { all, show } = shown();
  const chat = createChat(conversations, agents, show);

  await chat.send("Hello.", "second");

  const replies = all.map((turns) => turns.at(-1)?.reply);
  expect(replies).toContain("Good ");
  expect(replies.indexOf("Good ")).toBeLessThan(replies.indexOf("Good day."));
  // While it is arriving it is not yet marked as finished.
  const arriving = all.find((turns) => turns.at(-1)?.reply === "Good ");
  expect(arriving?.at(-1)?.done).toBe(false);
  expect(arriving?.at(-1)?.tokens).toBeNull();

  const last = all.at(-1)?.at(-1);
  expect(last).toMatchObject({
    agent: "second",
    model: "maker/model-two",
    question: "Hello.",
    reply: "Good day.",
    done: true,
    error: null,
    tokens: { input: 200, output: 40 },
  });

  const html = renderToString(<Turns turns={all.at(-1) ?? []} />);
  expect(html).toContain("Good day.");
  expect(html).toContain("200");
  expect(html).toContain("40");
  expect(html).toContain("maker/model-two");
  expect(html).not.toContain('role="alert"');
});

test("the token counts of every step of one reply are added up", async () => {
  const step = {
    input: 100,
    output: 20,
    reasoning: 1,
    cacheRead: 2,
    cacheWrite: 3,
  };
  const { conversations } = pretend((_text, show) => {
    show({ type: "tokens", tokens: step });
    show({ type: "tokens", tokens: step });
    return Promise.resolve("Done.");
  });
  const { all, show } = shown();

  await createChat(conversations, agents, show).send("Hello.", "first");

  expect(all.at(-1)?.at(-1)?.tokens).toEqual({
    input: 200,
    output: 40,
    reasoning: 2,
    cacheRead: 4,
    cacheWrite: 6,
  });
});

test("an error is shown as an error, and what had arrived is not shown as a reply", async () => {
  const { conversations } = pretend((_text, show) => {
    show({ type: "piece", text: "Half a" });
    return Promise.reject(new ReplyFailed("The model broke off.", "Half a"));
  });
  const { all, show } = shown();

  await createChat(conversations, agents, show).send("Hello.", "first");

  const last = all.at(-1)?.at(-1);
  expect(last?.done).toBe(true);
  expect(last?.error).toContain("The model broke off.");
  expect(last?.tokens).toBeNull();

  const html = renderToString(<Turns turns={all.at(-1) ?? []} />);
  expect(html).toContain('role="alert"');
  expect(html).toContain("The model broke off.");
  expect(html).toContain("not a complete reply");
});

test("a new attempt by the engine is announced, and the failed attempt's pieces are dropped", async () => {
  const { conversations } = pretend((_text, show) => {
    show({ type: "piece", text: "Half a" });
    show({ type: "retry", attempt: 2, message: "connection lost" });
    show({ type: "piece", text: "Whole." });
    return Promise.resolve("Whole.");
  });
  const { all, show } = shown();

  await createChat(conversations, agents, show).send("Hello.", "first");

  const last = all.at(-1)?.at(-1);
  expect(last?.reply).toBe("Whole.");
  expect(last?.notes.join(" ")).toContain("connection lost");
});

test("an engine that cannot reach the model says that it is probably not signed in", async () => {
  const { conversations } = pretend(() =>
    Promise.reject(
      new ReplyFailed(
        "No model is available for session ses_1",
        "",
        "provider.no-route",
      ),
    ),
  );
  const { all, show } = shown();

  await createChat(conversations, agents, show).send("Hello.", "first");

  const error = all.at(-1)?.at(-1)?.error ?? "";
  expect(error).toContain("maker/model-one");
  expect(error).toContain("signed in");
});

test("a session that cannot be opened is shown as an error too", async () => {
  const { conversations } = pretend();
  conversations.startAgentSession = () =>
    Promise.reject(new Error("the engine is not running"));
  const { all, show } = shown();

  await createChat(conversations, agents, show).send("Hello.", "first");

  expect(all.at(-1)?.at(-1)?.error).toContain("the engine is not running");
});

test("the engine is given a limit on new attempts, so a failing model is reported soon", async () => {
  const { conversations, options } = pretend();

  await createChat(conversations, agents, () => {}).send("Hello.", "first");

  expect(options[0]?.retries).toBeGreaterThanOrEqual(1);
  expect(options[0]?.retries).toBeLessThanOrEqual(3);
});

test("an empty message and an agent the app does not have are not sent", async () => {
  const { conversations, calls } = pretend();
  const chat = createChat(conversations, agents, () => {});

  await chat.send("   ", "first");
  await chat.send("Hello.", "someone-else");

  expect(calls).toEqual([]);
});

test("the screen offers both agents with their models, a place to type and a way to send", () => {
  const { conversations } = pretend();
  const html = renderToString(
    <ChatScreen conversations={conversations} agents={agents} />,
  );

  expect(html).toContain("<textarea");
  expect(html).toContain("<button");
  expect(html).toContain('type="radio"');
  for (const agent of agents) {
    expect(html).toContain(agent.name);
    expect(html).toContain(agent.model);
  }
});

test("the conversation's session is opened in the project's folder", async () => {
  const { conversations } = pretend();
  const opened: (string | undefined)[] = [];
  conversations.startAgentSession = (_agent, folder) => {
    opened.push(folder);
    return Promise.resolve("ses_1");
  };
  const chat = createChat(conversations, agents, () => {}, {
    folder: "/home/me/website",
  });

  await chat.send("Hello.", "first");

  expect(opened).toEqual(["/home/me/website"]);
});

test("while sending is paused the message can still be typed, and it cannot be sent", () => {
  // A model is being changed: the engine is about to be started again.
  // What the user has typed stays where it is.
  const { conversations } = pretend();
  const paused = renderToString(
    <ChatScreen conversations={conversations} agents={agents} paused />,
  );
  const open = renderToString(
    <ChatScreen conversations={conversations} agents={agents} />,
  );

  expect(paused).toContain("<textarea");
  expect(paused).not.toMatch(/<textarea[^>]*disabled/);
  expect(paused).toMatch(/<button[^>]*disabled[^>]*>Send<\/button>/);
  expect(paused).toContain('data-part="sending-paused"');
  expect(open).not.toMatch(/<button[^>]*disabled[^>]*>Send<\/button>/);
  expect(open).not.toContain('data-part="sending-paused"');
});
