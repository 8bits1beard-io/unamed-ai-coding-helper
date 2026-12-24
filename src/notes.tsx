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
export type NotesControl = {
  /**
   * Reads the notes, once. Called again it shows them as they are now,
   * which may be newer than the database while a save is on its way.
   */
  load(): Promise<void>;
  /** Takes what was typed, shows it, and saves it. */
  change(text: string): void;
  /** Resolves when nothing is left to save. */
  settled(): Promise<void>;
  /**
   * The notes as they are in the database, after any save on its way.
   * Rejects when they could not be read: that is not the same as a
   * project without notes.
   */
  current(): Promise<string>;
  /** Shows the notes on another screen from now on, and not on the last. */
  watch(show: (view: NotesView) => void): void;
};

/**
 * The notes of every project that was opened in this window, one control
 * for each. A project left while its notes are being saved, and opened
 * again, gets the same control back: what was typed, and the save that is
 * on its way. A second control would read the database before that save
 * and show, and later save, an older text.
 */
export function notesByProject(call: BackendCall): {
  open(project: number, show: (view: NotesView) => void): NotesControl;
} {
  const opened = new Map<number, NotesControl>();
  return {
    open(project, show) {
      const known = opened.get(project);
      if (known !== undefined) {
        known.watch(show);
        return known;
      }
      const made = createNotes(call, project, show);
      opened.set(project, made);
      return made;
    },
  };
}

/** The control of one project's notes. */
export function createNotes(
  call: BackendCall,
  project: number,
  firstShow: (view: NotesView) => void,
): NotesControl {
  let show = firstShow;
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
    if (view.loaded) {
      show(view);
      return Promise.resolve();
    }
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
      if (!view.loaded) {
        throw new Error(view.problem ?? "The notes could not be read.");
      }
      await settled();
      return saved;
    },
    watch(next) {
      show = next;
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
