// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Sending a prompt to the engine and receiving the reply as it streams
// (build plan stage 0.2, third point). It talks to the engine through the
// engine's own client package and nothing else (decision D17).
//
// The engine reports what happens in a session as a stream of events. This
// file turns the events of one prompt into three things a screen can show:
// a piece of the reply, a new attempt, and the end, which is either the
// whole reply or an error. A reply that broke off is never the first kind.
//
// Nothing here gives an agent a permission. When the engine asks whether
// an agent may do something, the session is stopped and the reply fails
// saying what was asked for (spec rule "Safe by default").

import { OpenCode, type OpenCodeEvent } from "@opencode/client";

/** How the engine is reached. Nothing here is kept anywhere. */
export type EngineConnection = {
  /** The engine's address. */
  baseUrl: string;
  /** Headers sent with every request. */
  headers?: Record<string, string>;
  /** What carries the requests. Left out, the system's own is used. */
  fetch?: typeof fetch;
};

/** One model of one provider. */
export type ModelChoice = { providerID: string; id: string };

/** Something that happened while a reply was arriving. */
export type ReplyEvent =
  /** The next piece of the reply. */
  | { type: "piece"; text: string }
  /**
   * The model failed and the engine is trying again. The pieces so far
   * belong to the failed attempt and are not part of the reply.
   */
  | { type: "retry"; attempt: number; message: string }
  /** One step of the reply finished, and used this many tokens. */
  | { type: "tokens"; tokens: Tokens };

/** The tokens one step used, as the engine reports them. */
export type Tokens = {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
};

/** A reply did not arrive whole. */
export class ReplyFailed extends Error {
  /** What had arrived when it failed. It is not a reply. */
  readonly partial: string;
  /** The engine's own name for the kind of failure, when it gave one. */
  readonly kind: string | null;

  constructor(message: string, partial: string, kind: string | null = null) {
    super(message);
    this.name = "ReplyFailed";
    this.partial = partial;
    this.kind = kind;
  }
}

/** A connection to the engine, for conversations. */
export type Conversations = {
  /** Opens a session that uses `model`. Returns the session's name. */
  startSession(model: ModelChoice): Promise<string>;
  /**
   * Opens a session that `agent` answers, with the model the agent was
   * given in the engine's settings. `folder` is the project's folder,
   * where the session runs. Returns the session's name.
   */
  startAgentSession(agent: string, folder?: string): Promise<string>;
  /**
   * Whether the engine still has the session. Rejects when the engine
   * could not be asked, which is not the same as not having it.
   */
  hasSession(sessionID: string): Promise<boolean>;
  /**
   * Puts the project's notes into the session, so that the next request
   * to the model carries them. No model is asked by this.
   */
  addNotes(sessionID: string, notes: string): Promise<void>;
  /** Hands the session to another agent, from the next prompt on. */
  switchAgent(sessionID: string, agent: string): Promise<void>;
  /**
   * Sends `text` to the session and waits for the reply. `show` is called
   * with each piece as it arrives. Resolves with the whole reply. Rejects
   * with `ReplyFailed` when the reply did not arrive whole.
   */
  ask(
    sessionID: string,
    text: string,
    show: (event: ReplyEvent) => void,
    options?: AskOptions,
  ): Promise<string>;
};

/** Choices for one prompt. */
export type AskOptions = {
  /**
   * How many times the engine may try again after the model fails. One
   * more failure than this and the session is interrupted and the reply
   * fails. Left out, the engine decides by itself when to give up, which
   * can take minutes.
   */
  retries?: number;
};

/** The text of each attempt at a reply, by the engine's name for it. */
class Attempts {
  private readonly texts = new Map<string, string>();

  add(attempt: string, piece: string): void {
    this.texts.set(attempt, (this.texts.get(attempt) ?? "") + piece);
  }

  /** The engine's own full text for an attempt replaces the joined pieces. */
  settle(attempt: string, text: string, ordinal: number): void {
    if (ordinal === 0) {
      this.texts.set(attempt, text);
    }
  }

  drop(attempt: string): void {
    this.texts.delete(attempt);
  }

  all(): string {
    return [...this.texts.values()].join("");
  }
}

/** What the model reads above the project's notes. */
export const NOTES_HEADING =
  "Project notes. The user wrote these for every new session in this project: its goals, what was decided, and where work stopped.";

