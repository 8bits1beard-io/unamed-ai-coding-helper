// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The engine that ships inside the app: OpenCode, one program per system
// (feature F-ENG-1, decisions D16 and D38). It comes from an npm package
// pinned in package.json and is copied to where Tauri expects a program
// that ships with the app. Nothing is copied unless the file's SHA-256
// checksum is the one recorded here.

import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";

/** The pinned OpenCode version. Never changed by an agent (AGENTS.md). */
export const ENGINE_VERSION = "2.6.6";

/** One engine program: where it comes from, where it goes, and its checksum. */
export type Engine = {
  /** The npm package that holds it. */
  package: string;
  /** The program inside the installed package, from the repository root. */
  source: string;
  /** Where Tauri expects it, from the repository root. Not committed. */
  destination: string;
  /** The SHA-256 checksum of the program, in hexadecimal. */
  sha256: string;
};

/**
 * The name Tauri gives every program that ships with the app. Tauri adds
 * the system's target name itself, so the settings hold only this part.
 */
export const ENGINE_BUNDLE_NAME = "binaries/opencode";

/**
 * The engines for version 1.0, one per platform and processor (decision
 * D22). Each checksum was taken from the file inside the package published
 * on registry.npmjs.org, on 2026-12-23. A new engine version means new
 * checksums, and only the owner changes the version.
 */
const ENGINES: Record<string, Engine> = {
  "darwin-arm64": {
    package: "@opencode/cli-darwin-arm64",
    source: "node_modules/@opencode/cli-darwin-arm64/bin/opencode",
    destination: `src-tauri/${ENGINE_BUNDLE_NAME}-aarch64-apple-darwin`,
    sha256: "6cf372013e95085a93ebfad70addd126c32fa7c4792d3c933021fb38f158756f",
  },
  "win32-x64": {
    package: "@opencode/cli-windows-x64",
    source: "node_modules/@opencode/cli-windows-x64/bin/opencode.exe",
    destination: `src-tauri/${ENGINE_BUNDLE_NAME}-x86_64-pc-windows-msvc.exe`,
    sha256: "0288c42bedd7c7694e382157f9cbb1b1ea98881b90247ba6c993eed02539cb9b",
  },
};

/** The engine for a platform and processor, or undefined if none is decided. */
export function engineFor(
  platform: string,
  processor: string,
): Engine | undefined {
  const key = `${platform}-${processor}`;
  return Object.hasOwn(ENGINES, key) ? ENGINES[key] : undefined;
}

function sha256Of(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * Puts the engine where Tauri expects it. Returns null when the right file
 * is in place, or what is wrong. When something is wrong, no file is left
 * in place, so a build cannot pick up an engine that was not checked.
 */
export function placeEngine(
  engine: Engine | undefined,
  root: string,
): string | null {
  if (engine === undefined) {
    return (
      "no engine is decided for this platform and processor. " +
      "See decision D22 in docs/DECISIONS.md."
    );
  }

  const source = join(root, engine.source);
  const destination = join(root, engine.destination);

  // Already in place and unchanged: nothing to do.
  if (existsSync(destination) && sha256Of(destination) === engine.sha256) {
    return null;
  }
  rmSync(destination, { force: true });

  if (!existsSync(source)) {
    return (
      `the engine package ${engine.package} is not installed ` +
      `(${engine.source} is missing). Run "npm ci".`
    );
  }

  const found = sha256Of(source);
  if (found !== engine.sha256) {
    return (
      `${engine.source} has the wrong checksum. ` +
      `Expected SHA-256 ${engine.sha256} but found ${found}. ` +
      "The file was not copied."
    );
  }

  // Copy under another name first, so a copy that is cut short is never
  // mistaken for the engine.
  const partial = `${destination}.partial`;
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, partial);
  chmodSync(partial, 0o755);
  renameSync(partial, destination);
  return null;
}
