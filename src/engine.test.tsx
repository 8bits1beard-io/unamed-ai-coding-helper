// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// What the interface shows about the engine (feature F-ENG-3): a clear
// message when the engine cannot be used, and nothing when it can.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import { App } from "./App";
import {
  EngineNotice,
  type EngineStatus,
  readEngineStatus,
  watchEngine,
} from "./engine";

const starting: EngineStatus = {
  state: "starting",
  version: null,
  message: null,
};
const running: EngineStatus = {
  state: "running",
  version: "2.6.6",
  message: null,
};
const refused: EngineStatus = {
  state: "failed",
  version: null,
  message:
    "This app works only with engine version 2.6.6, but its engine reports version 9.9.9.",
};

test("an engine that was refused is shown as an alert with the reason", () => {
  const html = renderToString(<EngineNotice status={refused} />);

  expect(html).toContain('role="alert"');
  expect(html).toContain("2.6.6");
  expect(html).toContain("9.9.9");
});

test("a failure with no reason still says that the engine is not running", () => {
  const html = renderToString(
    <EngineNotice status={{ state: "failed", version: null, message: null }} />,
  );

  expect(html).toContain('role="alert"');
  expect(html).toContain("engine");
});

test("with the pinned engine running, no message is shown", () => {
  expect(renderToString(<EngineNotice status={running} />)).toBe("");
});

test("nothing is shown while the engine starts, or outside the app", () => {
  expect(renderToString(<EngineNotice status={starting} />)).toBe("");
  expect(renderToString(<EngineNotice status={null} />)).toBe("");
});

test("the engine is watched until it has started or failed", async () => {
  const answers = [starting, starting, refused, running];
  const seen: (EngineStatus | null)[] = [];
  let waits = 0;

  await watchEngine({
    read: () => Promise.resolve(answers.shift() ?? null),
    show: (status) => seen.push(status),
    wait: () => {
      waits += 1;
      return Promise.resolve();
    },
    stopped: () => false,
  });

  expect(seen.at(-1)).toEqual(refused);
  // It stopped asking once it had an answer.
  expect(answers).toEqual([running]);
  expect(waits).toBe(2);
});

test("watching stops when the screen goes away", async () => {
  let reads = 0;
  let gone = false;

  await watchEngine({
    read: () => {
      reads += 1;
      gone = reads === 3;
      return Promise.resolve(starting);
    },
    show: () => undefined,
    wait: () => Promise.resolve(),
    stopped: () => gone,
  });

  expect(reads).toBe(3);
});

test("a backend that cannot be asked is shown as a failure, not ignored", async () => {
  const seen: (EngineStatus | null)[] = [];

  await watchEngine({
    read: () => Promise.reject(new Error("no answer")),
    show: (status) => seen.push(status),
    wait: () => Promise.resolve(),
    stopped: () => false,
  });

  expect(seen).toHaveLength(1);
  expect(seen[0]?.state).toBe("failed");
});

test("outside the app there is no backend to ask, and that is not an error", async () => {
  // The tests and the browser preview run without Tauri.
  await expect(readEngineStatus()).resolves.toBeNull();
});

test("inside the app, the backend is asked through the one command", async () => {
  const asked: string[] = [];
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown };
  scope.__TAURI_INTERNALS__ = {
    invoke: (command: string) => {
      asked.push(command);
      return Promise.resolve(running);
    },
  };

  try {
    await expect(readEngineStatus()).resolves.toEqual(running);
    expect(asked).toEqual(["engine_status"]);
  } finally {
    delete scope.__TAURI_INTERNALS__;
  }
});

test("the screen carries the engine's state, so a test of the real app can read it", () => {
  expect(renderToString(<App />)).toContain('data-engine="unknown"');
});
