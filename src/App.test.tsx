// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import tauriConfig from "../src-tauri/tauri.conf.json" with { type: "json" };
import { App } from "./App";

test("the app renders the product name and version from the single definition", () => {
  const html = renderToString(<App />);

  expect(tauriConfig.productName).not.toBe("");
  expect(tauriConfig.version).not.toBe("");
  expect(html).toContain(tauriConfig.productName);
  expect(html).toContain(tauriConfig.version);
});
