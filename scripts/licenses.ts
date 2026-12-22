// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The dependency license check (decision D29). Every npm package and every
// Rust crate the app depends on, directly or not, must state a license that
// can be combined with GPL version 3 or later.

// The allowed licenses, by SPDX identifier, in two tiers. These two lists
// are the whole of it: anything not written here fails the check. Add a
// license only after checking it against the Free Software Foundation's
// license list, and record the addition in docs/DECISIONS.md.

/** Licenses allowed for anything, including code that becomes part of the app. */
export const ALLOWED_IN_APP: readonly string[] = [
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
];

/**
 * Licenses allowed only for tools that build and check the app. A
 * dependency that would be part of the app fails under these.
 */
export const ALLOWED_FOR_TOOLS_ONLY: readonly string[] = [
  "BlueOak-1.0.0",
  "CC-BY-3.0",
  "CC-BY-4.0",
  "CC0-1.0",
  "PSF-2.0",
];

/**
 * Packages that state no license in their package data and are allowed all
 * the same, each for one exact version and as a build tool only. Another
 * version fails the check again, so that someone looks at it. Each entry
 * needs the owner's approval, recorded in docs/DECISIONS.md.
 */
export const EXCEPTIONS: readonly {
  source: "npm" | "cargo";
  name: string;
  version: string;
  reason: string;
}[] = [
  {
    source: "npm",
    name: "css-value",
    version: "0.0.1",
    reason:
      "Its package.json has no license field. Its Readme.md ends with the " +
      "full text of the MIT license. WebdriverIO, the UI test tool, needs it. " +
      "Approved by Joshua on 2026-12-21 (decision D32).",
  },
];

const ALLOWED_FOR_TOOLS: readonly string[] = [
  ...ALLOWED_IN_APP,
  ...ALLOWED_FOR_TOOLS_ONLY,
];

/** One dependency, as read from a lockfile or from Cargo. */
export type Dependency = {
  /**
   * Whether the dependency would be part of the app that users install. If
   * there is any doubt it is true, which is the stricter case.
   */
  shipped: boolean;
  source: "npm" | "cargo";
  name: string;
  version: string;
  license: unknown;
};

/**
 * Whether a license expression is satisfied by a list of licenses, which is
 * the list for the app unless another is given. With OR,
 * one allowed choice is enough. With AND, every part must be allowed. An
 * expression that cannot be read is not allowed.
 */
export function isAllowed(
  expression: string,
  allowed: readonly string[] = ALLOWED_IN_APP,
): boolean {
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
    return allowed.includes(license);
  }

  const result = choice();
  return result === true && position === tokens.length;
}

/** Returns one line for each dependency whose license is not allowed. */
export function findProblems(dependencies: Dependency[]): string[] {
  const problems: string[] = [];

  for (const { shipped, source, name, version, license } of dependencies) {
    const label = `${source} ${name} ${version}`;
    if (typeof license !== "string" || license.trim() === "") {
      const excepted =
        !shipped &&
        license === undefined &&
        EXCEPTIONS.some(
          (exception) =>
            exception.source === source &&
            exception.name === name &&
            exception.version === version,
        );
      if (!excepted) {
        problems.push(`${label}: states no license that can be read`);
      }
    } else if (!isAllowed(license, ALLOWED_FOR_TOOLS)) {
      problems.push(
        `${label}: license "${license}" is not on the allowed list`,
      );
    } else if (shipped && !isAllowed(license, ALLOWED_IN_APP)) {
      problems.push(
        `${label}: license "${license}" is allowed for build tools only, ` +
          "and this dependency would be part of the app",
      );
    }
  }
  return problems;
}

/**
 * Every package in the text of a package-lock.json, for every platform. A
 * package is part of the app unless the lockfile marks it as needed for
 * development only.
 */
export function npmDependencies(lockText: string): Dependency[] {
  const packages: unknown = JSON.parse(lockText).packages;
  if (typeof packages !== "object" || packages === null) {
    throw new Error("the npm lockfile has no list of packages");
  }

  const dependencies = Object.entries(
    packages as Record<
      string,
      { name?: string; version?: string; license?: unknown; dev?: boolean }
    >,
  ).map(([path, entry]): Dependency => {
    const marker = "node_modules/";
    const name =
      path === ""
        ? (entry.name ?? "(this package)")
        : path.slice(path.lastIndexOf(marker) + marker.length);
    return {
      // npm marks a package "dev" only if nothing in the app needs it.
      shipped: entry.dev !== true,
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

type CargoMetadata = {
  packages?: { id: string; name: string; version: string; license: unknown }[];
  workspace_members?: string[];
  resolve?: {
    nodes?: {
      id: string;
      deps: { pkg: string; dep_kinds: { kind: string | null }[] }[];
    }[];
  } | null;
};

/**
 * Every package in the output of "cargo metadata", for every platform. A
 * crate is part of the app if the app reaches it through ordinary
 * dependencies alone. A crate reached only through a build dependency or a
 * test dependency is a tool. Crates that write code while the app is
 * compiled count as part of the app, which is the stricter reading.
 */
export function cargoDependencies(metadataText: string): Dependency[] {
  const metadata = JSON.parse(metadataText) as CargoMetadata;
  const packages = metadata.packages;
  const roots = metadata.workspace_members;
  const nodes = metadata.resolve?.nodes;

  if (!Array.isArray(packages) || packages.length === 0) {
    throw new Error("Cargo reported no packages");
  }
  if (!Array.isArray(roots) || roots.length === 0 || !Array.isArray(nodes)) {
    throw new Error(
      "Cargo did not report how the packages depend on each other",
    );
  }

  const ordinary = new Map<string, string[]>();
  for (const node of nodes) {
    ordinary.set(
      node.id,
      node.deps
        .filter((dep) => dep.dep_kinds.some(({ kind }) => kind === null))
        .map((dep) => dep.pkg),
    );
  }

  const shipped = new Set<string>();
  const waiting = [...roots];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (!shipped.has(id)) {
      shipped.add(id);
      waiting.push(...(ordinary.get(id) ?? []));
    }
  }

  return packages.map((entry): Dependency => ({
    shipped: shipped.has(entry.id),
    source: "cargo",
    name: entry.name,
    version: entry.version,
    license: entry.license,
  }));
}
