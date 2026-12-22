// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Used by the GitHub runs that build installers. Two commands:
//
//   node scripts/installer.ts bundle   prints the kind of installer to ask Tauri for
//   node scripts/installer.ts check    fails unless the build wrote exactly the
//                                      expected installer, and prints its path
//
// The rules are in installers.ts.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import process from "node:process";
import { expectedInstaller, installerProblem } from "./installers.ts";

const product = JSON.parse(
  readFileSync("src-tauri/tauri.conf.json", "utf8"),
) as { productName: string; version: string };

const expected = expectedInstaller(process.platform, process.arch, product);
const command = process.argv[2];

function fail(message: string): never {
  console.error(`Installer check: ${message}`);
  process.exit(1);
}

if (command === "bundle") {
  if (expected === undefined) {
    fail(installerProblem(expected, []) ?? "no installer");
  }
  console.log(expected.bundle);
} else if (command === "check") {
  const found =
    expected !== undefined && existsSync(expected.folder)
      ? readdirSync(expected.folder).map((name) => ({
          name,
          bytes: statSync(`${expected.folder}/${name}`).size,
        }))
      : [];

  const problem = installerProblem(expected, found);
  if (problem !== null || expected === undefined) {
    fail(problem ?? "no installer");
  }
  console.log(`${expected.folder}/${expected.file}`);
} else {
  fail('give one command, "bundle" or "check"');
}
