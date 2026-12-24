// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The plain chat screen of stage 0.2 (build plan stage 0.2, seventh
// point): type a message, pick one of two agents, see the reply arrive and
// its token count when it finishes. It has no styling and later stages
// replace it. It gives no agent a permission: when an agent asks for one,
// the reply fails saying so (see conversation.ts).

import { useMemo, useState } from "react";
import {
  type Conversations,
  ReplyFailed,
  type ReplyEvent,
  type Tokens,
} from "./conversation";

/** An agent the screen offers, as the backend names it. */
export type ChatAgent = {
  /** The name the engine knows the agent by. */
  name: string;
  /** The provider and the model, as "provider/model". Empty for none. */
  model: string;
  /** The name the user gave the agent. Left out, it is `name`. */
  label?: string;
};

/** The name of an agent as a person reads it. */
export function labelOf(agent: ChatAgent): string {
  return agent.label ?? agent.name;
}

/** One message and what came back. */
export type Turn = {
  agent: string;
  model: string;
  question: string;
  /** The reply so far. When `error` is set it is not a complete reply. */
  reply: string;
  /** Things worth knowing that are not part of the reply. */
  notes: string[];
  /** The tokens the reply used, once it has finished. */
  tokens: Tokens | null;
  /** Why the reply failed, in plain words. */
  error: string | null;
  done: boolean;
};

/** What keeps a conversation, so that it outlives the screen. */
export type Saver = {
  /** Saves a message as it is sent. Resolves with the saved turn's name. */
  begin(turn: {
    agent: string;
    model: string;
    question: string;
  }): Promise<number>;
  /** Saves what has come back so far, or how the turn ended. */
  save(id: number, turn: Turn): Promise<void>;
  /** Saves which session of the engine the conversation runs in. */
  session(id: string, agent: string): Promise<void>;
};

/** A conversation as it was saved. */
export type Earlier = {
  turns: Turn[];
  /** The engine's session it ran in, and the agent that answered last. */
  session: { id: string; agent: string } | null;
};

/** Choices for one conversation. */
export type ChatOptions = {
  /** The project's folder, where the conversation's session runs. */
  folder?: string;
  /** Left out, nothing is saved. */
  saver?: Saver;
  /**
   * Reads the project's notes as they are now. They are put into every
   * new session before its first message. Left out, there are none.
   */
  notes?: () => Promise<string>;
  /** The conversation so far, to be shown again and carried on. */
  earlier?: Earlier;
  /**
   * Told true when a message has been saved and its reply is under way,
   * and false when the reply is over, however it ended.
   */
  underWay?: (yes: boolean) => void;
  /** The time in milliseconds. Left out, the system's clock. */
  now?: () => number;
};

/** How many times the end of a reply is saved before giving up. */
const FINAL_SAVES = 3;

/** While a reply arrives it is saved this often, and again when it ends. */
const SAVE_EVERY_MS = 500;

/** The backend refuses in plain text. Anything else is put into words. */
function words(problem: unknown): string {
  if (typeof problem === "string") {
    return problem;
  }
  return problem instanceof Error ? problem.message : String(problem);
}

/** The tokens every reply in a conversation used, added up. */
export function usageOf(turns: readonly Turn[]): Tokens | null {
  let sum: Tokens | null = null;
  for (const turn of turns) {
    if (turn.tokens !== null) {
      sum = add(sum, turn.tokens);
    }
  }
  return sum;
}

/**
 * How many times the engine may try again after the model fails. Left to
 * itself it tries about a dozen times, which can take minutes (decision
 * D44).
 */
const RETRIES = 2;

function add(sum: Tokens | null, step: Tokens): Tokens {
  return {
    input: (sum?.input ?? 0) + step.input,
    output: (sum?.output ?? 0) + step.output,
    reasoning: (sum?.reasoning ?? 0) + step.reasoning,
    cacheRead: (sum?.cacheRead ?? 0) + step.cacheRead,
    cacheWrite: (sum?.cacheWrite ?? 0) + step.cacheWrite,
  };
}

function inPlainWords(problem: unknown, agent: ChatAgent): string {
  if (problem instanceof ReplyFailed && problem.kind === "provider.no-route") {
    return (
      `The engine has no way to reach ${agent.model}. It is probably not ` +
      "signed in to that provider. Sign the engine in, then start the app again."
    );
  }
  return words(problem);
}

/**
 * The conversation behind the screen. `show` is called with every turn so
 * far each time something changes.
 */
