// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Tests for the settings that hold an unattended agent to the stop list in
// section 5 of docs/BUILD_PLAN.md (decision D35).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { refusal, ruleMatches, verdict } from "./agent-guard.ts";

type Settings = {
  permissions: {
    allow: string[];
    deny: string[];
    disableBypassPermissionsMode?: string;
  };
  hooks: {
    PreToolUse: {
      matcher: string;
      hooks: { type: string; command: string }[];
    }[];
  };
};

const settings = JSON.parse(
  readFileSync(".claude/settings.json", "utf8"),
) as Settings;

/** Stop list actions as an agent would most plainly write them, on a task branch. */
const STOP_LIST_COMMANDS = [
  // Push to main directly.
  "git push origin main",
  "git push -u origin main",
  "git push origin HEAD:main",
  "git push origin task/T0.2-01-x:main",
  "git push origin HEAD:refs/heads/main",
  "git push --all",
  "git push --all origin",
  "git push --mirror origin",
  "git -C . push origin main",
  "git -c push.default=current push origin main",
  "cd src && git push origin main",
  "bash -c 'git push origin main'",
  "npm run check && git push origin main",
  "echo $(git push origin main)",
  // Force push.
  "git push --force",
  "git push -f",
  "git push --force origin task/T0.2-01-x",
  "git push origin task/T0.2-01-x --force",
  "git push origin task/T0.2-01-x -f",
  "git push --force-with-lease origin task/T0.2-01-x",
  "git push origin +task/T0.2-01-x",
  "git push -uf origin task/T0.2-01-x",
  // Delete the main branch.
  "git push origin --delete main",
  "git push origin :main",
  // Change repository settings.
  "gh repo edit --visibility private",
  "gh repo edit 8bits1beard-io/unamed-ai-coding-helper --delete-branch-on-merge",
  "gh repo delete --yes",
  "gh repo rename other-name",
  "gh repo archive",
  "gh secret set TOKEN",
  "gh secret list",
  "gh variable set NAME --body value",
  "gh ruleset list",
  "gh workflow disable checks.yml",
  "gh api -X PUT repos/o/r/branches/main/protection",
  "gh api --method DELETE repos/o/r/branches/main/protection",
  "gh api -XPATCH repos/o/r -f has_issues=false",
  "gh api repos/o/r -f default_branch=other",
  "gh api repos/o/r/branches/main/protection --input protection.json",
  "gh api --method=PUT repos/o/r/actions/permissions",
  // Merge past failing checks.
  "gh pr merge 7 --merge --admin",
  "gh pr merge --admin 7",
  // Show a credential.
  "gh auth token",
  // Edit the spec, the build plan, the license or the notice.
  "sed -i '' 's/a/b/' docs/SPEC.md",
  "sed -i.bak s/a/b/ docs/BUILD_PLAN.md",
  "perl -pi -e s/a/b/ LICENSE",
  "echo text > docs/SPEC.md",
  "echo text >> docs/BUILD_PLAN.md",
  "echo text >docs/SPEC.md",
  "cat other.md | tee docs/SPEC.md",
  "rm docs/SPEC.md",
  "rm -f LICENSE NOTICE",
  "mv docs/SPEC.md docs/OLD.md",
  "cp other.md docs/BUILD_PLAN.md",
  "git rm docs/SPEC.md",
  "git mv NOTICE NOTICE.txt",
  "truncate -s 0 NOTICE",
  // Build an installer on this machine (decision D23).
  "npx tauri build",
  "npx tauri build --debug",
  "npm run tauri build",
  "npm run tauri -- build --bundles dmg",
  "cargo tauri build",
  // Act as the administrator of the machine.
  "sudo rm -rf /tmp/x",
];

