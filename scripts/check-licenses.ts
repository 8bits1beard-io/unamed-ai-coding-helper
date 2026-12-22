// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Runs the dependency license check over the real dependencies. Used by
// "npm run licenses". The rules and the allowed list are in licenses.ts.
//
// npm packages are read from package-lock.json. Rust crates are read from
// "cargo metadata", which follows src-tauri/Cargo.lock. Both cover every
// platform, not only the one the check runs on.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import {
  cargoDependencies,
  findProblems,
  npmDependencies,
} from "./licenses.ts";

const npm = npmDependencies(readFileSync("package-lock.json", "utf8"));

const cargo = cargoDependencies(
  execFileSync(
    "cargo",
    [
      "metadata",
      "--format-version",
      "1",
      "--locked",
      // Includes crates that only an optional feature brings in, such as the
      // UI test driver. They are held to the rules for the app, the stricter case.
      "--all-features",
      "--manifest-path",
      "src-tauri/Cargo.toml",
    ],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  ),
);

const problems = findProblems([...npm, ...cargo]);

for (const problem of problems) {
  console.error(problem);
}
if (problems.length > 0) {
  console.error(
    `License check: ${problems.length} problem(s). See decision D29.`,
  );
  process.exit(1);
}
const shipped = (list: { shipped: boolean }[]) =>
  list.filter((dependency) => dependency.shipped).length;

console.log(
  `License check: ${npm.length} npm packages (${shipped(npm)} in the app) and ` +
    `${cargo.length} Rust crates (${shipped(cargo)} in the app) checked, no problems.`,
);
