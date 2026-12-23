// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Which installer each platform gets, and a check that a build produced it
// (decisions D22 and D34). Installers are built by the GitHub runs only,
// never on a developer's machine (decision D23).

/** The product name and version, as defined in src-tauri/tauri.conf.json. */
export type Product = { productName: string; version: string };

/** One installer: the kind Tauri is asked for, and where and what it writes. */
export type Installer = { bundle: string; folder: string; file: string };

const BUNDLES = "src-tauri/target/release/bundle";

/**
 * The installers for version 1.0, one per platform and processor. To add a
 * platform, add a line here and a line to the list in the workflow.
 */
const INSTALLERS: Record<string, (product: Product) => Installer> = {
  "darwin-arm64": ({ productName, version }) => ({
    bundle: "dmg",
    folder: `${BUNDLES}/dmg`,
    file: `${productName}_${version}_aarch64.dmg`,
  }),
  "win32-x64": ({ productName, version }) => ({
    bundle: "nsis",
    folder: `${BUNDLES}/nsis`,
    file: `${productName}_${version}_x64-setup.exe`,
  }),
};

/** A real installer holds the whole app. Anything smaller than this is not one. */
const SMALLEST_REAL_INSTALLER = 500_000;

/**
 * An installer holds the engine, which is over 230 MB before it is packed
 * and over 100 MB packed. The app without it made an installer of about
 * 2 MB. Anything smaller than this cannot have the engine inside.
 */
const SMALLEST_WITH_ENGINE = 50_000_000;

/** The installer for a platform and processor, or undefined if none is decided. */
export function expectedInstaller(
  platform: string,
  processor: string,
  product: Product,
): Installer | undefined {
  const key = `${platform}-${processor}`;
  return Object.hasOwn(INSTALLERS, key) ? INSTALLERS[key](product) : undefined;
}

/**
 * What is wrong with the files found in the installer's folder, or null if
 * the folder holds the expected installer and no other.
 */
export function installerProblem(
  expected: Installer | undefined,
  found: { name: string; bytes: number }[],
): string | null {
  if (expected === undefined) {
    return (
      "no installer is decided for this platform and processor. " +
      "See decision D22 in docs/DECISIONS.md."
    );
  }

  // Tauri leaves the helper files it used beside a macOS installer. Only
  // files of the installer's own kind count.
  const kind = expected.file.slice(expected.file.lastIndexOf("."));
  const installers = found.filter((file) => file.name.endsWith(kind));
  const names = installers.map((file) => file.name);
  if (names.length !== 1 || names[0] !== expected.file) {
    return (
      `expected exactly one installer, "${expected.file}", in ${expected.folder}, ` +
      `but found ${names.length === 0 ? "nothing" : names.map((name) => `"${name}"`).join(", ")}`
    );
  }
  if (installers[0].bytes < SMALLEST_REAL_INSTALLER) {
    return `"${expected.file}" is only ${installers[0].bytes} bytes, too small to be a real installer`;
  }
  if (installers[0].bytes < SMALLEST_WITH_ENGINE) {
    return (
      `"${expected.file}" is only ${installers[0].bytes} bytes, ` +
      "too small to hold the engine"
    );
  }
  return null;
}
