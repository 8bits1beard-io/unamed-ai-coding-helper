// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The Claude plan section in the real app (feature F-PROV-3). The app
// looks for Claude Code on the machine the test runs on. Where it is
// absent, as on GitHub's runners when this was written, this is the
// spec's test: the "how to get it" step and no login form. Both cases,
// with a pretend machine, are held in src-tauri/src/claude_code.rs and
// src/claude-plan.test.tsx whatever the runner has.

function readClaudePlan() {
  return browser.execute(() => {
    const section = document.querySelector('section[aria-label="Claude plan"]');
    return {
      installed: section?.getAttribute("data-installed") ?? "missing",
      text: section?.textContent ?? "",
      howToGetIt: section?.querySelector('[data-part="how-to-get-it"]') != null,
      // Anything that could take a login.
      fields:
        section?.querySelectorAll("input, textarea, form, button, select")
          .length ?? -1,
    };
  });
}

describe("the Claude plan section", () => {
  it("has no login form, and shows how to get Claude Code where it is absent", async () => {
    await browser.waitUntil(
      async () =>
        ["true", "false"].includes((await readClaudePlan()).installed),
      {
        timeout: 60_000,
        timeoutMsg: "the app never said whether Claude Code is there",
      },
    );
    const shown = await readClaudePlan();

    expect(shown.fields).toBe(0);
    expect(shown.text).toContain("This app never asks for your Claude login.");
    expect(shown.text.toLowerCase()).not.toContain("password");
    if (shown.installed === "false") {
      expect(shown.howToGetIt).toBe(true);
      expect(shown.text).toContain(
        "Claude Code is not installed on this computer.",
      );
      expect(shown.text).toContain(
        process.platform === "win32"
          ? "irm https://claude.ai/install.ps1 | iex"
          : "curl -fsSL https://claude.ai/install.sh | bash",
      );
    } else {
      // A runner that has Claude Code: the other case, said plainly.
      console.log(
        "Claude Code is on this machine; the absent case was not seen here.",
      );
      expect(shown.howToGetIt).toBe(false);
      expect(shown.text).toContain(
        "Claude Code is installed on this computer.",
      );
    }
  });
});
