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
