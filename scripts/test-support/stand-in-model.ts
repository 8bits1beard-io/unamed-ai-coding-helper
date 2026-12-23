// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// A stand-in model, for tests only. It is not part of the app.
//
// It plays the part of two models so that tests of the engine need no key,
// cost nothing, give the same answer every time and reach no network. It
// speaks the interface that engine 2.6.6 accepts for a provider the user
// adds: OpenAI-compatible chat completions, streamed as server-sent events
// (decision D43).

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

/** Found in this file only. A test fails if it turns up in what ships. */
export const STAND_IN_MARKER = "stand-in-model-for-tests-only";

/** The name the engine knows the stand-in by. */
export const STAND_IN_PROVIDER = "standin";

/**
 * The two models. Each has its own reply, sent in these pieces, its own
 * token counts, and its own price in dollars for a million tokens.
 */
export const STAND_IN_MODELS = {
  alpha: {
    pieces: ["Alpha", " says", " hello", " from", " the", " stand-in."],
    tokens: { input: 100, output: 20 },
    price: { input: 1, output: 2 },
  },
  beta: {
    pieces: ["Beta", " answers", " as", " the", " second", " model."],
    tokens: { input: 200, output: 40 },
    price: { input: 10, output: 20 },
  },
} as const;

export type StandInModel = keyof typeof STAND_IN_MODELS;

/** A running stand-in. */
export type StandIn = {
  /** The address to give the engine as the provider's base address. */
  url: string;
  /** Every chat request received so far, in order. */
  requests: { model: string; body: string }[];
  /** Stops it and frees its port. */
  stop(): Promise<void>;
};

function isModel(name: unknown): name is StandInModel {
  return typeof name === "string" && Object.hasOwn(STAND_IN_MODELS, name);
}

/** How a test wants the stand-in to behave. */
export type StandInOptions = {
  /**
   * Break the connection after this many pieces of every reply, with no
   * ending and no token counts, as a model that fails half way would.
   */
  cutAfter?: number;
};

/** A short wait between pieces, so that they arrive as separate pieces. */
const BETWEEN_PIECES_MS = 15;

const pause = () =>
  new Promise<void>((resolve) => setTimeout(resolve, BETWEEN_PIECES_MS));

/** Starts the stand-in on this machine's own address and a free port. */
export function startStandIn(options: StandInOptions = {}): Promise<StandIn> {
  const requests: StandIn["requests"] = [];

  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (body += chunk));
    request.on("end", () => {
      let model: unknown;
      try {
        model = (JSON.parse(body) as { model?: unknown }).model;
      } catch {
        model = undefined;
      }

      const isChat =
        request.method === "POST" && request.url === "/v1/chat/completions";
      if (!isChat || !isModel(model)) {
        response.writeHead(404, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            error: { message: `${STAND_IN_MARKER}: no such model or route` },
          }),
        );
        return;
      }
      requests.push({ model, body });

      const { pieces, tokens } = STAND_IN_MODELS[model];
      const base = {
        id: "chatcmpl-stand-in",
        object: "chat.completion.chunk",
        created: 1,
        model,
      };
      const send = (data: object) =>
        response.write(`data: ${JSON.stringify(data)}\n\n`);

      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      });
      void (async () => {
        send({
          ...base,
          choices: [{ index: 0, delta: { role: "assistant", content: "" } }],
        });
        for (const [index, piece] of pieces.entries()) {
          if (index === options.cutAfter) {
            response.destroy();
            return;
          }
          await pause();
          send({
            ...base,
            choices: [{ index: 0, delta: { content: piece } }],
          });
        }
        await pause();
        send({
          ...base,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        });
        send({
          ...base,
          choices: [],
          usage: {
            prompt_tokens: tokens.input,
            completion_tokens: tokens.output,
            total_tokens: tokens.input + tokens.output,
          },
        });
        response.write("data: [DONE]\n\n");
        response.end();
      })();
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        requests,
        stop: () =>
          new Promise((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}

/**
 * Engine settings that name the stand-in as a provider with its two models
 * and their prices. They grant no permission.
 */
export function engineSettingsFor(url: string) {
  const model = (name: StandInModel, label: string) => ({
    name: label,
    cost: { ...STAND_IN_MODELS[name].price },
    limit: { context: 100_000, output: 4_000 },
  });

  return {
    provider: {
      [STAND_IN_PROVIDER]: {
        npm: "@ai-sdk/openai-compatible",
        name: "Stand-in",
        // The stand-in checks no key. The engine wants one to be present.
        options: { baseURL: url, apiKey: "not-a-key" },
        models: {
          alpha: model("alpha", "Alpha"),
          beta: model("beta", "Beta"),
        },
      },
    },
  };
}

/**
 * The switches the app sets on the engine, each to "1". A test holds this
 * list equal to the one in src-tauri/src/engine.rs.
 */
export const ENGINE_SWITCHES = [
  "OPENCODE_DISABLE_AUTOUPDATE",
  "OPENCODE_DISABLE_MODELS_FETCH",
  "OPENCODE_DISABLE_FREE_MODELS",
  "OPENCODE_DISABLE_CLAUDE_CODE_PROMPT",
  "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
] as const;

/**
 * The environment for an engine that a test runs as a command: the app's
 * switches, the engine's four folders inside `home`, and `user` as the
 * home folder it believes the user has.
 */
export function engineEnvironment(home: string, user: string) {
  return {
    ...Object.fromEntries(ENGINE_SWITCHES.map((name) => [name, "1"])),
    XDG_DATA_HOME: join(home, "data"),
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_STATE_HOME: join(home, "state"),
    XDG_CACHE_HOME: join(home, "cache"),
    HOME: user,
    USERPROFILE: user,
    APPDATA: user,
    LOCALAPPDATA: user,
  };
}
