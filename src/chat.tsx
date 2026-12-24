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
  name: string;
  /** The provider and the model, as "provider/model". */
  model: string;
};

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
  return problem instanceof Error ? problem.message : String(problem);
}

/**
 * The conversation behind the screen. `show` is called with every turn so
 * far each time something changes.
 */
export function createChat(
  conversations: Conversations,
  agents: readonly ChatAgent[],
  show: (turns: Turn[]) => void,
  /** The project's folder, where the conversation's session runs. */
  folder?: string,
): { send(text: string, agentName: string): Promise<void> } {
  const turns: Turn[] = [];
  let session: { id: string; agent: string } | null = null;

  async function send(text: string, agentName: string): Promise<void> {
    const agent = agents.find((known) => known.name === agentName);
    const question = text.trim();
    if (agent === undefined || question === "") {
      return;
    }

    const turn: Turn = {
      agent: agent.name,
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

    const take = (event: ReplyEvent) => {
      if (event.type === "piece") {
        change({ reply: turn.reply + event.text });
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
      if (session === null) {
        session = {
          id: await conversations.startAgentSession(agent.name, folder),
          agent: agent.name,
        };
      } else if (session.agent !== agent.name) {
        await conversations.switchAgent(session.id, agent.name);
        session.agent = agent.name;
      }
      const reply = await conversations.ask(session.id, question, take, {
        retries: RETRIES,
      });
      change({ reply, tokens, done: true });
    } catch (problem) {
      change({
        reply: problem instanceof ReplyFailed ? problem.partial : turn.reply,
        error: inPlainWords(problem, agent),
        done: true,
      });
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
            <p key={at}>{note}</p>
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

/** The screen. */
export function ChatScreen({
  conversations,
  agents,
  folder,
}: {
  conversations: Conversations;
  agents: readonly ChatAgent[];
  /** The project's folder, where the conversation's session runs. */
  folder?: string;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [chosen, setChosen] = useState(agents[0]?.name ?? "");
  const [busy, setBusy] = useState(false);
  const chat = useMemo(
    () => createChat(conversations, agents, setTurns, folder),
    [conversations, agents, folder],
  );

  const send = () => {
    const text = draft;
    if (busy || text.trim() === "") {
      return;
    }
    setBusy(true);
    setDraft("");
    void chat.send(text, chosen).finally(() => setBusy(false));
  };

  return (
    <section>
      <Turns turns={turns} />
      <fieldset>
        <legend>Agent</legend>
        {agents.map((agent) => (
          <label key={agent.name}>
            <input
              type="radio"
              name="agent"
              value={agent.name}
              checked={chosen === agent.name}
              onChange={() => setChosen(agent.name)}
            />
            {agent.name} ({agent.model})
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
      <button type="button" onClick={send} disabled={busy}>
        Send
      </button>
    </section>
  );
}
