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
import {
  LIST_PATHS,
  listOf,
  type StandInServerKind,
} from "./stand-in-servers.ts";

/** Found in this file only. A test fails if it turns up in what ships. */
export const STAND_IN_MARKER = "stand-in-model-for-tests-only";

/** The name the engine knows the stand-in by. */
export const STAND_IN_PROVIDER = "standin";

/** The environment variable a test gives the stand-in provider's key in. */
export const KEY_VARIABLE = "AGENTS_APP_TEST_KEY_STANDIN";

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
  requests: { model: string; body: string; asked?: string }[];
  /** How many requests were refused for not carrying the key. */
  refused: number;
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
  /**
   * Ask the engine to use this tool before replying, as a model does when
   * it wants something done. It is asked for once in a conversation: when
   * the request already carries a tool's result, the usual reply is sent.
   */
  callTool?: { name: string; input: object };
  /** The port to listen on. Left out, a free one is found. */
  port?: number;
  /**
   * Ask for this key, as a real provider does: a chat request that does
   * not carry it is refused. Left out, no key is asked for.
   */
  key?: string;
  /**
   * Other names the two models answer to, as a local server's models
   * have names of their own: each name is answered as "alpha" or "beta"
   * would be.
   */
  aliases?: Record<string, StandInModel>;
  /**
   * Also list those other names the way Ollama or LM Studio lists its
   * models, so that the stand-in is a whole local server: one that says
   * which models it holds and answers as them.
   */
  listAs?: StandInServerKind;
};

/**
 * Whether a request is one the tool should be asked for in: it offers
 * tools, and no tool has answered in this conversation yet. The engine
 * also asks the model for a title, with no tools on offer.
 */
function wantsTheTool(body: string): boolean {
  const request = JSON.parse(body) as {
    tools?: unknown[];
    messages?: { role?: string }[];
  };
  return (
    (request.tools?.length ?? 0) > 0 &&
    !(request.messages ?? []).some((message) => message.role === "tool")
  );
}

/** A short wait between pieces, so that they arrive as separate pieces. */
const BETWEEN_PIECES_MS = 15;

const pause = () =>
  new Promise<void>((resolve) => setTimeout(resolve, BETWEEN_PIECES_MS));

/** Starts the stand-in on this machine's own address and a free port. */
export function startStandIn(options: StandInOptions = {}): Promise<StandIn> {
  const requests: StandIn["requests"] = [];
  let refused = 0;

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

      if (
        options.listAs !== undefined &&
        request.method === "GET" &&
        // The stand-in's address ends in /v1; the lists are beside it.
        request.url === LIST_PATHS[options.listAs]
      ) {
        // A provider that asks for a key asks for it here too.
        if (
          options.key !== undefined &&
          request.headers.authorization !== `Bearer ${options.key}`
        ) {
          refused += 1;
          response.writeHead(401, { "content-type": "application/json" });
          response.end(
            JSON.stringify({
              error: {
                message: `${STAND_IN_MARKER}: the key is missing or wrong`,
              },
            }),
          );
          return;
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify(
            listOf(options.listAs, Object.keys(options.aliases ?? {})),
          ),
        );
        return;
      }

      const isChat =
        request.method === "POST" && request.url === "/v1/chat/completions";
      const asked = model;
      if (typeof model === "string" && options.aliases?.[model] !== undefined) {
        model = options.aliases[model];
      }
      if (!isChat || !isModel(model)) {
        response.writeHead(404, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            error: { message: `${STAND_IN_MARKER}: no such model or route` },
          }),
        );
        return;
      }
      if (
        options.key !== undefined &&
        request.headers.authorization !== `Bearer ${options.key}`
      ) {
        refused += 1;
        response.writeHead(401, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            error: {
              message: `${STAND_IN_MARKER}: the key is missing or wrong`,
            },
          }),
        );
        return;
      }
      requests.push({ model, body, asked: String(asked) });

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
        if (options.callTool !== undefined && wantsTheTool(body)) {
          await pause();
          send({
            ...base,
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call-stand-in",
                      type: "function",
                      function: {
                        name: options.callTool.name,
                        arguments: JSON.stringify(options.callTool.input),
                      },
                    },
                  ],
                },
              },
            ],
          });
          send({
            ...base,
            choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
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
          return;
        }
        for (const [index, piece] of pieces.entries()) {
          if (index === options.cutAfter) {
            // The pieces already sent are given time to arrive. Breaking
            // off at once can take them back out of the connection
            // before the other side has read them (seen on Windows).
            await pause();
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
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        requests,
        get refused() {
          return refused;
        },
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
 * The permission rules the app writes for the engine: ask about
 * everything. A test holds this list equal to the one in
 * src-tauri/src/engine.rs.
 */
export const APP_PERMISSIONS = [
  { action: "*", resource: "*", effect: "ask" },
] as const;

/** An agent the app writes into the engine's settings. */
export type AppAgent = {
  name: string;
  /** The provider and the model, as "provider/model". */
  model: string;
};

/**
 * The engine's settings as the app writes them for these agents: ask
 * about everything, and every agent with its own model and its own "ask"
 * rule. Tests hold this equal to what the Rust code writes, through the
 * file src-tauri/tests/fixtures/settings-two-agents.json.
 */
export function appSettingsFor(agents: readonly AppAgent[]) {
  if (agents.length === 0) {
    return { permissions: [...APP_PERMISSIONS] };
  }
  return {
    permissions: [...APP_PERMISSIONS],
    default_agent: agents[0]?.name,
    agents: Object.fromEntries(
      agents.map((agent) => [
        agent.name,
        {
          model: agent.model,
          mode: "primary",
          permissions: [...APP_PERMISSIONS],
        },
      ]),
    ),
  };
}

/** Two agents, one on each of the stand-in's models. */
export const STAND_IN_AGENTS = [
  { name: "first", model: `${STAND_IN_PROVIDER}/alpha` },
  { name: "second", model: `${STAND_IN_PROVIDER}/beta` },
] as const;

/**
 * Engine settings that name the stand-in as a provider with its two models
 * and their prices, with the app's own settings for `agents`. They grant
 * no permission.
 */
export function engineSettingsFor(
  url: string,
  agents: readonly AppAgent[] = [],
  { keyFrom }: { keyFrom?: string } = {},
) {
  const model = (name: StandInModel, label: string) => ({
    name: label,
    cost: { ...STAND_IN_MODELS[name].price },
    limit: { context: 100_000, output: 4_000 },
  });

  return {
    ...appSettingsFor(agents),
    provider: {
      [STAND_IN_PROVIDER]: {
        npm: "@ai-sdk/openai-compatible",
        name: "Stand-in",
        // Either the key comes from the engine's own environment, by the
        // name of a variable, as the app gives it (feature F-PROV-1). Or
        // the stand-in checks no key, and the engine still wants one to
        // be present.
        ...(keyFrom === undefined
          ? { options: { baseURL: url, apiKey: "not-a-key" } }
          : { env: [keyFrom], options: { baseURL: url } }),
        models: {
          alpha: model("alpha", "Alpha"),
          beta: model("beta", "Beta"),
        },
      },
    },
  };
}

/**
 * The switches the app can set on the engine, each to "1". A test holds
 * this list equal to the one in src-tauri/src/engine.rs. The app itself
 * leaves OPENCODE_DISABLE_MODELS_FETCH unset (decision D64); an engine
 * that a test starts has it set, so that no test reaches the network.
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
