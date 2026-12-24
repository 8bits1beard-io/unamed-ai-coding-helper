// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Keeping a project's conversation in the app's database, through the
// backend's named commands (features F-PROJ-1 and F-PROJ-2). The interface
// never touches the database itself (decision D18). Everything is asked
// for by project, and the backend keeps projects apart.

import type { Earlier, Saver, Turn } from "./chat";
import type { Tokens } from "./conversation";
import type { BackendCall } from "./engine-fetch";

/** A turn as the backend's "conversation_load" command returns it. */
type SavedTurn = {
  id: number;
  agent: string;
  model: string;
  question: string;
  reply: string;
  notes: string[];
  tokens: Tokens | null;
  error: string | null;
  done: boolean;
};

/** What "conversation_load" returns. */
type SavedConversation = {
  turns: SavedTurn[];
  session: { id: string; agent: string } | null;
};

/** Saves one project's conversation as it happens. */
export function saverFor(call: BackendCall, project: number): Saver {
  return {
    begin: async ({ agent, model, question }) =>
      (await call("turn_begin", { project, agent, model, question })) as number,
    save: async (turn, { reply, notes, tokens, error, done }) => {
      await call("turn_save", {
        turn,
        progress: { reply, notes, tokens, error, done },
      });
    },
    session: async (session, agent) => {
      await call("session_remember", { project, session, agent });
    },
  };
}

/** What the screen shows for a reply whose end never reached the database. */
const NOT_SAVED_TO_ITS_END =
  "This reply was not saved to its end. What is shown is not the whole reply.";

/**
 * Counts, for each project, the replies that a screen of this window is
 * working on. A turn saved as arriving says only that its end was not
 * saved. Whether anything is still at work on it is known here alone.
 */
export function inFlight(): {
  /** What a project's chat calls as a reply starts (true) and is over. */
  mark(project: number): (yes: boolean) => void;
  has(project: number): boolean;
  /** Whether a reply is arriving in any project. */
  any(): boolean;
} {
  const counts = new Map<number, number>();
  return {
    mark: (project) => (yes) => {
      counts.set(project, (counts.get(project) ?? 0) + (yes ? 1 : -1));
    },
    has: (project) => (counts.get(project) ?? 0) > 0,
    any: () => [...counts.values()].some((count) => count > 0),
  };
}

/**
 * Reads one project's conversation for a screen that is about to carry it
 * on. A reply can still be arriving: the user opened another project
 * while it did, and came back. Such a reply belongs to the screen that
 * asked for it, which goes on saving it. So the conversation is read
 * again after each `wait` and shown as it grows, and it is handed over
 * only when every reply has ended. Resolves with null when `gone` says
 * that the project was left in the meantime.
 *
 * A reply saved as arriving while `live` says that nothing is at work on
 * it will never end: saving its end failed. It is not waited for. It is
 * shown as ended and marked as not a complete reply.
 */
export async function loadWhenSettled(
  call: BackendCall,
  project: number,
  screen: {
    show(turns: Turn[]): void;
    wait(): Promise<void>;
    gone(): boolean;
    live(): boolean;
  },
): Promise<Earlier | null> {
  for (;;) {
    // Asked before reading: a reply that was under way when the reading
    // began may have ended since, and then what was read is out of date,
    // not abandoned. It is read again.
    const underWay = screen.live();
    const saved = await loadConversation(call, project);
    if (screen.gone()) {
      return null;
    }
    if (saved.turns.every((turn) => turn.done)) {
      return saved;
    }
    if (!underWay) {
      return {
        turns: saved.turns.map((turn) =>
          turn.done
            ? turn
            : {
                ...turn,
                done: true,
                error: turn.error ?? NOT_SAVED_TO_ITS_END,
              },
        ),
        session: saved.session,
      };
    }
    screen.show(saved.turns);
    await screen.wait();
    if (screen.gone()) {
      return null;
    }
  }
}

/** Reads one project's conversation as it was saved. */
export async function loadConversation(
  call: BackendCall,
  project: number,
): Promise<Earlier> {
  const saved = (await call("conversation_load", {
    project,
  })) as SavedConversation;
  return {
    turns: saved.turns.map(
      ({
        agent,
        model,
        question,
        reply,
        notes,
        tokens,
        error,
        done,
      }): Turn => ({
        agent,
        model,
        question,
        reply,
        notes,
        tokens,
        error,
        done,
      }),
    ),
    session: saved.session,
  };
}
