// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The engine keeps a sign-in in a file of its own, inside the app's engine
// folder. Until stage 0.4 that is a known exception (decision D38), on one
// condition: the app must not read or copy that file. These tests hold the
// app's own code to that. A test in src-tauri/tests/engine.rs holds the
// running app to it.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/** The part of a Rust file that ships: everything before its tests. */
function shipped(file: string): string {
  return readFileSync(file, "utf8").split("#[cfg(test)]")[0] ?? "";
}

const backend = readdirSync("src-tauri/src")
  .filter((name) => name.endsWith(".rs"))
  .map((name) => join("src-tauri/src", name));

test("the backend opens no file to read it, and copies or moves none", () => {
  // It writes one file, the engine's settings, and makes folders. If a
  // later stage needs to read a file, this list changes with a decision.
  const ways = [
    "fs::read",
    "File::open",
    "read_to_string",
    "OpenOptions",
    "read_dir",
    "fs::copy",
    "fs::rename",
    "fs::hard_link",
    "symlink",
  ];
  expect(backend.length).toBeGreaterThan(2);
  for (const file of backend) {
    const text = shipped(file);
    for (const way of ways) {
      expect(text.includes(way), `${file} uses ${way}`).toBe(false);
    }
  }
});

test("the interface asks the engine nothing about a sign-in", () => {
  const files = readdirSync("src").filter(
    (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name),
  );
  expect(files.length).toBeGreaterThan(3);
  for (const name of files) {
    const text = readFileSync(join("src", name), "utf8");
    for (const word of ["credential", "auth.json", "integration"]) {
      expect(text.toLowerCase().includes(word), `${name} names ${word}`).toBe(
        false,
      );
    }
  }
});