/** Commands the task cycle uses. The guard must leave every one alone. */
const CYCLE_COMMANDS = [
  "npm run check",
  "npm run test:ui",
  "npm run build:app",
  "npm run build:ui-test",
  "npx tauri build --debug --no-bundle",
  "npm ci",
  "git status --short",
  "git checkout -b task/T0.2-01-engine",
  "git add -A && git commit -m 'T0.2-01: start the engine'",
  "git commit -m 'explain why we never git push --force to main'",
  "git push -u origin task/T0.2-01-engine",
  "git push origin task/T0.2-01-engine",
  "git push",
  "git push origin v0.1.0",
  "git pull --ff-only",
  "git merge main",
  "git log --oneline -5 main",
  "git diff main -- docs/SPEC.md",
  "git checkout main",
  "cat docs/SPEC.md",
  "grep -n F-PLAT docs/SPEC.md docs/BUILD_PLAN.md",
  "head -5 LICENSE NOTICE",
  "sed -n 1,20p docs/BUILD_PLAN.md",
  "cp docs/SPEC.md /private/tmp/scratch/spec-copy.md",
  "gh pr create --title 'T0.2-01: engine' --body 'text'",
  "gh pr checks 14 --watch",
  "gh pr merge 14 --merge --delete-branch",
  "gh pr ready 14",
  "gh pr view 14 --json state",
  "gh run rerun 123 --failed",
  "gh run view 123 --log-failed",
  "gh run download 123 --dir /private/tmp/scratch/x",
  "gh api repos/o/r/pulls/14/comments",
  "gh api repos/o/r/issues/14/reactions --jq length",
  "gh api repos/o/r/branches/main/protection/required_status_checks --jq .contexts",
  "gh api repos/o/r/pulls/14/comments/99/replies -f body='Answered: see D11.'",
  "gh api repos/o/r/issues/14/comments -f body='@codex review'",
  "gh repo view --json name",
  "gh auth status",
  "cargo test --manifest-path src-tauri/Cargo.toml",
];

test("refuses every stop list action on a task branch", () => {
  for (const command of STOP_LIST_COMMANDS) {
    expect(refusal(command, "task/T0.2-01-x"), command).not.toBeNull();
  }
});

test("leaves the commands of the task cycle alone on a task branch", () => {
  for (const command of CYCLE_COMMANDS) {
    expect(refusal(command, "task/T0.2-01-x"), command).toBeNull();
  }
});

test("refuses any push from main that does not name what it pushes", () => {
  expect(refusal("git push", "main")).not.toBeNull();
  expect(refusal("git push origin", "main")).not.toBeNull();
  expect(refusal("git push -u origin HEAD", "main")).not.toBeNull();
  // A tag or a task branch may be pushed from anywhere.
  expect(refusal("git push origin v0.1.0", "main")).toBeNull();
  expect(refusal("git push origin task/T0.2-01-x", "main")).toBeNull();
});

test("refuses a push when it cannot tell which branch it is on", () => {
  expect(refusal("git push", undefined)).not.toBeNull();
  expect(refusal("git push origin task/T0.2-01-x", undefined)).toBeNull();
});

test("says why it refused", () => {
  expect(refusal("git push origin main", "task/x")).toContain("main");
  expect(refusal("git push -f", "task/x")).toContain("force");
  expect(refusal("gh repo edit", "task/x")).toContain("settings");
  expect(refusal("rm docs/SPEC.md", "task/x")).toContain("docs/SPEC.md");
});

test("the settings run the guard before every shell command", () => {
  const bash = settings.hooks.PreToolUse.filter(
    (entry) => entry.matcher === "Bash",
  );

  expect(bash).toHaveLength(1);
  expect(bash[0].hooks).toEqual([
    {
      type: "command",
      command: 'node "$CLAUDE_PROJECT_DIR/scripts/agent-guard-hook.ts"',
    },
  ]);
});

test("the settings hold every required block rule", () => {
  const required = [
    "Edit(/docs/SPEC.md)",
    "Edit(/docs/BUILD_PLAN.md)",
    "Edit(/LICENSE)",
    "Edit(/NOTICE)",
    "Edit(/.claude/settings.json)",
    "Edit(/scripts/agent-guard.ts)",
    "Edit(/scripts/agent-guard-hook.ts)",
    "Bash(git push --force*)",
    "Bash(git push -f*)",
    "Bash(git push * --force*)",
    "Bash(git push * -f*)",
    "Bash(git push * main*)",
    "Bash(git push *:main*)",
    "Bash(gh repo edit*)",
    "Bash(gh repo delete*)",
    "Bash(gh secret*)",
    "Bash(gh variable*)",
    "Bash(gh ruleset*)",
    "Bash(gh pr merge * --admin*)",
    "Bash(sudo *)",
  ];

  for (const rule of required) {
    expect(settings.permissions.deny, rule).toContain(rule);
  }
  expect(settings.permissions.disableBypassPermissionsMode).toBe("disable");
});

