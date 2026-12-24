// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Reading a session's record from the engine and turning it into the
// app's own form (build plan stage 0.2, fifth point). The cost features of
// later stages are built on this.
//
// The engine keeps, for every step an agent took, which agent and model it
// was, what it cost, the tokens it used and when it happened. It also
// keeps a total for the session. The total can be more than the steps add
// up to, because the engine does work of its own in a session, such as
// asking a model for a title. The total is kept as the engine reports it,
// and the difference is reported beside it as the engine's overhead.
//
// Nothing is guessed. A field that is missing or of the wrong kind refuses
// the whole record, because a cost read as zero is a wrong cost.

import { OpenCode } from "@opencode/client";
import type { EngineConnection, ModelChoice, Tokens } from "./conversation";

/** What a step, or a whole session, used. Cost is in US dollars. */
export type Usage = { cost: number; tokens: Tokens };

/** One step an agent took: one answer from a model. */
export type Step = {
  /** The engine's name for the step. */
  id: string;
  agent: string;
  model: ModelChoice;
  /**
   * "done" when it finished, "failed" when the engine recorded an error
   * for it, "running" when it has not ended yet.
   */
  state: "done" | "failed" | "running";
  /**
   * What it used. A step that failed or has not ended may have none: the
   * engine reported nothing, which is not the same as nothing used.
   */
  usage: Usage | null;
  /** Times in milliseconds since 1970. One not reported is null. */
  time: {
    created: number;
    firstToken: number | null;
    streamed: number | null;
    completed: number | null;
  };
};

/** A session's record in the app's own form. */
export type SessionRecord = {
  sessionID: string;
  /** Every step, oldest first. */
  steps: Step[];
  /** The session's total, exactly as the engine reports it. */
  total: Usage;
  /**
   * The total less everything the steps report: what the engine used on
   * work of its own. Below zero would mean the steps report more than
   * the total; that is passed on as it is, not hidden.
   */
  overhead: Usage;
};

/** The engine's record could not be read as it stands. */
export class RecordRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordRefused";
  }
}

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the parts of one thing the engine sent. `what` says which thing,
 * for the error. No error repeats a value the engine sent, only the name
 * of the field and what was wrong with it.
 */
class Reader {
  private readonly what: string;

  constructor(what: string) {
    this.what = what;
  }

  refuse(field: string, problem: string): never {
    throw new RecordRefused(
      `The engine's record cannot be read: ${this.what} has ${problem} ` +
        `in "${field}".`,
    );
  }

  fields(value: unknown, field: string): Fields {
    if (!isFields(value)) {
      this.refuse(field, value === undefined ? "nothing" : "the wrong kind");
    }
    return value;
  }

  text(value: unknown, field: string): string {
    if (typeof value !== "string" || value === "") {
      this.refuse(field, value === undefined ? "nothing" : "no usable text");
    }
    return value;
  }

  /** A number that is zero or more. */
  amount(value: unknown, field: string): number {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      this.refuse(field, value === undefined ? "nothing" : "no usable number");
    }
    return value;
  }

  /** A whole number that is zero or more. */
  count(value: unknown, field: string): number {
    const amount = this.amount(value, field);
    if (!Number.isInteger(amount)) {
      this.refuse(field, "a number that is not whole");
    }
    return amount;
  }

  time(value: unknown, field: string): number | null {
    return value === undefined ? null : this.amount(value, field);
  }

  tokens(value: unknown, field: string): Tokens {
    const tokens = this.fields(value, field);
    const cache = this.fields(tokens.cache, `${field}.cache`);
    return {
      input: this.count(tokens.input, `${field}.input`),
      output: this.count(tokens.output, `${field}.output`),
      reasoning: this.count(tokens.reasoning, `${field}.reasoning`),
      cacheRead: this.count(cache.read, `${field}.cache.read`),
      cacheWrite: this.count(cache.write, `${field}.cache.write`),
    };
  }

  usage(from: Fields): Usage {
    return {
      cost: this.amount(from.cost, "cost"),
      tokens: this.tokens(from.tokens, "tokens"),
    };
  }
}

