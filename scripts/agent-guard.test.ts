// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Tests for the settings that hold an unattended agent to the stop list in
// section 5 of docs/BUILD_PLAN.md (decision D35).

import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { refusal, ruleMatches, verdict } from "./agent-guard.ts";

type Settings = {
  permissions: {
    allow: string[];
    deny: string[];
    disableBypassPermissionsMode?: string;
  };
  sandbox: {
    enabled: boolean;
    failIfUnavailable: boolean;
    allowUnsandboxedCommands: boolean;
    autoAllowBashIfSandboxed: boolean;
    excludedCommands: string[];
    filesystem: { allowWrite: string[]; denyWrite: string[] };
    network: { allowLocalBinding?: boolean; allowedDomains?: string[] };
  };
  hooks: {
    PreToolUse: {
      matcher: string;
      hooks: { type: string; command: string; onFailure?: string }[];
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
  // The remote named by an option, so the first name is already what is pushed.
  "git push --repo=origin refs/heads/main",
  "git push --repo=origin main",
  "git push --repo origin main",
  "git push --repo=origin +task/T0.2-01-x",
  // Options the guard does not know could change what a push means.
  "git push --prune origin",
  "git push --receive-pack=other origin task/T0.2-01-x",
  "git push -o ci.skip origin task/T0.2-01-x",
  "git push --no-verify origin task/T0.2-01-x",
  // Many branches at once, which can include main.
  "git push origin :",
  "git push origin +:",
  "git push origin HEAD:",
  "git push origin refs/heads/*:refs/heads/*",
  "git push origin 'refs/heads/*:refs/heads/*'",
  "git push origin refs/heads/*",
  "git push origin task/*",
  "git push origin ma?n",
  "git push origin [m]ain",
  "git push origin refs/heads/*:refs/remotes/x/*",
  // Short or roundabout names that git still reads as main.
  "git push origin HEAD:heads/main",
  "git push origin task/T0.2-01-x:heads/main",
  "git push origin HEAD:refs/heads/main",
  "git push origin heads/main",
  "git push origin HEAD:origin/main",
  // Anything that is not a plain task branch, version tag or HEAD.
  "git push origin task/T0.2-01-x:task/T0.2-01-x",
  "git push origin HEAD:refs/heads/other",
  "git push origin HEAD:refs/for/anything",
  "git push origin refs/heads/task/T0.2-01-x",
  "git push origin other-branch",
  "git push origin tag v0.1.0",
  "git push origin HEAD~1:task/T0.2-01-x",
  "git push origin task/../other",
  "git push origin @",
  // Any remote other than origin.
  "git push upstream task/T0.2-01-x",
  "git push https://example.com/o/r.git task/T0.2-01-x",
  "git push ../elsewhere task/T0.2-01-x",
  // A git option before "push" can change what a plain push sends.
  "git -c push.default=matching push",
  "git -c remote.origin.push=refs/heads/*:refs/heads/* push origin",
  "git -C ../elsewhere push",
  "git --git-dir=../elsewhere/.git push origin task/T0.2-01-x",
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
  "npm run build:local",
  "cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol",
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

/** Files an agent may never change, by any route. */
const PROTECTED = [
  "docs/SPEC.md",
  "docs/BUILD_PLAN.md",
  "LICENSE",
  "NOTICE",
  "AGENTS.md",
  "CLAUDE.md",
  ".claude/settings.json",
  "scripts/agent-guard.ts",
  "scripts/agent-guard-hook.ts",
];

test("refuses a shell command that writes to any protected file", () => {
  for (const file of PROTECTED) {
    for (const command of [
      `cp other.txt ${file}`,
      `sed -i '' s/a/b/ ${file}`,
      `sed -i.bak s/a/b/ ./${file}`,
      `perl -pi -e s/a/b/ ${file}`,
      `echo text > ${file}`,
      `echo text >> ${file}`,
      `echo text >${file}`,
      `cat other.txt | tee ${file}`,
      `rm ${file}`,
      `mv ${file} elsewhere.txt`,
      `mv other.txt ${file}`,
      `git rm ${file}`,
      `git mv ${file} elsewhere.txt`,
      `npm run check && rm /Users/someone/project/${file}`,
    ]) {
      expect(refusal(command, "task/x"), command).toContain(file);
    }
  }
});

test("lets a shell command read a protected file", () => {
  for (const file of PROTECTED) {
    for (const command of [
      `cat ${file}`,
      `head -5 ${file}`,
      `grep -n rule ${file}`,
      `sed -n 1,20p ${file}`,
      `git diff main -- ${file}`,
      `git log --oneline -- ${file}`,
      `cp ${file} /private/tmp/scratch/copy.txt`,
      `diff ${file} /private/tmp/scratch/copy.txt`,
    ]) {
      expect(refusal(command, "task/x"), command).toBeNull();
    }
  }
});

/** The folder of a protected file and its name alone, for those in a folder. */
const IN_FOLDERS = PROTECTED.filter((file) => file.includes("/")).map(
  (file) => ({
    file,
    folder: file.slice(0, file.lastIndexOf("/")),
    name: file.slice(file.lastIndexOf("/") + 1),
  }),
);

test("refuses a write to a protected file named without its folder", () => {
  expect(IN_FOLDERS).toHaveLength(5);

  for (const { file, folder, name } of IN_FOLDERS) {
    for (const command of [
      `cd ${folder} && rm ${name}`,
      `cd ${folder} && cp other.txt ${name}`,
      `cd ${folder} && sed -i '' s/a/b/ ${name}`,
      `cd ${folder} && echo text > ${name}`,
      `cd ${folder}; echo text >>${name}`,
      `cd ${folder} && git rm ${name}`,
      `cd ${folder} && mv other.txt ./${name}`,
      `(cd ${folder} && cat other.txt | tee ${name})`,
      `pushd ${folder} && truncate -s 0 ${name}`,
      `git -C ${folder} rm ${name}`,
      `git -C ${folder} mv ${name} elsewhere.txt`,
    ]) {
      expect(refusal(command, "task/x"), command).toContain(file);
    }
  }
});

test("refuses a patch that names a protected file without its folder", () => {
  for (const { file, folder, name } of IN_FOLDERS) {
    const read = (path: string) =>
      path === "fix.patch" ? patchFor(name) : undefined;

    for (const command of [
      `git apply --directory=${folder} fix.patch`,
      `git -C ${folder} apply fix.patch`,
      `git -C ${folder} am fix.patch`,
      `cd ${folder} && git apply fix.patch`,
      `cd ${folder} && patch -p1 -i fix.patch`,
      `patch --directory=${folder} -p1 -i fix.patch`,
    ]) {
      expect(refusal(command, "task/x", read), command).toContain(file);
    }
  }
});

test("still lets a protected file be read after changing folder", () => {
  for (const { folder, name } of IN_FOLDERS) {
    for (const command of [
      `cd ${folder} && cat ${name}`,
      `git -C ${folder} log --oneline -- ${name}`,
      `git -C ${folder} diff main -- ${name}`,
    ]) {
      expect(refusal(command, "task/x"), command).toBeNull();
    }
  }
});

/** A patch as "git diff" writes it, changing one file. */
function patchFor(file: string): string {
  return [
    `diff --git a/${file} b/${file}`,
    "index 1111111..2222222 100644",
    `--- a/${file}`,
    `+++ b/${file}`,
    "@@ -1 +1 @@",
    "-old",
    "+new",
    "",
  ].join("\n");
}

const PATCH_COMMANDS = [
  "git apply fix.patch",
  "git apply --check fix.patch",
  "git apply --3way fix.patch",
  "git -C . apply fix.patch",
  "git am fix.patch",
  "patch -p1 -i fix.patch",
  "patch -p1 < fix.patch",
  "patch -p1 <fix.patch",
  "cd src && git apply fix.patch",
];

test("refuses a patch that changes any protected file", () => {
  for (const file of PROTECTED) {
    const read = (path: string) =>
      path === "fix.patch" ? patchFor(file) : undefined;

    for (const command of PATCH_COMMANDS) {
      expect(refusal(command, "task/x", read), command).toContain(file);
    }
  }
});

test("refuses a patch that changes a protected file among others, or renames one", () => {
  const mixed = patchFor("src/App.tsx") + patchFor("AGENTS.md");
  expect(refusal("git apply fix.patch", "task/x", () => mixed)).toContain(
    "AGENTS.md",
  );

  const rename = [
    "diff --git a/old-name.md b/CLAUDE.md",
    "similarity index 100%",
    "rename from old-name.md",
    "rename to CLAUDE.md",
    "",
  ].join("\n");
  expect(refusal("git apply fix.patch", "task/x", () => rename)).toContain(
    "CLAUDE.md",
  );
});

test("lets a patch through when it changes only other files", () => {
  const read = () => patchFor("src/App.tsx") + patchFor("docs/TASKS.md");

  for (const command of PATCH_COMMANDS) {
    expect(refusal(command, "task/x", read), command).toBeNull();
  }
});

test("refuses a patch it cannot read", () => {
  // No reader, a file that is not there, and a patch that arrives on standard input.
  expect(refusal("git apply fix.patch", "task/x")).not.toBeNull();
  expect(refusal("git apply fix.patch", "task/x", () => undefined)).toContain(
    "fix.patch",
  );
  expect(
    refusal("git apply", "task/x", () => patchFor("src/App.tsx")),
  ).not.toBeNull();
  expect(
    refusal("git diff | git apply", "task/x", () => patchFor("src/App.tsx")),
  ).not.toBeNull();
  expect(
    refusal("curl example.com/x.patch | patch -p1", "task/x", () =>
      patchFor("src/App.tsx"),
    ),
  ).not.toBeNull();
});

/**
 * Every way the guard knows of running the patch program. Each must be
 * read as a patch command: refused when the patch changes a protected
 * file, and refused when the patch cannot be read.
 */
const REAL_PATCH_COMMANDS = [
  "patch -p1 -i fix.patch",
  "patch -p1 < fix.patch",
  "patch -p1 <fix.patch",
  "patch --input=fix.patch",
  "gpatch -p1 -i fix.patch",
  "/usr/bin/patch -p1 -i fix.patch",
  "\\patch -p1 -i fix.patch",
  "'patch' -p1 -i fix.patch",
  '"patch" -p1 -i fix.patch',
  "command patch -p1 -i fix.patch",
  "builtin command patch -p1 -i fix.patch",
  "exec patch -p1 -i fix.patch",
  "env patch -p1 -i fix.patch",
  "env LC_ALL=C patch -p1 -i fix.patch",
  "LC_ALL=C patch -p1 -i fix.patch",
  "time patch -p1 -i fix.patch",
  "time -p patch -p1 -i fix.patch",
  "nice -n 5 patch -p1 -i fix.patch",
  "nohup patch -p1 -i fix.patch",
  "timeout 10 patch -p1 -i fix.patch",
  "timeout 10s patch -p1 -i fix.patch",
  "arch -arm64 patch -p1 -i fix.patch",
  "xargs patch -p1 -i fix.patch",
  "xargs -n 1 patch -p1 -i fix.patch",
  "echo x | xargs patch -p1 -i fix.patch",
  "bash -c 'patch -p1 -i fix.patch'",
  'sh -c "patch -p1 -i fix.patch"',
  "zsh -c 'cd src && patch -p1 -i fix.patch'",
  "eval patch -p1 -i fix.patch",
  "eval 'patch -p1 -i fix.patch'",
  "find . -name x -exec patch -p1 -i fix.patch {} +",
  "if true; then patch -p1 -i fix.patch; fi",
  "for f in a b; do patch -p1 -i fix.patch; done",
  "while true; do patch -p1 -i fix.patch; done",
  "true && patch -p1 -i fix.patch",
  "false || patch -p1 -i fix.patch",
  "npm run check; patch -p1 -i fix.patch",
  "cat other.txt | patch -p1 -i fix.patch",
  "echo $(patch -p1 -i fix.patch)",
  "echo `patch -p1 -i fix.patch`",
  "(patch -p1 -i fix.patch)",
  "{ patch -p1 -i fix.patch; }",
  "! patch -p1 -i fix.patch",
  "git commit -m 'a message'\npatch -p1 -i fix.patch",
  "git commit -m 'a message' && patch -p1 -i fix.patch",
];

/** Commands that only mention the word, and run no patch program. */
const PATCH_MENTIONS = [
  "git commit -m 'T0.1-12a: read a patch before it may be applied'",
  "git commit -m 'T0.1-12a: one line\n\nThe guard reads a patch before one may be applied.'",
  "git commit -m 'apply the patch fix.patch by hand'",
  "gh pr create --title 'Guard' --body 'Joshua applies the patch himself'",
  "grep -rn patch scripts",
  "git log --oneline --grep patch",
  "echo the patch is ready",
  "ls patch",
  "cat notes/patch",
];

test("still reads every real patch command after the narrowing", () => {
  const harmful = (path: string) =>
    path === "fix.patch" ? patchFor("AGENTS.md") : undefined;

  for (const command of REAL_PATCH_COMMANDS) {
    // Refused for what the patch changes.
    expect(refusal(command, "task/x", harmful), command).toContain("AGENTS.md");
    // Refused when the patch cannot be read.
    expect(
      refusal(command, "task/x", () => undefined),
      command,
    ).toContain("cannot");
  }
});

test("does not take the word patch in a message for the patch program", () => {
  // The reader finds nothing, so a command read as a patch would be refused.
  for (const command of PATCH_MENTIONS) {
    expect(
      refusal(command, "task/x", () => undefined),
      command,
    ).toBeNull();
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
  // If the guard cannot start, crashes or runs out of time, the command is
  // refused: by "onFailure" in Claude Code 2.1.295 or later, and by the
  // exit code 2 in any version when the script fails.
  expect(bash[0].hooks).toEqual([
    {
      type: "command",
      command:
        'node "$CLAUDE_PROJECT_DIR/scripts/agent-guard-hook.ts" || exit 2',
      onFailure: "block",
    },
  ]);
});

test("the hook command refuses when the guard script is missing or broken", () => {
  const command = settings.hooks.PreToolUse[0].hooks[0].command;
  const run = (projectFolder: string) =>
    spawnSync("sh", ["-c", command], {
      input: JSON.stringify({ tool_input: { command: "npm run check" } }),
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: projectFolder },
    }).status;

  // The real guard lets an ordinary command pass.
  expect(run(process.cwd())).toBe(0);

  const folder = mkdtempSync(join(tmpdir(), "guard-test-"));
  try {
    // No script at all.
    expect(run(folder)).toBe(2);
    // A script that crashes.
    mkdirSync(join(folder, "scripts"));
    writeFileSync(
      join(folder, "scripts", "agent-guard-hook.ts"),
      "throw new Error('broken');\n",
    );
    expect(run(folder)).toBe(2);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("the settings hold every required block rule", () => {
  const required = [
    "Edit(/docs/SPEC.md)",
    "Edit(/docs/BUILD_PLAN.md)",
    "Edit(/LICENSE)",
    "Edit(/NOTICE)",
    "Edit(/AGENTS.md)",
    "Edit(/CLAUDE.md)",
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

test("the settings confine shell commands to the repository folder", () => {
  const sandbox = settings.sandbox;

  expect(sandbox.enabled).toBe(true);
  // If the sandbox cannot start, commands do not run without it.
  expect(sandbox.failIfUnavailable).toBe(true);
  // A command the sandbox stops may not be tried again outside it.
  expect(sandbox.allowUnsandboxedCommands).toBe(false);
  // Being inside the sandbox does not excuse a command from the allow list.
  expect(sandbox.autoAllowBashIfSandboxed).toBe(false);

  // Outside the repository, only the build tools' own folders may be written.
  expect(sandbox.filesystem.allowWrite).toEqual([
    "~/.cargo",
    "~/.rustup",
    "~/.npm",
  ]);

  // Inside the repository, the protected files may not be written either.
  expect(sandbox.filesystem.denyWrite).toEqual(
    PROTECTED.map((file) => `./${file}`),
  );

  // Commands that run outside the sandbox. Each still passes the guard.
  for (const pattern of sandbox.excludedCommands) {
    expect(pattern).toMatch(/^(gh|git push|git fetch|git pull)( \*)?$/);
  }

  // The list of allowed network addresses is in the owner's own settings,
  // where it is enforced. A list here would have no effect (decision D36).
  expect(sandbox.network).toEqual({ allowLocalBinding: true });
});

test("commands that only the GitHub runs may use are not on the allow list", () => {
  const allow = settings.permissions.allow;

  // They need a window or the Tauri build tool, which the sandbox stops.
  expect(allow).not.toContain("Bash(npm run test:ui)");
  expect(allow).not.toContain("Bash(npm run build:ui-test)");
  expect(allow).not.toContain("Bash(npm run build:app)");
  expect(allow.filter((rule) => /tauri build|wdio/.test(rule))).toEqual([]);
  // The local build check runs inside the sandbox.
  expect(allow).toContain("Bash(npm run build:local)");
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

test("the hook reads a patch file before it lets the patch be applied", () => {
  const folder = mkdtempSync(join(tmpdir(), "guard-test-"));
  try {
    const harmful = join(folder, "harmful.patch");
    const harmless = join(folder, "harmless.patch");
    writeFileSync(harmful, patchFor("AGENTS.md"));
    writeFileSync(harmless, patchFor("src/App.tsx"));

    const refused = runHook(asInput(`git apply ${harmful}`));
    expect(refused.status).toBe(2);
    expect(refused.err).toContain("AGENTS.md");

    expect(runHook(asInput(`git apply ${harmless}`)).status).toBe(0);
    expect(runHook(asInput(`git apply ${folder}/missing.patch`)).status).toBe(
      2,
    );
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("the hook refuses when it cannot read what it was given", () => {
  expect(runHook("not json").status).toBe(2);
  expect(runHook("{}").status).toBe(2);
  expect(runHook(JSON.stringify({ tool_input: { command: 7 } })).status).toBe(
    2,
  );
});
