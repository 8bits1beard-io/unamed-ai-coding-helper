// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Picking up where you left off (feature F-PROJ-2), first half: what is
// done before the app is started again. Every test file starts the app
// anew on the same data folder, and the files run in the order of their
// names, so restart-2-after.spec.ts is the same app after a restart.

import {
  ASKED_BEFORE_THE_RESTART,
  NOTES_WRITTEN,
  notesSettled,
  readNotes,
  readLastTurn,
  sendMessage,
  openProject,
  sidebarReady,
} from "./support.ts";

describe("before the app is started again", () => {
  it("a message is sent to the second agent and answered", async function () {
    this.timeout(300_000);

    // The first project, whose notes notes.spec.ts wrote. Other test
    // files may have opened another since, so it is opened here.
    const first = (await sidebarReady()).projects[0];
    if (first === undefined) {
      throw new Error("a project was expected");
    }
    await openProject(first.id);
    await notesSettled();
    expect((await readNotes())?.text).toBe(NOTES_WRITTEN);
    await $('section[aria-label="Conversation"] textarea').waitForExist({
      timeout: 120_000,
    });
    await $('input[type="radio"][value="second"]').click();
    await sendMessage(ASKED_BEFORE_THE_RESTART);

    const turn = await readLastTurn();
    expect(turn?.question).toBe(`You: ${ASKED_BEFORE_THE_RESTART}`);
    expect(turn?.alerts).toEqual([]);
    expect(turn?.done).toBe(true);
    expect(turn?.reply).not.toBe("");
  });
});
