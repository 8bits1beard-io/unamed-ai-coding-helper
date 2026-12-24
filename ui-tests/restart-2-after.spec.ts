// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Picking up where you left off (feature F-PROJ-2), second half: the app
// has been started again since restart-1-before.spec.ts sent its message.
// Nothing is clicked before the first look, so what is seen is what the
// app shows by itself when it starts.

import {
  ASKED_BEFORE_THE_RESTART,
  KEYED_PROVIDER_KEY,
  KEYED_PROVIDER_MODELS,
  localModelsReady,
  MODELS_ON_THE_NETWORK,
  SERVER_ON_THE_NETWORK_PORT,
  NOTES_WRITTEN,
  notesSettled,
  readChosenAgent,
  readLastTurn,
  readNotes,
  readProviders,
  readQuestions,
  readSidebar,
  sendMessage,
  sidebarReady,
} from "./support.ts";

describe("after the app is started again", () => {
  it("shows the project that was open, its conversation and its agent, and carries the conversation on", async function () {
    this.timeout(300_000);

    // The project that was open is open, with nothing clicked.
    await sidebarReady();
    await browser.waitUntil(
      async () =>
        (await readSidebar()).projects.some((project) => project.open),
      { timeout: 30_000, timeoutMsg: "no project was open after the restart" },
    );

    // Its conversation is back, with the message and its whole reply.
    await $('section[aria-label="Conversation"] textarea').waitForExist({
      timeout: 120_000,
    });
    const before = await readLastTurn();
    expect(before?.question).toBe(`You: ${ASKED_BEFORE_THE_RESTART}`);
    expect(before?.done).toBe(true);
    expect(before?.alerts).toEqual([]);
    expect(before?.reply).not.toBe("");

    // Its notes, written before the restart, are still there.
    await notesSettled();
    expect((await readNotes())?.text).toBe(NOTES_WRITTEN);

    // The agent that answered last is the one chosen.
    expect(await readChosenAgent()).toBe("second");

    // The next message goes on in the same session: it is answered, and
    // nothing says that a new session had to be started.
    const asked = (await readQuestions()).length;
    await sendMessage("Asked after the restart.");
    expect(await readQuestions()).toHaveLength(asked + 1);
    const after = await readLastTurn();
    expect(after?.question).toBe("You: Asked after the restart.");
    expect(after?.alerts).toEqual([]);
    expect(after?.notes).toEqual([]);
    expect(after?.done).toBe(true);
    expect(after?.reply).not.toBe("");
  });

  it("still lists the model server that was added, with its models", async () => {
    // Added in local.spec.ts, before the app was started again twice.
    const shown = await localModelsReady();

    const added = shown.servers.find((server) => server.removable);
    expect(added).toEqual({
      kind: "lmstudio",
      address: `http://127.0.0.1:${SERVER_ON_THE_NETWORK_PORT}`,
      running: true,
      removable: true,
      models: MODELS_ON_THE_NETWORK,
      state: "",
    });
    expect(shown.servers).toHaveLength(3);
  });

  it("still has the provider that was added, and its key still works", async () => {
    // Added in providers.spec.ts, with its key, before the app was
    // started again twice. The spec's test for F-PROV-1: the key is in
    // the system's keychain, so it is still there, and nothing on the
    // page holds it.
    await browser.waitUntil(async () => (await readProviders()).loaded, {
      timeout: 60_000,
      timeoutMsg: "the providers were never shown",
    });
    const mine = () =>
      readProviders().then((shown) =>
        shown.providers.find((provider) => provider.own),
      );
    const kept = await mine();
    expect(kept).toMatchObject({
      name: "Stand-in with a key",
      hasKey: true,
      notEncrypted: true,
    });

    // The provider lists its models only to a request with its key.
    const pressed = await browser.execute((id) => {
      const button = document.querySelector<HTMLButtonElement>(
        `section[aria-label="Providers"] li[data-provider="${id}"] button[data-action="list-models"]`,
      );
      button?.click();
      return button !== null;
    }, kept?.id ?? "");
    expect(pressed).toBe(true);
    await browser.waitUntil(
      async () => {
        const now = await mine();
        return now?.models != null || now?.modelsProblem != null;
      },
      { timeout: 60_000, timeoutMsg: "the provider's models never came" },
    );
    const listed = await mine();
    expect(listed?.modelsProblem).toBeNull();
    expect(listed?.models).toEqual(Object.keys(KEYED_PROVIDER_MODELS));
    const html = await browser.execute(
      () => document.documentElement.outerHTML,
    );
    expect(html).not.toContain(KEYED_PROVIDER_KEY);
  });
});
