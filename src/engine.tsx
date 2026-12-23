// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// What the interface knows and shows about the engine. The backend starts
// the engine and refuses one that is not the pinned version (feature
// F-ENG-3). The interface asks how that went and shows the reason if the
// engine cannot be used.

/** What the backend's "engine_status" command returns. It holds no secret. */
export type EngineStatus = {
  /** "starting", "running", "failed" or "stopped". */
  state: string;
  /** The version the engine reported, once it is running. */
  version: string | null;
  /** Why it failed, in plain words. */
  message: string | null;
};

/**
 * The door Tauri gives every page of the app for calling the backend's own
 * commands. It is what Tauri's JavaScript library calls. The app uses it
 * directly for now because that library is not yet a dependency, and the
 * app's settings keep the wider `window.__TAURI__` interface switched off
 * (decision D41).
 */
type TauriDoor = {
  invoke(command: string): Promise<unknown>;
};

/**
 * Asks the backend about the engine. Outside the app, in tests and in the
 * browser preview, there is no backend, and the answer is null.
 */
export async function readEngineStatus(): Promise<EngineStatus | null> {
  const door = (globalThis as { __TAURI_INTERNALS__?: TauriDoor })
    .__TAURI_INTERNALS__;
  if (door === undefined) {
    return null;
  }
  return (await door.invoke("engine_status")) as EngineStatus;
}

/** How often the interface asks while the engine is starting. */
const ASK_EVERY_MS = 250;

const pause = () =>
  new Promise<void>((resolve) => setTimeout(resolve, ASK_EVERY_MS));

/**
 * Asks about the engine until it has started or failed, and shows each
 * answer. A backend that cannot be asked is shown as a failure.
 */
export async function watchEngine({
  read = readEngineStatus,
  show,
  wait = pause,
  stopped,
}: {
  read?: () => Promise<EngineStatus | null>;
  show: (status: EngineStatus | null) => void;
  wait?: () => Promise<void>;
  stopped: () => boolean;
}): Promise<void> {
  for (;;) {
    let status: EngineStatus | null;
    try {
      status = await read();
    } catch {
      status = {
        state: "failed",
        version: null,
        message: "The app could not ask its engine how it is doing.",
      };
    }
    if (stopped()) {
      return;
    }
    show(status);
    if (status === null || status.state !== "starting") {
      return;
    }
    await wait();
  }
}

/** The message shown when the engine cannot be used. Otherwise nothing. */
export function EngineNotice({ status }: { status: EngineStatus | null }) {
  if (status === null || status.state !== "failed") {
    return null;
  }
  return (
    <p role="alert">{status.message ?? "The app's engine is not running."}</p>
  );
}
