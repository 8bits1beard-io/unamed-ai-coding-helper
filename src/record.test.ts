// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Turning what the engine says about a session into the app's own record
// (build plan stage 0.2, fifth point). These tests use samples shaped like
// what engine 2.6.6 sent in a trial. The real engine is used in
// scripts/engine-tests/record.test.ts.

import { expect, test } from "vitest";
import { RecordRefused, toRecord } from "./record";

const noTokens = {
  input: 0,
  output: 0,
  reasoning: 0,
  cache: { read: 0, write: 0 },
};

/** A finished step, as the engine reports one. */
function step(change: object = {}) {
  return {
    id: "msg_2",
    type: "assistant",
    agent: "first",
    model: { id: "alpha", providerID: "standin" },
    time: { created: 1000, firstToken: 1020, streamed: 1100, completed: 1101 },
    content: [{ type: "text", text: "Hello." }],
    finish: "stop",
    cost: 0.00014,
    tokens: {
      input: 100,
      output: 20,
      reasoning: 3,
      cache: { read: 7, write: 5 },
    },
    ...change,
  };
}

/** A session, as the engine reports one. */
function session(change: object = {}) {
  return {
    id: "ses_1",
    cost: 0.00014,
    tokens: {
      input: 100,
      output: 20,
      reasoning: 3,
      cache: { read: 7, write: 5 },
    },
    time: { created: 900, updated: 1101 },
    ...change,
  };
}

const user = { id: "msg_1", type: "user", text: "Hi.", time: { created: 990 } };
const idle = { id: "msg_3", type: "idle", time: { created: 1102 } };

test("a step is read with its agent, model, provider, cost, tokens and times", () => {
  const record = toRecord(session(), [user, step(), idle]);

  expect(record.sessionID).toBe("ses_1");
  expect(record.steps).toEqual([
    {
      id: "msg_2",
      agent: "first",
      model: { providerID: "standin", id: "alpha" },
      state: "done",
      usage: {
        cost: 0.00014,
        tokens: {
          input: 100,
          output: 20,
          reasoning: 3,
          cacheRead: 7,
          cacheWrite: 5,
        },
      },
      time: {
        created: 1000,
        firstToken: 1020,
        streamed: 1100,
        completed: 1101,
      },
    },
  ]);
  expect(record.total).toEqual(record.steps[0]?.usage);
  expect(record.overhead).toEqual({
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  });
});

test("steps come out oldest first, whatever order the engine sent them in", () => {
  const later = step({
    id: "msg_9",
    time: { created: 2000, completed: 2100 },
  });
  const record = toRecord(session({ cost: 0.00028 }), [later, idle, step()]);

  expect(record.steps.map((one) => one.id)).toEqual(["msg_2", "msg_9"]);
  // A time the engine did not report is not a time of zero.
  expect(record.steps[1]?.time).toEqual({
    created: 2000,
    firstToken: null,
    streamed: null,
    completed: 2100,
  });
});