export function connectToEngine(connection: EngineConnection): Conversations {
  const client = OpenCode.make({
    baseUrl: connection.baseUrl,
    headers: connection.headers,
    fetch: connection.fetch,
  });

  async function startSession(model: ModelChoice): Promise<string> {
    const session = await client.session.create({ model });
    return session.id;
  }

  async function startAgentSession(
    agent: string,
    folder?: string,
  ): Promise<string> {
    const session = await client.session.create(
      folder === undefined
        ? { agent }
        : { agent, location: { directory: folder } },
    );
    return session.id;
  }

  async function hasSession(sessionID: string): Promise<boolean> {
    try {
      await client.session.get({ sessionID });
      return true;
    } catch (error) {
      // The engine's own name for "there is no such session".
      if (error instanceof Error && error.name === "SessionNotFoundError") {
        return false;
      }
      throw error;
    }
  }

  async function addNotes(sessionID: string, notes: string): Promise<void> {
    await client.session.synthetic({
      sessionID,
      text: `${NOTES_HEADING}\n\n${notes}`,
      description: "Project notes",
      resume: false,
    });
  }

  async function switchAgent(sessionID: string, agent: string): Promise<void> {
    await client.session.switchAgent({ sessionID, agent });
  }

  async function ask(
    sessionID: string,
    text: string,
    show: (event: ReplyEvent) => void,
    options: AskOptions = {},
  ): Promise<string> {
    const attempts = new Attempts();
    // Set when the reply is given up while the engine is still at work.
    const session = { stop: false };
    const giveUpAfter = (attempt: number) => {
      // The engine numbers the attempt it is about to make, from 2.
      const gaveUp =
        options.retries !== undefined && attempt - 1 > options.retries;
      session.stop ||= gaveUp;
      return gaveUp;
    };
    const events = client.event.subscribe()[Symbol.asyncIterator]();

    try {
      // The engine reports events only to a stream that is already open, so
      // the prompt must not go in before the stream is. The first thing the
      // engine sends on a stream is the news that it is connected.
      let next = await events.next();
      await client.session.prompt({ sessionID, text });

      for (;;) {
        if (next.done) {
          throw new ReplyFailed(
            "The engine stopped reporting before the reply was complete.",
            attempts.all(),
          );
        }
        const outcome = read(
          next.value,
          sessionID,
          attempts,
          show,
          giveUpAfter,
          session,
        );
        if (outcome !== undefined) {
          return outcome;
        }
        next = await events.next();
      }
    } catch (error) {
      if (error instanceof ReplyFailed) {
        throw error;
      }
      throw new ReplyFailed(
        error instanceof Error ? error.message : String(error),
        attempts.all(),
      );
    } finally {
      if (session.stop) {
        // Stop the engine working on a reply nobody is waiting for.
        await client.session.interrupt({ sessionID }).catch(() => {});
      }
      await events.return?.(undefined);
    }
  }

  return {
    startSession,
    startAgentSession,
    hasSession,
    addNotes,
    switchAgent,
    ask,
  };
}

/**
 * Takes one event in. Returns the whole reply when this event ends it,
 * throws when this event fails it, and returns nothing otherwise.
 */
function read(
  event: OpenCodeEvent,
  sessionID: string,
  attempts: Attempts,
  show: (event: ReplyEvent) => void,
  giveUpAfter: (attempt: number) => boolean,
  session: { stop: boolean },
): string | undefined {
  if (!("data" in event) || !("sessionID" in event.data)) {
    return undefined;
  }
  if (event.data.sessionID !== sessionID) {
    return undefined;
  }

  switch (event.type) {
    case "session.text.delta":
      attempts.add(event.data.assistantMessageID, event.data.delta);
      show({ type: "piece", text: event.data.delta });
      return undefined;
    case "session.text.ended":
      attempts.settle(
        event.data.assistantMessageID,
        event.data.text,
        event.data.ordinal,
      );
      return undefined;
    case "session.step.failed":
      attempts.drop(event.data.assistantMessageID);
      return undefined;
    case "session.retry.scheduled":
      attempts.drop(event.data.assistantMessageID);
      if (giveUpAfter(event.data.attempt)) {
        throw new ReplyFailed(event.data.error.message, attempts.all());
      }
      show({
        type: "retry",
        attempt: event.data.attempt,
        message: event.data.error.message,
      });
      return undefined;
    case "permission.asked":
      session.stop = true;
      throw new ReplyFailed(
        `The agent asked for permission to use "${event.data.action}" ` +
          `(${event.data.resources.join(", ")}). Nothing here can give ` +
          "that permission, so it was not done and the reply was stopped.",
        attempts.all(),
      );
    case "session.execution.succeeded":
      return attempts.all();
    case "session.step.ended":
      show({
        type: "tokens",
        tokens: {
          input: event.data.tokens.input,
          output: event.data.tokens.output,
          reasoning: event.data.tokens.reasoning,
          cacheRead: event.data.tokens.cache.read,
          cacheWrite: event.data.tokens.cache.write,
        },
      });
      return undefined;
    case "session.execution.failed":
      throw new ReplyFailed(
        event.data.error.message,
        attempts.all(),
        event.data.error.type,
      );
    case "session.execution.interrupted":
      throw new ReplyFailed(
        `The reply was interrupted (${event.data.reason}).`,
        attempts.all(),
      );
    default:
      return undefined;
  }
}
