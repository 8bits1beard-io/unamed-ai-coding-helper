// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The ChatGPT plan section in the real app (feature F-PROV-2), as far as
// it goes with nobody signing in: the real engine starts its own sign-in
// and gives an address at OpenAI, and cancelling leaves the app as it
// was. The test never opens the address and never presses the button
// that would, so nothing here reaches OpenAI. A sign-in that completes
// is played by a pretend engine in src-tauri/src/sign_in.rs and
// src/chatgpt.test.tsx, and by Joshua by hand.

const SECTION = 'section[aria-label="ChatGPT plan"]';

function readChatGpt() {
  return browser.execute((query) => {
    const section = document.querySelector(query);
    return {
      signedIn: section?.getAttribute("data-signed-in") ?? "missing",
      signingIn: section?.getAttribute("data-signing-in") ?? "missing",
      address:
        section?.querySelector('[data-part="sign-in-address"]')?.textContent ??
        null,
      canSignIn:
        section?.querySelector(
          'button[data-action="sign-in"]:not(:disabled)',
        ) != null,
      // Anything that could take a name, a password or a key.
      fields: section?.querySelectorAll("input, textarea, form, select").length,
      problem: section?.querySelector('[role="alert"]')?.textContent ?? null,
      text: section?.textContent ?? "",
    };
  }, SECTION);
}

function click(action: string): Promise<boolean> {
  return browser.execute(
    (section, name) => {
      const target = document.querySelector<HTMLButtonElement>(
        `${section} button[data-action="${name}"]`,
      );
      if (target === null || target.disabled) {
        return false;
      }
      target.click();
      return true;
    },
    SECTION,
    action,
  );
}

describe("the ChatGPT plan section", () => {
  it("says nobody is signed in, and has nowhere to type a password", async () => {
    await browser.waitUntil(async () => (await readChatGpt()).canSignIn, {
      timeout: 120_000,
      timeoutMsg: "the app never offered the sign-in",
    });
    const shown = await readChatGpt();

    expect(shown.signedIn).toBe("false");
    expect(shown.signingIn).toBe("false");
    expect(shown.fields).toBe(0);
    expect(shown.problem).toBeNull();
    expect(shown.text).toContain("This app never sees your password.");
  });

  it("starts the engine's sign-in at OpenAI, and cancelling leaves the app as it was", async () => {
    expect(await click("sign-in")).toBe(true);
    await browser.waitUntil(
      async () => {
        const now = await readChatGpt();
        return now.address !== null || now.problem !== null;
      },
      { timeout: 60_000, timeoutMsg: "the sign-in never started" },
    );
    const started = await readChatGpt();

    expect(started.problem).toBeNull();
    expect(started.signingIn).toBe("true");
    expect(started.address?.startsWith("https://auth.openai.com/")).toBe(true);
    expect(started.fields).toBe(0);

    expect(await click("cancel-sign-in")).toBe(true);
    await browser.waitUntil(async () => (await readChatGpt()).canSignIn, {
      timeout: 60_000,
      timeoutMsg: "the sign-in was never cancelled",
    });
    const after = await readChatGpt();

    expect(after.signedIn).toBe("false");
    expect(after.signingIn).toBe("false");
    expect(after.address).toBeNull();
    expect(after.problem).toBeNull();
  });
});
