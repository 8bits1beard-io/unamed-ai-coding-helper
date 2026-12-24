// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// A session opened for a project runs in that project's folder (feature
// F-PROJ-1), with the real engine and the stand-in model. Nothing here
// reaches the network.

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenCode } from "@opencode/client";
import { afterEach, expect, test } from "vitest";
import {
  engineSettingsFor,
  STAND_IN_AGENTS,
  startStandIn,
} from "../test-support/stand-in-model.ts";
import { startTestEngine } from "../test-support/test-engine.ts";
import { connectToEngine } from "../../src/conversation.ts";
import { readRecord } from "../../src/record.ts";

const cleanUps: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0).reverse()) {
    await cleanUp();
  }
});

/** What the engine told the model about where it is working. */
function systemText(body: string): string {
  const request = JSON.parse(body) as {
    messages: { role: string; content: unknown }[];
  };
  return request.messages
    .filter((message) => message.role === "system")
    .map((message) => JSON.stringify(message.content))
    .join("\n");
}

test("each project's session runs in its own folder, and the model is told of that folder only", async () => {
  const place = realpathSync(mkdtempSync(join(tmpdir(), "projects-test-")));
  cleanUps.push(() =>
    rmSync(place, { recursive: true, force: true, maxRetries: 5 }),
  );
  const website = join(place, "website-project");
  const notes = join(place, "notes-project");
  mkdirSync(website);
  mkdirSync(notes);

  const standIn = await startStandIn();
  cleanUps.push(() => standIn.stop());
  const engine = await startTestEngine(
    place,
    engineSettingsFor(standIn.url, STAND_IN_AGENTS),
  );
  cleanUps.push(() => engine.stop());
  const access = {
    baseUrl: engine.baseUrl,
    headers: { authorization: engine.authorization },
  };
  const connection = connectToEngine(access);
  const client = OpenCode.make(access);

  const inWebsite = await connection.startAgentSession("first", website);
  const inNotes = await connection.startAgentSession("second", notes);
  await connection.ask(inWebsite, "Say hello.", () => {});
  await connection.ask(inNotes, "Say hello.", () => {});

  // The engine's own record of where each session runs.
  const where = async (sessionID: string) =>
    realpathSync((await client.session.get({ sessionID })).location.directory);
  expect(await where(inWebsite)).toBe(website);
  expect(await where(inNotes)).toBe(notes);

  // What each model was told. Requests with tools are the agents' own.
  const told = (model: string) =>
    standIn.requests
      .filter((request) => request.model === model)
      .map((request) => systemText(request.body))
      .join("\n");
  // JSON writes a backslash twice, so Windows folders are compared so too.
  const written = (folder: string) => JSON.stringify(folder).slice(1, -1);
  expect(told("alpha")).toContain(written(website));
  expect(told("alpha")).not.toContain("notes-project");
  expect(told("beta")).toContain(written(notes));
  expect(told("beta")).not.toContain("website-project");
}, 120_000);

test("a message sent in one project is not in the other project's record in the engine", async () => {
  const place = realpathSync(mkdtempSync(join(tmpdir(), "projects-test-")));
  cleanUps.push(() =>
    rmSync(place, { recursive: true, force: true, maxRetries: 5 }),
  );
  const website = join(place, "website-project");
  const notes = join(place, "notes-project");
  mkdirSync(website);
  mkdirSync(notes);

  const standIn = await startStandIn();
  cleanUps.push(() => standIn.stop());
  const engine = await startTestEngine(
    place,
    engineSettingsFor(standIn.url, STAND_IN_AGENTS),
  );
  cleanUps.push(() => engine.stop());
  const access = {
    baseUrl: engine.baseUrl,
    headers: { authorization: engine.authorization },
  };
  const connection = connectToEngine(access);
  const client = OpenCode.make(access);

  const inWebsite = await connection.startAgentSession("first", website);
  const inNotes = await connection.startAgentSession("second", notes);
  await connection.ask(
    inWebsite,
    "A question about the website only.",
    () => {},
  );
  await connection.ask(inNotes, "A question about the notes only.", () => {});

  // Everything the engine keeps for each session, as text.
  const kept = async (sessionID: string) =>
    JSON.stringify(await client.message.list({ sessionID, limit: 100 }));
  const ofWebsite = await kept(inWebsite);
  const ofNotes = await kept(inNotes);
  expect(ofWebsite).toContain("about the website only");
  expect(ofWebsite).not.toContain("about the notes only");
  expect(ofNotes).toContain("about the notes only");
  expect(ofNotes).not.toContain("about the website only");

  // Usage: each session's steps are its own agent's, and no step is in both.
  const website1 = await readRecord(access, inWebsite);
  const notes1 = await readRecord(access, inNotes);
  expect(website1.steps.length).toBeGreaterThan(0);
  expect(notes1.steps.length).toBeGreaterThan(0);
  expect(new Set(website1.steps.map((step) => step.agent))).toEqual(
    new Set(["first"]),
  );
  expect(new Set(notes1.steps.map((step) => step.agent))).toEqual(
    new Set(["second"]),
  );
  const shared = website1.steps.filter((step) =>
    notes1.steps.some((other) => other.id === step.id),
  );
  expect(shared).toEqual([]);

  // Asking more in one project leaves the other's total as it was.
  await connection.ask(inWebsite, "Another for the website.", () => {});
  const notes2 = await readRecord(access, inNotes);
  expect(notes2.total).toEqual(notes1.total);
  expect(notes2.steps.map((step) => step.id)).toEqual(
    notes1.steps.map((step) => step.id),
  );
}, 120_000);
