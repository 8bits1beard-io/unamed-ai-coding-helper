// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// How the engine's client package, running in the interface, reaches the
// engine: through the backend, which alone knows the engine's address and
// password (decision D44). A whole conversation through it, with the real
// engine, is in scripts/engine-tests/engine-fetch.test.ts.

import { expect, test } from "vitest";
import {
  type BackendCall,
  ENGINE_THROUGH_BACKEND,
  fetchThroughBackend,
} from "./engine-fetch";

const encode = (text: string) => new TextEncoder().encode(text).buffer;

function bodyOf(response: Response): ReadableStream<Uint8Array> {
  if (response.body === null) {
    throw new Error("the reply has no body");
  }
  return response.body;
}

/** A pretend backend that answers every request with the same reply. */
function pretendBackend(reply: {
  status?: number;
  contentType?: string | null;
  pieces?: string[];
  failAt?: number;
}) {
  const calls: Array<{ command: string; args: Record<string, unknown> }> = [];
  let handedOver = 0;
  const call: BackendCall = async (command, args = {}) => {
    calls.push({ command, args });
    if (command === "engine_open") {
      return {
        id: 7,
        status: reply.status ?? 200,
        contentType:
          reply.contentType === undefined
            ? "application/json"
            : reply.contentType,
      };
    }
    if (command === "engine_read") {
      if (handedOver === reply.failAt) {
        throw "the engine's answer stopped before its end";
      }
      const piece = (reply.pieces ?? [])[handedOver];
      handedOver += 1;
      return encode(piece ?? "");
    }
    return null;
  };
  return { call, calls };
}

test("a request is handed to the backend as a method, a path and a body, and nothing else", async () => {
  const backend = pretendBackend({ pieces: ['{"ok":true}'] });
  const fetchIt = fetchThroughBackend(backend.call);

  const response = await fetchIt(
    `${ENGINE_THROUGH_BACKEND}/api/session/ses_1/prompt?wait=1`,
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "x" },
      body: '{"text":"Hello"}',
    },
  );

  expect(backend.calls[0]).toEqual({
    command: "engine_open",
    args: {
      method: "POST",
      path: "/api/session/ses_1/prompt?wait=1",
      body: '{"text":"Hello"}',
    },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(await response.json()).toEqual({ ok: true });
});

test("a request with no body is handed over with none", async () => {
  const backend = pretendBackend({ pieces: ["{}"] });

  await fetchThroughBackend(backend.call)(
    new URL("/api/info", ENGINE_THROUGH_BACKEND),
  );

  expect(backend.calls[0].args).toEqual({
    method: "GET",
    path: "/api/info",
    body: null,
  });
});

test("the reply's body arrives piece by piece and each piece is asked for only when wanted", async () => {
  const backend = pretendBackend({
    contentType: "text/event-stream",
    pieces: ["data: one\n\n", "data: two\n\n", "data: thr", "ee\n\n"],
  });

  const response = await fetchThroughBackend(backend.call)(
    `${ENGINE_THROUGH_BACKEND}/api/event`,
  );
  const reads = () =>
    backend.calls.filter((call) => call.command === "engine_read").length;
  // Opening the reply does not read all of it.
  expect(reads()).toBeLessThanOrEqual(1);

  const reader = bodyOf(response).getReader();
  const decoder = new TextDecoder();
  const first = await reader.read();
  expect(decoder.decode(first.value)).toBe("data: one\n\n");
  expect(reads()).toBeLessThanOrEqual(2);

  let rest = "";
  for (;;) {
    const next = await reader.read();
    if (next.done) {
      break;
    }
    rest += decoder.decode(next.value, { stream: true });
  }
  expect(rest).toBe("data: two\n\ndata: three\n\n");
  // The backend closes a reply that was read to its end by itself.
  expect(backend.calls.some((call) => call.command === "engine_close")).toBe(
    false,
  );
});

test("a reply that says it has no content has none", async () => {
  const backend = pretendBackend({ status: 204, contentType: null });

  const response = await fetchThroughBackend(backend.call)(
    `${ENGINE_THROUGH_BACKEND}/api/session/ses_1`,
    { method: "DELETE" },
  );

  expect(response.status).toBe(204);
  expect(response.body).toBeNull();
  expect(backend.calls.at(-1)).toEqual({
    command: "engine_close",
    args: { id: 7 },
  });
});

test("a reply that is no longer wanted is closed at the backend", async () => {
  const backend = pretendBackend({ pieces: ["one", "two", "three"] });

  const response = await fetchThroughBackend(backend.call)(
    `${ENGINE_THROUGH_BACKEND}/api/event`,
  );
  await bodyOf(response).cancel();

  expect(backend.calls.at(-1)).toEqual({
    command: "engine_close",
    args: { id: 7 },
  });
});

test("a request that is called off is closed at the backend and its reply fails", async () => {
  const backend = pretendBackend({ pieces: ["one", "two", "three"] });
  const callOff = new AbortController();

  const response = await fetchThroughBackend(backend.call)(
    `${ENGINE_THROUGH_BACKEND}/api/event`,
    { signal: callOff.signal },
  );
  const reader = bodyOf(response).getReader();
  await reader.read();
  callOff.abort();

  await expect(reader.read()).rejects.toThrow();
  expect(backend.calls).toContainEqual({
    command: "engine_close",
    args: { id: 7 },
  });

  // Called off before it starts, it is never sent.
  const before = pretendBackend({});
  await expect(
    fetchThroughBackend(before.call)(`${ENGINE_THROUGH_BACKEND}/api/info`, {
      signal: callOff.signal,
    }),
  ).rejects.toThrow();
  expect(before.calls).toEqual([]);
});

test("a request called off while it is being opened is closed at the backend and fails", async () => {
  const backend = pretendBackend({ pieces: ["one", "two"] });
  const callOff = new AbortController();
  // The backend is still opening the reply when the request is called off.
  const slow: BackendCall = async (command, args) => {
    if (command === "engine_open") {
      callOff.abort();
    }
    return backend.call(command, args);
  };

  await expect(
    fetchThroughBackend(slow)(`${ENGINE_THROUGH_BACKEND}/api/event`, {
      signal: callOff.signal,
    }),
  ).rejects.toThrow();

  expect(backend.calls.at(-1)).toEqual({
    command: "engine_close",
    args: { id: 7 },
  });
});

test("a reply that breaks off is an error, not a short reply", async () => {
  const backend = pretendBackend({ pieces: ["one", "two"], failAt: 1 });

  const response = await fetchThroughBackend(backend.call)(
    `${ENGINE_THROUGH_BACKEND}/api/session`,
  );

  await expect(response.text()).rejects.toThrow(/stopped before its end/);
});

test("a request the backend refuses fails with the backend's reason", async () => {
  const call: BackendCall = async () => {
    throw "the engine is not running";
  };

  await expect(
    fetchThroughBackend(call)(`${ENGINE_THROUGH_BACKEND}/api/info`),
  ).rejects.toThrow(/the engine is not running/);
});
