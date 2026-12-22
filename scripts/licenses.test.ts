// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Tests for the dependency license check (decision D29).

import { expect, test } from "vitest";
import {
  ALLOWED_FOR_TOOLS_ONLY,
  EXCEPTIONS,
  ALLOWED_IN_APP,
  cargoDependencies,
  findProblems,
  isAllowed,
  npmDependencies,
} from "./licenses.ts";

test("passes a dependency list that holds only compatible licenses", () => {
  const problems = findProblems([
    {
      shipped: true,
      source: "npm",
      name: "react",
      version: "19.3.1",
      license: "MIT",
    },
    {
      shipped: true,
      source: "cargo",
      name: "tauri",
      version: "2.13.1",
      license: "Apache-2.0 OR MIT",
    },
    {
      shipped: true,
      source: "cargo",
      name: "cssparser",
      version: "0.38.0",
      license: "MPL-2.0",
    },
  ]);

  expect(problems).toEqual([]);
});

test("fails a dependency list that holds an incompatible license, and names the dependency", () => {
  const problems = findProblems([
    {
      shipped: true,
      source: "npm",
      name: "react",
      version: "19.3.1",
      license: "MIT",
    },
    {
      shipped: true,
      source: "npm",
      name: "closed",
      version: "1.0.0",
      license: "SSPL-1.0",
    },
    {
      shipped: true,
      source: "cargo",
      name: "old",
      version: "0.1.0",
      license: "GPL-2.0-only",
    },
  ]);

  expect(problems).toHaveLength(2);
  expect(problems[0]).toContain("npm closed 1.0.0");
  expect(problems[0]).toContain("SSPL-1.0");
  expect(problems[1]).toContain("cargo old 0.1.0");
});

test("fails a dependency that states no license", () => {
  const problems = findProblems([
    {
      shipped: true,
      source: "npm",
      name: "blank",
      version: "1.0.0",
      license: undefined,
    },
    {
      shipped: true,
      source: "cargo",
      name: "file-only",
      version: "1.0.0",
      license: null,
    },
    {
      shipped: true,
      source: "npm",
      name: "empty",
      version: "1.0.0",
      license: "",
    },
    {
      shipped: true,
      source: "npm",
      name: "unlicensed",
      version: "1.0.0",
      license: "UNLICENSED",
    },
  ]);

  expect(problems).toHaveLength(4);
});

test("accepts a choice of licenses if one of them is compatible", () => {
  expect(isAllowed("MIT OR Apache-2.0")).toBe(true);
  expect(isAllowed("SSPL-1.0 OR MIT")).toBe(true);
  expect(isAllowed("CC0-1.0 OR MIT-0 OR Apache-2.0")).toBe(true);
  expect(isAllowed("SSPL-1.0 OR BUSL-1.1")).toBe(false);
});

test("accepts a combination of licenses only if every one is compatible", () => {
  expect(isAllowed("BSD-3-Clause AND MIT")).toBe(true);
  expect(isAllowed("(MIT OR Apache-2.0) AND Unicode-3.0")).toBe(true);
  expect(isAllowed("MIT AND SSPL-1.0")).toBe(false);
  expect(isAllowed("(MIT OR Apache-2.0) AND SSPL-1.0")).toBe(false);
  // AND binds tighter than OR.
  expect(isAllowed("SSPL-1.0 AND MIT OR Apache-2.0")).toBe(true);
  expect(isAllowed("SSPL-1.0 AND (MIT OR Apache-2.0)")).toBe(false);
});

test("reads the older Cargo way of writing a choice, with a slash", () => {
  expect(isAllowed("MIT/Apache-2.0")).toBe(true);
  expect(isAllowed("Apache-2.0 / MIT")).toBe(true);
  expect(isAllowed("SSPL-1.0/BUSL-1.1")).toBe(false);
});

test("treats a license with an exception as its own entry on the list", () => {
  expect(isAllowed("Apache-2.0 WITH LLVM-exception")).toBe(true);
  expect(isAllowed("Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT")).toBe(
    true,
  );
  expect(isAllowed("Apache-2.0 WITH Some-other-exception")).toBe(false);
  expect(isAllowed("SSPL-1.0 WITH LLVM-exception")).toBe(false);
});

test("rejects the GPL versions that cannot be combined with version 3 or later", () => {
  expect(isAllowed("GPL-3.0-or-later")).toBe(true);
  expect(isAllowed("GPL-2.0-only")).toBe(false);
  expect(isAllowed("AGPL-3.0-only")).toBe(false);
});

