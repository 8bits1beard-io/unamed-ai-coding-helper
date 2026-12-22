// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Settings for the UI tests, which start the real app and control it.
// Build the app for them first with "npm run build:ui-test".

import process from "node:process";
import type { TauriCapabilities } from "@wdio/tauri-service";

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
};
