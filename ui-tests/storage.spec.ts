// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Starts the real app and checks that it opened its database (build plan
// stage 0.3). This is where SQLite, compiled into the app, is shown to
// work on both systems.

/** The part of Tauri's own interface that this test uses. */
type TauriGlobal = {
  core: { invoke(command: string): Promise<string | null> };
};

describe("the app's database", () => {
  it("is opened by the app, and the screen says nothing about it", async () => {
    const problem = await browser.execute(() =>
      (window as unknown as { __TAURI__: TauriGlobal }).__TAURI__.core.invoke(
        "storage_problem",
      ),
    );
    expect(problem).toBeNull();

    // The interface itself asked the backend and got the same answer.
    await browser.waitUntil(
      () =>
        browser.execute(
          () => document.querySelector("main")?.dataset.storage === "ready",
        ),
      { timeout: 10_000, timeoutMsg: "the interface never learned the state" },
    );
  });
});
