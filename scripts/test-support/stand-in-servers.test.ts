// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The stand-ins for Ollama and LM Studio answer the way the app's backend
// expects the real programs to (src-tauri/src/local.rs holds the same two
// shapes in its own tests).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  type StandInServer,
  startStandInServer,
  USUAL_PORTS,
} from "./stand-in-servers.ts";

const started: StandInServer[] = [];

afterEach(async () => {
  for (const server of started.splice(0)) {
    await server.stop();
  }
});

test("the stand-in for Ollama lists its models where Ollama does", async () => {
  const server = await startStandInServer("ollama", ["one:latest", "two:7b"]);
  started.push(server);

  const response = await fetch(`${server.address}/api/tags`);
  expect(response.status).toBe(200);
  const list = (await response.json()) as { models: { name: string }[] };
  expect(list.models.map((model) => model.name)).toEqual([
    "one:latest",
    "two:7b",
  ]);
  expect((await fetch(`${server.address}/v1/models`)).status).toBe(404);
  expect(server.asked).toEqual(["GET /api/tags", "GET /v1/models"]);
});

test("the stand-in for LM Studio lists its models where LM Studio does", async () => {
  const server = await startStandInServer("lmstudio", ["maker/model-a"]);
  started.push(server);

  const response = await fetch(`${server.address}/v1/models`);
  expect(response.status).toBe(200);
  const list = (await response.json()) as { data: { id: string }[] };
  expect(list.data.map((model) => model.id)).toEqual(["maker/model-a"]);
  expect((await fetch(`${server.address}/api/tags`)).status).toBe(404);
});

test("a stand-in listens on this machine's own address, on the port it is given", async () => {
  const first = await startStandInServer("ollama", []);
  started.push(first);
  expect(first.address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

  const port = Number(new URL(first.address).port);
  await first.stop();
  const second = await startStandInServer("lmstudio", [], port);
  started.push(second);
  expect(second.address).toBe(`http://127.0.0.1:${port}`);
});

test("the usual ports are the ones the app looks at", () => {
  const backend = readFileSync("src-tauri/src/local.rs", "utf8");

  expect(backend).toContain(`Kind::Ollama => ${USUAL_PORTS.ollama},`);
  expect(backend).toContain(`Kind::LmStudio => ${USUAL_PORTS.lmstudio},`);
});

test("the app does not contain the stand-ins", () => {
  for (const folder of ["src", "src-tauri/src"]) {
    for (const name of readdirSync(folder)) {
      expect(readFileSync(join(folder, name), "utf8"), name).not.toContain(
        "stand-in-servers",
      );
    }
  }
});