function toStep(entry: Fields): Step {
  const id = new Reader("a step").text(entry.id, "id");
  const reader = new Reader(`step ${id}`);

  const model = reader.fields(entry.model, "model");
  const time = reader.fields(entry.time, "time");
  const created = reader.amount(time.created, "time.created");
  const completed = reader.time(time.completed, "time.completed");

  const state =
    entry.error !== undefined
      ? "failed"
      : completed !== null
        ? "done"
        : "running";
  // A finished step must say what it used. One that failed or is still
  // at work may say nothing, but not half of it.
  const silent = entry.cost === undefined && entry.tokens === undefined;

  return {
    id,
    agent: reader.text(entry.agent, "agent"),
    model: {
      providerID: reader.text(model.providerID, "model.providerID"),
      id: reader.text(model.id, "model.id"),
    },
    state,
    usage: state !== "done" && silent ? null : reader.usage(entry),
    time: {
      created,
      firstToken: reader.time(time.firstToken, "time.firstToken"),
      streamed: reader.time(time.streamed, "time.streamed"),
      completed,
    },
  };
}

/** Dollars, without the stray last digits that subtracting leaves. */
function dollars(amount: number): number {
  return Math.round(amount * 1e12) / 1e12;
}

function less(total: Usage, steps: Step[]): Usage {
  const rest: Usage = { cost: total.cost, tokens: { ...total.tokens } };
  for (const { usage } of steps) {
    if (usage === null) {
      continue;
    }
    rest.cost -= usage.cost;
    rest.tokens.input -= usage.tokens.input;
    rest.tokens.output -= usage.tokens.output;
    rest.tokens.reasoning -= usage.tokens.reasoning;
    rest.tokens.cacheRead -= usage.tokens.cacheRead;
    rest.tokens.cacheWrite -= usage.tokens.cacheWrite;
  }
  rest.cost = dollars(rest.cost);
  return rest;
}

/**
 * Turns what the engine sent into a record: `session` is its answer for
 * the session, `entries` everything in the session's list of messages, in
 * any order. Throws `RecordRefused` if anything needed is missing or of
 * the wrong kind.
 */
export function toRecord(session: unknown, entries: unknown): SessionRecord {
  const reader = new Reader("the session");
  const about = reader.fields(session, "session");
  const sessionID = reader.text(about.id, "id");
  const total = reader.usage(about);

  if (!Array.isArray(entries)) {
    reader.refuse("messages", "the wrong kind");
  }
  const steps: Step[] = [];
  for (const entry of entries as unknown[]) {
    const fields = new Reader("the session").fields(entry, "messages");
    const type = new Reader("an entry").text(fields.type, "type");
    // The other kinds are the user's messages and the engine's own notes.
    if (type === "assistant") {
      steps.push(toStep(fields));
    }
  }
  steps.sort(
    (one, other) =>
      one.time.created - other.time.created || (one.id < other.id ? -1 : 1),
  );

  return { sessionID, steps, total, overhead: less(total, steps) };
}

/** Choices for reading a record. */
export type ReadOptions = {
  /** How many entries to ask the engine for at a time. */
  pageSize?: number;
};

/** More pages than any session has. Past this the engine is not trusted. */
const MOST_PAGES = 10_000;

/**
 * Reads the record of one session from the engine. Rejects with
 * `RecordRefused` if the engine's record cannot be read as it stands.
 */
export async function readRecord(
  connection: EngineConnection,
  sessionID: string,
  options: ReadOptions = {},
): Promise<SessionRecord> {
  const client = OpenCode.make({
    baseUrl: connection.baseUrl,
    headers: connection.headers,
    fetch: connection.fetch,
  });

  const entries: unknown[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; ; page += 1) {
    if (page === MOST_PAGES) {
      throw new RecordRefused(
        "The engine's record cannot be read: its list of messages does not end.",
      );
    }
    // The engine's cursor carries the order, and it refuses both at once.
    const answer = await client.message.list({
      sessionID,
      limit: options.pageSize,
      ...(cursor === undefined ? { order: "asc" as const } : { cursor }),
    });
    entries.push(...answer.data);
    const next = answer.cursor.next;
    if (
      answer.data.length === 0 ||
      typeof next !== "string" ||
      seen.has(next)
    ) {
      break;
    }
    seen.add(next);
    cursor = next;
  }

  // The total is read after the steps, so that it is never older than
  // they are.
  const session = await client.session.get({ sessionID });
  return toRecord(session, entries);
}
