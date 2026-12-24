// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Secrets are kept in the operating system's keychain, from the backend
// only, and never go back to the interface (feature F-PROV-1, decision
// D59). These tests hold the source to that. The keychain itself is tested
// in src-tauri/src/secrets.rs.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import packageJson from "../package.json" with { type: "json" };

/** The part of a Rust file that ships: everything before its tests. */
function shipped(file: string): string {
  return readFileSync(file, "utf8").split("#[cfg(test)]")[0] ?? "";
}

const backend = readdirSync("src-tauri/src").filter((name) =>
  name.endsWith(".rs"),
);

test("the keychain crate is pinned, with the two systems' own stores and nothing else", () => {
  const cargo = readFileSync("src-tauri/Cargo.toml", "utf8");

  expect(cargo).toMatch(
    /^keyring = \{ version = "=3\.6\.3", default-features = false, features = \["apple-native", "windows-native"\] \}$/m,
  );
});

test("only the secrets file talks to the keychain", () => {
  expect(backend).toContain("secrets.rs");
  for (const name of backend) {
    const uses = shipped(join("src-tauri/src", name)).includes("keyring::");
    expect(uses, name).toBe(name === "secrets.rs");
  }
});

test("a secret cannot be printed, logged or sent to the interface", () => {
  const all = backend
    .map((name) => readFileSync(join("src-tauri/src", name), "utf8"))
    .join("\n");

  // The type that holds a secret is declared bare: nothing is derived for
  // it, so it has no way to be shown, compared, copied or sent.
  const declared = /((?:^#\[[^\n]*\]\n)*)^pub struct Credential\b/m.exec(all);
  expect(declared).not.toBeNull();
  expect(declared?.[1]).toBe("");

  // And nothing gives it one by hand. A command can only return what can
  // be serialized, so a command cannot return a secret.
  expect(all).not.toMatch(
    /impl[^\n{]*\b(Debug|Display|Serialize|Clone|ToString)\b[^\n{]* for Credential\b/,
  );
});

test("the commands the interface can call never take a secret out", () => {
  // Reading the text of a secret has one name. The file of commands does
  // not use it.
  expect(shipped("src-tauri/src/secrets.rs")).toContain("pub fn expose(");
  expect(shipped("src-tauri/src/lib.rs")).not.toContain(".expose(");
});

test("the tests against the real keychain are run by the checks job on both systems", () => {
  const scripts: Record<string, string> = packageJson.scripts;
  expect(scripts["test:keychain"]).toMatch(/cargo test .*--test keychain$/);
  // They are built, and so held to the lint rules, with everything else.
  expect(scripts.lint).toContain("--all-targets --test keychain");

  const checks = readFileSync(".github/workflows/checks.yml", "utf8");
  expect(checks).toContain("run: npm run test:keychain");
  // One job, run once on each system.
  expect(checks).toMatch(/image: macos-/);
  expect(checks).toMatch(/image: windows-/);

  // And they are real: the file reads back what it saved.
  const tests = readFileSync("src-tauri/tests/keychain.rs", "utf8");
  expect(tests.split("#[test]").length - 1).toBeGreaterThanOrEqual(6);
  expect(tests).not.toContain("#[ignore");
});
