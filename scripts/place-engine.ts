// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Run at the start of every build: puts the engine for this system where
// Tauri expects it, or stops the build. The rules are in engine.ts.

import process from "node:process";
import { engineFor, placeEngine } from "./engine.ts";

const engine = engineFor(process.platform, process.arch);
const problem = placeEngine(engine, process.cwd());

if (problem !== null) {
  console.error(`Engine: ${problem}`);
  process.exit(1);
}
console.log(`Engine: ${engine?.destination} is in place.`);
