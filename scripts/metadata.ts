// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

/**
 * The text after `name =` for one field in the `[package]` section of a
 * Cargo.toml, or undefined if the section does not have that field. It reads
 * fields written on one line, which is how this repository writes them.
 */
export function cargoPackageField(
  cargoToml: string,
  name: string,
): string | undefined {
  let inPackage = false;

  for (const raw of cargoToml.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inPackage = line === "[package]";
    } else if (inPackage) {
      const equals = line.indexOf("=");
      if (equals !== -1 && line.slice(0, equals).trim() === name) {
        return line.slice(equals + 1).trim();
      }
    }
  }
  return undefined;
}
