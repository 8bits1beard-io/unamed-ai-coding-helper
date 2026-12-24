// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Reading a session's record from the real engine (build plan stage 0.2,
// fifth point), with the stand-in model, whose token counts and prices are
// known. Nothing here reaches the network.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  engineSettingsFor,
  STAND_IN_AGENTS,
  STAND_IN_MODELS,
  startStandIn,
  type StandInModel,
  type StandInOptions,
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

async function engineWithTwoAgents(options: StandInOptions = {}) {
  const folder = mkdtempSync(join(tmpdir(), "record-test-"));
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
  return { access, connection: connectToEngine(access) };
}

/** What one reply of a stand-in model costs at its own prices, in dollars. */
function priceOf(model: StandInModel): number {
  const { tokens, price } = STAND_IN_MODELS[model];
  return (tokens.input * price.input + tokens.output * price.output) / 1e6;
}

const usageOf = (model: StandInModel) => ({
  cost: expect.closeTo(priceOf(model), 12) as number,
  tokens: {
    input: STAND_IN_MODELS[model].tokens.input,
    output: STAND_IN_MODELS[model].tokens.output,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
  },
});

/** The engine adds to a session's total a moment after the reply ends. */
async function settled<T>(read: () => Promise<T>, done: (value: T) => boolean) {
  const limit = Date.now() + 20_000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > limit) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

test("a session with two agents is read back with each step's own tokens and the cost its prices give", async () => {
  const { access, connection } = await engineWithTwoAgents();
  const sessionID = await connection.startAgentSession("first");
  await connection.ask(sessionID, "Say hello.", () => {});
  await connection.switchAgent(sessionID, "second");
  await connection.ask(sessionID, "And you.", () => {});

  // Two entries a page, so that the record takes several pages to read.
  const record = await settled(
    () => readRecord(access, sessionID, { pageSize: 2 }),
    (read) => read.overhead.cost > 0,
  );

  expect(record.sessionID).toBe(sessionID);
  expect(record.steps).toHaveLength(2);
  expect(record.steps[0]).toMatchObject({
    agent: "first",
    model: { providerID: "standin", id: "alpha" },
    state: "done",
    usage: usageOf("alpha"),
  });
  expect(record.steps[1]).toMatchObject({
    agent: "second",
    model: { providerID: "standin", id: "beta" },
    state: "done",
    usage: usageOf("beta"),
  });
  for (const { time } of record.steps) {
    expect(time.created).toBeGreaterThan(0);
    expect(time.firstToken).toBeGreaterThanOrEqual(time.created);
    expect(time.streamed).toBeGreaterThanOrEqual(time.firstToken ?? 0);
    expect(time.completed).toBeGreaterThanOrEqual(time.streamed ?? 0);
  }

  // The engine also asked the first model for a title. That is in the
  // session's total and in no step, so it is the engine's overhead.
  expect(record.total.cost).toBeCloseTo(
    priceOf("alpha") + priceOf("beta") + priceOf("alpha"),
    12,
  );
  expect(record.overhead).toEqual(usageOf("alpha"));
}, 120_000);

test("a step that broke off is in the record as failed, with no usage", async () => {
  const { access, connection } = await engineWithTwoAgents({ cutAfter: 2 });
  const sessionID = await connection.startAgentSession("first");
  await connection
    .ask(sessionID, "Say hello.", () => {}, { retries: 0 })
    .catch(() => {});

  const record = await readRecord(access, sessionID);

  expect(record.steps.length).toBeGreaterThan(0);
  for (const step of record.steps) {
    expect(step).toMatchObject({
      agent: "first",
      state: "failed",
      usage: null,
    });
  }
  expect(record.total.cost).toBe(0);
}, 120_000);
