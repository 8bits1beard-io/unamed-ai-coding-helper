// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Picking a conversation up after the engine was restarted (feature
// F-PROJ-2), with the real engine and the stand-in model. Nothing here
// reaches the network.

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  engineSettingsFor,
  STAND_IN_AGENTS,
  startStandIn,
} from "../test-support/stand-in-model.ts";
import { startTestEngine } from "../test-support/test-engine.ts";
import {
  type ChatAgent,
  createChat,
  type Earlier,
  type Saver,
  type Turn,
} from "../../src/chat.tsx";
import { connectToEngine } from "../../src/conversation.ts";

const cleanUps: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0).reverse()) {
    await cleanUp();
  }
});

const agents: ChatAgent[] = [
  { name: "first", model: "standin/alpha" },
  { name: "second", model: "standin/beta" },
];

/** Keeps what the chat saves, as the app's database would. */
function keeper() {
  const kept: Earlier = { turns: [], session: null };
  const saver: Saver = {
    begin: () => Promise.resolve(kept.turns.length),
    save: (id, turn) => {
      kept.turns[id] = turn;
      return Promise.resolve();
    },
    session: (id, agent) => {
      kept.session = { id, agent };
      return Promise.resolve();
    },
  };
  return { kept, saver };
}

async function place() {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "restart-test-")));
  cleanUps.push(() =>
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 }),
  );
  const project = join(folder, "project");
  mkdirSync(project);
  const standIn = await startStandIn();
  cleanUps.push(() => standIn.stop());
  const start = async () => {
    const engine = await startTestEngine(
      folder,
      engineSettingsFor(standIn.url, STAND_IN_AGENTS),
    );
    let stopped = false;
    const stop = async () => {
      if (!stopped) {
        stopped = true;
        await engine.stop();
      }
    };
    cleanUps.push(stop);
    const conversations = connectToEngine({
      baseUrl: engine.baseUrl,
      headers: { authorization: engine.authorization },
    });
    return { conversations, stop };
  };
  return { project, standIn, start };
}

test("after a restart the next message goes on in the same session, and the model is sent the earlier conversation", async () => {
  const { project, standIn, start } = await place();
  const { kept, saver } = keeper();

  const before = await start();
  await createChat(before.conversations, agents, () => {}, {
    folder: project,
    saver,
  }).send("The first question, asked before the restart.", "first");
  const session = kept.session?.id;
  expect(session).toBeTruthy();
  expect(kept.turns[0]).toMatchObject({ done: true, error: null });
  await before.stop();

  const after = await start();
  const asked = standIn.requests.length;
  let shown: Turn[] = [];
  await createChat(
    after.conversations,
    agents,
    (turns) => {
      shown = turns;
    },
    { folder: project, saver, earlier: structuredClone(kept) },
  ).send("The second question, asked after it.", "first");

  expect(shown).toHaveLength(2);
  expect(shown[1]).toMatchObject({ done: true, error: null });
  expect(shown[1]?.notes).toEqual([]);
  // The same session, not a new one.
  expect(kept.session?.id).toBe(session);
  // What the model was sent after the restart holds both questions.
  const sent = standIn.requests
    .slice(asked)
    .map((request) => request.body)
    .join("\n");
  expect(sent).toContain("The second question, asked after it.");
  expect(sent).toContain("The first question, asked before the restart.");
}, 180_000);

test("when the engine no longer has the session, the next message starts a new one and says so", async () => {
  const { project, start } = await place();
  const { kept, saver } = keeper();
  const { conversations } = await start();

  const earlier: Earlier = {
    turns: [
      {
        agent: "first",
        model: "standin/alpha",
        question: "A question the engine has no record of.",
        reply: "Its reply.",
        notes: [],
        tokens: null,
        error: null,
        done: true,
      },
    ],
    session: { id: "ses_0000000000000000000000gone", agent: "first" },
  };
  let shown: Turn[] = [];
  await createChat(
    conversations,
    agents,
    (turns) => {
      shown = turns;
    },
    { folder: project, saver, earlier },
  ).send("And now?", "first");

  expect(shown).toHaveLength(2);
  expect(shown[1]).toMatchObject({ done: true, error: null });
  expect(shown[1]?.reply).not.toBe("");
  expect(shown[1]?.notes.join(" ")).toContain("new session");
  expect(kept.session?.id).toBeTruthy();
  expect(kept.session?.id).not.toBe("ses_0000000000000000000000gone");
}, 120_000);
