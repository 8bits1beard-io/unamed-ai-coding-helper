// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The plain chat screen in the real app, with the real engine and the
// stand-in model (build plan stage 0.2, seventh point). The app is told to
// use the stand-in's models in wdio.conf.ts. Nothing reaches the network.

import { mkdirSync } from "node:fs";
import { STAND_IN_MODELS } from "../scripts/test-support/stand-in-model.ts";
import { withAnOpenProject } from "./support.ts";

const SCREENSHOTS = "ui-tests/screenshots";

describe("the chat screen", () => {
  it("sends a message to the second agent and shows its reply and token count", async function () {
    // A first start unpacks the engine's files, which can take a while.
    this.timeout(180_000);

    // A conversation belongs to a project, so one is opened first.
    await withAnOpenProject();

    // The screen appears once the engine runs.
    // The place to type a message; the project's notes have a box too.
    const message = $('section[aria-label="Conversation"] textarea');
    await message.waitForExist({ timeout: 120_000 });

    // Both agents are offered, each on its own model.
    const offered = await browser.execute(() =>
      [...document.querySelectorAll('input[type="radio"]')].map(
        (choice) => choice.parentElement?.textContent ?? "",
      ),
    );
    expect(offered).toEqual(["first (standin/alpha)", "second (standin/beta)"]);

    await $('input[type="radio"][value="second"]').click();
    await message.setValue("Say hello.");
    // The Send button is the one inside the conversation.
    await browser.execute(() =>
      document
        .querySelector<HTMLElement>(
          'section[aria-label="Conversation"] section > button',
        )
        ?.click(),
    );

    await browser.waitUntil(
      () =>
        browser.execute(
          () => document.querySelector('li[data-done="true"]') !== null,
        ),
      { timeout: 90_000, timeoutMsg: "the reply never finished" },
    );

    const shown = await browser.execute(() => ({
      reply: document.querySelector('[data-part="reply"]')?.textContent,
      tokens: document.querySelector('[data-part="tokens"]')?.textContent,
      alerts: [...document.querySelectorAll('[role="alert"]')].map(
        (alert) => alert.textContent,
      ),
      // The turn is in the conversation. The sidebar has a list too.
      turn: document.querySelector('section[aria-label="Conversation"] ol > li')
        ?.textContent,
    }));
    expect(shown.alerts).toEqual([]);
    expect(shown.reply).toBe(STAND_IN_MODELS.beta.pieces.join(""));
    expect(shown.tokens).toBe(
      `Tokens: ${STAND_IN_MODELS.beta.tokens.input} in, ${STAND_IN_MODELS.beta.tokens.output} out`,
    );
    expect(shown.turn).toContain("You: Say hello.");
    expect(shown.turn).toContain("second (standin/beta):");

    mkdirSync(SCREENSHOTS, { recursive: true });
    const picture = await browser.saveScreenshot(`${SCREENSHOTS}/chat.png`);
    expect(picture.length).toBeGreaterThan(1000);
  });
});