export function createChat(
  conversations: Conversations,
  agents: readonly ChatAgent[],
  show: (turns: Turn[]) => void,
  options: ChatOptions = {},
): { send(text: string, agentName: string): Promise<void> } {
  const { folder, saver } = options;
  const now = options.now ?? (() => Date.now());
  const turns: Turn[] = (options.earlier?.turns ?? []).map((turn) => ({
    ...turn,
    notes: [...turn.notes],
  }));
  let session = options.earlier?.session ?? null;
  // The session as the saver last took it. When saving it failed, it is
  // saved again before the next message is asked.
  let kept = session;
  // The session that still has to be given the project's notes.
  let withoutNotes: string | null = null;
  // A saved session is from an earlier start of the app. The engine may
  // no longer have it, so it is looked for before its first use.
  let lookedFor = session === null;

  async function send(text: string, agentName: string): Promise<void> {
    const agent = agents.find((known) => known.name === agentName);
    const question = text.trim();
    // An agent with no model cannot answer, so nothing is sent to it.
    if (agent === undefined || question === "" || agent.model === "") {
      return;
    }

    // The turn keeps the name the user read, as it was when it was sent.
    const turn: Turn = {
      agent: labelOf(agent),
      model: agent.model,
      question,
      reply: "",
      notes: [],
      tokens: null,
      error: null,
      done: false,
    };
    let tokens: Tokens | null = null;
    const change = (changes: Partial<Turn>) => {
      Object.assign(turn, changes);
      show(turns.map((each) => ({ ...each, notes: [...each.notes] })));
    };
    turns.push(turn);
    change({});

    // The message is saved before the engine is asked. One that cannot be
    // saved is not sent: what is on the screen must be in the database.
    // Under way from before the first save: once the message is in the
    // database, whoever reads it must find that it is being worked on.
    options.underWay?.(true);
    let saved: number | null = null;
    if (saver !== undefined) {
      try {
        saved = await saver.begin({
          agent: labelOf(agent),
          model: agent.model,
          question,
        });
      } catch (problem) {
        change({
          error: `This message could not be saved, so it was not sent: ${words(problem)}`,
          done: true,
        });
        options.underWay?.(false);
        return;
      }
    }
    // Saves go one after another, so the last one is the one that stays.
    let saving: Promise<void> = Promise.resolve();
    let lastSave = now();
    let notSaved: string | null = null;
    const save = () => {
      if (saver === undefined || saved === null) {
        return;
      }
      const id = saved;
      const copy = { ...turn, notes: [...turn.notes] };
      saving = saving
        .then(() => saver.save(id, copy))
        .then(
          () => {
            notSaved = null;
          },
          (problem: unknown) => {
            notSaved = words(problem);
          },
        );
    };
    const saveNowAndThen = () => {
      if (now() - lastSave >= SAVE_EVERY_MS) {
        lastSave = now();
        save();
      }
    };
    const end = async (changes: Partial<Turn>) => {
      change({ ...changes, done: true });
      // The end is what marks the turn as over in the database, so a
      // failure to save it is tried again before it is given up.
      for (let attempt = 0; attempt < FINAL_SAVES; attempt += 1) {
        save();
        await saving;
        if (notSaved === null) {
          break;
        }
      }
      if (notSaved !== null) {
        change({
          notes: [...turn.notes, `This reply could not be saved: ${notSaved}`],
        });
      }
    };

    const take = (event: ReplyEvent) => {
      if (event.type === "piece") {
        change({ reply: turn.reply + event.text });
        saveNowAndThen();
      } else if (event.type === "retry") {
        // The pieces so far belong to an attempt that failed.
        change({
          reply: "",
          notes: [
            ...turn.notes,
            `The model failed (${event.message}). Attempt ${event.attempt} is under way.`,
          ],
        });
      } else {
        tokens = add(tokens, event.tokens);
      }
    };

    try {
      if (session !== null && !lookedFor) {
        if (!(await conversations.hasSession(session.id))) {
          session = null;
          change({
            notes: [
              ...turn.notes,
              "The engine no longer has this conversation, so this message starts a new session. The model does not know what was said before.",
            ],
          });
        }
        lookedFor = true;
      }
      if (session === null) {
        session = {
          id: await conversations.startAgentSession(agent.name, folder),
          agent: agent.name,
        };
        withoutNotes = session.id;
      } else if (session.agent !== agent.name) {
        await conversations.switchAgent(session.id, agent.name);
        session = { id: session.id, agent: agent.name };
      }
      // A new session gets the notes before its first message. When that
      // fails the message is not asked, and the next one tries again.
      if (withoutNotes === session.id) {
        const notes = (await options.notes?.()) ?? "";
        if (notes.trim() !== "") {
          await conversations.addNotes(session.id, notes.trim());
        }
        withoutNotes = null;
      }
      // Nothing is asked in a session the app could not find again.
      if (kept?.id !== session.id || kept.agent !== session.agent) {
        await saver?.session(session.id, session.agent);
        kept = session;
      }
      const reply = await conversations.ask(session.id, question, take, {
        retries: RETRIES,
      });
      await end({ reply, tokens });
    } catch (problem) {
      await end({
        reply: problem instanceof ReplyFailed ? problem.partial : turn.reply,
        error: inPlainWords(problem, agent),
      });
    } finally {
      options.underWay?.(false);
    }
  }

  return { send };
}

