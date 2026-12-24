// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Providers that take a key, in the real app (features F-PROV-1, F-PROV-5
// and F-PROV-6). The provider is a stand-in on this machine that refuses
// anything without its key. The key goes into the system's own keychain,
// and from there to the stand-in by way of the app, never by way of the
// engine. This file runs before the restart tests, which check that the
// provider is still there afterwards.

import { STAND_IN_MODELS } from "../scripts/test-support/stand-in-model.ts";
import {
  addProject,
  KEYED_PROVIDER_KEY,
  KEYED_PROVIDER_MODELS,
  KEYED_PROVIDER_PORT,
  openProject,
  readLastTurn,
  readProviders,
  sendMessage,
  sidebarReady,
} from "./support.ts";

const ADDRESS = `http://127.0.0.1:${KEYED_PROVIDER_PORT}/v1`;
const NAME = "Stand-in with a key";
const CHOSEN = "keyed-writer";

const SECTION = 'section[aria-label="Providers"]';

function engineState(): Promise<string> {
  return browser.execute(
    () => document.querySelector("main")?.getAttribute("data-engine") ?? "",
  );
}

/** Waits until nothing is being saved or chosen and the engine runs. */
async function settled(): Promise<void> {
  await browser.waitUntil(
    async () =>
      !(await readProviders()).choosing && (await engineState()) === "running",
    { timeout: 120_000, timeoutMsg: "the engine never ran again" },
  );
}

function click(selector: string): Promise<boolean> {
  return browser.execute(
    (section, query) => {
      const target = document.querySelector<HTMLButtonElement>(
        `${section} ${query}`,
      );
      if (target === null || target.disabled) {
        return false;
      }
      target.click();
      return true;
    },
    SECTION,
    selector,
  );
}

/** The stand-in provider's row, once the page shows it. */
async function standIn() {
  return (await readProviders()).providers.find(
    (provider) => provider.name === NAME,
  );
}

async function addTheProvider(key: string): Promise<void> {
  await $(`${SECTION} input[data-part="provider-name-field"]`).setValue(NAME);
  await $(`${SECTION} input[data-part="provider-address"]`).setValue(ADDRESS);
  await $(`${SECTION} input[data-part="provider-key"]`).setValue(key);
  expect(await click('button[data-action="add-provider"]')).toBe(true);
  await browser.waitUntil(async () => (await standIn()) !== undefined, {
    timeout: 60_000,
    timeoutMsg: "the provider never appeared in the list",
  });
}

async function listItsModels(): Promise<void> {
  const row = await standIn();
  expect(
    await click(
      `li[data-provider="${row?.id}"] button[data-action="list-models"]`,
    ),
  ).toBe(true);
  await browser.waitUntil(
    async () => {
      const now = await standIn();
      return now?.models !== null || now?.modelsProblem !== null;
    },
    { timeout: 60_000, timeoutMsg: "the provider's models never appeared" },
  );
}

describe("providers that take a key", () => {
  it("lists the well-known providers, and none has a key", async () => {
    await sidebarReady();
    await browser.waitUntil(async () => (await readProviders()).loaded, {
      timeout: 60_000,
      timeoutMsg: "the providers were never listed",
    });
    const shown = await readProviders();
    expect(shown.alerts).toEqual([]);
    expect(shown.providers.map((provider) => provider.name)).toEqual([
      "OpenAI",
      "Anthropic",
      "Google Gemini",
      "OpenRouter",
    ]);
    expect(shown.providers.some((provider) => provider.hasKey)).toBe(false);
    expect(shown.providers.some((provider) => provider.own)).toBe(false);
  });

  it("a provider added with a wrong key is refused by the provider, in the provider's words", async function () {
    this.timeout(300_000);
    await addTheProvider("not-the-key");
    const added = await standIn();
    expect(added).toMatchObject({ hasKey: true, own: true });
    // The address is plain http, and the page says what that means.
    expect(added?.notEncrypted).toBe(true);

    await listItsModels();
    const refused = await standIn();
    expect(refused?.models).toBeNull();
    expect(refused?.modelsProblem).toContain(`${NAME} refused (status 401)`);
    expect(refused?.modelsProblem).toContain("the key is missing or wrong");

    // Removing it takes it off the list.
    expect(
      await click(
        `li[data-provider="${added?.id}"] button[data-action="remove-provider"]`,
      ),
    ).toBe(true);
    await browser.waitUntil(async () => (await standIn()) === undefined, {
      timeout: 60_000,
      timeoutMsg: "the provider never left the list",
    });
  });

  it("with the right key its models are listed, and one answers an agent's message", async function () {
    this.timeout(600_000);
    await addTheProvider(KEYED_PROVIDER_KEY);
    // The key is gone from the page the moment it was handed over.
    const afterSaving = await readProviders();
    expect(afterSaving.alerts).toEqual([]);
    expect(afterSaving.typed.join("")).toBe("");
    const html = await browser.execute(() => document.body.innerHTML);
    expect(html).not.toContain(KEYED_PROVIDER_KEY);

    // The spec's test for F-PROV-6: the picker shows what the provider lists.
    await listItsModels();
    const listed = await standIn();
    expect(listed?.modelsProblem).toBeNull();
    expect(listed?.models).toEqual(Object.keys(KEYED_PROVIDER_MODELS));

    // The spec's test for F-PROV-5: the endpoint the user entered runs a
    // prompt. The first agent is given one of its models.
    const sidebar = await sidebarReady();
    const project =
      sidebar.projects.at(-1)?.id ?? (await addProject("Providers"));
    await openProject(project);
    expect(
      await click(
        `li[data-provider="${listed?.id}"] button[data-action="use-model"][data-agent="first"][data-model="${CHOSEN}"]`,
      ),
    ).toBe(true);
    await browser.waitUntil(
      async () => (await readProviders()).choices.length === 1,
      { timeout: 120_000, timeoutMsg: "the choice never appeared" },
    );
    await settled();
    const chosen = await readProviders();
    expect(chosen.alerts).toEqual([]);
    expect(chosen.choices).toEqual([`first uses ${CHOSEN} from ${NAME}.`]);

    await $('section[aria-label="Conversation"] textarea').waitForExist({
      timeout: 120_000,
    });
    await $(
      'section[aria-label="Conversation"] input[type="radio"][value="first"]',
    ).click();
    await sendMessage("Who answers with a key?");
    const answered = await readLastTurn();
    expect(answered?.alerts).toEqual([]);
    // The stand-in answers only a request that carries its key.
    expect(answered?.reply).toBe(
      STAND_IN_MODELS[KEYED_PROVIDER_MODELS[CHOSEN]].pieces.join(""),
    );
  });

  it("the agent can have its own model back, and the provider stays", async function () {
    this.timeout(300_000);
    expect(
      await click('button[data-action="own-model"][data-agent="first"]'),
    ).toBe(true);
    await browser.waitUntil(
      async () => (await readProviders()).choices.length === 0,
      { timeout: 120_000, timeoutMsg: "the choice never went away" },
    );
    await settled();
    expect(await standIn()).toMatchObject({ hasKey: true, own: true });
  });
});
