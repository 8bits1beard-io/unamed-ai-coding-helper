// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The header check (decisions D5 and D28). Every source file starts with
// the three header lines, in the comment style of its language.
//
// This file holds the whole list of what counts as a source file. A file
// that matches nothing below is "undecided" and fails the check, so a new
// kind of file cannot enter the repository without someone deciding whether
// it carries the header.

/** The three header lines, without comment marks. The year is the year the file was created. */
const HEADER_LINES: { pattern: RegExp; expected: string }[] = [
  {
    pattern: /^Copyright \(C\) 20\d\d Joshua Walderbach$/,
    expected: "Copyright (C) <year> Joshua Walderbach",
  },
  {
    pattern: /^SPDX-License-Identifier: GPL-3\.0-or-later$/,
    expected: "SPDX-License-Identifier: GPL-3.0-or-later",
  },
  {
    pattern:
      /^Additional terms under GPL version 3 section 7\(b\) apply\. See NOTICE\.$/,
    expected:
      "Additional terms under GPL version 3 section 7(b) apply. See NOTICE.",
  },
];

/** The comment styles in use. A new style is added here when a new language arrives. */
export type Style = "slashes" | "hashes" | "html";

/** Source files, by the end of the file name. Each one carries the header. */
const SOURCE_ENDINGS: [ending: string, style: Style][] = [
  [".ts", "slashes"],
  [".tsx", "slashes"],
  [".js", "slashes"],
  [".rs", "slashes"],
  [".toml", "hashes"],
  [".yml", "hashes"],
  [".html", "html"],
];

/** Source files, by their whole file name, in any folder. Each one carries the header. */
const SOURCE_NAMES: Record<string, Style> = {
  ".gitattributes": "hashes",
  ".gitignore": "hashes",
  ".prettierignore": "hashes",
};

/**
 * Files without the header, each by its exact path from the top of the
 * repository. A file is listed here only if it cannot hold a comment, is
 * rewritten by a tool, or is a legal text.
 */
const EXEMPT_PATHS: Record<string, string> = {
  ".claude/settings.json": "JSON cannot hold a comment",
  "docs/pending/guard-push-names.diff": "a saved change, kept as written",
  "docs/pending/guard-push-names-tests.diff": "a saved change, kept as written",
  "package.json": "JSON cannot hold a comment",
  "package-lock.json": "written by npm",
  "tsconfig.json": "JSON cannot hold a comment",
  "tsconfig.ui-tests.json": "JSON cannot hold a comment",
  "src-tauri/tauri.conf.json": "JSON cannot hold a comment",
  "src-tauri/tauri.ui-test.conf.json": "JSON cannot hold a comment",
  "src-tauri/Cargo.lock": "written by Cargo",
  "src-tauri/icons/128x128.png": "image",
  "src-tauri/icons/128x128@2x.png": "image",
  "src-tauri/icons/32x32.png": "image",
  "src-tauri/icons/icon.icns": "image",
  "src-tauri/icons/icon.ico": "image",
  LICENSE: "legal text",
  NOTICE: "legal text",
};

/** Documents are not source files. They name their author in their own text. */
const DOCUMENT_ENDING = ".md";

export type Kind =
  | { kind: "source"; style: Style }
  | { kind: "exempt"; reason: string }
  | { kind: "undecided" };

/** Decides whether a file carries the header. The path uses forward slashes. */
export function classify(path: string): Kind {
  if (Object.hasOwn(EXEMPT_PATHS, path)) {
    return { kind: "exempt", reason: EXEMPT_PATHS[path] };
  }
  if (path.endsWith(DOCUMENT_ENDING)) {
    return { kind: "exempt", reason: "document" };
  }

  const name = path.slice(path.lastIndexOf("/") + 1);
  if (Object.hasOwn(SOURCE_NAMES, name)) {
    return { kind: "source", style: SOURCE_NAMES[name] };
  }
  for (const [ending, style] of SOURCE_ENDINGS) {
    if (name.endsWith(ending) && name.length > ending.length) {
      return { kind: "source", style };
    }
  }
  return { kind: "undecided" };
}

/** What is wrong with the header at the top of a file, or null if nothing is. */
export function headerProblem(text: string, style: Style): string | null {
  // Git checks files out with Unix line endings (see .gitattributes), but
  // the check does not depend on it.
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));

  const prefix = { slashes: "// ", hashes: "# ", html: "" }[style];
  let first = 0;

  if (style === "html") {
    if (lines[0] !== "<!--") {
      return 'line 1 should be "<!--", opening the header comment';
    }
    first = 1;
  }

  for (const [index, { pattern, expected }] of HEADER_LINES.entries()) {
    const line = lines[first + index] ?? "";
    if (!line.startsWith(prefix) || !pattern.test(line.slice(prefix.length))) {
      return `line ${first + index + 1} should be "${prefix}${expected}"`;
    }
  }

  if (style === "html" && lines[4] !== "-->") {
    return 'line 5 should be "-->", closing the header comment';
  }
  return null;
}

/** Checks every path and returns one line for each problem, naming the file. */
export function findProblems(
  paths: string[],
  read: (path: string) => string,
): string[] {
  const problems: string[] = [];

  for (const path of paths) {
    const kind = classify(path);
    if (kind.kind === "undecided") {
      problems.push(
        `${path}: no decision covers this kind of file. ` +
          "Add it to scripts/headers.ts, as a source file or as an exempt file.",
      );
    } else if (kind.kind === "source") {
      const problem = headerProblem(read(path), kind.style);
      if (problem !== null) {
        problems.push(`${path}: ${problem}`);
      }
    }
  }
  return problems;
}
