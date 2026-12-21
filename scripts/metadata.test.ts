// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// package.json and Cargo.toml cannot both carry the author and license in a
// header that their tools read, so each names them in its own metadata
// fields. These tests fail if either field is missing or different.

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { cargoPackageField } from "./metadata.ts";

const AUTHOR = "Joshua Walderbach";
const LICENSE = "GPL-3.0-or-later";

test("package.json names the author and the license", () => {
  const npmPackage = JSON.parse(readFileSync("package.json", "utf8"));

  expect(npmPackage.author).toBe(AUTHOR);
  expect(npmPackage.license).toBe(LICENSE);
});

test("Cargo.toml names the author and the license", () => {
  const cargo = readFileSync("src-tauri/Cargo.toml", "utf8");

  expect(cargoPackageField(cargo, "authors")).toBe(`["${AUTHOR}"]`);
  expect(cargoPackageField(cargo, "license")).toBe(`"${LICENSE}"`);
});

test("a field is read from the package section only", () => {
  const cargo = [
    "[package]",
    'name = "app"',
    "",
    "[dependencies]",
    'license = "GPL-3.0-or-later"',
    "",
  ].join("\n");

  expect(cargoPackageField(cargo, "license")).toBeUndefined();
  expect(cargoPackageField(cargo, "name")).toBe('"app"');
});

test("a field with a similar name is not mistaken for the one asked for", () => {
  const cargo = '[package]\nlicense-file = "LICENSE"\n';

  expect(cargoPackageField(cargo, "license")).toBeUndefined();
});
