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

  it("answers the interface through the backend, which keeps its address and password", async function () {
    this.timeout(60_000);

    // The door the app's own code uses to call the backend (decision D41),
    // and the three commands its engine client goes through (decision D44).
    const outcome = await browser.execute(async () => {
      type Door = {
        invoke(command: string, args?: object): Promise<unknown>;
      };
      const door = (window as unknown as { __TAURI_INTERNALS__: Door })
        .__TAURI_INTERNALS__;
      type Opened = { id: number; status: number; contentType: string | null };
      const decoder = new TextDecoder();
      const piece = async (id: number) =>
        decoder.decode(
          new Uint8Array(
            (await door.invoke("engine_read", { id })) as ArrayBuffer,
          ),
        );

      // A plain question, read to its end.
      const info = (await door.invoke("engine_open", {
        method: "GET",
        path: "/api/info",
        body: null,
      })) as Opened;
      let infoBody = "";
      for (;;) {
        const next = await piece(info.id);
        if (next === "") {
          break;
        }
        infoBody += next;
      }

      // A reply that streams: its first piece arrives while it is open.
      const events = (await door.invoke("engine_open", {
        method: "GET",
        path: "/api/event",
        body: null,
      })) as Opened;
      const firstEvent = await piece(events.id);
      await door.invoke("engine_close", { id: events.id });

      // Anything but the engine's own interface is refused.
      const refused = await door
        .invoke("engine_open", { method: "GET", path: "/", body: null })
        .then(
          () => "it was let through",
          (reason: unknown) => String(reason),
        );

      return {
        infoStatus: info.status,
        infoKind: info.contentType,
        infoBody,
        eventsKind: events.contentType,
        firstEvent,
        refused,
      };
    });

    expect(outcome.infoStatus).toBe(200);
    expect(outcome.infoKind).toContain("application/json");
    expect(JSON.parse(outcome.infoBody).version).toBe(ENGINE_VERSION);
    expect(outcome.eventsKind).toContain("text/event-stream");
    expect(outcome.firstEvent).toContain("server.connected");
    expect(outcome.refused).toBe(
      "only the engine's own interface can be reached",
    );
  });
});
