// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Picking up where you left off (feature F-PROJ-2), second half: the app
// has been started again since restart-1-before.spec.ts sent its message.
// Nothing is clicked before the first look, so what is seen is what the
// app shows by itself when it starts.

import {
  ASKED_BEFORE_THE_RESTART,
  NOTES_WRITTEN,
  notesSettled,
  readChosenAgent,
  readLastTurn,
  readNotes,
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
});
