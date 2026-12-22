// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The UI tests control the app through a driver that listens on a local
// port. These tests fail if the driver, or the extra access the UI tests
// are given, could reach a build that users install.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import tauriConfig from "../src-tauri/tauri.conf.json" with { type: "json" };
import uiTestConfig from "../src-tauri/tauri.ui-test.conf.json" with { type: "json" };

const DRIVER = "tauri-plugin-wdio-webdriver";

/** The names of the crates built into the app, with the given Cargo options. */
function cratesInTheApp(...options: string[]): string[] {
  return execFileSync(
    "cargo",
    [
      "tree",
      "--locked",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--edges",
      "normal",
      "--prefix",
      "none",
      "--format",
      "{p}",
      ...options,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\n")
    .map((line) => line.split(" ")[0])
    .filter((name) => name !== "");
}

test("an ordinary build of the app does not contain the test driver", () => {
  const crates = cratesInTheApp();

  expect(crates).toContain("tauri");
  expect(crates).not.toContain(DRIVER);
});

test("the build made for the UI tests does contain it, so the test above can tell", () => {
  expect(cratesInTheApp("--features", "ui-test")).toContain(DRIVER);
});

test("the driver cannot be compiled into a release build", () => {
  const source = readFileSync("src-tauri/src/lib.rs", "utf8");

  expect(source).toContain(
    '#[cfg(all(feature = "ui-test", not(debug_assertions)))]\ncompile_error!',
  );
});

test("the app's own settings give the interface no access to the backend", () => {
  const app: Record<string, unknown> = tauriConfig.app;
  const security: Record<string, unknown> = tauriConfig.app.security;

  expect(app.withGlobalTauri ?? false).toBe(false);
  expect(security.capabilities ?? []).toEqual([]);
});

test("the UI test settings add only the right to read the window's title", () => {
  expect(uiTestConfig).toEqual({
    app: {
      withGlobalTauri: true,
      security: {
        capabilities: [
          {
            identifier: "ui-test",
            description: expect.any(String),
            windows: ["main"],
            permissions: ["core:window:allow-title"],
          },
        ],
      },
    },
  });
});

test("only the UI test command uses the UI test settings", () => {
  const scripts: Record<string, string> = JSON.parse(
    readFileSync("package.json", "utf8"),
  ).scripts;

  const users = Object.entries(scripts)
    .filter(
      ([, command]) =>
        /--features[= ]\S*ui-test/.test(command) ||
        command.includes("--all-features") ||
        command.includes("tauri.ui-test.conf.json"),
    )
    .map(([name]) => name);

  expect(users).toEqual(["build:ui-test"]);
  expect(scripts["build:ui-test"]).toContain("--debug");
  expect(scripts["build:ui-test"]).toContain("--no-bundle");

  // Any other command that switches on a feature must name exactly which,
  // and it may only be the one that puts the interface into the app.
  const features = Object.entries(scripts)
    .filter(([name]) => name !== "build:ui-test")
    .flatMap(([, command]) => command.match(/--features[= ]\S+/g) ?? []);

  expect(features).toEqual(["--features tauri/custom-protocol"]);
});

test("the local build check builds the interface and then the app, without the Tauri tool", () => {
  const scripts: Record<string, string> = JSON.parse(
    readFileSync("package.json", "utf8"),
  ).scripts;

  // The Tauri tool watches files, which the sandbox refuses (decision D36).
  expect(scripts["build:local"]).toBe(
    "npm run build && cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol",
  );
});
