// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Tests for the dependency license check (decision D29).

import { expect, test } from "vitest";
import {
  cargoDependencies,
  findProblems,
  isAllowed,
  npmDependencies,
} from "./licenses.ts";

test("passes a dependency list that holds only compatible licenses", () => {
  const problems = findProblems([
    { source: "npm", name: "react", version: "19.3.1", license: "MIT" },
    {
      source: "cargo",
      name: "tauri",
      version: "2.13.1",
      license: "Apache-2.0 OR MIT",
    },
    {
      source: "cargo",
      name: "cssparser",
      version: "0.38.0",
      license: "MPL-2.0",
    },
  ]);

  expect(problems).toEqual([]);
});

test("fails a dependency list that holds an incompatible license, and names the dependency", () => {
  const problems = findProblems([
    { source: "npm", name: "react", version: "19.3.1", license: "MIT" },
    { source: "npm", name: "closed", version: "1.0.0", license: "SSPL-1.0" },
    { source: "cargo", name: "old", version: "0.1.0", license: "GPL-2.0-only" },
  ]);

  expect(problems).toHaveLength(2);
  expect(problems[0]).toContain("npm closed 1.0.0");
  expect(problems[0]).toContain("SSPL-1.0");
  expect(problems[1]).toContain("cargo old 0.1.0");
});

test("fails a dependency that states no license", () => {
  const problems = findProblems([
    { source: "npm", name: "blank", version: "1.0.0", license: undefined },
    { source: "cargo", name: "file-only", version: "1.0.0", license: null },
    { source: "npm", name: "empty", version: "1.0.0", license: "" },
    {
      source: "npm",
      name: "unlicensed",
      version: "1.0.0",
      license: "UNLICENSED",
    },
  ]);

  expect(problems).toHaveLength(4);
});

test("accepts a choice of licenses if one of them is compatible", () => {
  expect(isAllowed("MIT OR Apache-2.0")).toBe(true);
  expect(isAllowed("SSPL-1.0 OR MIT")).toBe(true);
  expect(isAllowed("CC0-1.0 OR MIT-0 OR Apache-2.0")).toBe(true);
  expect(isAllowed("SSPL-1.0 OR BUSL-1.1")).toBe(false);
});

test("accepts a combination of licenses only if every one is compatible", () => {
  expect(isAllowed("BSD-3-Clause AND MIT")).toBe(true);
  expect(isAllowed("(MIT OR Apache-2.0) AND Unicode-3.0")).toBe(true);
  expect(isAllowed("MIT AND SSPL-1.0")).toBe(false);
  expect(isAllowed("(MIT OR Apache-2.0) AND SSPL-1.0")).toBe(false);
  // AND binds tighter than OR.
  expect(isAllowed("SSPL-1.0 AND MIT OR Apache-2.0")).toBe(true);
  expect(isAllowed("SSPL-1.0 AND (MIT OR Apache-2.0)")).toBe(false);
});

test("reads the older Cargo way of writing a choice, with a slash", () => {
  expect(isAllowed("MIT/Apache-2.0")).toBe(true);
  expect(isAllowed("Apache-2.0 / MIT")).toBe(true);
  expect(isAllowed("SSPL-1.0/BUSL-1.1")).toBe(false);
});

test("treats a license with an exception as its own entry on the list", () => {
  expect(isAllowed("Apache-2.0 WITH LLVM-exception")).toBe(true);
  expect(isAllowed("Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT")).toBe(
    true,
  );
  expect(isAllowed("Apache-2.0 WITH Some-other-exception")).toBe(false);
  expect(isAllowed("SSPL-1.0 WITH LLVM-exception")).toBe(false);
});

test("rejects the GPL versions that cannot be combined with version 3 or later", () => {
  expect(isAllowed("GPL-3.0-or-later")).toBe(true);
  expect(isAllowed("GPL-2.0-only")).toBe(false);
  expect(isAllowed("AGPL-3.0-only")).toBe(false);
});

test("rejects an expression it cannot read", () => {
  for (const expression of [
    "MIT OR",
    "OR MIT",
    "MIT AND",
    "(MIT",
    "MIT)",
    "MIT Apache-2.0",
    "MIT WITH",
    "()",
    "mit",
    "MIT or Apache-2.0",
    "SEE LICENSE IN LICENSE.txt",
  ]) {
    expect(isAllowed(expression), expression).toBe(false);
  }
});

test("lists every package in an npm lockfile", () => {
  const lock = JSON.stringify({
    packages: {
      "": { name: "root", version: "0.1.0", license: "GPL-3.0-or-later" },
      "node_modules/react": { version: "19.3.1", license: "MIT" },
      "node_modules/@scope/tool": { version: "1.2.3", license: "ISC" },
      "node_modules/a/node_modules/nested": { version: "2.0.0" },
    },
  });

  expect(npmDependencies(lock)).toEqual([
    {
      source: "npm",
      name: "root",
      version: "0.1.0",
      license: "GPL-3.0-or-later",
    },
    { source: "npm", name: "react", version: "19.3.1", license: "MIT" },
    { source: "npm", name: "@scope/tool", version: "1.2.3", license: "ISC" },
    { source: "npm", name: "nested", version: "2.0.0", license: undefined },
  ]);
});

test("does not accept a license that an npm package writes as anything but text", () => {
  const lock = JSON.stringify({
    packages: {
      "node_modules/odd": { version: "1.0.0", license: { type: "MIT" } },
    },
  });

  expect(findProblems(npmDependencies(lock))).toHaveLength(1);
});

test("lists every package that Cargo reports", () => {
  const metadata = JSON.stringify({
    packages: [
      { name: "tauri", version: "2.13.1", license: "Apache-2.0 OR MIT" },
      { name: "file-only", version: "1.0.0", license: null },
    ],
  });

  expect(cargoDependencies(metadata)).toEqual([
    {
      source: "cargo",
      name: "tauri",
      version: "2.13.1",
      license: "Apache-2.0 OR MIT",
    },
    { source: "cargo", name: "file-only", version: "1.0.0", license: null },
  ]);
});

test("fails rather than pass an empty or unreadable list", () => {
  expect(() => npmDependencies(JSON.stringify({ packages: {} }))).toThrow();
  expect(() => npmDependencies(JSON.stringify({}))).toThrow();
  expect(() => cargoDependencies(JSON.stringify({ packages: [] }))).toThrow();
  expect(() => cargoDependencies(JSON.stringify({}))).toThrow();
});
