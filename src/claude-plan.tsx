// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The Claude plan (feature F-PROV-3). A Claude plan is used through the
// user's own Claude Code, never through a login in this app. This section
// says whether Claude Code is on the computer, and how to get it when it
// is not. Using it for Claude models is not built: that waits for spec
// question Q3 (decision D62). There is nothing here to type into or press.

import type { BackendCall } from "./engine-fetch";

/** What the backend found. */
export type ClaudeCode = {
  /** Whether the Claude Code program is on this computer. */
  installed: boolean;
  /** The system the app runs on, for the step that fits it. */
  system: "macos" | "windows";
  /** Why the backend could not say, if it could not. */
  problem: string | null;
};

/** Asks the backend whether Claude Code is on this computer. */
export async function readClaudeCode(call: BackendCall): Promise<ClaudeCode> {
  try {
    const found = (await call("claude_code_status")) as Omit<
      ClaudeCode,
      "problem"
    >;
    return { installed: found.installed, system: found.system, problem: null };
  } catch (problem) {
    return {
      installed: false,
      system: "macos",
      problem:
        typeof problem === "string"
          ? problem
          : problem instanceof Error
            ? problem.message
            : String(problem),
    };
  }
}

/** The official way to install Claude Code, from its own documentation. */
const HOW_TO_GET_IT = {
  macos: {
    where: "Terminal",
    command: "curl -fsSL https://claude.ai/install.sh | bash",
  },
  windows: {
    where: "PowerShell",
    command: "irm https://claude.ai/install.ps1 | iex",
  },
} as const;

export function ClaudePlan({ found }: { found: ClaudeCode | null }) {
  const step = HOW_TO_GET_IT[found?.system ?? "macos"];
  return (
    <section
      aria-label="Claude plan"
      data-installed={found === null ? "unknown" : String(found.installed)}
    >
      <h2>Claude plan</h2>
      <p>
        A Claude plan is used through Claude Code, Anthropic&apos;s own program,
        on this computer. This app never asks for your Claude login.
      </p>
      {found === null ? (
        <p data-part="claude-code-state">Looking for Claude Code.</p>
      ) : found.installed ? (
        <p data-part="claude-code-state">
          Claude Code is installed on this computer. This version of the app
          cannot use it for Claude models yet.
        </p>
      ) : (
        <>
          {found.problem === null ? null : <p role="alert">{found.problem}</p>}
          <p data-part="claude-code-state">
            Claude Code is not installed on this computer.
          </p>
          <div data-part="how-to-get-it">
            <p>
              To get it, open {step.where} and run this, which is
              Anthropic&apos;s own installer:
            </p>
            <pre>
              <code>{step.command}</code>
            </pre>
            <p>
              Then start it once by typing claude, and log in there with your
              Claude account. The steps are Anthropic&apos;s, from
              code.claude.com/docs/en/setup. If you use Claude Code only inside
              an editor, the app does not see it; install it as above.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
