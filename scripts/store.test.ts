// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The app's database is read and written from the backend only, and it is
// not the engine's (decisions D18 and D38). These tests hold the source to
// that. The database itself is tested in src-tauri/src/store.rs.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import tauriConfig from "../src-tauri/tauri.conf.json" with { type: "json" };

/** The part of a Rust file that ships: everything before its tests. */
function shipped(file: string): string {
  return readFileSync(file, "utf8").split("#[cfg(test)]")[0] ?? "";
}

const backend = readdirSync("src-tauri/src").filter((name) =>
  name.endsWith(".rs"),
);

test("SQLite is pinned and compiled into the app", () => {
  const cargo = readFileSync("src-tauri/Cargo.toml", "utf8");

  expect(cargo).toMatch(
    /^rusqlite = \{ version = "=0\.44\.0", features = \["bundled"\] \}$/m,
  );
  // The plugin that lets the interface send SQL is not used (D18).
  expect(cargo).not.toContain("tauri-plugin-sql");
});

test("only the database's own file opens a database", () => {
  expect(backend).toContain("store.rs");
  for (const name of backend) {
    const opens = shipped(join("src-tauri/src", name)).includes(
      "Connection::open",
    );
    expect(opens, name).toBe(name === "store.rs");
  }
});

test("the app opens one database, in its data folder and not in the engine's", () => {
  const app = shipped("src-tauri/src/lib.rs");

  expect(app.split("Store::open(").length - 1).toBe(1);
  expect(app).toContain("Store::open(&folder.join(DATABASE_FILE))");
  expect(app).toMatch(/const DATABASE_FILE: &str = "[a-z]+\.sqlite";/);
  // The engine's folder is a folder of its own beside that file.
  expect(app).toContain('folder.join("engine")');
});

test("the interface has no way to send SQL", () => {
  const security: Record<string, unknown> = tauriConfig.app.security;
  expect(security.capabilities ?? []).toEqual([]);

  const files = readdirSync("src").filter(
    (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name),
  );
  expect(files.length).toBeGreaterThan(3);
  for (const name of files) {
    const text = readFileSync(join("src", name), "utf8");
    expect(
      /\b(SELECT|INSERT INTO|UPDATE \w+ SET|DELETE FROM)\b/.test(text),
      name,
    ).toBe(false);
    expect(text.toLowerCase().includes("sqlite"), name).toBe(false);
  }
});
