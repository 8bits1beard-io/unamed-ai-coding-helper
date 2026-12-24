// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The ChatGPT plan screen (feature F-PROV-2), with a pretend backend that
// plays the engine's sign-in: started, then pending, then however the
// test says it ends.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import {
  ChatGptPlan,
  createChatGpt,
  NO_CHATGPT,
  type ChatGptView,
} from "./chatgpt";
import type { KeyedChoice } from "./providers";

const PAGE =
  "https://auth.openai.com/api/accounts/authorize?client_id=app&state=abc";

/** Stands for what a sign-in gives the engine. It is not a secret. */
const MARK = "sign-in-mark-for-this-test-only";

function pretend() {
  let signedIn = false;
  let open = false;
  let ending: "pending" | "complete" | "ended" = "pending";
  let keyed: KeyedChoice[] = [];
  let models: string[] = [];
  let refuse: string | null = null;
  const calls: string[] = [];

  const call = (command: string, args?: Record<string, unknown>) => {
    calls.push(command);
    if (refuse !== null) {
      return Promise.reject(refuse);
    }
    switch (command) {
      case "chatgpt_status":
        return Promise.resolve(signedIn);
      case "model_choices":
        return Promise.resolve({
          agents: ["first", "second"],
          choices: [],
          keyed: keyed.map((choice) => ({ ...choice })),
        });
      case "chatgpt_sign_in":
        open = true;
        // A backend that said too much would still not get it shown.
        return Promise.resolve({
          address: PAGE,
          instructions: "Complete authorization in your browser.",
          token: MARK,
        });
      case "chatgpt_sign_in_state":
        if (!open) {
          return Promise.resolve({ state: "none", reason: null });
        }
        if (ending === "pending") {
          return Promise.resolve({ state: "pending", reason: null });
        }
        open = false;
        signedIn = ending === "complete";
        return Promise.resolve({
          state: ending,
          reason:
            ending === "ended" ? "The sign-in failed: access_denied." : null,
        });
      case "chatgpt_sign_in_cancel":
        open = false;
        return Promise.resolve(null);
      case "chatgpt_open_browser":
        return open
          ? Promise.resolve(null)
          : Promise.reject("There is no sign-in open. Start it again.");
      case "chatgpt_models":
        return Promise.resolve([...models]);
      case "agent_model_choose_chatgpt":
        keyed = [
          ...keyed.filter((choice) => choice.agent !== args?.agent),
          {
            agent: String(args?.agent),
            provider: "openai",
            model: String(args?.model),
          },
        ];
        return Promise.resolve(null);
      case "agent_model_choose":
        keyed = keyed.filter((choice) => choice.agent !== args?.agent);
        return Promise.resolve(null);
      case "chatgpt_sign_out":
        signedIn = false;
        keyed = keyed.filter((choice) => choice.provider !== "openai");
        return Promise.resolve(null);
      default:
        return Promise.reject(`no such command: ${command}`);
    }
  };
  return {
    call,
    calls,
    endsAs(how: typeof ending) {
      ending = how;
    },
    lists(names: string[]) {
      models = names;
    },
    alreadySignedIn() {
      signedIn = true;
    },
    alsoUses(choice: KeyedChoice) {
      keyed.push(choice);
    },
    refuseWith(reason: string | null) {
      refuse = reason;
    },
  };
}

function screen(backend = pretend(), options = {}) {
  const views: ChatGptView[] = [];
  const chatgpt = createChatGpt(
    backend.call,
    (view) => views.push(view),
    options,
  );
  return { backend, views, chatgpt, now: () => views.at(-1) as ChatGptView };
}

const nothing = () => {};

function render(view: ChatGptView, engineRuns = true): string {
  return renderToString(
    <ChatGptPlan
      view={view}
      engineRuns={engineRuns}
      onSignIn={nothing}
      onCancel={nothing}
      onOpen={nothing}
      onSignOut={nothing}
      onListModels={nothing}
      onChoose={nothing}
      onGiveBack={nothing}
    />,
  );
}

