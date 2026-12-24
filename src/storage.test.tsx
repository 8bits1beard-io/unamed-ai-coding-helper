// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// What the interface shows about the app's database (build plan stage
// 0.3): a clear message when nothing can be saved, and nothing when it can.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import { readStorage, StorageNotice } from "./storage";

test("a database that was refused is shown as an alert with the reason", () => {
  const html = renderToString(
    <StorageNotice
      storage={{
        state: "failed",
        message: "The app cannot use its database file: it is damaged.",
      }}
    />,
  );

  expect(html).toContain('role="alert"');
  expect(html).toContain("it is damaged");
  expect(html).toContain("Nothing you do here will be saved");
});

test("with a working database, or before it is known, no message is shown", () => {
  expect(renderToString(<StorageNotice storage={{ state: "ready" }} />)).toBe(
    "",
  );
  expect(renderToString(<StorageNotice storage={null} />)).toBe("");
});

test("the backend's answer is read as ready when it names no problem", async () => {
  const asked: string[] = [];
  const storage = await readStorage((command) => {
    asked.push(command);
    return Promise.resolve(null);
  });

  expect(asked).toEqual(["storage_problem"]);
  expect(storage).toEqual({ state: "ready" });
});

test("the backend's answer is read as failed when it names a problem", async () => {
  const storage = await readStorage(() =>
    Promise.resolve("it was made by a newer version of the app"),
  );

  expect(storage).toEqual({
    state: "failed",
    message: "it was made by a newer version of the app",
  });
});

test("a backend that cannot be asked, or answers oddly, counts as a failure", async () => {
  const unreachable = await readStorage(() =>
    Promise.reject(new Error("no answer")),
  );
  expect(unreachable?.state).toBe("failed");

  const odd = await readStorage(() => Promise.resolve({ fine: true }));
  expect(odd?.state).toBe("failed");
});

test("outside the app there is no backend, and nothing is known", async () => {
  expect(await readStorage(null)).toBeNull();
});
