// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Claude Code runs this before every shell command (see .claude/settings.json).
// It reads the command from standard input and answers with the guard's
// verdict. If anything goes wrong it refuses, so a broken guard never
// lets a command through unread.

import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import process from "node:process";
import { verdict } from "./agent-guard.ts";

/** A patch larger than this is not read, and so is refused. */
const LARGEST_PATCH = 20_000_000;

function refuse(reason: string): never {
  // Exit code 2 stops the command. Claude Code shows this text as the reason.
  console.error(`Refused by scripts/agent-guard.ts: ${reason}.`);
  process.exit(2);
}

/** The text of a patch file, or undefined if it cannot be read. */
function readPatch(path: string): string | undefined {
  try {
    if (statSync(path).size > LARGEST_PATCH) {
      return undefined;
    }
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

let command: unknown;
try {
  const input = JSON.parse(readFileSync(0, "utf8")) as {
    tool_input?: { command?: unknown };
  };
  command = input.tool_input?.command;
} catch {
  refuse("the guard could not read the command");
}
if (typeof command !== "string") {
  refuse("the guard was not given a command");
}

let branch: string | undefined;
try {
  branch =
    execFileSync("git", ["branch", "--show-current"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim() || undefined;
} catch {
  branch = undefined;
}

const result = verdict(command, branch, readPatch);
if (result.decision === "deny") {
  refuse(result.reason);
}
if (result.decision === "allow") {
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        permissionDecisionReason:
          "Read in full by scripts/agent-guard.ts: part of the task cycle.",
      },
    }),
  );
}