test("rejects an expression it cannot read", () => {
  for (const expression of [
    "MIT OR",
    "OR MIT",
    "MIT AND",
    "(MIT",
    "MIT)",
    "MIT Apache-2.0",
    "MIT WITH",
    "()",
    "mit",
    "MIT or Apache-2.0",
    "SEE LICENSE IN LICENSE.txt",
  ]) {
    expect(isAllowed(expression), expression).toBe(false);
  }
});

test("lists every package in an npm lockfile", () => {
  const lock = JSON.stringify({
    packages: {
      "": { name: "root", version: "0.1.0", license: "GPL-3.0-or-later" },
      "node_modules/react": { version: "19.3.1", license: "MIT" },
      "node_modules/@scope/tool": {
        version: "1.2.3",
        license: "ISC",
        dev: true,
      },
      "node_modules/a/node_modules/nested": { version: "2.0.0", dev: true },
    },
  });

  expect(npmDependencies(lock)).toEqual([
    {
      shipped: true,
      source: "npm",
      name: "root",
      version: "0.1.0",
      license: "GPL-3.0-or-later",
    },
    {
      shipped: true,
      source: "npm",
      name: "react",
      version: "19.3.1",
      license: "MIT",
    },
    {
      shipped: false,
      source: "npm",
      name: "@scope/tool",
      version: "1.2.3",
      license: "ISC",
    },
    {
      shipped: false,
      source: "npm",
      name: "nested",
      version: "2.0.0",
      license: undefined,
    },
  ]);
});

test("does not accept a license that an npm package writes as anything but text", () => {
  const lock = JSON.stringify({
    packages: {
      "node_modules/odd": { version: "1.0.0", license: { type: "MIT" } },
    },
  });

  expect(findProblems(npmDependencies(lock))).toHaveLength(1);
});

/** A small "cargo metadata" result: app needs a and (to build) b; a needs c; b needs c and d. */
function sampleMetadata(): {
  packages: { id: string; name: string; version: string; license: unknown }[];
  workspace_members: string[];
  resolve: {
    nodes: {
      id: string;
      deps: { pkg: string; dep_kinds: { kind: string | null }[] }[];
    }[];
  };
} {
  const pkg = (name: string, license: unknown) => ({
    id: `id-${name}`,
    name,
    version: "1.0.0",
    license,
  });
  const dep = (name: string, ...kinds: (string | null)[]) => ({
    pkg: `id-${name}`,
    dep_kinds: kinds.map((kind) => ({ kind })),
  });
  return {
    packages: [
      pkg("app", "GPL-3.0-or-later"),
      pkg("a", "Apache-2.0 OR MIT"),
      pkg("b", "MIT"),
      pkg("c", "MIT"),
      pkg("d", null),
      pkg("e", "MIT"),
    ],
    workspace_members: ["id-app"],
    resolve: {
      nodes: [
        {
          id: "id-app",
          deps: [dep("a", null), dep("b", "build"), dep("e", "dev")],
        },
        { id: "id-a", deps: [dep("c", null)] },
        { id: "id-b", deps: [dep("c", null), dep("d", null)] },
        { id: "id-c", deps: [] },
        { id: "id-d", deps: [] },
        { id: "id-e", deps: [] },
      ],
    },
  };
}

test("lists every package that Cargo reports, and marks the ones built into the app", () => {
  const dependencies = cargoDependencies(JSON.stringify(sampleMetadata()));

  expect(dependencies).toEqual([
    {
      shipped: true,
      source: "cargo",
      name: "app",
      version: "1.0.0",
      license: "GPL-3.0-or-later",
    },
    {
      shipped: true,
      source: "cargo",
      name: "a",
      version: "1.0.0",
      license: "Apache-2.0 OR MIT",
    },
    {
      shipped: false,
      source: "cargo",
      name: "b",
      version: "1.0.0",
      license: "MIT",
    },
    {
      shipped: true,
      source: "cargo",
      name: "c",
      version: "1.0.0",
      license: "MIT",
    },
    {
      shipped: false,
      source: "cargo",
      name: "d",
      version: "1.0.0",
      license: null,
    },
    {
      shipped: false,
      source: "cargo",
      name: "e",
      version: "1.0.0",
      license: "MIT",
    },
  ]);
});

test("counts a crate as built into the app if any ordinary path reaches it", () => {
  const metadata = sampleMetadata();
  // b is now needed both to build the app and by the app itself.
  metadata.resolve.nodes[0].deps[1].dep_kinds.push({ kind: null });

  const shipped = cargoDependencies(JSON.stringify(metadata))
    .filter((dependency) => dependency.shipped)
    .map((dependency) => dependency.name);

  expect(shipped).toEqual(["app", "a", "b", "c", "d"]);
});

