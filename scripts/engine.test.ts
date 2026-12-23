// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The engine is one large program per system, taken from an npm package
// and put where Tauri expects it before every build. These tests fail if
// the wrong file, a changed file or no file could end up inside the app
// (feature F-ENG-1, decisions D16 and D38).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, expect, test } from "vitest";
import tauriConfig from "../src-tauri/tauri.conf.json" with { type: "json" };
import {
  ENGINE_BUNDLE_NAME,
  ENGINE_VERSION,
  type Engine,
  engineFor,
  placeEngine,
} from "./engine.ts";
import { engineProcesses } from "./engine-processes.ts";
import { findProblems, npmDependencies } from "./licenses.ts";

const folders: string[] = [];

/** A folder that stands in for the repository, removed after the test. */
function scratchFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "engine-test-"));
  folders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true });
  }
});

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** A small pretend engine, with a file in the package folder to match. */
function pretendEngine(root: string, content = "pretend engine"): Engine {
  const engine: Engine = {
    package: "@pretend/engine",
    source: "node_modules/@pretend/engine/bin/engine",
    destination: "src-tauri/binaries/engine-pretend-target",
    sha256: sha256(content),
  };
  mkdirSync(join(root, "node_modules/@pretend/engine/bin"), {
    recursive: true,
  });
  writeFileSync(join(root, engine.source), content);
  return engine;
}

test("the pinned engine version is 2.6.6", () => {
  expect(ENGINE_VERSION).toBe("2.6.6");
});

test("each supported system gets its own package and file name", () => {
  expect(engineFor("darwin", "arm64")).toMatchObject({
    package: "@opencode/cli-darwin-arm64",
    source: "node_modules/@opencode/cli-darwin-arm64/bin/opencode",
    destination: "src-tauri/binaries/opencode-aarch64-apple-darwin",
  });
  expect(engineFor("win32", "x64")).toMatchObject({
    package: "@opencode/cli-windows-x64",
    source: "node_modules/@opencode/cli-windows-x64/bin/opencode.exe",
    destination: "src-tauri/binaries/opencode-x86_64-pc-windows-msvc.exe",
  });
});

test("every engine has a full SHA-256 checksum recorded, and no two share one", () => {
  const engines = [engineFor("darwin", "arm64"), engineFor("win32", "x64")];
  const checksums = engines.map((engine) => engine?.sha256 ?? "");

  for (const checksum of checksums) {
    expect(checksum).toMatch(/^[0-9a-f]{64}$/);
  }
  expect(new Set(checksums).size).toBe(checksums.length);
});

test("no engine is decided for any other system", () => {
  expect(engineFor("linux", "x64")).toBeUndefined();
  expect(engineFor("darwin", "x64")).toBeUndefined();
  expect(engineFor("win32", "arm64")).toBeUndefined();
  expect(engineFor("toString", "")).toBeUndefined();
});

test("puts the engine where Tauri expects it", () => {
  const root = scratchFolder();
  const engine = pretendEngine(root);

  expect(placeEngine(engine, root)).toBeNull();
  expect(readFileSync(join(root, engine.destination), "utf8")).toBe(
    "pretend engine",
  );
});

test("refuses a system with no engine decided", () => {
  expect(placeEngine(undefined, scratchFolder())).toContain("no engine");
});

test("refuses when the package is not installed, and says how to install it", () => {
  const root = scratchFolder();
  const engine = pretendEngine(root);
  rmSync(join(root, engine.source));

  expect(placeEngine(engine, root)).toContain("npm ci");
  expect(existsSync(join(root, engine.destination))).toBe(false);
});

test("refuses a file whose checksum differs, and places nothing", () => {
  const root = scratchFolder();
  const engine = pretendEngine(root);
  writeFileSync(join(root, engine.source), "something else");

  const problem = placeEngine(engine, root);
  expect(problem).toContain("checksum");
  expect(problem).toContain(engine.sha256);
  expect(existsSync(join(root, engine.destination))).toBe(false);
});

test("replaces a file already in place if it is not the engine", () => {
  const root = scratchFolder();
  const engine = pretendEngine(root);
  mkdirSync(join(root, "src-tauri/binaries"), { recursive: true });
  writeFileSync(join(root, engine.destination), "left over from before");

  expect(placeEngine(engine, root)).toBeNull();
  expect(readFileSync(join(root, engine.destination), "utf8")).toBe(
    "pretend engine",
  );
});

