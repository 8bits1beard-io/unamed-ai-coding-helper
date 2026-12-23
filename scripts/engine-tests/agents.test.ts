// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Two agents on two models in one session (build plan stage 0.2, fourth
// point), with the real engine, the settings the app writes and the
// stand-in model. Nothing here reaches the network.

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenCode } from "@opencode/client";
import { afterEach, expect, test } from "vitest";
import {
  appSettingsFor,
  engineSettingsFor,
  STAND_IN_AGENTS,
  STAND_IN_MODELS,
  startStandIn,
  type StandInOptions,
} from "../test-support/stand-in-model.ts";
import { startTestEngine } from "../test-support/test-engine.ts";
import { connectToEngine, ReplyFailed } from "../../src/conversation.ts";

const cleanUps: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0).reverse()) {
    await cleanUp();
  }
});

/** The real engine with the app's settings for the two agents. */
async function engineWithTwoAgents(options: StandInOptions = {}) {
  const folder = mkdtempSync(join(tmpdir(), "agents-test-"));
  cleanUps.push(() =>
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 }),
  );
  const standIn = await startStandIn(options);
  cleanUps.push(() => standIn.stop());
  const engine = await startTestEngine(
    folder,
    engineSettingsFor(standIn.url, STAND_IN_AGENTS),
  );
  cleanUps.push(() => engine.stop());

  const access = {
    baseUrl: engine.baseUrl,
    headers: { authorization: engine.authorization },
  };
  return {
    connection: connectToEngine(access),
    client: OpenCode.make(access),
    standIn,
    work: engine.work,
  };
}

test("one session uses both agents, and every step names its own agent and model", async () => {
  const { connection, client } = await engineWithTwoAgents();

  const sessionID = await connection.startAgentSession("first");
  const one = await connection.ask(sessionID, "Say hello.", () => {});
  await connection.switchAgent(sessionID, "second");
  const two = await connection.ask(sessionID, "And you.", () => {});

  expect(one).toBe(STAND_IN_MODELS.alpha.pieces.join(""));
  expect(two).toBe(STAND_IN_MODELS.beta.pieces.join(""));

  // The record, as the engine keeps it.
  const record = await client.message.list({ sessionID });
  const steps = record.data.flatMap((message) =>
    message.type === "assistant"
      ? [{ agent: message.agent, model: message.model }]
      : [],
  );
  expect(steps).toHaveLength(2);
  expect(steps).toContainEqual({
    agent: "first",
    model: { providerID: "standin", id: "alpha" },
  });
  expect(steps).toContainEqual({
    agent: "second",
    model: { providerID: "standin", id: "beta" },
  });
}, 120_000);

test("neither agent runs a command the model asks for without a permission", async () => {
  const { connection, standIn, work } = await engineWithTwoAgents({
    callTool: {
      name: "shell",
      input: { command: "echo made > marker.txt", description: "Make a file." },
    },
  });

  for (const agent of ["first", "second"]) {
    const sessionID = await connection.startAgentSession(agent);
    const outcome = await connection
      .ask(sessionID, "Make the file.", () => {})
      .then(
        (reply) => ({ reply }),
        (error: unknown) => ({ error }),
      );

    expect(outcome).not.toHaveProperty("reply");
    const error = (outcome as { error: unknown }).error;
    expect(error).toBeInstanceOf(ReplyFailed);
    expect((error as ReplyFailed).message).toContain("permission");
  }

  const asked = standIn.requests.length;
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  expect(existsSync(join(work, "marker.txt"))).toBe(false);
  expect(standIn.requests.length).toBe(asked);
}, 120_000);

test("an agent whose provider the engine is not signed in to fails with the engine's own name for that", async () => {
  // The settings the app writes, with no provider behind the model, as
  // before a sign-in. Nothing can be reached, so nothing is sent anywhere.
  const folder = mkdtempSync(join(tmpdir(), "agents-test-"));
  cleanUps.push(() =>
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 }),
  );
  const engine = await startTestEngine(
    folder,
    appSettingsFor([{ name: "first", model: "nobody/no-model" }]),
  );
  cleanUps.push(() => engine.stop());
  const connection = connectToEngine({
    baseUrl: engine.baseUrl,
    headers: { authorization: engine.authorization },
  });

  const sessionID = await connection.startAgentSession("first");
  const error: unknown = await connection
    .ask(sessionID, "Say hello.", () => {})
    .catch((problem: unknown) => problem);

  expect(error).toBeInstanceOf(ReplyFailed);
  expect((error as ReplyFailed).kind).toBe("provider.no-route");
}, 120_000);
