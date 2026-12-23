// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Starts the real app and checks its one window. Run with "npm run test:ui".
//
// The page is read with browser.execute rather than by finding elements.
// Before each element lookup the test service asks a helper plugin which
// window has focus. The app does not include that plugin, so each lookup
// would wait five seconds for an answer that never comes.

import { mkdirSync } from "node:fs";
import tauriConfig from "../src-tauri/tauri.conf.json" with { type: "json" };

/** The part of Tauri's own interface that this test uses. */
type TauriGlobal = {
  window: { getCurrentWindow(): { title(): Promise<string> } };
};

const SCREENSHOTS = "ui-tests/screenshots";

describe("the app's window", () => {
  it("has the product name as its title", async () => {
    // This is the title of the real window, asked of the operating system
    // through Tauri, not the title of the page inside it.
    const title = await browser.execute(() =>
      (window as unknown as { __TAURI__: TauriGlobal }).__TAURI__.window
        .getCurrentWindow()
        .title(),
    );

    expect(title).toBe(tauriConfig.productName);
  });

  it("shows the product name and version", async () => {
    // The first line of the screen. Below it is the chat screen, which
    // has a test of its own.
    const text = await browser.execute(
      () => document.querySelector("main > p")?.textContent,
    );

    expect(text).toBe(`${tauriConfig.productName} ${tauriConfig.version}`);
  });

  it("can be photographed", async () => {
    mkdirSync(SCREENSHOTS, { recursive: true });
    const picture = await browser.saveScreenshot(`${SCREENSHOTS}/window.png`);

    // An empty or tiny file would mean nothing was drawn.
    expect(picture.length).toBeGreaterThan(1000);
  });
});