test("allows a tools-only license for a build tool but not in the app", () => {
  for (const license of ALLOWED_FOR_TOOLS_ONLY) {
    const tool = {
      source: "npm",
      name: "tool",
      version: "1.0.0",
      license,
    } as const;

    expect(findProblems([{ ...tool, shipped: false }]), license).toEqual([]);

    const problems = findProblems([{ ...tool, shipped: true }]);
    expect(problems, license).toHaveLength(1);
    expect(problems[0]).toContain("build tools only");
  }
});

test("applies the tiers to each part of a license expression", () => {
  const shipped = (license: string) =>
    findProblems([
      { shipped: true, source: "cargo", name: "x", version: "1.0.0", license },
    ]).length === 0;

  expect(shipped("BlueOak-1.0.0 OR MIT")).toBe(true);
  expect(shipped("BlueOak-1.0.0 AND MIT")).toBe(false);
  expect(shipped("CC-BY-4.0")).toBe(false);
  expect(shipped("Apache-2.0 WITH LLVM-exception")).toBe(true);
});

test("keeps the two tiers apart", () => {
  expect(ALLOWED_IN_APP).toContain("Apache-2.0 WITH LLVM-exception");
  expect(ALLOWED_FOR_TOOLS_ONLY).toEqual([
    "BlueOak-1.0.0",
    "CC-BY-3.0",
    "CC-BY-4.0",
    "CC0-1.0",
    "PSF-2.0",
  ]);
  for (const license of ALLOWED_FOR_TOOLS_ONLY) {
    expect(ALLOWED_IN_APP).not.toContain(license);
    expect(isAllowed(license)).toBe(false);
    expect(
      isAllowed(license, [...ALLOWED_IN_APP, ...ALLOWED_FOR_TOOLS_ONLY]),
    ).toBe(true);
  }
});

test("treats an npm package as part of the app unless the lockfile marks it as a development tool", () => {
  const lock = JSON.stringify({
    packages: {
      "node_modules/plain": { version: "1.0.0", license: "MIT" },
      "node_modules/tool": { version: "1.0.0", license: "MIT", dev: true },
      "node_modules/maybe": {
        version: "1.0.0",
        license: "MIT",
        devOptional: true,
      },
      "node_modules/extra": {
        version: "1.0.0",
        license: "MIT",
        optional: true,
      },
    },
  });

  expect(npmDependencies(lock).map((dependency) => dependency.shipped)).toEqual(
    [true, false, true, true],
  );
});

test("fails rather than pass an empty or unreadable list", () => {
  expect(() => npmDependencies(JSON.stringify({ packages: {} }))).toThrow();
  expect(() => npmDependencies(JSON.stringify({}))).toThrow();
  expect(() => cargoDependencies(JSON.stringify({ packages: [] }))).toThrow();
  expect(() =>
    cargoDependencies(JSON.stringify({ ...sampleMetadata(), resolve: null })),
  ).toThrow();
  expect(() =>
    cargoDependencies(
      JSON.stringify({ ...sampleMetadata(), workspace_members: [] }),
    ),
  ).toThrow();
  expect(() => cargoDependencies(JSON.stringify({}))).toThrow();
});

test("allows a named exception only for that exact package and version, as a build tool", () => {
  const cssValue = {
    shipped: false,
    source: "npm",
    name: "css-value",
    version: "0.0.1",
    license: undefined,
  } as const;

  expect(findProblems([cssValue])).toEqual([]);

  // A different version must be looked at again.
  expect(findProblems([{ ...cssValue, version: "0.0.2" }])).toHaveLength(1);
  // Never as part of the app.
  expect(findProblems([{ ...cssValue, shipped: true }])).toHaveLength(1);
  // A Rust crate of the same name is a different thing.
  expect(findProblems([{ ...cssValue, source: "cargo" }])).toHaveLength(1);
  // Another package without a license still fails.
  expect(findProblems([{ ...cssValue, name: "css-values" }])).toHaveLength(1);
});

test("an exception does not excuse a license that the package does state", () => {
  const problems = findProblems([
    {
      shipped: false,
      source: "npm",
      name: "css-value",
      version: "0.0.1",
      license: "SSPL-1.0",
    },
  ]);

  expect(problems).toHaveLength(1);
});

test("every exception says why it was made", () => {
  expect(EXCEPTIONS.map(({ name, version }) => `${name} ${version}`)).toEqual([
    "css-value 0.0.1",
  ]);
  for (const exception of EXCEPTIONS) {
    expect(exception.reason.length).toBeGreaterThan(40);
  }
});