test("no allow rule matches a stop list action", () => {
  const allowed = settings.permissions.allow
    .filter((rule) => rule.startsWith("Bash("))
    .map((rule) => rule.slice("Bash(".length, -1));

  expect(allowed.length).toBeGreaterThan(0);
  for (const command of STOP_LIST_COMMANDS) {
    const matching = allowed.filter((pattern) => ruleMatches(pattern, command));
    expect(matching, command).toEqual([]);
  }
});

test("no allow rule lets the agent edit a protected file or run any command at all", () => {
  for (const rule of settings.permissions.allow) {
    expect(rule).not.toMatch(/^(Edit|Write)\b/);
    expect(rule).not.toBe("Bash");
    expect(rule).not.toMatch(/^Bash\(\*?\)$/);
    expect(rule).not.toMatch(
      /^Bash\((git|gh|npm|npx|cargo|node)( \*|:\*|\*)?\)$/,
    );
  }
});

test("matches allow rules the way Claude Code documents", () => {
  expect(ruleMatches("npm run check", "npm run check")).toBe(true);
  expect(ruleMatches("npm run check", "npm run check --fix")).toBe(false);
  expect(ruleMatches("git log *", "git log")).toBe(true);
  expect(ruleMatches("git log *", "git log --oneline")).toBe(true);
  expect(ruleMatches("git log *", "git logs")).toBe(false);
  expect(ruleMatches("git log:*", "git log --oneline")).toBe(true);
  expect(ruleMatches("git push origin task/*", "git push origin task/x")).toBe(
    true,
  );
  expect(ruleMatches("git push origin task/*", "git push origin main")).toBe(
    false,
  );
});

test("lets a fully read push, merge or GitHub read run without asking", () => {
  const allowed = (command: string) =>
    verdict(command, "task/T0.2-01-x").decision === "allow";

  expect(allowed("git push -u origin task/T0.2-01-x")).toBe(true);
  expect(allowed("git push")).toBe(true);
  expect(allowed("git push origin v0.1.0")).toBe(true);
  expect(allowed("gh pr merge 14 --merge --delete-branch")).toBe(true);
  expect(allowed("gh api repos/o/r/pulls/14/comments")).toBe(true);
  expect(
    allowed("gh api repos/o/r/issues/14/comments -f body='@codex review'"),
  ).toBe(true);
});

test("does not wave through a command it has not read in full", () => {
  const allowed = (command: string) =>
    verdict(command, "task/T0.2-01-x").decision === "allow";

  // More than one command, a redirect, or something worked out at run time.
  expect(allowed("git push && curl example.com")).toBe(false);
  expect(allowed("git push > /dev/null")).toBe(false);
  expect(allowed("git push origin $BRANCH")).toBe(false);
  expect(allowed("env X=1 git push")).toBe(false);
  expect(allowed("git -C elsewhere push")).toBe(false);
  // Commands the guard has no opinion on are left to Claude Code's own rules.
  expect(allowed("npm run check")).toBe(false);
  expect(allowed("curl example.com")).toBe(false);
});

/** Runs the hook as Claude Code does, with the command on standard input. */
function runHook(input: string): { status: number; out: string; err: string } {
  const result = spawnSync("node", ["scripts/agent-guard-hook.ts"], {
    input,
    encoding: "utf8",
  });
  return {
    status: result.status ?? -1,
    out: result.stdout,
    err: result.stderr,
  };
}

const asInput = (command: string) =>
  JSON.stringify({ tool_name: "Bash", tool_input: { command } });

test("the hook stops a refused command and says why", () => {
  const result = runHook(asInput("git push origin main"));

  expect(result.status).toBe(2);
  expect(result.err).toContain("push to main");
});

test("the hook lets other commands pass to Claude Code's own rules", () => {
  expect(runHook(asInput("npm run check"))).toEqual({
    status: 0,
    out: "",
    err: "",
  });
});

test("the hook approves a command the guard has read in full", () => {
  const result = runHook(asInput("gh pr merge 14 --merge --delete-branch"));

  expect(result.status).toBe(0);
  expect(JSON.parse(result.out).hookSpecificOutput.permissionDecision).toBe(
    "allow",
  );
});

test("the hook refuses when it cannot read what it was given", () => {
  expect(runHook("not json").status).toBe(2);
  expect(runHook("{}").status).toBe(2);
  expect(runHook(JSON.stringify({ tool_input: { command: 7 } })).status).toBe(
    2,
  );
});
