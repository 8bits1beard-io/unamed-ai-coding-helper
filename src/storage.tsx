// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// What the interface knows and shows about the app's database. The backend
// opens it and refuses a file it cannot safely use (decision D18). The
// interface asks how that went and says so plainly when nothing can be
// saved. It never reads the database itself.

import type { BackendCall } from "./engine-fetch";

/** Whether the app can save anything. */
export type Storage =
  | { state: "ready" }
  /** It cannot, and `message` says why. */
  | { state: "failed"; message: string };

/**
 * Asks the backend about the database. Outside the app, in tests and in
 * the browser preview, there is no backend, and the answer is null.
 */
export async function readStorage(
  call: BackendCall | null,
): Promise<Storage | null> {
  if (call === null) {
    return null;
  }
  let problem: unknown;
  try {
    problem = await call("storage_problem");
  } catch {
    return {
      state: "failed",
      message: "The app could not ask whether its database works.",
    };
  }
  if (problem === null || problem === undefined) {
    return { state: "ready" };
  }
  return {
    state: "failed",
    message:
      typeof problem === "string"
        ? problem
        : "The app could not tell whether its database works.",
  };
}

/** The message shown when nothing can be saved. Otherwise nothing. */
export function StorageNotice({ storage }: { storage: Storage | null }) {
  if (storage === null || storage.state !== "failed") {
    return null;
  }
  return (
    <p role="alert">
      {storage.message} Nothing you do here will be saved until this is put
      right.
    </p>
  );
}
