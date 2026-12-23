// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Run after the UI tests, in the GitHub runs: fails if an engine is still
// running once the app has quit. It looks for any program named "opencode",
// so it is meant for a machine where nothing else runs one. It stops
// nothing; it only reports.

import { execFileSync } from "node:child_process";
import process from "node:process";
import { setTimeout as wait } from "node:timers/promises";
import { engineProcesses } from "./engine-processes.ts";

/** How long the engine gets to go away after the app quits. */
const LIMIT_MS = 15_000;

function running(): string[] {
  const list =
    process.platform === "win32"
      ? execFileSync("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8" })
      : execFileSync("ps", ["-axo", "pid=,comm="], { encoding: "utf8" });
  return engineProcesses(list, process.platform);
}

const start = Date.now();
let left = running();
while (left.length > 0 && Date.now() - start < LIMIT_MS) {
  await wait(500);
  left = running();
}

if (left.length > 0) {
  console.error(
    `Engine check: the app quit but an engine is still running ` +
      `(process ${left.join(", ")}).`,
  );
  process.exit(1);
}
console.log("Engine check: no engine was left running.");
