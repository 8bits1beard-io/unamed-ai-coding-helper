// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Stand-ins for Ollama and LM Studio, for tests only (feature F-PROV-4).
// Each answers the one request the app makes of the real program: the
// list of the models it holds. They listen on this machine's own address
// only and are never part of the app.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** The port each program listens on unless its user changed it. */
export const USUAL_PORTS = { ollama: 11434, lmstudio: 1234 } as const;

export type StandInServerKind = keyof typeof USUAL_PORTS;

/** A running stand-in. */
export type StandInServer = {
  /** Its address, as a user would type it. */
  address: string;
  /** The path of every request received so far, in order. */
  asked: string[];
  /** Stops it and frees its port. */
  stop(): Promise<void>;
};

/** Where each program lists its models. */
export const LIST_PATHS = {
  ollama: "/api/tags",
  lmstudio: "/v1/models",
} as const;

/** The list of models, written the way each program writes it. */
export function listOf(
  kind: StandInServerKind,
  models: readonly string[],
): object {
  return kind === "ollama"
    ? {
        models: models.map((name) => ({
          name,
          model: name,
          size: 4_661_224_676,
          details: { format: "gguf" },
        })),
      }
    : {
        object: "list",
        data: models.map((id) => ({
          id,
          object: "model",
          owned_by: "organization_owner",
        })),
      };
}

/**
 * Starts a stand-in for one of the two programs, holding `models`. Left
 * out, the port is a free one.
 */
export function startStandInServer(
  kind: StandInServerKind,
  models: readonly string[],
  port = 0,
): Promise<StandInServer> {
  const asked: string[] = [];
  const path = LIST_PATHS[kind];

  const server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    if (request.method === "GET" && request.url === path) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(listOf(kind, models)));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "not found" }));
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const { port: listening } = server.address() as AddressInfo;
      resolve({
        address: `http://127.0.0.1:${listening}`,
        asked,
        stop: () =>
          new Promise((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
