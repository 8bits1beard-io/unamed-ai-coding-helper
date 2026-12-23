// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Tests for the header check (decision D5).

import { expect, test } from "vitest";
import { classify, findProblems, headerProblem } from "./headers.ts";

const LINES = [
  "Copyright (C) 2026 Joshua Walderbach",
  "SPDX-License-Identifier: GPL-3.0-or-later",
  "Additional terms under GPL version 3 section 7(b) apply. See NOTICE.",
];

const slashes = LINES.map((line) => `// ${line}`).join("\n") + "\n";
const hashes = LINES.map((line) => `# ${line}`).join("\n") + "\n";
const html = `<!--\n${LINES.join("\n")}\n-->\n`;

test("accepts the header written with slashes", () => {
  expect(headerProblem(`${slashes}\nfn main() {}\n`, "slashes")).toBeNull();
});

test("accepts the header written with hash signs", () => {
  expect(headerProblem(`${hashes}\n[package]\n`, "hashes")).toBeNull();
});

test("accepts the header written as an HTML comment", () => {
  expect(headerProblem(`${html}<!doctype html>\n`, "html")).toBeNull();
});

test("accepts a later year, because the year is the year the file was created", () => {
  const text = slashes.replace("2026", "2027");
  expect(headerProblem(text, "slashes")).toBeNull();
});

test("accepts Windows line endings", () => {
  expect(headerProblem(slashes.replaceAll("\n", "\r\n"), "slashes")).toBeNull();
});

test("rejects a file with no header", () => {
  expect(headerProblem("fn main() {}\n", "slashes")).not.toBeNull();
  expect(headerProblem("", "hashes")).not.toBeNull();
  expect(headerProblem("<!doctype html>\n", "html")).not.toBeNull();
});

test("rejects a changed author name", () => {
  const text = slashes.replace("Joshua Walderbach", "Someone Else");
  expect(headerProblem(text, "slashes")).toMatch(/line 1/);
});

test("rejects an author added beside the original one", () => {
  const text = slashes.replace(
    "Joshua Walderbach",
    "Joshua Walderbach and Someone Else",
  );
  expect(headerProblem(text, "slashes")).not.toBeNull();
});

test("rejects a changed license", () => {
  const text = hashes.replace("GPL-3.0-or-later", "MIT");
  expect(headerProblem(text, "hashes")).toMatch(/line 2/);
});

test("rejects a missing pointer to NOTICE", () => {
  const text = slashes.split("\n").slice(0, 2).join("\n") + "\n";
  expect(headerProblem(text, "slashes")).toMatch(/line 3/);
});

test("rejects a header that is not at the top", () => {
  expect(headerProblem(`\n${slashes}`, "slashes")).not.toBeNull();
  expect(headerProblem(`// A comment.\n${slashes}`, "slashes")).not.toBeNull();
  expect(headerProblem(`#!/bin/sh\n${hashes}`, "hashes")).not.toBeNull();
  expect(headerProblem(`<!doctype html>\n${html}`, "html")).not.toBeNull();
});

test("rejects a header in the wrong comment style for the file", () => {
  expect(headerProblem(hashes, "slashes")).not.toBeNull();
  expect(headerProblem(slashes, "hashes")).not.toBeNull();
  expect(headerProblem(slashes, "html")).not.toBeNull();
});

test("rejects an HTML comment that is never closed after the header", () => {
  expect(headerProblem(`<!--\n${LINES.join("\n")}\n<p>`, "html")).toMatch(
    /line 5/,
  );
});

test("knows the comment style of each kind of source file in use", () => {
  for (const path of [
    "src/App.tsx",
    "vite.config.ts",
    "eslint.config.js",
    "src-tauri/src/lib.rs",
  ]) {
    expect(classify(path), path).toEqual({ kind: "source", style: "slashes" });
  }
  for (const path of [
    "src-tauri/Cargo.toml",
    ".github/workflows/checks.yml",
    ".gitignore",
    ".gitattributes",
    ".prettierignore",
  ]) {
    expect(classify(path), path).toEqual({ kind: "source", style: "hashes" });
  }
  expect(classify("index.html")).toEqual({ kind: "source", style: "html" });
});

test("exempts a file that cannot hold a comment only by its exact path", () => {
  expect(classify("package.json").kind).toBe("exempt");
  expect(classify("src-tauri/tauri.conf.json").kind).toBe("exempt");
  expect(classify("src-tauri/Cargo.lock").kind).toBe("exempt");

  expect(classify("src/package.json").kind).toBe("undecided");
  expect(classify("src/settings.json").kind).toBe("undecided");
  expect(classify("Cargo.lock").kind).toBe("undecided");
  expect(classify("src-tauri/icons/new.png").kind).toBe("undecided");
});

test("a saved change that waits for the owner needs its own decision", () => {
  // The two that were exempt by exact path have been applied and removed.
  expect(classify("docs/pending/guard-push-names.diff").kind).toBe("undecided");
  expect(classify("docs/pending/another.diff").kind).toBe("undecided");
  // A note in the same folder is a document.
  expect(classify("docs/pending/build-plan.md").kind).toBe("exempt");
});

test("treats Markdown documents as documents, not source files", () => {
  expect(classify("docs/SPEC.md").kind).toBe("exempt");
  expect(classify("README.md").kind).toBe("exempt");
});

test("leaves a new kind of file undecided", () => {
  expect(classify("src/app.css").kind).toBe("undecided");
  expect(classify("scripts/build.sh").kind).toBe("undecided");
  expect(classify("Makefile").kind).toBe("undecided");
});

test("reports each problem with the name of the file", () => {
  const files: Record<string, string> = {
    "src/good.ts": slashes,
    "src/bad.ts": "export {};\n",
    "src/app.css": "body {}\n",
    "package.json": "{}\n",
  };
  const problems = findProblems(Object.keys(files), (path) => files[path]);

  expect(problems).toHaveLength(2);
  expect(problems[0]).toMatch(/^src\/bad\.ts: /);
  expect(problems[1]).toMatch(/^src\/app\.css: /);
});

test("does not read a file that is exempt", () => {
  const problems = findProblems(["src-tauri/icons/icon.ico"], () => {
    throw new Error("an exempt file was read");
  });
  expect(problems).toEqual([]);
});
