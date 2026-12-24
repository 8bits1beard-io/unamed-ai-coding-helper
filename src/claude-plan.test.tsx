// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The Claude plan section (feature F-PROV-3), with a pretend backend.
// Whether Claude Code is on the machine is found by the backend, which is
// tested in src-tauri/src/claude_code.rs.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import { ClaudePlan, type ClaudeCode, readClaudeCode } from "./claude-plan";

const screen = (found: ClaudeCode | null) =>
  renderToString(<ClaudePlan found={found} />);

/** Anything on the screen that could take a login. */
function waysToLogIn(html: string): string[] {
  return [
    "<input",
    "<form",
    "<textarea",
    "<button",
    "password",
    "Sign in",
  ].filter((way) => html.toLowerCase().includes(way.toLowerCase()));
}

test("with Claude Code absent, the screen shows how to get it and no login form", () => {
  for (const system of ["macos", "windows"] as const) {
    const html = screen({ installed: false, system, problem: null });

    expect(html).toContain('data-installed="false"');
    expect(html).toContain("Claude Code is not installed on this computer.");
    expect(html).toContain('data-part="how-to-get-it"');
    // The spec's test.
    expect(waysToLogIn(html)).toEqual([]);
  }
});

test("the step is the official one for the system the app runs on", () => {
  const mac = screen({ installed: false, system: "macos", problem: null });
  expect(mac).toContain("curl -fsSL https://claude.ai/install.sh | bash");
  expect(mac).not.toContain("install.ps1");

  const windows = screen({
    installed: false,
    system: "windows",
    problem: null,
  });
  expect(windows).toContain("irm https://claude.ai/install.ps1 | iex");
  expect(windows).not.toContain("install.sh");

  // Where the step comes from, so the user can check it.
  for (const html of [mac, windows]) {
    expect(html).toContain("code.claude.com/docs/en/setup");
  }
});

test("the app says that it never asks for a Claude login itself", () => {
  for (const installed of [true, false]) {
    const html = screen({ installed, system: "macos", problem: null });
    expect(html).toContain("This app never asks for your Claude login.");
    expect(waysToLogIn(html)).toEqual([]);
  }
});

test("with Claude Code present, the screen says so and does not claim to use it yet", () => {
  const html = screen({ installed: true, system: "macos", problem: null });

  expect(html).toContain('data-installed="true"');
  expect(html).toContain("Claude Code is installed on this computer.");
  expect(html).toContain("cannot use it for Claude models yet");
  expect(html).not.toContain('data-part="how-to-get-it"');
});

test("before the backend has answered the screen says it is looking", () => {
  const html = screen(null);

  expect(html).toContain('data-installed="unknown"');
  expect(html).toContain("Looking for Claude Code.");
  expect(waysToLogIn(html)).toEqual([]);
});

test("the answer is read from the backend with one question and nothing sent", async () => {
  const calls: unknown[][] = [];
  const found = await readClaudeCode((command, args) => {
    calls.push([command, args]);
    return Promise.resolve({ installed: true, system: "windows" });
  });

  expect(calls).toEqual([["claude_code_status", undefined]]);
  expect(found).toEqual({ installed: true, system: "windows", problem: null });
});

test("when the backend cannot say, the screen says why and still shows how to get it", async () => {
  const found = await readClaudeCode(() =>
    Promise.reject("The app could not look for Claude Code."),
  );

  expect(found).toEqual({
    installed: false,
    system: "macos",
    problem: "The app could not look for Claude Code.",
  });
  const html = screen(found);
  expect(html).toMatch(
    /role="alert"[^>]*>The app could not look for Claude Code\./,
  );
  expect(waysToLogIn(html)).toEqual([]);
});