test("signed out, the screen offers the sign-in and takes no name, password or key", async () => {
  const { chatgpt, now } = screen();
  await chatgpt.load();

  expect(now()).toMatchObject({ loaded: true, signedIn: false, attempt: null });
  const html = render(now());
  expect(html).toContain('aria-label="ChatGPT plan"');
  expect(html).toContain('data-signed-in="false"');
  expect(html).toContain('data-action="sign-in"');
  // The app never sees the user's password: there is nowhere to type one.
  expect(html).not.toContain("<input");
  expect(html).not.toContain("<textarea");
  expect(html).not.toContain("<form");
});

test("a sign-in shows OpenAI's address, and when it completes OpenAI's models can be listed", async () => {
  const { backend, chatgpt, views, now } = screen();
  await chatgpt.load();

  await chatgpt.signIn();

  expect(now().attempt).toEqual({
    address: PAGE,
    instructions: "Complete authorization in your browser.",
  });
  const waiting = render(now());
  expect(waiting).toContain('data-signing-in="true"');
  expect(waiting).toContain("auth.openai.com/api/accounts/authorize");
  expect(waiting).toContain('data-action="open-browser"');
  expect(waiting).toContain('data-action="cancel-sign-in"');
  expect(waiting).toContain('data-part="sign-in-state"');

  // Still pending: nothing changes.
  await chatgpt.check();
  expect(now().attempt).not.toBeNull();

  backend.endsAs("complete");
  backend.lists(["gpt-a", "gpt-b"]);
  await chatgpt.check();

  expect(now()).toMatchObject({ attempt: null, signedIn: true, problem: null });
  // The spec's test: the provider's models appear in the list.
  await chatgpt.listModels();
  expect(now().models).toEqual(["gpt-a", "gpt-b"]);
  const html = render(now());
  expect(html).toContain('data-signed-in="true"');
  expect(html).toContain('<span data-part="model-name">gpt-a</span>');
  expect(html).toContain('<span data-part="model-name">gpt-b</span>');
  expect(html.split('data-action="use-model"').length - 1).toBe(4);
  expect(html).toContain('data-action="sign-out"');
  // Nothing the sign-in gave was ever kept by the screen.
  expect(JSON.stringify(views)).not.toContain(MARK);
});

test("a sign-in that fails leaves the app as it was and says why", async () => {
  const { backend, chatgpt, now } = screen();
  await chatgpt.load();
  await chatgpt.signIn();

  backend.endsAs("ended");
  await chatgpt.check();

  expect(now()).toMatchObject({
    attempt: null,
    signedIn: false,
    models: null,
    choices: [],
    problem: "The sign-in failed: access_denied.",
  });
  const html = render(now());
  expect(html).toContain('role="alert"');
  expect(html).toContain('data-action="sign-in"');
  expect(html).toContain('data-signed-in="false"');
});

test("a sign-in that is cancelled leaves the app as it was", async () => {
  const { backend, chatgpt, now } = screen();
  await chatgpt.load();
  await chatgpt.signIn();

  await chatgpt.cancel();

  expect(now()).toMatchObject({
    attempt: null,
    signedIn: false,
    problem: null,
  });
  expect(backend.calls).toContain("chatgpt_sign_in_cancel");
  // With nothing open, nothing is asked about it.
  const before = backend.calls.length;
  await chatgpt.check();
  expect(backend.calls.length).toBe(before);
});

test("a sign-in that cannot start says why", async () => {
  const { backend, chatgpt, now } = screen();
  await chatgpt.load();
  backend.refuseWith(
    "The engine does not offer a sign-in with a ChatGPT plan.",
  );

  await chatgpt.signIn();

  expect(now().attempt).toBeNull();
  expect(now().working).toBe(false);
  expect(now().problem).toBe(
    "The engine does not offer a sign-in with a ChatGPT plan.",
  );
});

