// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// For tests only. Runs the engine's server for a test and makes sure it
// cannot be left running: it stops the engine when the line from the test
// closes, which the operating system does however the test ends, and in
// any case when its time limit is up. It does for the tests what the app's
// supervisor does for the app (decisions D40 and D42).
//
//   node engine-runner.ts <engine program> <working folder> <port> <seconds>
//
// The engine makes its own password and prints it once. This program
// passes that one line on and throws the rest of the engine's output away.

import { spawn } from "node:child_process";
import process from "node:process";
import { createInterface } from "node:readline";

const [program, work, port, seconds] = process.argv.slice(2);

const engine = spawn(
  program,
  ["serve", "--hostname", "127.0.0.1", "--port", port],
  { cwd: work, stdio: ["ignore", "pipe", "ignore"] },
);

/** How long the engine gets to end before it is ended by force. */
const STOP_LIMIT_MS = 5000;

// Stops the engine and ends only once it is gone, so that whoever waits
// for this program can rely on the engine having ended too.
let stopping = false;
function stop(code: number): void {
  if (stopping) {
    return;
  }
  stopping = true;
  if (engine.exitCode !== null || engine.signalCode !== null) {
    process.exit(code);
  }
  engine.once("exit", () => process.exit(code));
  engine.kill();
  setTimeout(() => engine.kill("SIGKILL"), STOP_LIMIT_MS);
  // The engine could not be ended at all. Say so by the exit code.
  setTimeout(() => process.exit(6), 2 * STOP_LIMIT_MS);
}

// The time limit, whatever else happens.
setTimeout(() => stop(5), Number(seconds) * 1000);

// The line from the test closed: the test ended, in whatever way.
process.stdin.on("end", () => stop(0));
process.stdin.on("error", () => stop(0));
process.stdin.resume();

// The engine ended by itself, or could not be started.
engine.on("exit", () => {
  if (!stopping) {
    process.exit(4);
  }
});
engine.on("error", () => process.exit(3));

let sent = false;
createInterface({ input: engine.stdout }).on("line", (line) => {
  const match = /^server password (\S+)\s*$/.exec(line);
  if (match !== null && !sent) {
    sent = true;
    process.stdout.write(`${match[1]}\n`);
  }
});
