// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The dependency license check (decision D29). Every npm package and every
// Rust crate the app depends on, directly or not, must state a license that
// can be combined with GPL version 3 or later.

/**
 * The licenses a dependency may have, by SPDX identifier. This is the whole
 * list: anything not written here fails the check. Add a license only after
 * checking it against the Free Software Foundation's license list, and
 * record the addition in docs/DECISIONS.md.
 */
export const ALLOWED: readonly string[] = [
  // On the Free Software Foundation's list as compatible with the GPL.
  "0BSD",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "LGPL-2.1-or-later",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "Unicode-3.0",
  "Unlicense",
  "Zlib",
  // This project's own license.
  "GPL-3.0-or-later",
  // Apache-2.0 with an added permission, so it allows whatever Apache-2.0 allows.
  "Apache-2.0 WITH LLVM-exception",
  // Used only by tools that build and check the app. Not part of the app.
  "BlueOak-1.0.0",
  "CC-BY-4.0",
];

/** One dependency, as read from a lockfile or from Cargo. */
export type Dependency = {
  source: "npm" | "cargo";
  name: string;
  version: string;
  license: unknown;
};

/**
 * Whether a license expression is satisfied by the allowed list. With OR,
 * one allowed choice is enough. With AND, every part must be allowed. An
 * expression that cannot be read is not allowed.
 */
export function isAllowed(expression: string): boolean {
  // Older Cargo manifests write a choice as "MIT/Apache-2.0".
  const tokens = expression
    .replaceAll("/", " OR ")
    .replaceAll("(", " ( ")
    .replaceAll(")", " ) ")
    .split(/\s+/)
    .filter((token) => token !== "");

  const WORDS = new Set(["OR", "AND", "WITH", "(", ")"]);
  let position = 0;

  // Each function reads one part of the expression and returns whether it
  // is allowed, or null if the expression is malformed.
  function choice(): boolean | null {
    let result = combination();
    while (result !== null && tokens[position] === "OR") {
      position += 1;
      const next = combination();
      result = next === null ? null : result || next;
    }
    return result;
  }

  function combination(): boolean | null {
    let result = single();
    while (result !== null && tokens[position] === "AND") {
      position += 1;
      const next = single();
      result = next === null ? null : result && next;
    }
    return result;
  }

  function single(): boolean | null {
    const token = tokens[position];
    if (token === undefined) {
      return null;
    }
    if (token === "(") {
      position += 1;
      const inner = choice();
      if (inner === null || tokens[position] !== ")") {
        return null;
      }
      position += 1;
      return inner;
    }
    if (WORDS.has(token)) {
      return null;
    }
    position += 1;
    let license = token;
    if (tokens[position] === "WITH") {
      const exception = tokens[position + 1];
      if (exception === undefined || WORDS.has(exception)) {
        return null;
      }
      position += 2;
      license = `${token} WITH ${exception}`;
    }
    return ALLOWED.includes(license);
  }

  const result = choice();
  return result === true && position === tokens.length;
}

/** Returns one line for each dependency whose license is not allowed. */
export function findProblems(dependencies: Dependency[]): string[] {
  const problems: string[] = [];

  for (const { source, name, version, license } of dependencies) {
    const label = `${source} ${name} ${version}`;
    if (typeof license !== "string" || license.trim() === "") {
      problems.push(`${label}: states no license that can be read`);
    } else if (!isAllowed(license)) {
      problems.push(
        `${label}: license "${license}" is not on the allowed list`,
      );
    }
  }
  return problems;
}

/** Every package in the text of a package-lock.json, for every platform. */
export function npmDependencies(lockText: string): Dependency[] {
  const packages: unknown = JSON.parse(lockText).packages;
  if (typeof packages !== "object" || packages === null) {
    throw new Error("the npm lockfile has no list of packages");
  }

  const dependencies = Object.entries(
    packages as Record<
      string,
      { name?: string; version?: string; license?: unknown }
    >,
  ).map(([path, entry]): Dependency => {
    const marker = "node_modules/";
    const name =
      path === ""
        ? (entry.name ?? "(this package)")
        : path.slice(path.lastIndexOf(marker) + marker.length);
    return {
      source: "npm",
      name,
      version: entry.version ?? "(no version)",
      license: entry.license,
    };
  });

  if (dependencies.length === 0) {
    throw new Error("the npm lockfile lists no packages");
  }
  return dependencies;
}

/** Every package in the output of "cargo metadata", for every platform. */
export function cargoDependencies(metadataText: string): Dependency[] {
  const packages: unknown = JSON.parse(metadataText).packages;
  if (!Array.isArray(packages) || packages.length === 0) {
    throw new Error("Cargo reported no packages");
  }

  return packages.map(
    (entry: {
      name: string;
      version: string;
      license: unknown;
    }): Dependency => ({
      source: "cargo",
      name: entry.name,
      version: entry.version,
      license: entry.license,
    }),
  );
}
