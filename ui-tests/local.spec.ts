// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Local models in the real app (feature F-PROV-4). A stand-in for Ollama
// listens at Ollama's usual address on this machine, and one for LM
// Studio plays a server on the user's network (see wdio.conf.ts). That
// the added server is still there after the app is started again is
// looked at in restart-2-after.spec.ts, which runs later on the same data
// folder.

import {
  localModelsReady,
  MODELS_ON_THE_NETWORK,
  MODELS_ON_THIS_MACHINE,
  readLocalModels,
  SERVER_ON_THE_NETWORK_PORT,
} from "./support.ts";

const ON_THE_NETWORK = `http://127.0.0.1:${SERVER_ON_THE_NETWORK_PORT}`;

describe("local models", () => {
  it("lists the models of a running Ollama without any settings", async () => {
    const shown = await localModelsReady();

    // The spec's test. Nothing was typed or clicked.
    const ollama = shown.servers[0];
    expect(ollama).toEqual({
      kind: "ollama",
      address: "http://127.0.0.1:11434",
      running: true,
      removable: false,
      models: Object.keys(MODELS_ON_THIS_MACHINE).sort(),
      state: "",
    });
    expect(shown.alerts).toEqual([]);
  });

  it("says that a program that is not running is not running", async () => {
    const shown = await localModelsReady();

    expect(shown.servers[1]).toEqual({
      kind: "lmstudio",
      address: "http://127.0.0.1:1234",
      running: false,
      removable: false,
      models: [],
      state: "LM Studio is not running on this computer.",
    });
  });

  it("refuses an address where nothing answers, and keeps nothing", async () => {
    const before = await localModelsReady();

    await $('[data-part="server-address"]').setValue("127.0.0.1:9");
    await $('section[aria-label="Local models"] button[type="submit"]').click();
    await browser.waitUntil(
      async () => (await readLocalModels()).alerts.length > 0,
      { timeout: 30_000, timeoutMsg: "the address was not refused" },
    );

    const after = await readLocalModels();
    expect(after.alerts[0]).toContain("Nothing answers at http://127.0.0.1:9");
    expect(after.servers).toEqual(before.servers);
  });

  it("adds a server at an address the user enters and lists its models", async () => {
    await localModelsReady();

    // Typed the short way, without http:// in front.
    await $('[data-part="server-address"]').setValue(
      `127.0.0.1:${SERVER_ON_THE_NETWORK_PORT}`,
    );
    await $('section[aria-label="Local models"] button[type="submit"]').click();
    await browser.waitUntil(
      async () =>
        (await readLocalModels()).servers.some(
          (server) => server.address === ON_THE_NETWORK,
        ),
      { timeout: 30_000, timeoutMsg: "the server was not added" },
    );

    const shown = await readLocalModels();
    expect(shown.servers).toHaveLength(3);
    // The app found out by asking that it is LM Studio.
    expect(shown.servers[2]).toEqual({
      kind: "lmstudio",
      address: ON_THE_NETWORK,
      running: true,
      removable: true,
      models: MODELS_ON_THE_NETWORK,
      state: "",
    });
    expect(shown.alerts).toEqual([]);
    expect(shown.typed).toBe("");
  });
});
