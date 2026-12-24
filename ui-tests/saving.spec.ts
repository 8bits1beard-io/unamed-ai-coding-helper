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

    const usage = () =>
      browser.execute(
        () =>
          document.querySelector('[data-part="usage"]')?.textContent ?? null,
      );
    /** Opens a project and waits until its saved conversation is shown. */
    const openAndRead = async (id: string) => {
      await openProject(id);
      await browser.waitUntil(
        () =>
          browser.execute(
            (wanted) =>
              document
                .querySelector('section[aria-label="Conversation"]')
                ?.getAttribute("data-project") === wanted &&
              document.querySelector(
                'section[aria-label="Conversation"] textarea',
              ) !== null,
            id,
          ),
        { timeout: 120_000, timeoutMsg: `project ${id} never opened` },
      );
    };

    // The other project as it is before anything is sent. Earlier test
    // files may have left a conversation in it.
    await openAndRead(two.id);
    const questionsInTwo = await readQuestions();
    const usedInTwo = await usage();

    // A message nothing else in the tests sends.
    const question = `Only for ${one.name}, at ${Date.now()}.`;
    await openAndRead(one.id);
    const usedInOneBefore = await usage();
    await sendMessage(question);
    expect(await readQuestions()).toContain(`You: ${question}`);
    const usedInOne = await usage();
    expect(usedInOne).toContain("Tokens used in this project:");
    expect(usedInOne).not.toBe(usedInOneBefore);

    // The other project's conversation does not have it, and its usage
    // is exactly what it was.
    await openAndRead(two.id);
    expect(await readQuestions()).not.toContain(`You: ${question}`);
    expect(await readQuestions()).toEqual(questionsInTwo);
    expect(await usage()).toBe(usedInTwo);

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
