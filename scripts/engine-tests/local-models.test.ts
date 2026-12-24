// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The engine can use a model of a local server by the name the server
// gives it (features F-PROV-4 and F-PROV-6), with the real engine and the
// stand-in model answering to such names. Ollama and LM Studio both serve
// the OpenAI-compatible interface the stand-in speaks. The settings name
// the model and say nothing else about it. Nothing here reaches the
// network.

import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  appSettingsFor,
  STAND_IN_MODELS,
  startStandIn,
} from "../test-support/stand-in-model.ts";
import { startTestEngine } from "../test-support/test-engine.ts";
import { createChat, type Turn } from "../../src/chat.tsx";
import { connectToEngine } from "../../src/conversation.ts";

const cleanUps: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0).reverse()) {
    await cleanUp();
  }
});

test.each([
  // As Ollama names a model: a name and a tag.
  ["ollama-127-0-0-1-11434", "stand-in-llama:latest"],
  // As LM Studio names one: a maker and a model.
  ["lmstudio-192-168-1-20-1234", "maker/stand-in-remote@q4_k_m"],
])(
  "an agent on %s/%s gets its reply from that model",
  async (provider, model) => {
    const place = realpathSync(mkdtempSync(join(tmpdir(), "local-test-")));
    cleanUps.push(() =>
      rmSync(place, { recursive: true, force: true, maxRetries: 5 }),
    );
    const standIn = await startStandIn({ aliases: { [model]: "beta" } });
    cleanUps.push(() => standIn.stop());

    const agents = [{ name: "first", model: `${provider}/${model}` }];
    const engine = await startTestEngine(place, {
      ...appSettingsFor(agents),
      provider: {
        [provider]: {
          npm: "@ai-sdk/openai-compatible",
          name: "A local server",
          // A local server asks for no key. The engine wants one present.
          options: { baseURL: standIn.url, apiKey: "none" },
          // Only the name: the app knows nothing else about the model.
          models: { [model]: {} },
        },
      },
    });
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

    expect(shown.at(-1)).toMatchObject({
      done: true,
      error: null,
      reply: STAND_IN_MODELS.beta.pieces.join(""),
    });
    // The server was asked for the model by the server's own name for it.
    expect(standIn.requests.length).toBeGreaterThan(0);
    for (const request of standIn.requests) {
      expect(request.asked).toBe(model);
    }
  },
  180_000,
);
