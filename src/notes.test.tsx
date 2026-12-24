// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The project notes screen (feature F-PROJ-3), with a pretend backend.
// The real backend is tested in src-tauri/src/notes.rs, what reaches the
// model in scripts/engine-tests/notes.test.ts, and the real app in the UI
// tests.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import { createNotes, Notes, notesByProject, type NotesView } from "./notes";

/** A pretend backend that keeps notes by project, as the real one does. */
function pretend(start: Record<number, string> = {}) {
  const kept = new Map<number, string>(
    Object.entries(start).map(([project, text]) => [Number(project), text]),
  );
  const calls: string[] = [];
  let refuse: string | null = null;
  /** When set, a save waits until it is let through. */
  let hold: Promise<void> | null = null;

  const call = async (command: string, args?: Record<string, unknown>) => {
    calls.push(`${command} ${JSON.stringify(args)}`);
    const project = Number(args?.project);
    if (command === "notes_load") {
      return kept.get(project) ?? "";
    }
    if (command === "notes_save") {
      if (hold !== null) {
        await hold;
      }
      if (refuse !== null) {
        // The real backend refuses with plain text, not with an Error.
        throw refuse;
      }
      kept.set(project, String(args?.notes));
      return null;
    }
    throw new Error(`unexpected command ${command}`);
  };

  return {
    call,
    calls,
    kept,
    refuse: (reason: string | null) => {
      refuse = reason;
    },
    holdSaves: () => {
      let release = () => {};
      hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        hold = null;
        release();
      };
    },
  };
}

function shown() {
  const all: NotesView[] = [];
  return { all, show: (view: NotesView) => all.push(view) };
}

test("the notes of the project are read and shown", async () => {
  const { call } = pretend({ 3: "Goal: ship it." });
  const { all, show } = shown();
  const notes = createNotes(call, 3, show);

  await notes.load();

  expect(all.at(-1)).toMatchObject({
    text: "Goal: ship it.",
    loaded: true,
    state: "saved",
    problem: null,
  });
  const html = renderToString(
    <Notes view={all.at(-1) as NotesView} onChange={() => {}} />,
  );
  expect(html).toContain("Goal: ship it.");
  expect(html).toContain("Project notes");
  expect(html).toContain("every new session");
  expect(html).not.toContain('role="alert"');
});

test("notes are saved as they change, for their own project", async () => {
  const { call, calls, kept } = pretend({ 3: "Old.", 4: "Another project's." });
  const { all, show } = shown();
  const notes = createNotes(call, 3, show);
  await notes.load();

  notes.change("New.");
  // Shown at once, before the save has finished.
  expect(all.at(-1)).toMatchObject({ text: "New.", state: "saving" });
  await notes.settled();

  expect(calls.at(-1)).toBe('notes_save {"project":3,"notes":"New."}');
  expect(kept.get(3)).toBe("New.");
  expect(kept.get(4)).toBe("Another project's.");
  expect(all.at(-1)).toMatchObject({ text: "New.", state: "saved" });
});

test("while one save is on its way, later changes wait and only the last is saved", async () => {
  const { call, calls, kept, holdSaves } = pretend();
  const notes = createNotes(call, 3, () => {});
  await notes.load();

  const release = holdSaves();
  notes.change("a");
  notes.change("ab");
  notes.change("abc");
  release();
  await notes.settled();

  expect(calls.filter((line) => line.startsWith("notes_save"))).toEqual([
    'notes_save {"project":3,"notes":"a"}',
    'notes_save {"project":3,"notes":"abc"}',
  ]);
  expect(kept.get(3)).toBe("abc");
});

test("notes that cannot be saved say so, stay on the screen, and are saved by the next change", async () => {
  const { call, kept, refuse } = pretend({ 3: "Old." });
  const { all, show } = shown();
  const notes = createNotes(call, 3, show);
  await notes.load();

  refuse("The notes are too long to save.");
  notes.change("Far too long.");
  await notes.settled();

  const view = all.at(-1) as NotesView;
  expect(view).toMatchObject({ text: "Far too long.", state: "unsaved" });
  expect(view.problem).toContain("too long");
  expect(kept.get(3)).toBe("Old.");
  const html = renderToString(<Notes view={view} onChange={() => {}} />);
  expect(html).toContain('role="alert"');
  expect(html).toContain("Far too long.");

  refuse(null);
  notes.change("Short.");
  await notes.settled();
  expect(all.at(-1)).toMatchObject({ state: "saved", problem: null });
  expect(kept.get(3)).toBe("Short.");
});

test("a new session is given the notes as they are now, once they are saved", async () => {
  const { call, holdSaves } = pretend({ 3: "Old." });
  const notes = createNotes(call, 3, () => {});

  // Asked before anything was read: they are read first.
  expect(await notes.current()).toBe("Old.");

  const release = holdSaves();
  notes.change("New.");
  const asked = notes.current();
  release();
  expect(await asked).toBe("New.");
});

test("notes cannot be typed before they have been read", () => {
  const html = renderToString(
    <Notes
      view={{ text: "", loaded: false, state: "saved", problem: null }}
      onChange={() => {}}
    />,
  );
  expect(html).toContain("disabled");
});

test("notes that cannot be read say so", async () => {
  const { all, show } = shown();
  const notes = createNotes(
    () => Promise.reject("The database is damaged."),
    3,
    show,
  );

  await notes.load();

  expect(all.at(-1)?.problem).toContain("The database is damaged.");
  expect(all.at(-1)?.loaded).toBe(false);
});

test("notes that cannot be read are not given as no notes: a new session waits for them", async () => {
  let broken = true;
  const call = (command: string) =>
    broken
      ? Promise.reject("The database is busy.")
      : Promise.resolve(command === "notes_load" ? "Goal: ship it." : null);
  const notes = createNotes(call, 3, () => {});

  await expect(notes.current()).rejects.toThrow("The database is busy.");

  // Once they can be read, they are.
  broken = false;
  expect(await notes.current()).toBe("Goal: ship it.");
});

test("a project opened again while its notes are being saved shows what was typed, not what was saved so far", async () => {
  const { call, kept, holdSaves } = pretend({ 3: "Old." });
  const all = notesByProject(call);
  const first = shown();
  const notes = all.open(3, first.show);
  await notes.load();

  // Typed, and still on its way to the database when the project is left.
  const release = holdSaves();
  notes.change("New, typed just before leaving.");

  // The project is opened again: the same notes, as they were typed.
  const second = shown();
  const again = all.open(3, second.show);
  expect(again).toBe(notes);
  await again.load();
  expect(second.all.at(-1)).toMatchObject({
    text: "New, typed just before leaving.",
    loaded: true,
    state: "saving",
  });
  // The screen that was left is told nothing more.
  const toldBefore = first.all.length;

  release();
  await again.settled();
  expect(kept.get(3)).toBe("New, typed just before leaving.");
  expect(second.all.at(-1)).toMatchObject({ state: "saved" });
  expect(first.all.length).toBe(toldBefore);
  expect(await again.current()).toBe("New, typed just before leaving.");

  // Another project has notes of its own.
  expect(all.open(4, () => {})).not.toBe(notes);
});
