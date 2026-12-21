// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Runs the header check over every file in the repository that Git tracks
// or would track. Used by "npm run headers". The rules are in headers.ts.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import process from "node:process";
import { findProblems } from "./headers.ts";

const paths = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8" },
)
  .split("\0")
  // A file deleted but not yet committed is still listed by Git.
  .filter((path) => path !== "" && existsSync(path));

if (paths.length === 0) {
  console.error("Header check: Git listed no files, so nothing was checked.");
  process.exit(1);
}

const problems = findProblems(paths, (path) => readFileSync(path, "utf8"));

for (const problem of problems) {
  console.error(problem);
}
if (problems.length > 0) {
  console.error(
    `Header check: ${problems.length} problem(s). See decision D5.`,
  );
  process.exit(1);
}
console.log(`Header check: ${paths.length} files checked, no problems.`);
