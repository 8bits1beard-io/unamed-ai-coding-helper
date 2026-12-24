// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// What the engine can do with a provider's key that is in no file (feature
// F-PROV-1), with the real engine and a stand-in model that asks for the
// key. The engine's settings name an environment variable; the key is in
// the engine's own environment and nowhere on disk. Whether the app gives
// its users' keys to the engine this way is not settled by this file: see
// decision D60. Nothing here reaches the network.

import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  engineSettingsFor,
  KEY_VARIABLE,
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

// Not a real key of any provider.
const KEY = "sk-stand-in-0123456789-not-a-real-key";

/** Every file under a folder that contains a text, by path. */
function filesContaining(folder: string, text: string): string[] {
  const found: string[] = [];
  const wanted = Buffer.from(text, "utf8");
  for (const entry of readdirSync(folder, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) {
      continue;
    }
    const path = join(entry.parentPath, entry.name);
    if (readFileSync(path).includes(wanted)) {
      found.push(path);
    }
  }
  return found;
}

/** An engine whose provider asks for a key, and one message sent to it. */
async function askWithKey(key: string | undefined) {
  const place = realpathSync(mkdtempSync(join(tmpdir(), "keys-test-")));
  cleanUps.push(() =>
    rmSync(place, { recursive: true, force: true, maxRetries: 5 }),
  );
  const standIn = await startStandIn({ key: KEY });
  cleanUps.push(() => standIn.stop());
  const engine = await startTestEngine(
    place,
    engineSettingsFor(standIn.url, STAND_IN_AGENTS, { keyFrom: KEY_VARIABLE }),
    key === undefined ? {} : { [KEY_VARIABLE]: key },
  );
  cleanUps.push(() => engine.stop());

  let shown: Turn[] = [];
  const chat = createChat(
    connectToEngine({
      baseUrl: engine.baseUrl,
      headers: { authorization: engine.authorization },
    }),
    agents,
    (turns) => {
      shown = turns;
    },
    { folder: engine.work },
  );
  await chat.send("Say hello.", "first");
  return { place, standIn, turn: shown.at(-1) };
}

test("a key in the engine's own environment answers a prompt, and no file holds it", async () => {
  const { place, standIn, turn } = await askWithKey(KEY);

  expect(turn).toMatchObject({ done: true, error: null });
  expect(turn?.reply).not.toBe("");
  expect(standIn.requests.length).toBeGreaterThan(0);
  expect(standIn.refused).toBe(0);

  // The spec's test: no file under the data folder contains the key. The
  // engine's settings, its database and its logs are all under `place`.
  expect(readdirSync(place, { recursive: true }).length).toBeGreaterThan(5);
  expect(filesContaining(place, KEY)).toEqual([]);
  // The settings name the variable, not the key.
  expect(filesContaining(place, KEY_VARIABLE).length).toBeGreaterThan(0);
}, 180_000);

test("without the key the provider refuses, and the turn says so", async () => {
  const { standIn, turn } = await askWithKey(undefined);

  expect(turn?.done).toBe(true);
  expect(turn?.error).not.toBeNull();
  expect(standIn.requests).toHaveLength(0);
}, 180_000);

test("a wrong key is refused as well", async () => {
  const { place, standIn, turn } = await askWithKey("sk-a-wrong-key-000");

  expect(turn?.done).toBe(true);
  expect(turn?.error).not.toBeNull();
  expect(turn?.error).not.toContain("sk-a-wrong-key-000");
  expect(standIn.requests).toHaveLength(0);
  expect(standIn.refused).toBeGreaterThan(0);
  expect(filesContaining(place, "sk-a-wrong-key-000")).toEqual([]);
}, 180_000);
