// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The product name and version are defined once, in src-tauri/tauri.conf.json.
// These tests fail if a second copy appears or a copy falls out of step.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import tauriConfig from "../src-tauri/tauri.conf.json" with { type: "json" };

const DEFINITION = "src-tauri/tauri.conf.json";

function read(path: string): string {
  return readFileSync(path, "utf8");
}

/** The first `version = "..."` line inside one section of a TOML file. */
function tomlVersion(text: string, sectionStart: string): string | undefined {
  const section = text.slice(text.indexOf(sectionStart));
  return /^version = "([^"]+)"$/m.exec(section)?.[1];
}

test("the definition holds a product name and a version", () => {
  expect(tauriConfig.productName.trim()).not.toBe("");
  expect(tauriConfig.version).toMatch(/^\d+\.\d+\.\d+$/);
});

test("every copy of the version matches the definition", () => {
  const npmPackage = JSON.parse(read("package.json"));
  const npmLock = JSON.parse(read("package-lock.json"));

  const copies = {
    "package.json": npmPackage.version,
    "package-lock.json": npmLock.version,
    "package-lock.json, root package": npmLock.packages[""].version,
    "src-tauri/Cargo.toml": tomlVersion(
      read("src-tauri/Cargo.toml"),
      "[package]",
    ),
    "src-tauri/Cargo.lock": tomlVersion(
      read("src-tauri/Cargo.lock"),
      'name = "app"',
    ),
  };

  for (const [file, version] of Object.entries(copies)) {
    expect(version, file).toBe(tauriConfig.version);
  }
});

test("the product name is written in the definition and nowhere else in the code", () => {
  // Documents may mention the name. Images cannot be read as text.
  const skipped = [/\.md$/, /^LICENSE$/, /^NOTICE$/, /\.(png|icns|ico)$/];

  const tracked = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    {
      encoding: "utf8",
    },
  )
    .split("\n")
    .filter((path) => path !== "" && path !== DEFINITION)
    .filter((path) => !skipped.some((pattern) => pattern.test(path)));

  const repeats = tracked.filter((path) =>
    read(path).includes(tauriConfig.productName),
  );

  expect(tracked.length).toBeGreaterThan(0);
  expect(repeats).toEqual([]);
});