test("one of OpenAI's models is chosen for an agent, and the agent can have its own back", async () => {
  let restarts = 0;
  const backend = pretend();
  backend.alreadySignedIn();
  backend.lists(["gpt-a"]);
  // A choice from another provider is not this screen's to show.
  backend.alsoUses({ agent: "first", provider: "key-openrouter", model: "x" });
  const { chatgpt, now } = screen(backend, {
    restarted: () => {
      restarts += 1;
    },
  });
  await chatgpt.load();
  await chatgpt.listModels();

  await chatgpt.choose("second", "gpt-a");

  expect(restarts).toBe(1);
  expect(now().choices).toEqual([
    { agent: "second", provider: "openai", model: "gpt-a" },
  ]);
  const html = render(now());
  expect(html).toContain(
    "second uses gpt-a from OpenAI, with your ChatGPT plan. ",
  );
  expect(html).toMatch(
    /data-action="use-model" data-agent="second" data-model="gpt-a"[^>]*disabled/,
  );

  await chatgpt.giveBack("second");
  expect(restarts).toBe(2);
  expect(now().choices).toEqual([]);
});

test("signing out takes the models away, and starts the engine again if one was in use", async () => {
  let restarts = 0;
  const backend = pretend();
  backend.alreadySignedIn();
  backend.lists(["gpt-a"]);
  const { chatgpt, now } = screen(backend, {
    restarted: () => {
      restarts += 1;
    },
  });
  await chatgpt.load();
  await chatgpt.listModels();
  await chatgpt.choose("first", "gpt-a");
  expect(restarts).toBe(1);

  await chatgpt.signOut();

  expect(restarts).toBe(2);
  expect(now()).toMatchObject({ signedIn: false, models: null, choices: [] });
  expect(render(now())).toContain('data-action="sign-in"');

  // With no model in use, signing out does not touch the engine.
  backend.alreadySignedIn();
  await chatgpt.load();
  await chatgpt.signOut();
  expect(restarts).toBe(2);
  expect(now().signedIn).toBe(false);
});

test("no model is changed while a reply is arriving", async () => {
  const backend = pretend();
  backend.alreadySignedIn();
  const { chatgpt, now } = screen(backend, { busy: () => true });
  await chatgpt.load();
  const before = backend.calls.length;

  await chatgpt.choose("first", "gpt-a");

  expect(backend.calls.length).toBe(before);
  expect(now().problem).toContain("A reply is still arriving");
});

test("without the engine the screen says so and offers nothing to press", () => {
  const html = render(NO_CHATGPT, false);
  expect(html).toContain("The sign-in needs the engine");
  expect(html).not.toContain("<button");
  expect(render(NO_CHATGPT)).toContain("Asking the engine.");
});

test("a model change says that it is under way from before the backend is asked until it is over", async () => {
  const backend = pretend();
  backend.alreadySignedIn();
  backend.lists(["gpt-a"]);
  const said: string[] = [];
  const call = (command: string, args?: Record<string, unknown>) => {
    said.push(command);
    return backend.call(command, args);
  };
  const chatgpt = createChatGpt(call, () => {}, {
    changing: (yes) => said.push(yes ? "CHANGING" : "CHANGED"),
  });
  await chatgpt.load();
  said.length = 0;

  await chatgpt.choose("first", "gpt-a");

  expect(said[0]).toBe("CHANGING");
  expect(said[1]).toBe("agent_model_choose_chatgpt");
  expect(said.at(-1)).toBe("CHANGED");

  // Signing out with a model in use starts the engine again as well.
  said.length = 0;
  await chatgpt.signOut();
  expect(said[0]).toBe("CHANGING");
  expect(said[1]).toBe("chatgpt_sign_out");
  expect(said.at(-1)).toBe("CHANGED");
});