test("a total higher than the sum of the steps is kept, and the difference is reported", () => {
  const record = toRecord(
    session({
      cost: 0.00308,
      tokens: {
        input: 400,
        output: 80,
        reasoning: 3,
        cache: { read: 7, write: 5 },
      },
    }),
    [
      step(),
      step({
        id: "msg_5",
        agent: "second",
        model: { id: "beta", providerID: "standin" },
        cost: 0.0028,
        tokens: { ...noTokens, input: 200, output: 40 },
      }),
    ],
  );

  expect(record.total.cost).toBe(0.00308);
  expect(record.total.tokens.input).toBe(400);
  expect(record.steps.map((one) => one.usage?.cost)).toEqual([0.00014, 0.0028]);
  expect(record.overhead).toEqual({
    cost: 0.00014,
    tokens: {
      input: 100,
      output: 20,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
  });
});

test("a step that failed and reported no usage has none, not a usage of zero", () => {
  const failed = step({
    finish: "error",
    error: { type: "provider.transport", message: "Connection lost." },
    cost: undefined,
    tokens: undefined,
  });
  const record = toRecord(session({ cost: 0, tokens: noTokens }), [failed]);

  expect(record.steps[0]?.state).toBe("failed");
  expect(record.steps[0]?.usage).toBeNull();
});

test("a step still at work has no usage yet", () => {
  const running = step({
    time: { created: 1000 },
    cost: undefined,
    tokens: undefined,
  });
  const record = toRecord(session({ cost: 0, tokens: noTokens }), [running]);

  expect(record.steps[0]?.state).toBe("running");
  expect(record.steps[0]?.usage).toBeNull();
});

test.each([
  ["no cost", step({ cost: undefined }), "cost"],
  ["no tokens", step({ tokens: undefined }), "tokens"],
  ["a cost that is text", step({ cost: "0.1" }), "cost"],
  ["a cost below zero", step({ cost: -1 }), "cost"],
  ["a cost that is not a number at all", step({ cost: Number.NaN }), "cost"],
  [
    "no input count",
    step({ tokens: { ...noTokens, input: undefined } }),
    "tokens.input",
  ],
  [
    "half a token",
    step({ tokens: { ...noTokens, output: 1.5 } }),
    "tokens.output",
  ],
  [
    "no cache counts",
    step({ tokens: { ...noTokens, cache: undefined } }),
    "tokens.cache",
  ],
  [
    "a cache count that is null",
    step({ tokens: { ...noTokens, cache: { read: null, write: 0 } } }),
    "tokens.cache.read",
  ],
  ["no agent", step({ agent: undefined }), "agent"],
  ["an empty agent", step({ agent: "" }), "agent"],
  ["no model", step({ model: undefined }), "model"],
  ["no provider", step({ model: { id: "alpha" } }), "model.providerID"],
  ["no creation time", step({ time: { completed: 5 } }), "time.created"],
  [
    "a time that is text",
    step({ time: { created: 1, completed: "2" } }),
    "time.completed",
  ],
  ["no name", step({ id: undefined }), "id"],
])(
  "a step with %s is refused, and the error names the field",
  (_, bad, field) => {
    const read = () => toRecord(session(), [user, bad]);

    expect(read).toThrow(RecordRefused);
    expect(read).toThrow(field);
  },
);

test("a failed step that reports a cost and no tokens is refused", () => {
  const half = step({
    error: { type: "provider.transport", message: "Connection lost." },
    tokens: undefined,
  });

  expect(() => toRecord(session(), [half])).toThrow(RecordRefused);
});

test.each([
  ["no cost", session({ cost: undefined }), "cost"],
  ["no tokens", session({ tokens: undefined }), "tokens"],
  ["no name", session({ id: 7 }), "id"],
  ["nothing at all", null, "session"],
])(
  "a session with %s is refused, and the error names the field",
  (_, bad, field) => {
    const read = () => toRecord(bad, [step()]);

    expect(read).toThrow(RecordRefused);
    expect(read).toThrow(field);
  },
);

test("an entry that is not an entry, or a list that is not a list, is refused", () => {
  expect(() => toRecord(session(), [step(), "text"])).toThrow(RecordRefused);
  expect(() => toRecord(session(), [{ id: "msg_4" }])).toThrow(RecordRefused);
  expect(() => toRecord(session(), {})).toThrow(RecordRefused);
});

test("a refusal says which step it was about, and repeats nothing the step said", () => {
  const bad = step({
    cost: undefined,
    content: [{ type: "text", text: "private words" }],
  });
  const error = (() => {
    try {
      toRecord(session(), [bad]);
    } catch (problem) {
      return problem;
    }
  })();

  expect(error).toBeInstanceOf(RecordRefused);
  expect((error as Error).message).toContain("msg_2");
  expect((error as Error).message).not.toContain("private words");
});
