// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Project notes in the real app (feature F-PROJ-3): written on the
// screen, saved as they change, read back from the database, and kept
// apart by project. That they are still there after the app is started
// again is looked at in restart-2-after.spec.ts, which runs later on the
// same data folder. What reaches the model is tested with the real
// engine in scripts/engine-tests/notes.test.ts.

import {
  addProject,
  NOTES_WRITTEN,
  notesSettled,
  openProject,
  readNotes,
  readSidebar,
  sidebarReady,
} from "./support.ts";

describe("project notes", () => {
  it("are saved as they are typed, read back, and not shown in another project", async function () {
    this.timeout(300_000);

    let sidebar = await sidebarReady();
    while (sidebar.projects.length < 2) {
      await addProject(`Project ${sidebar.projects.length + 1}`);
      sidebar = await readSidebar();
    }
    const [one, two] = sidebar.projects;
    if (one === undefined || two === undefined) {
      throw new Error("two projects were expected");
    }

    // The other project gets notes of its own first.
    await openProject(two.id);
    await notesSettled();
    await $('section[aria-label="Project notes"] textarea').setValue(
      "Notes of the other project.",
    );
    await notesSettled();

    // The first project's notes are written and saved. It is left open,
    // for the restart test.
    await openProject(one.id);
    await notesSettled();
    expect((await readNotes())?.text).not.toContain("other project");
    await $('section[aria-label="Project notes"] textarea').setValue(
      NOTES_WRITTEN,
    );
    await notesSettled();
    expect(await readNotes()).toEqual({
      text: NOTES_WRITTEN,
      enabled: true,
      state: "saved",
      alerts: [],
    });

    // Leaving and coming back reads them from the database again.
    await openProject(two.id);
    await notesSettled();
    expect((await readNotes())?.text).toBe("Notes of the other project.");
    await openProject(one.id);
    await notesSettled();
    expect((await readNotes())?.text).toBe(NOTES_WRITTEN);
  });
});
