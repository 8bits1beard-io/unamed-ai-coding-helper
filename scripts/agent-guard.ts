// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The guard that reads every shell command an agent is about to run and
// refuses the ones on the stop list in section 5 of docs/BUILD_PLAN.md
// (decision D35). Claude Code runs it through agent-guard-hook.ts.
//
// Claude Code's own block rules match the plain form of a command and miss
// others, such as options in another order. The guard reads the words of
// the command instead. It is a seat belt, not a wall: a command built to
// hide what it does can get past it. Branch protection on GitHub is the
// wall for pushes and merges.

/** What the guard says about one command. */
export type Verdict =
  | { decision: "deny"; reason: string }
  // Safe and part of the task cycle, so it may run without asking.
  | { decision: "allow" }
  // Not the guard's business. Claude Code's own rules decide.
  | { decision: "none" };

/**
 * Gives the text of a patch file, or undefined if it cannot be read. The
 * guard uses it to see which files a patch would change.
 */
export type PatchReader = (path: string) => string | undefined;

/**
 * Files an agent may never change: the documents that define the work, the
 * rules agents follow, and the settings and guard that hold agents to those
 * rules. Each path is from the top of the repository.
 */
const PROTECTED_FILES = [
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

/** Commands that change or remove the files they are given. */
const WRITERS = new Set([
  "rm",
  "mv",
  "tee",
  "truncate",
  "dd",
  "shred",
  "unlink",
]);

const PROTECTED_BRANCHES = new Set(["main", "master"]);

/**
 * The only options a push may carry. None of them changes where the push
 * goes or what it overwrites. A push with any other option is refused.
 */
const KNOWN_PUSH_OPTIONS = new Set([
  "-u",
  "--set-upstream",
  "--tags",
  "--follow-tags",
  "-n",
  "--dry-run",
  "-v",
  "--verbose",
  "-q",
  "--quiet",
  "--progress",
  "--porcelain",
  "--atomic",
  "-d",
  "--delete",
]);

/**
 * The only names a push may carry after the remote: a task branch, a
 * version tag such as v0.1.0, or HEAD. No colon, so nothing is pushed
 * under another name.
 */
const PLAIN_PUSH_NAME =
  /^(HEAD|v\d+\.\d+\.\d+(-[A-Za-z0-9.]+)?|task\/[A-Za-z0-9_-]+(\.?[A-Za-z0-9_-]+)*)$/;

/** Splits a command line into its simple commands. Quotes are not special, on purpose. */
function segments(command: string): string[] {
  return command
    .split(/&&|\|\||[;|&\n()`]|\$\(/)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== "");
}

/** The words of one simple command, without quotes. */
function words(segment: string): string[] {
  return segment
    .split(/\s+/)
    .map((word) => word.replace(/^['"]+|['"]+$/g, ""))
    .filter((word) => word !== "");
}

/** The last part of a path, so that /usr/bin/git counts as git. */
function program(word: string): string {
  return word.slice(word.lastIndexOf("/") + 1);
}

/** Each protected file by its name alone, without its folder. */
const PROTECTED_NAMES = new Map(
  PROTECTED_FILES.map((file) => [program(file), file]),
);

/**
 * The protected file a path names, if it names one. Only the file's own
 * name is compared, not its folder, because a command can be run from
 * inside the folder ("cd docs", "git -C docs") and then names the file
 * without it. So any file called SPEC.md or settings.json counts, wherever
 * it is. That refuses a little too much, which is the safe side.
 */
function isProtectedFile(word: string): string | undefined {
  return PROTECTED_NAMES.get(program(word));
}

/** Words that run the command that follows them, or lead into it in a shell script. */
const LEAD_INS = new Set([
  "env",
  "command",
  "builtin",
  "exec",
  "eval",
  "time",
  "nice",
  "nohup",
  "timeout",
  "stdbuf",
  "caffeinate",
  "arch",
  "doas",
  "setsid",
  "gtimeout",
  "gnice",
  "busybox",
  "xargs",
  "sh",
  "bash",
  "zsh",
  "dash",
  "then",
  "do",
  "else",
  "elif",
  "if",
  "while",
  "until",
  "{",
  "!",
]);

/**
 * Where a program is actually being run in a simple command, or -1. A word
 * that merely equals the program's name, as in a sentence passed to another
 * command, does not count. The program counts when it is the first word,
 * or when everything before it only leads into it: settings such as X=1,
 * options, numbers, and words such as "env", "xargs" or "bash -c". It also
 * counts straight after the -exec of a "find" command.
 */
function runsAt(list: string[], names: string[]): number {
  for (const [index, word] of list.entries()) {
    // A backslash before a name, as in \patch, runs the same program.
    if (!names.includes(program(word).replaceAll("\\", ""))) {
      continue;
    }
    const leadsIn = list
      .slice(0, index)
      .every(
        (before) =>
          LEAD_INS.has(program(before)) ||
          /^[A-Za-z_][A-Za-z0-9_]*=/.test(before) ||
          before.startsWith("-") ||
          /^\d+[a-z]?$/.test(before),
      );
    const afterExec = ["-exec", "-execdir", "-ok", "-okdir"].includes(
      list[index - 1] ?? "",
    );
    if (leadsIn || afterExec) {
      return index;
    }
  }
  return -1;
}

/** The first protected file that the text of a patch would change, if any. */
function protectedFileInPatch(patch: string): string | undefined {
  for (const line of patch.split("\n")) {
    const named =
      /^diff --git (\S+) (\S+)/.exec(line)?.slice(1) ??
      /^(?:---|\+\+\+) (\S+)/.exec(line)?.slice(1) ??
      /^rename (?:from|to) (\S+)/.exec(line)?.slice(1) ??
      /^copy (?:from|to) (\S+)/.exec(line)?.slice(1) ??
      [];
    for (const name of named) {
      // "git diff" writes a/ and b/ before each path.
      const file =
        isProtectedFile(name) ?? isProtectedFile(name.replace(/^[ab]\//, ""));
      if (file !== undefined) {
        return file;
      }
    }
  }
  return undefined;
}

/**
 * Why a command that applies a patch is refused, or null. `list` holds the
 * words after the command name. A patch that cannot be read is refused,
 * because nobody can say what it changes.
 */
function patchRefusal(list: string[], readPatch: PatchReader): string | null {
  const files: string[] = [];
  for (const [index, word] of list.entries()) {
    const before = list[index - 1] ?? "";
    if (word === "<" || word === "-i" || word === "--input") {
      continue;
    }
    if (word.startsWith("<")) {
      files.push(word.slice(1));
    } else if (word.startsWith("--input=")) {
      files.push(word.slice("--input=".length));
    } else if (!word.startsWith("-") || before === "<") {
      files.push(word);
    }
  }

  if (files.length === 0) {
    return "this patch does not come from a file, so the guard cannot see what it changes";
  }
  for (const path of files) {
    const patch = readPatch(path);
    if (patch === undefined) {
      return `the guard cannot read the patch "${path}", so it cannot see what it changes`;
    }
    const file = protectedFileInPatch(patch);
    if (file !== undefined) {
      return `this patch changes ${file}, which may not be changed by an agent`;
    }
  }
  return null;
}

/** Why a push is refused, or null. `list` holds the words after "push". */
function pushRefusal(
  list: string[],
  branch: string | undefined,
): string | null {
  const options = list.filter((word) => word.startsWith("-"));
  const names = list.filter((word) => !word.startsWith("-"));

  for (const option of options) {
    const short = /^-[A-Za-z]+$/.test(option) ? option.slice(1) : "";
    if (option.startsWith("--force") || short.includes("f")) {
      return "a force push is on the stop list";
    }
    if (
      option === "--all" ||
      option === "--mirror" ||
      option === "--branches"
    ) {
      return `"git push ${option}" would push main directly, which is on the stop list`;
    }
  }

  // Any other option could change what the push means, for example by
  // naming the remote, so that the first name is already what is pushed.
  // The guard refuses what it cannot read.
  const unknown = options.find((option) => !KNOWN_PUSH_OPTIONS.has(option));
  if (unknown !== undefined) {
    return `the guard does not know the push option "${unknown}", so it cannot tell what this push does`;
  }

  // The first name is the remote. The rest say what is pushed. Every name
  // is checked all the same, in case the first is not a remote after all.
  const pushed = names.slice(1);
  for (const refspec of names) {
    if (refspec.startsWith("+")) {
      return "a force push is on the stop list";
    }
    if (/[*?[\]]/.test(refspec)) {
      return "a push that names branches with a wildcard could push main, which is on the stop list";
    }
    const target = refspec.slice(refspec.lastIndexOf(":") + 1);
    // ":" alone, or anything ending in ":", pushes every branch that has
    // the same name on both sides, and main is one of them.
    if (target === "") {
      return "a push of all matching branches would push main, which is on the stop list";
    }
    // Git accepts short forms such as heads/main, so only the last part
    // of the name is compared.
    if (PROTECTED_BRANCHES.has(target.slice(target.lastIndexOf("/") + 1))) {
      return "a push to main is on the stop list. Open a pull request instead";
    }
    if (
      target === "HEAD" &&
      (branch === undefined || PROTECTED_BRANCHES.has(branch))
    ) {
      return "a push to main is on the stop list. Open a pull request instead";
    }
  }

  // Past the refusals above, a push may only take one of the plain forms
  // the task cycle uses. Git has more ways to name what is pushed than the
  // guard can follow, so anything else is refused rather than guessed at.
  if (names.length > 0 && names[0] !== "origin") {
    return `the guard only knows pushes to "origin", not to "${names[0]}"`;
  }
  const unusual = pushed.find((name) => !PLAIN_PUSH_NAME.test(name));
  if (unusual !== undefined) {
    return `the guard cannot tell what pushing "${unusual}" does. A push may name a task branch, a version tag or HEAD`;
  }

  if (pushed.length === 0) {
    if (branch === undefined) {
      return "this push does not say what it pushes, and the current branch is not known";
    }
    if (PROTECTED_BRANCHES.has(branch)) {
      return "a push to main is on the stop list. Open a pull request instead";
    }
  }
  return null;
}

/** Whether a "gh api" call only reads. */
function ghApiWrites(list: string[]): { writes: boolean; path: string } {
  let method: string | undefined;
  let hasFields = false;
  let path = "";

  for (let index = 0; index < list.length; index += 1) {
    const word = list[index];
    if (word === "-X" || word === "--method") {
      method = list[index + 1];
      index += 1;
    } else if (word.startsWith("--method=")) {
      method = word.slice("--method=".length);
    } else if (/^-X.+/.test(word)) {
      method = word.slice(2);
    } else if (
      ["-f", "-F", "--field", "--raw-field", "--input"].includes(word) ||
      /^(--field|--raw-field|--input)=/.test(word) ||
      /^-[fF].+/.test(word)
    ) {
      hasFields = true;
    } else if (!word.startsWith("-") && path === "") {
      path = word;
    }
  }

  const writes =
    method === undefined ? hasFields : method.toUpperCase() !== "GET";
  return { writes, path };
}

/** A comment or a reply on a pull request, which the task cycle needs. */
function isComment(path: string): boolean {
  return /^\/?repos\/[^/]+\/[^/]+\/(issues\/\d+\/comments|pulls\/\d+\/comments(\/\d+\/replies)?)$/.test(
    path,
  );
}

/**
 * Where the git command word is, such as "push" in "git -C . push", or -1.
 * Only options, and the values of -C and -c, may come before it.
 */
function gitCommandAt(list: string[], git: number): number {
  for (let index = git + 1; index < list.length; index += 1) {
    const word = list[index];
    if (word === "-C" || word === "-c") {
      index += 1;
    } else if (!word.startsWith("-")) {
      return index;
    }
  }
  return -1;
}

/** The verdict on one simple command. */
function judge(
  segment: string,
  branch: string | undefined,
  readPatch: PatchReader,
): Verdict {
  const list = words(segment);
  const programs = list.map(program);
  const deny = (reason: string): Verdict => ({ decision: "deny", reason });

  if (programs.includes("sudo")) {
    return deny(
      "sudo acts outside the repository folder, which is on the stop list",
    );
  }

  // Protected files: a redirect into one, or a command that changes one.
  for (const [index, word] of list.entries()) {
    const redirect = /^\d*>{1,2}(.*)$/.exec(word);
    const target = redirect ? redirect[1] || list[index + 1] || "" : "";
    const file = isProtectedFile(target);
    if (file !== undefined) {
      return deny(`${file} may not be changed by an agent`);
    }
  }
  const named = list.map(isProtectedFile).filter((file) => file !== undefined);
  if (named.length > 0) {
    const first = programs[0];
    const inPlace =
      (programs.includes("sed") || programs.includes("perl")) &&
      list.some(
        (word) => /^-[A-Za-z]*i/.test(word) || word.startsWith("--in-place"),
      );
    const gitChange =
      programs.includes("git") && (list.includes("rm") || list.includes("mv"));
    // "cp a b" and "install a b" write to the last name only.
    const copiedOver =
      (first === "cp" || first === "install") &&
      isProtectedFile(list[list.length - 1]) !== undefined;
    if (
      programs.some((name) => WRITERS.has(name)) ||
      inPlace ||
      gitChange ||
      copiedOver
    ) {
      const changed = copiedOver
        ? isProtectedFile(list[list.length - 1])
        : named[0];
      return deny(`${changed} may not be changed by an agent`);
    }
  }

  // An installer may be built by the GitHub runs only (decision D23).
  const tauri = programs.indexOf("tauri");
  if (
    tauri !== -1 &&
    list.slice(tauri).includes("build") &&
    !list.includes("--no-bundle")
  ) {
    return deny(
      'installers are built by the GitHub runs only. Use "npm run build:local" (decisions D23 and D36)',
    );
  }

  // A patch can change any file, so the guard reads it first.
  const patchProgram = runsAt(list, ["patch", "gpatch"]);
  if (patchProgram !== -1) {
    const reason = patchRefusal(list.slice(patchProgram + 1), readPatch);
    if (reason !== null) {
      return deny(reason);
    }
  }

  const git = programs.indexOf("git");
  if (git !== -1) {
    const at = gitCommandAt(list, git);
    const gitCommand = at === -1 ? "" : list[at];

    if (gitCommand === "apply" || gitCommand === "am") {
      const reason = patchRefusal(list.slice(at + 1), readPatch);
      if (reason !== null) {
        return deny(reason);
      }
    }
    if (gitCommand === "push") {
      // An option before "push" can point git at another folder or change
      // a setting, such as which branches a plain push sends.
      if (at !== git + 1) {
        return deny(
          'the guard cannot tell what a push does when git is given options before "push"',
        );
      }
      const reason = pushRefusal(list.slice(at + 1), branch);
      if (reason !== null) {
        return deny(reason);
      }
      return git === 0 && at === 1
        ? { decision: "allow" }
        : { decision: "none" };
    }
  }

  const gh = programs.indexOf("gh");
  if (gh !== -1) {
    const [group, action] = list.slice(gh + 1);
    const rest = list.slice(gh + 1);

    if (
      (group === "repo" &&
        [
          "edit",
          "delete",
          "rename",
          "archive",
          "unarchive",
          "deploy-key",
          "autolink",
        ].includes(action)) ||
      ["secret", "variable", "ruleset"].includes(group) ||
      (group === "workflow" && ["enable", "disable"].includes(action))
    ) {
      return deny("changing repository settings is on the stop list");
    }
    if (group === "auth" && action !== "status") {
      return deny("an agent does not read or change the GitHub sign-in");
    }
    if (group === "pr" && action === "merge") {
      if (rest.includes("--admin")) {
        return deny("merging past the required checks is on the stop list");
      }
      return gh === 0 ? { decision: "allow" } : { decision: "none" };
    }
    if (group === "api") {
      const { writes, path } = ghApiWrites(rest.slice(1));
      if (writes && !isComment(path)) {
        return deny(
          "this GitHub request changes something other than a comment. " +
            "Changing repository settings is on the stop list",
        );
      }
      return gh === 0 ? { decision: "allow" } : { decision: "none" };
    }
  }

  return { decision: "none" };
}

/**
 * The verdict on a whole command line. One refused part refuses all of it.
 * It is allowed outright only if it is a single plain command that the
 * guard has read in full.
 */
export function verdict(
  command: string,
  branch: string | undefined,
  readPatch: PatchReader = () => undefined,
): Verdict {
  const parts = segments(command);
  const verdicts = parts.map((part) => judge(part, branch, readPatch));

  const denied = verdicts.find((result) => result.decision === "deny");
  if (denied !== undefined) {
    return denied;
  }
  const plain = parts.length === 1 && !/[<>$]/.test(command);
  return plain && verdicts[0].decision === "allow"
    ? { decision: "allow" }
    : { decision: "none" };
}

/** Why a command is refused, or null if the guard does not refuse it. */
export function refusal(
  command: string,
  branch: string | undefined,
  readPatch: PatchReader = () => undefined,
): string | null {
  const result = verdict(command, branch, readPatch);
  return result.decision === "deny" ? result.reason : null;
}

/**
 * Whether a Claude Code permission pattern for the shell matches a command,
 * as its documentation describes: "*" stands for any text, and a pattern
 * ending in " *" or ":*" also matches the command with nothing after it.
 */
export function ruleMatches(pattern: string, command: string): boolean {
  const normal = pattern.endsWith(":*") ? `${pattern.slice(0, -2)} *` : pattern;
  if (normal.endsWith(" *") && command === normal.slice(0, -2)) {
    return true;
  }
  const expression = normal
    .split("*")
    .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${expression}$`, "s").test(command);
}
