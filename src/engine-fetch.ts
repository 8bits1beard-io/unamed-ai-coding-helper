// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// How the engine's client package reaches the engine from the interface
// (decision D44). The client is given this in place of the system's own
// `fetch`. Each request is handed to the backend as a method, a path and a
// body. The backend alone knows the engine's address and its password, adds
// them, and hands the reply back in pieces. So neither the address nor the
// password is ever in the interface, and the interface needs no permission
// to reach the network.

/** Calls one of the backend's own commands. */
export type BackendCall = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

/**
 * The address the client is given for the engine. It is not a real address
 * and nothing is ever sent to it. Only the path after it is used.
 */
export const ENGINE_THROUGH_BACKEND = "http://engine.invalid";

/** What the backend's "engine_open" command returns. */
type Opened = { id: number; status: number; contentType: string | null };

/** Kinds of reply that never have a body. */
const WITHOUT_A_BODY = new Set([204, 205, 304]);

function problemFrom(reason: unknown): Error {
  return new TypeError(
    reason instanceof Error ? reason.message : String(reason),
  );
}

/** A `fetch` for the engine's client that goes through the backend. */
export function fetchThroughBackend(call: BackendCall): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const signal = request.signal;
    signal.throwIfAborted();

    const address = new URL(request.url);
    const body = request.body === null ? null : await request.text();

    let opened: Opened;
    try {
      opened = (await call("engine_open", {
        method: request.method,
        path: address.pathname + address.search,
        body,
      })) as Opened;
    } catch (reason) {
      throw problemFrom(reason);
    }
    const { id, status, contentType } = opened;

    let closed = false;
    const close = () => {
      if (!closed) {
        closed = true;
        void call("engine_close", { id }).catch(() => {});
      }
    };

    // Called off while the backend was opening the reply: nobody will
    // read it, so it is closed here and the request fails.
    if (signal.aborted) {
      close();
      throw signal.reason;
    }

    if (WITHOUT_A_BODY.has(status)) {
      close();
      return new Response(null, { status });
    }

    const pieces = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          try {
            const piece = new Uint8Array(
              (await call("engine_read", { id })) as ArrayBuffer,
            );
            if (signal.aborted) {
              controller.error(signal.reason);
            } else if (piece.byteLength === 0) {
              // The backend closes a reply that has reached its end.
              closed = true;
              controller.close();
            } else {
              controller.enqueue(piece);
            }
          } catch (reason) {
            closed = true;
            controller.error(
              signal.aborted ? signal.reason : problemFrom(reason),
            );
          }
        },
        cancel() {
          close();
        },
      },
      // Nothing is read ahead: a piece is asked for when it is wanted.
      { highWaterMark: 0 },
    );
    signal.addEventListener("abort", close, { once: true });

    const headers = new Headers();
    if (contentType !== null) {
      headers.set("content-type", contentType);
    }
    return new Response(pieces, { status, headers });
  };
}

/**
 * The door Tauri gives every page of the app for calling the backend's own
 * commands (decision D41). Outside the app there is none.
 */
export function backendCall(): BackendCall | null {
  const door = (globalThis as { __TAURI_INTERNALS__?: { invoke: BackendCall } })
    .__TAURI_INTERNALS__;
  return door === undefined
    ? null
    : (command, args) => door.invoke(command, args);
}
