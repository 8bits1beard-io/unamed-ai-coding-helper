// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Project notes (feature F-PROJ-3): a short text the user writes for a
// project, its goals, what was decided and where work stopped. It is
// saved as it changes, through the backend's named commands, and given
// to every new session in the project (see chat.tsx).

import type { BackendCall } from "./engine-fetch";

/** What the notes screen shows. */
export type NotesView = {
  text: string;
  /** Whether the notes have been read. Until then nothing can be typed. */
  loaded: boolean;
  /** Whether what is on the screen is in the database. */
  state: "saved" | "saving" | "unsaved";
  /** Why reading or saving failed, in the backend's words. */
  problem: string | null;
};

/** The backend refuses in plain text. Anything else is put into words. */
function words(problem: unknown): string {
  if (typeof problem === "string") {
    return problem;
  }
  return problem instanceof Error ? problem.message : String(problem);
}

/** One project's notes behind the screen. */
export function createNotes(
  call: BackendCall,
  project: number,
  show: (view: NotesView) => void,
): {
  load(): Promise<void>;
  /** Takes what was typed, shows it, and saves it. */
  change(text: string): void;
  /** Resolves when nothing is left to save. */
  settled(): Promise<void>;
  /** The notes as they are in the database, after any save on its way. */
  current(): Promise<string>;
} {
  let view: NotesView = {
    text: "",
    loaded: false,
    state: "saved",
    problem: null,
  };
  /** The text the database has. */
  let saved = "";
  let loading: Promise<void> | null = null;
  /** The save loop, while one runs. */
  let saving: Promise<void> | null = null;

  const set = (changes: Partial<NotesView>) => {
    view = { ...view, ...changes };
    show(view);
  };

  /** Saves until the database has what is on the screen, or a save fails. */
  async function saveAll(): Promise<void> {
    while (view.text !== saved) {
      const text = view.text;
      try {
        await call("notes_save", { project, notes: text });
        saved = text;
      } catch (problem) {
        set({ state: "unsaved", problem: words(problem) });
        return;
      }
    }
    set({ state: "saved", problem: null });
  }

  function load(): Promise<void> {
    loading ??= call("notes_load", { project }).then(
      (text) => {
        saved = String(text);
        set({ text: saved, loaded: true, state: "saved", problem: null });
      },
      (problem: unknown) => {
        loading = null;
        set({ problem: words(problem) });
      },
    );
    return loading;
  }

  async function settled(): Promise<void> {
    while (saving !== null) {
      await saving;
    }
  }

  return {
    load,
    change(text) {
      if (!view.loaded) {
        return;
      }
      set({ text, state: "saving" });
      // One save at a time. A change made meanwhile is picked up by the
      // loop, so the last text is the one that stays.
      saving ??= saveAll().finally(() => {
        saving = null;
      });
    },
    settled,
    async current() {
      await load();
      await settled();
      return saved;
    },
  };
}

/** The notes screen. */
export function Notes({
  view,
  onChange,
}: {
  view: NotesView;
  onChange: (text: string) => void;
}) {
  return (
    <section aria-label="Project notes" data-state={view.state}>
      <label>
        Project notes
        <textarea
          data-part="notes"
          value={view.text}
          onChange={(event) => onChange(event.target.value)}
          disabled={!view.loaded}
          rows={5}
        />
      </label>
      <p>
        Goals, decisions and where work stopped. Keep them short: every new
        session in this project is given these notes.
      </p>
      {view.problem !== null ? (
        <p role="alert">
          {view.loaded
            ? "The notes could not be saved: "
            : "The notes could not be read: "}
          {view.problem}
        </p>
      ) : (
        <p data-part="notes-state">
          {!view.loaded
            ? "Reading the notes."
            : view.state === "saved"
              ? "Saved."
              : "Saving."}
        </p>
      )}
    </section>
  );
}
