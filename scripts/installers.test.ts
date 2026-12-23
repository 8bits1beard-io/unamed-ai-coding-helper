// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Tests for the check on the installers that the GitHub runs build
// (decisions D22, D23 and D34).

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { expectedInstaller, installerProblem } from "./installers.ts";

const product = { productName: "Some App", version: "1.2.3" };

test("names the Apple Silicon installer for macOS", () => {
  expect(expectedInstaller("darwin", "arm64", product)).toEqual({
    bundle: "dmg",
    folder: "src-tauri/target/release/bundle/dmg",
    file: "Some App_1.2.3_aarch64.dmg",
  });
});

test("names the x64 installer for Windows", () => {
  expect(expectedInstaller("win32", "x64", product)).toEqual({
    bundle: "nsis",
    folder: "src-tauri/target/release/bundle/nsis",
    file: "Some App_1.2.3_x64-setup.exe",
  });
});

test("has no installer for a platform nobody has decided on", () => {
  expect(expectedInstaller("darwin", "x64", product)).toBeUndefined();
  expect(expectedInstaller("win32", "arm64", product)).toBeUndefined();
  expect(expectedInstaller("linux", "x64", product)).toBeUndefined();
});

test("accepts a folder that holds the expected installer", () => {
  const expected = expectedInstaller("darwin", "arm64", product);

  expect(
    installerProblem(expected, [
      { name: "Some App_1.2.3_aarch64.dmg", bytes: 150_000_000 },
    ]),
  ).toBeNull();
});

test("ignores the helper files Tauri leaves beside a macOS installer", () => {
  const expected = expectedInstaller("darwin", "arm64", product);

  expect(
    installerProblem(expected, [
      { name: "bundle_dmg.sh", bytes: 12_000 },
      { name: "icon.icns", bytes: 90_000 },
      { name: "Some App_1.2.3_aarch64.dmg", bytes: 150_000_000 },
    ]),
  ).toBeNull();
});

test("rejects an installer with another version in its name", () => {
  const expected = expectedInstaller("darwin", "arm64", product);

  expect(
    installerProblem(expected, [
      { name: "Some App_1.2.2_aarch64.dmg", bytes: 150_000_000 },
    ]),
  ).toContain("Some App_1.2.3_aarch64.dmg");
});

test("rejects an installer for another kind of processor", () => {
  const expected = expectedInstaller("win32", "x64", product);

  expect(
    installerProblem(expected, [
      { name: "Some App_1.2.3_arm64-setup.exe", bytes: 150_000_000 },
    ]),
  ).not.toBeNull();
});

test("rejects an empty folder, a second installer and an installer too small to be real", () => {
  const expected = expectedInstaller("darwin", "arm64", product);
  const good = { name: "Some App_1.2.3_aarch64.dmg", bytes: 150_000_000 };

  expect(installerProblem(expected, [])).not.toBeNull();
  expect(
    installerProblem(expected, [
      good,
      { name: "other.dmg", bytes: 150_000_000 },
    ]),
  ).not.toBeNull();
  expect(installerProblem(expected, [{ ...good, bytes: 2000 }])).not.toBeNull();
});

test("rejects an installer too small to hold the engine", () => {
  const expected = expectedInstaller("win32", "x64", product);
  const name = "Some App_1.2.3_x64-setup.exe";

  // The size of the installers before the engine was added: about 2 MB.
  const problem = installerProblem(expected, [{ name, bytes: 2_600_000 }]);
  expect(problem).toContain("engine");
  expect(installerProblem(expected, [{ name, bytes: 49_000_000 }])).toContain(
    "engine",
  );
  expect(installerProblem(expected, [{ name, bytes: 60_000_000 }])).toBeNull();
});

test("rejects a platform with no installer", () => {
  expect(installerProblem(undefined, [])).toContain("docs/DECISIONS.md");
});

test("no command in package.json builds an installer, so none is ever built on a developer's machine", () => {
  const scripts: Record<string, string> = JSON.parse(
    readFileSync("package.json", "utf8"),
  ).scripts;

  const builders = Object.entries(scripts).filter(([, command]) =>
    command.includes("tauri build"),
  );

  expect(builders.length).toBeGreaterThan(0);
  for (const [name, command] of builders) {
    expect(command, name).toContain("--no-bundle");
  }
});
