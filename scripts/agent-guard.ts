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

/** Files an agent may never change. LICENSE and NOTICE are at the top of the repository. */
const PROTECTED_FILES = [
  "docs/SPEC.md",
  "docs/BUILD_PLAN.md",
  "LICENSE",
  "NOTICE",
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

function isProtectedFile(word: string): string | undefined {
  const path = word.replace(/^\.\//, "");
  return PROTECTED_FILES.find(
    (file) => path === file || path.endsWith(`/${file}`),
  );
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

  // The first name is the remote. The rest say what is pushed.
  const pushed = names.slice(1);
  for (const refspec of pushed) {
    if (refspec.startsWith("+")) {
      return "a force push is on the stop list";
    }
    const target = refspec.slice(refspec.lastIndexOf(":") + 1);
    if (PROTECTED_BRANCHES.has(target.replace(/^refs\/heads\//, ""))) {
      return "a push to main is on the stop list. Open a pull request instead";
    }
    if (
      target === "HEAD" &&
      (branch === undefined || PROTECTED_BRANCHES.has(branch))
    ) {
      return "a push to main is on the stop list. Open a pull request instead";
    }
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

/** The verdict on one simple command. */
function judge(segment: string, branch: string | undefined): Verdict {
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
      return deny(`${named[0]} may not be changed by an agent`);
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
      'installers are built by the GitHub runs only. Use "npm run build:app" (decision D23)',
    );
  }

  const git = programs.indexOf("git");
  if (git !== -1) {
    const push = list.indexOf("push", git);
    // "git commit -m '... push ...'" is not a push: the push word must come
    // before any other git command word.
    const before = push === -1 ? [] : list.slice(git + 1, push);
    const isPush =
      push !== -1 &&
      before.every(
        (word, index) =>
          word.startsWith("-") ||
          ["-C", "-c"].includes(before[index - 1] ?? ""),
      );
    if (isPush) {
      const reason = pushRefusal(list.slice(push + 1), branch);
      if (reason !== null) {
        return deny(reason);
      }
      return git === 0 && push === 1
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
export function verdict(command: string, branch: string | undefined): Verdict {
  const parts = segments(command);
  const verdicts = parts.map((part) => judge(part, branch));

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
): string | null {
  const result = verdict(command, branch);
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
