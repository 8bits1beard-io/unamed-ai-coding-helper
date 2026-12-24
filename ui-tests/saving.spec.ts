// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Conversations are saved as they happen, and each project has its own
// (features F-PROJ-1 and F-PROJ-2), in the real app with the real engine
// and the stand-in model.

import {
  addProject,
  openProject,
  readQuestions,
  readSidebar,
  sendMessage,
  sidebarReady,
} from "./support.ts";

describe("a project's conversation", () => {
  it("is still there after another project was opened, and is not in the other one", async function () {
    this.timeout(300_000);

    // Earlier test files may have added projects already.
    let sidebar = await sidebarReady();
    while (sidebar.projects.length < 2) {
      await addProject(`Project ${sidebar.projects.length + 1}`);
      sidebar = await readSidebar();
    }
    const [one, two] = sidebar.projects;
    if (one === undefined || two === undefined) {
      throw new Error("two projects were expected");
    }

    // A message nothing else in the tests sends.
    const question = `Only for ${one.name}, at ${Date.now()}.`;
    await openProject(one.id);
    await sendMessage(question);
    expect(await readQuestions()).toContain(`You: ${question}`);

    const usage = () =>
      browser.execute(
        () => document.querySelector('[data-part="usage"]')?.textContent,
      );
    const usedInOne = await usage();
    expect(usedInOne).toContain("Tokens used in this project:");

    // The other project's conversation does not have it.
    await openProject(two.id);
    await browser.waitUntil(
      () =>
        browser.execute(
          (id) =>
            document
              .querySelector('section[aria-label="Conversation"]')
              ?.getAttribute("data-project") === id &&
            document.querySelector(
              'section[aria-label="Conversation"] textarea',
            ) !== null,
          two.id,
        ),
      { timeout: 60_000, timeoutMsg: "the other project never opened" },
    );
    expect(await readQuestions()).not.toContain(`You: ${question}`);
    expect(await usage()).not.toBe(usedInOne);

    // Back in the first project it is read again from the database, with
    // its reply and the same usage.
    await openProject(one.id);
    await browser.waitUntil(
      async () => (await readQuestions()).includes(`You: ${question}`),
      { timeout: 60_000, timeoutMsg: "the saved conversation never came back" },
    );
    const shown = await browser.execute(() => {
      const last = [
        ...document.querySelectorAll(
          'section[aria-label="Conversation"] ol > li',
        ),
      ].at(-1);
      return {
        done: last?.getAttribute("data-done"),
        reply: last?.querySelector('[data-part="reply"]')?.textContent,
        alerts: [...document.querySelectorAll('[role="alert"]')].map(
          (alert) => alert.textContent,
        ),
      };
    });
    expect(shown.alerts).toEqual([]);
    expect(shown.done).toBe("true");
    expect(shown.reply).not.toBe("");
    expect(await usage()).toBe(usedInOne);
  });
});