/** Every message so far and what came back. */
export function Turns({ turns }: { turns: readonly Turn[] }) {
  return (
    <ol>
      {turns.map((turn, index) => (
        <li key={index} data-done={turn.done}>
          <p>You: {turn.question}</p>
          <p>
            {turn.agent} ({turn.model}):
          </p>
          {turn.notes.map((note, at) => (
            <p key={at} data-part="note">
              {note}
            </p>
          ))}
          {turn.error === null ? (
            <p data-part="reply">{turn.reply}</p>
          ) : (
            <>
              <p role="alert">{turn.error}</p>
              {turn.reply === "" ? null : (
                <p>
                  This arrived before it failed and is not a complete reply:{" "}
                  {turn.reply}
                </p>
              )}
            </>
          )}
          {turn.tokens === null ? null : (
            <p data-part="tokens">
              Tokens: {turn.tokens.input} in, {turn.tokens.output} out
              {turn.tokens.reasoning > 0
                ? `, ${turn.tokens.reasoning} reasoning`
                : ""}
              {turn.tokens.cacheRead + turn.tokens.cacheWrite > 0
                ? `, ${turn.tokens.cacheRead} read from cache, ${turn.tokens.cacheWrite} written to cache`
                : ""}
            </p>
          )}
          {turn.done ? null : <p>…</p>}
        </li>
      ))}
    </ol>
  );
}

/**
 * The agent offered first: the one that answered last in the saved
 * conversation when it still exists, and otherwise the first agent.
 */
export function agentToStart(
  agents: readonly ChatAgent[],
  earlier: Earlier | undefined,
): string {
  const last = earlier?.session?.agent;
  const known = agents.find((agent) => agent.name === last);
  return (known ?? agents[0])?.name ?? "";
}

/** What the project's replies have used so far. */
export function Usage({ turns }: { turns: readonly Turn[] }) {
  const usage = usageOf(turns);
  if (usage === null) {
    return null;
  }
  return (
    <p data-part="usage">
      Tokens used in this project: {usage.input} in, {usage.output} out
    </p>
  );
}

/** The screen. */
export function ChatScreen({
  conversations,
  agents,
  folder,
  saver,
  earlier,
  underWay,
  notes,
  paused = false,
}: {
  conversations: Conversations;
  agents: readonly ChatAgent[];
  /** The project's folder, where the conversation's session runs. */
  folder?: string;
  /** Left out, nothing is saved. */
  saver?: Saver;
  /** The conversation so far, to be shown again and carried on. */
  earlier?: Earlier;
  /** Told when a reply is under way and when it is over. */
  underWay?: (yes: boolean) => void;
  /** Reads the project's notes as they are now, for a new session. */
  notes?: () => Promise<string>;
  /**
   * Whether sending waits: a model is being changed, and the engine is
   * about to be started again. What is typed stays.
   */
  paused?: boolean;
}) {
  const [turns, setTurns] = useState<Turn[]>(earlier?.turns ?? []);
  const [draft, setDraft] = useState("");
  const [chosen, setChosen] = useState(() => agentToStart(agents, earlier));
  const [busy, setBusy] = useState(false);
  const chat = useMemo(
    () =>
      createChat(conversations, agents, setTurns, {
        folder,
        saver,
        earlier,
        underWay,
        notes,
      }),
    [conversations, agents, folder, saver, earlier, underWay, notes],
  );

  // An agent that has no model yet cannot be written to.
  const withoutModel =
    agents.find((agent) => agent.name === chosen)?.model === "";

  const send = () => {
    const text = draft;
    if (busy || paused || withoutModel || text.trim() === "") {
      return;
    }
    setBusy(true);
    setDraft("");
    void chat.send(text, chosen).finally(() => setBusy(false));
  };

  return (
    <section>
      <Turns turns={turns} />
      <Usage turns={turns} />
      <fieldset>
        <legend>Agent</legend>
        {agents.map((agent) => (
          <label key={agent.name}>
            <input
              type="radio"
              name="agent"
              value={agent.name}
              data-agent={labelOf(agent)}
              checked={chosen === agent.name}
              onChange={() => setChosen(agent.name)}
            />
            {labelOf(agent)} (
            {agent.model === "" ? "no model yet" : agent.model})
          </label>
        ))}
      </fieldset>
      <label>
        Message
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={3}
        />
      </label>
      <button
        type="button"
        onClick={send}
        disabled={busy || paused || withoutModel}
      >
        Send
      </button>
      {withoutModel ? (
        <p data-part="no-model">
          This agent has no model yet. Choose one for it further down this page,
          then write to it.
        </p>
      ) : null}
      {paused ? (
        <p data-part="sending-paused">
          A model is being changed. You can send when that is done.
        </p>
      ) : null}
    </section>
  );
}