test("removes a wrong file already in place when it cannot put the right one there", () => {
  const root = scratchFolder();
  const engine = pretendEngine(root);
  mkdirSync(join(root, "src-tauri/binaries"), { recursive: true });
  writeFileSync(join(root, engine.destination), "left over from before");
  writeFileSync(join(root, engine.source), "something else");

  expect(placeEngine(engine, root)).not.toBeNull();
  expect(existsSync(join(root, engine.destination))).toBe(false);
});

const npmPackage = JSON.parse(readFileSync("package.json", "utf8")) as {
  scripts: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

test("the engine packages are pinned to exactly the engine version", () => {
  expect(npmPackage.optionalDependencies).toEqual({
    "@opencode/cli-darwin-arm64": ENGINE_VERSION,
    "@opencode/cli-windows-x64": ENGINE_VERSION,
  });
});

test("the lock file records a checksum for each engine package", () => {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as {
    packages: Record<string, { version: string; integrity?: string }>;
  };

  for (const name of Object.keys(npmPackage.optionalDependencies ?? {})) {
    const entry = lock.packages[`node_modules/${name}`];
    expect(entry.version, name).toBe(ENGINE_VERSION);
    expect(entry.integrity, name).toMatch(/^sha512-/);
  }
});

test("every build puts the engine in place first", () => {
  // Every other build and check command runs this one.
  expect(npmPackage.scripts.build).toBe(
    "node scripts/place-engine.ts && vite build",
  );
});

test("the app's settings name the engine as a program that ships with it", () => {
  const bundle: Record<string, unknown> = tauriConfig.bundle;

  expect(ENGINE_BUNDLE_NAME).toBe("binaries/opencode");
  expect(bundle.externalBin).toEqual([ENGINE_BUNDLE_NAME]);
});

test("the placed engine is never committed", () => {
  const ignored = readFileSync(".gitignore", "utf8").split("\n");

  expect(ignored).toContain("src-tauri/binaries/");
});

test("the license check counts both engine packages as part of the app, and allows them", () => {
  const all = npmDependencies(readFileSync("package-lock.json", "utf8"));
  const engines = all.filter(({ name }) => name.startsWith("@opencode/cli-"));

  expect(engines.map(({ name }) => name).sort()).toEqual([
    "@opencode/cli-darwin-arm64",
    "@opencode/cli-windows-x64",
  ]);
  for (const engine of engines) {
    expect(engine.shipped, engine.name).toBe(true);
    expect(engine.license, engine.name).toBe("MIT");
  }
  expect(findProblems(engines)).toEqual([]);
});

test(
  "the engine placed for this system says it is the pinned version",
  { timeout: 120_000 },
  () => {
    const engine = engineFor(process.platform, process.arch);
    expect(placeEngine(engine, process.cwd())).toBeNull();

    // The engine gets folders of its own, so it neither reads nor changes
    // an OpenCode that the person running the tests has installed.
    const home = scratchFolder();
    const answer = execFileSync(engine?.destination ?? "", ["--version"], {
      encoding: "utf8",
      env: {
        ...process.env,
        XDG_DATA_HOME: join(home, "data"),
        XDG_CONFIG_HOME: join(home, "config"),
        XDG_STATE_HOME: join(home, "state"),
        XDG_CACHE_HOME: join(home, "cache"),
      },
    });

    expect(answer.trim()).toBe(`opencode v${ENGINE_VERSION}`);
  },
);

test("finds engine processes in a macOS process list, and nothing else", () => {
  const list = [
    "  501 /sbin/launchd",
    " 7001 /Users/someone/project/src-tauri/target/debug/app",
    " 7002 /Users/someone/project/src-tauri/target/debug/opencode",
    " 7003 opencode",
    " 7004 /usr/local/bin/opencode-helper",
    " 7005 /Applications/Not opencode/thing",
  ].join("\n");

  expect(engineProcesses(list, "darwin")).toEqual(["7002", "7003"]);
});

test("finds engine processes in a Windows process list, and nothing else", () => {
  const list = [
    '"System Idle Process","0","Services","0","8 K"',
    '"app.exe","4120","Console","1","61,000 K"',
    '"opencode.exe","4188","Console","1","212,000 K"',
    '"OpenCode.exe","4190","Console","1","212,000 K"',
    '"opencode-helper.exe","4200","Console","1","1,000 K"',
  ].join("\r\n");

  expect(engineProcesses(list, "win32")).toEqual(["4188", "4190"]);
});

test("an empty process list has no engine in it", () => {
  expect(engineProcesses("", "darwin")).toEqual([]);
  expect(engineProcesses("", "win32")).toEqual([]);
});

test("the UI tests end by checking that no engine was left running", () => {
  expect(npmPackage.scripts["test:ui"]).toBe(
    "npm run build:ui-test && wdio run wdio.conf.ts && node scripts/no-engine-left.ts",
  );
});
