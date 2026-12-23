// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// A whole conversation with the real engine and the stand-in model, through
// the three backend commands the interface's engine client uses (decision
// D44). The backend here is a pretend one that does what the real one does.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { connectToEngine } from "../../src/conversation.ts";
import {
  type BackendCall,
  ENGINE_THROUGH_BACKEND,
  fetchThroughBackend,
} from "../../src/engine-fetch.ts";
import {
  engineSettingsFor,
  STAND_IN_MODELS,
  STAND_IN_PROVIDER,
  startStandIn,
} from "../test-support/stand-in-model.ts";
import { startTestEngine } from "../test-support/test-engine.ts";

const cleanUps: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0).reverse()) {
    await cleanUp();
  }
});

test("a whole conversation with the real engine works through the backend's three commands", async () => {
  // The pretend backend here does what the real one does: it alone knows
  // the engine's address and password, and hands replies over in pieces.
  const folder = mkdtempSync(join(tmpdir(), "engine-fetch-test-"));
  cleanUps.push(() =>
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 }),
  );
  const standIn = await startStandIn();
  cleanUps.push(() => standIn.stop());
  const engine = await startTestEngine(folder, engineSettingsFor(standIn.url));
  cleanUps.push(() => engine.stop());

  const open = new Map<number, ReadableStreamDefaultReader<Uint8Array>>();
  const seen: string[] = [];
  let last = 0;
  const call: BackendCall = async (command, args = {}) => {
    seen.push(JSON.stringify([command, args]));
    if (command === "engine_open") {
      const response = await fetch(`${engine.baseUrl}${String(args.path)}`, {
        method: String(args.method),
        headers: {
          authorization: engine.authorization,
          "content-type": "application/json",
        },
        body: args.body === null ? undefined : String(args.body),
      });
      last += 1;
      if (response.body === null) {
        throw "the engine's answer has no body";
      }
      open.set(last, response.body.getReader());
      return {
        id: last,
        status: response.status,
        contentType: response.headers.get("content-type"),
      };
    }
    const reader = open.get(Number(args.id));
    if (command === "engine_read") {
      if (reader === undefined) {
        throw "this reply from the engine is not open";
      }
      const next = await reader.read();
      if (next.done) {
        // Like the real backend, a reply read to its end is closed.
        open.delete(Number(args.id));
        return new ArrayBuffer(0);
      }
      return next.value.slice().buffer;
    }
    open.delete(Number(args.id));
    await reader?.cancel();
    return null;
  };

  const connection = connectToEngine({
    baseUrl: ENGINE_THROUGH_BACKEND,
    fetch: fetchThroughBackend(call),
  });
  const sessionID = await connection.startSession({
    providerID: STAND_IN_PROVIDER,
    id: "alpha",
  });
  const pieces: string[] = [];
  const reply = await connection.ask(sessionID, "Say hello.", (event) => {
    if (event.type === "piece") {
      pieces.push(event.text);
    }
  });

  expect(reply).toBe(STAND_IN_MODELS.alpha.pieces.join(""));
  expect(pieces.length).toBeGreaterThan(1);
  // Nothing the interface handed over named the engine's real address or
  // carried its password.
  const handedOver = seen.join("\n");
  expect(handedOver).not.toContain(engine.baseUrl);
  expect(handedOver).not.toContain("127.0.0.1");
  expect(handedOver.toLowerCase()).not.toContain("authorization");
  expect(handedOver).not.toContain(engine.authorization);
  // The stream of events was closed when the reply was complete.
  expect(open.size).toBe(0);
}, 120_000);
