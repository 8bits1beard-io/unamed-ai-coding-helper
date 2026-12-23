// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Settings for the UI tests, which start the real app and control it.
// Build the app for them first with "npm run build:ui-test".

import process from "node:process";
import type { TauriCapabilities } from "@wdio/tauri-service";
import {
  engineSettingsFor,
  STAND_IN_AGENTS,
  type StandIn,
  startStandIn,
} from "./scripts/test-support/stand-in-model.ts";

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

let standIn: StandIn | undefined;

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
  },
  onComplete: async () => {
    await standIn?.stop();
  },
};
