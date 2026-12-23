// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Starts the real app and checks that it started its engine (feature
// F-ENG-1). After every UI test has run and the app has quit,
// scripts/no-engine-left.ts checks that the engine went with it. This test
// is what makes that check mean something: it shows there was an engine.

import { ENGINE_VERSION } from "../scripts/engine.ts";

/** What the app's backend says about its engine. */
type EngineStatus = {
  state: string;
  version: string | null;
  message: string | null;
};

/** The part of Tauri's own interface that this test uses. */
type TauriGlobal = {
  core: { invoke(command: string): Promise<EngineStatus> };
};

describe("the app's engine", () => {
  it("is started by the app and reports the pinned version", async function () {
    // A first start unpacks the engine's files, which can take a while.
    this.timeout(120_000);

    let status: EngineStatus = {
      state: "starting",
      version: null,
      message: null,
    };
    const limit = Date.now() + 90_000;
    while (status.state === "starting" && Date.now() < limit) {
      await browser.pause(500);
      status = await browser.execute(() =>
        (window as unknown as { __TAURI__: TauriGlobal }).__TAURI__.core.invoke(
          "engine_status",
        ),
      );
    }

    expect(status).toEqual({
      state: "running",
      version: ENGINE_VERSION,
      message: null,
    });

    // The interface itself asked the backend and got the same answer.
    await browser.waitUntil(
      () =>
        browser.execute(
          () => document.querySelector("main")?.dataset.engine === "running",
        ),
      { timeout: 10_000, timeoutMsg: "the interface never learned the state" },
    );

    // With the pinned engine, the screen shows no message about it.
    const alerts = await browser.execute(
      () => document.querySelectorAll('[role="alert"]').length,
    );
    expect(alerts).toBe(0);
  });
});
