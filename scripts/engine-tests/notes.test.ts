// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Project notes reach the model with the first request of every new
// session in the project (feature F-PROJ-3), with the real engine and the
// stand-in model. Nothing here reaches the network.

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
import { type ChatAgent, createChat, type Turn } from "../../src/chat.tsx";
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

const WEBSITE_NOTES =
  "Goal: a booking page for the bakery. Decided: no accounts. Stopped at: the date picker.";
const NOVEL_NOTES = "Goal: finish chapter nine. The narrator is unreliable.";

test("the first request of a new session carries the project's notes, and only that project's", async () => {
  const place = realpathSync(mkdtempSync(join(tmpdir(), "notes-test-")));
  cleanUps.push(() =>
    rmSync(place, { recursive: true, force: true, maxRetries: 5 }),
  );
  const folders = {
    website: join(place, "website"),
    novel: join(place, "novel"),
    bare: join(place, "bare"),
  };
  Object.values(folders).forEach((folder) => mkdirSync(folder));

  const standIn = await startStandIn();
  cleanUps.push(() => standIn.stop());
  const engine = await startTestEngine(
    place,
    engineSettingsFor(standIn.url, STAND_IN_AGENTS),
  );
  cleanUps.push(() => engine.stop());
  const conversations = connectToEngine({
    baseUrl: engine.baseUrl,
    headers: { authorization: engine.authorization },
  });

  /** Sends in a new chat and returns everything the model was sent for it. */
  const sendIn = async (
    folder: string,
    notes: string,
    agent: string,
    texts: string[],
  ) => {
    const from = standIn.requests.length;
    let shown: Turn[] = [];
    const chat = createChat(
      conversations,
      agents,
      (turns) => {
        shown = turns;
      },
      { folder, notes: () => Promise.resolve(notes) },
    );
    const perMessage: string[] = [];
    for (const text of texts) {
      const before = standIn.requests.length;
      await chat.send(text, agent);
      perMessage.push(
        standIn.requests
          .slice(before)
          .map((request) => request.body)
          .join("\n"),
      );
    }
    for (const turn of shown) {
      expect(turn).toMatchObject({ done: true, error: null });
    }
    return {
      perMessage,
      all: standIn.requests
        .slice(from)
        .map((request) => request.body)
        .join("\n"),
    };
  };

  // The spec's test: a new session in a project with notes.
  const website = await sendIn(folders.website, WEBSITE_NOTES, "first", [
    "Where did we stop?",
    "And what is next?",
  ]);
  expect(website.perMessage[0]).toContain("Where did we stop?");
  expect(website.perMessage[0]).toContain(WEBSITE_NOTES);
  // Later requests in the session still hold them, as part of what was
  // said, and they were put in once, not once for each message.
  expect(website.perMessage[1]).toContain(WEBSITE_NOTES);
  const lastRequest = standIn.requests.at(-1)?.body ?? "";
  expect(lastRequest.split(WEBSITE_NOTES)).toHaveLength(2);

  // Another project's session gets its own notes and none of the first's.
  const novel = await sendIn(folders.novel, NOVEL_NOTES, "second", [
    "Where did we stop?",
  ]);
  expect(novel.all).toContain(NOVEL_NOTES);
  expect(novel.all).not.toContain("bakery");
  expect(website.all).not.toContain("chapter nine");

  // A project with no notes sends none.
  const bare = await sendIn(folders.bare, "  \n", "first", [
    "Where did we stop?",
  ]);
  expect(bare.all).toContain("Where did we stop?");
  expect(bare.all).not.toContain("bakery");
  expect(bare.all).not.toContain("chapter nine");
  expect(bare.all).not.toContain("Project notes");
}, 180_000);
