// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Settings for the UI tests, which start the real app and control it.
// Build the app for them first with "npm run build:ui-test".

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import type { TauriCapabilities } from "@wdio/tauri-service";
import {
  engineSettingsFor,
  STAND_IN_AGENTS,
  type StandIn,
  startStandIn,
} from "./scripts/test-support/stand-in-model.ts";
import {
  type StandInServer,
  startStandInServer,
  USUAL_PORTS,
} from "./scripts/test-support/stand-in-servers.ts";
import {
  KEYED_PROVIDER_KEY,
  KEYED_PROVIDER_MODELS,
  KEYED_PROVIDER_PORT,
  MODELS_ON_THE_NETWORK,
  MODELS_ON_THIS_MACHINE,
  SERVER_ON_THE_NETWORK_PORT,
} from "./ui-tests/support.ts";

// The chat test talks to the stand-in model, not to a real one. The app
// made for the UI tests, and only that one, takes its models from this
// setting (see `with_test_models` in src-tauri/src/engine.rs). It is set
// here, before anything starts the app. The port is fixed because the
// setting must exist before the stand-in does.
const STAND_IN_PORT = 47631;
process.env.UI_TEST_ENGINE_MODELS = JSON.stringify({
  provider: engineSettingsFor(`http://127.0.0.1:${STAND_IN_PORT}/v1`).provider,
  models: STAND_IN_AGENTS.map((agent) => agent.model),
});

// A test cannot work the system's folder window. The app made for the UI
// tests, and only that one, takes a folder from this list each time the
// window would have opened (see `ask_for_a_folder` in src-tauri/src/lib.rs).
// The folders are made here, before anything starts the app.
const PROJECT_FOLDERS = mkdtempSync(join(tmpdir(), "ui-test-projects-"));
process.env.UI_TEST_PROJECT_FOLDERS = ["one", "two", "three", "four", "five"]
  .map((name) => {
    const folder = join(PROJECT_FOLDERS, name);
    mkdirSync(folder);
    return folder;
  })
  .join(delimiter);

let standIn: StandIn | undefined;
// For the local models test: a stand-in for Ollama at Ollama's usual
// address on this machine, which the app looks at by itself, and one for
// LM Studio at another port, which plays a server on the user's network.
// Nothing listens at LM Studio's usual port.
const servers: StandInServer[] = [];
let ollama: StandIn | undefined;
// For the providers test: a stand-in that refuses anything without its
// key, which plays a provider the user adds by address and key.
let keyed: StandIn | undefined;

const application =
  process.platform === "win32"
    ? "./src-tauri/target/debug/app.exe"
    : "./src-tauri/target/debug/app";

const capabilities: TauriCapabilities = {
  browserName: "tauri",
  "tauri:options": { application },
};

export const config: WebdriverIO.Config = {
  runner: "local",
  specs: ["./ui-tests/**/*.spec.ts"],
  maxInstances: 1,
  services: [["@wdio/tauri-service", { driverProvider: "embedded" }]],
  capabilities: [capabilities],
  framework: "mocha",
  mochaOpts: { ui: "bdd", timeout: 60000 },
  reporters: ["spec"],
  logLevel: "warn",
  onPrepare: async () => {
    standIn = await startStandIn({ port: STAND_IN_PORT });
    // The one at Ollama's address also answers as its models, so that a
    // listed model can be chosen for an agent and asked something.
    ollama = await startStandIn({
      port: USUAL_PORTS.ollama,
      aliases: MODELS_ON_THIS_MACHINE,
      listAs: "ollama",
    });
    keyed = await startStandIn({
      port: KEYED_PROVIDER_PORT,
      aliases: KEYED_PROVIDER_MODELS,
      listAs: "lmstudio",
      key: KEYED_PROVIDER_KEY,
    });
    servers.push(
      await startStandInServer(
        "lmstudio",
        MODELS_ON_THE_NETWORK,
        SERVER_ON_THE_NETWORK_PORT,
      ),
    );
  },
  onComplete: async () => {
    await standIn?.stop();
    await ollama?.stop();
    await keyed?.stop();
    for (const server of servers) {
      await server.stop();
    }
    rmSync(PROJECT_FOLDERS, { recursive: true, force: true, maxRetries: 5 });
  },
};
