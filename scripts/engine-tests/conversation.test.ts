// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Sending a prompt and receiving the reply as it streams (build plan stage
// 0.2, third point), with the real engine and the stand-in model. Nothing
// here reaches the network.

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  engineSettingsFor,
  STAND_IN_MODELS,
  STAND_IN_PROVIDER,
  startStandIn,
  type StandInOptions,
} from "../test-support/stand-in-model.ts";
import { startTestEngine } from "../test-support/test-engine.ts";
import {
  connectToEngine,
  ReplyFailed,
  type ReplyEvent,
} from "../../src/conversation.ts";

const cleanUps: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0).reverse()) {
    await cleanUp();
  }
});

/** The real engine, pointed at a stand-in model that behaves as asked. */
async function engineWithStandIn(
  options: StandInOptions = {},
  change: (settings: object) => object = (settings) => settings,
) {
  const folder = mkdtempSync(join(tmpdir(), "conversation-test-"));
  cleanUps.push(() =>
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 }),
  );
  const standIn = await startStandIn(options);
  cleanUps.push(() => standIn.stop());
  const engine = await startTestEngine(
    folder,
    change(engineSettingsFor(standIn.url)),
  );
  cleanUps.push(() => engine.stop());

  const connection = connectToEngine({
    baseUrl: engine.baseUrl,
    headers: { authorization: engine.authorization },
  });
  return { connection, standIn, work: engine.work };
}

const alpha = { providerID: STAND_IN_PROVIDER, id: "alpha" };
const wholeReply = STAND_IN_MODELS.alpha.pieces.join("");

test("a prompt goes in and the reply arrives in pieces that join to the whole reply", async () => {
  const { connection, standIn } = await engineWithStandIn();
  const events: ReplyEvent[] = [];

  const sessionID = await connection.startSession(alpha);
  const reply = await connection.ask(sessionID, "Say hello.", (event) =>
    events.push(event),
  );

  const pieces = events.flatMap((event) =>
    event.type === "piece" ? [event.text] : [],
  );
  expect(pieces.length).toBeGreaterThan(1);
  expect(pieces.join("")).toBe(wholeReply);
  expect(reply).toBe(wholeReply);

  // The prompt reached the model that was chosen.
  const asked = standIn.requests.filter((request) =>
    JSON.stringify(request.body).includes("Say hello."),
  );
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((request) => request.model === "alpha")).toBe(true);
}, 120_000);

test("when a reply finishes, the tokens it used are reported", async () => {
  const { connection } = await engineWithStandIn();
  const events: ReplyEvent[] = [];

  const sessionID = await connection.startSession(alpha);
  await connection.ask(sessionID, "Say hello.", (event) => events.push(event));

  const counts = events.flatMap((event) =>
    event.type === "tokens" ? [event.tokens] : [],
  );
  expect(counts).toEqual([
    {
      input: STAND_IN_MODELS.alpha.tokens.input,
      output: STAND_IN_MODELS.alpha.tokens.output,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
  ]);
  // They come after the last piece of the reply.
  expect(events.at(-1)?.type).toBe("tokens");
}, 120_000);

test("a second prompt in the same session gets its own whole reply", async () => {
  const { connection } = await engineWithStandIn();
  const sessionID = await connection.startSession(alpha);

  await connection.ask(sessionID, "Say hello.", () => {});
  const pieces: string[] = [];
  const second = await connection.ask(sessionID, "Again.", (event) => {
    if (event.type === "piece") {
      pieces.push(event.text);
    }
  });

  expect(second).toBe(wholeReply);
  expect(pieces.join("")).toBe(wholeReply);
}, 120_000);

test("a reply that stops half way is reported as an error, not as a reply", async () => {
  // The model breaks off after two pieces, every time it is asked. Left
  // alone the engine tries about a dozen times, which takes minutes, so the
  // app is told to wait for one new attempt and no more.
  const { connection, standIn } = await engineWithStandIn({ cutAfter: 2 });
  const events: ReplyEvent[] = [];

  const sessionID = await connection.startSession(alpha);
  const outcome = await connection
    .ask(sessionID, "Say hello.", (event) => events.push(event), {
      retries: 1,
    })
    .then(
      (reply) => ({ reply }),
      (error: unknown) => ({ error }),
    );

  expect(outcome).not.toHaveProperty("reply");
  const error = (outcome as { error: unknown }).error;
  expect(error).toBeInstanceOf(ReplyFailed);
  expect((error as ReplyFailed).message).not.toBe("");

  // What did arrive was shown as it came, and each new attempt was
  // announced. The end is the error, which carries what had arrived.
  const first = STAND_IN_MODELS.alpha.pieces[0];
  expect(events).toContainEqual({ type: "piece", text: first });
  expect(events.some((event) => event.type === "retry")).toBe(true);
  expect((error as ReplyFailed).partial).not.toBe(wholeReply);
  expect(events.filter((event) => event.type === "retry")).toHaveLength(1);

  // The engine was told to stop: it asks the model no more.
  const asked = standIn.requests.length;
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  expect(standIn.requests.length).toBe(asked);
}, 240_000);

/** What a model sends when it wants a file made by a shell command. */
const makeAFile = {
  name: "shell",
  input: { command: "echo made > marker.txt", description: "Make a file." },
};

test("a command the model wants run is not run: the engine asks first, and the reply fails saying so", async () => {
  // Spec rule "Safe by default". The engine is set up the way the app sets
  // it up, and this screen has no way to give a permission.
  const { connection, standIn, work } = await engineWithStandIn({
    callTool: makeAFile,
  });

  const sessionID = await connection.startSession(alpha);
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
  expect((error as ReplyFailed).message).toContain("echo made > marker.txt");

  // The session was stopped: the command never runs and the model is
  // asked nothing more.
  const asked = standIn.requests.length;
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  expect(existsSync(join(work, "marker.txt"))).toBe(false);
  expect(standIn.requests.length).toBe(asked);
}, 120_000);

test("left with its own rules, the engine runs the same command without asking", async () => {
  // This is why the app writes its own rules (decision D9). It also shows
  // that the test above fails for the right reason: the model's request is
  // one the engine would otherwise carry out.
  const { connection, work } = await engineWithStandIn(
    { callTool: makeAFile },
    (settings) => ({ ...settings, permissions: undefined }),
  );

  const sessionID = await connection.startSession(alpha);
  const reply = await connection.ask(sessionID, "Make the file.", () => {});

  expect(reply).toBe(wholeReply);
  expect(existsSync(join(work, "marker.txt"))).toBe(true);
}, 120_000);

test("a prompt for a session that does not exist is an error", async () => {
  const { connection } = await engineWithStandIn();

  await expect(
    connection.ask("ses_this_session_does_not_exist", "Say hello.", () => {}),
  ).rejects.toThrow();
}, 120_000);
