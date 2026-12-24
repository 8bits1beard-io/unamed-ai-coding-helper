// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Choosing a local model for an agent in the real app (feature F-PROV-6,
// the local half). The stand-in at Ollama's address lists two models and
// answers as them (see wdio.conf.ts). The test leaves the agents on
// their own models again, for the files that run after it.

import { STAND_IN_MODELS } from "../scripts/test-support/stand-in-model.ts";
import {
  addProject,
  localModelsReady,
  openProject,
  readLastTurn,
  readLocalModels,
  sendMessage,
  sidebarReady,
} from "./support.ts";

const CHOSEN = "stand-in-coder:7b";
const OLLAMA = "http://127.0.0.1:11434";

function engineState(): Promise<string> {
  return browser.execute(
    () => document.querySelector("main")?.getAttribute("data-engine") ?? "",
  );
}

/** Waits until a change of model is done and the engine runs again. */
async function settled(): Promise<void> {
  await browser.waitUntil(
    async () =>
      !(await readLocalModels()).choosing &&
      (await engineState()) === "running",
    { timeout: 120_000, timeoutMsg: "the engine never ran again" },
  );
}

function clickIn(selector: string): Promise<boolean> {
  return browser.execute((query) => {
    const target = document.querySelector<HTMLButtonElement>(
      `section[aria-label="Local models"] ${query}`,
    );
    if (target === null || target.disabled) {
      return false;
    }
    target.click();
    return true;
  }, selector);
}

describe("a local model chosen for an agent", () => {
  it("answers that agent's messages, and the agent can go back to its own model", async function () {
    this.timeout(600_000);

    const sidebar = await sidebarReady();
    const project = sidebar.projects.at(-1)?.id ?? (await addProject("Models"));
    await openProject(project);
    await browser.waitUntil(async () => (await engineState()) === "running", {
      timeout: 120_000,
      timeoutMsg: "the engine never ran",
    });

    // Every listed model is offered to both agents, and none is chosen.
    await browser.waitUntil(async () => (await localModelsReady()).offers > 0, {
      timeout: 60_000,
      timeoutMsg: "no model was offered to an agent",
    });
    const before = await readLocalModels();
    const listed = before.servers.reduce(
      (count, server) => count + server.models.length,
      0,
    );
    expect(before.offers).toBe(listed * 2);
    expect(before.choices).toEqual([]);

    // The second agent is given a model of the stand-in for Ollama.
    expect(
      await clickIn(
        `li[data-address="${OLLAMA}"] button[data-action="use-model"][data-agent="second"][data-model="${CHOSEN}"]`,
      ),
    ).toBe(true);
    await browser.waitUntil(
      async () => (await readLocalModels()).choices.length === 1,
      { timeout: 120_000, timeoutMsg: "the choice never appeared" },
    );
    await settled();
    const chosen = await readLocalModels();
    expect(chosen.alerts).toEqual([]);
    expect(chosen.choices).toEqual([
      `second uses ${CHOSEN} from Ollama at ${OLLAMA}.`,
    ]);

    // Its next message is answered by that model, through the engine.
    await $('section[aria-label="Conversation"] textarea').waitForExist({
      timeout: 120_000,
    });
    await $(
      'section[aria-label="Conversation"] input[type="radio"][value="second"]',
    ).click();
    await sendMessage("Which model are you?");
    const answered = await readLastTurn();
    expect(answered?.alerts).toEqual([]);
    expect(answered?.reply).toBe(STAND_IN_MODELS.alpha.pieces.join(""));

    // And the agent goes back to its own model.
    expect(
      await clickIn('button[data-action="own-model"][data-agent="second"]'),
    ).toBe(true);
    await browser.waitUntil(
      async () => (await readLocalModels()).choices.length === 0,
      { timeout: 120_000, timeoutMsg: "the choice never went away" },
    );
    await settled();
    await $('section[aria-label="Conversation"] textarea').waitForExist({
      timeout: 120_000,
    });
    await $(
      'section[aria-label="Conversation"] input[type="radio"][value="second"]',
    ).click();
    await sendMessage("And now?");
    const after = await readLastTurn();
    expect(after?.alerts).toEqual([]);
    expect(after?.reply).toBe(STAND_IN_MODELS.beta.pieces.join(""));
  });
});
