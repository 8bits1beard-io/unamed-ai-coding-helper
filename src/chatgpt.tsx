// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Signing in with a ChatGPT plan (feature F-PROV-2). The sign-in is the
// engine's own: the backend starts it and gives this screen the address
// of OpenAI's page, the user finishes it in their browser, and the screen
// is told one word about how it ended (src-tauri/src/sign_in.rs). There
// is no field here for a name, a password or a key, and nothing the
// sign-in gives ever reaches this screen. This screen is plain on
// purpose: the main window is built in stage 0.5.

import type { BackendCall } from "./engine-fetch";
import type { KeyedChoice } from "./providers";

/** The engine's name for OpenAI, as the backend keeps a choice under it. */
export const OPENAI = "openai";

/** A sign-in that was started and has not ended. */
export type Attempt = {
  /** OpenAI's page for the user's browser. */
  address: string;
  instructions: string;
};

/** What the screen shows. */
export type ChatGptView = {
  /** Whether the engine was asked at least once. */
  loaded: boolean;
  signedIn: boolean;
  attempt: Attempt | null;
  /** OpenAI's models as the engine lists them. Nothing until asked. */
  models: string[] | null;
  agents: string[];
  /** The name the user gave each agent, by the engine's name for it. */
  names?: Record<string, string>;
  /** The agents that use one of OpenAI's models. */
  choices: KeyedChoice[];
  /** Whether the backend is being asked for something. */
  working: boolean;
  /** Whether a choice is being made, which starts the engine again. */
  choosing: boolean;
  problem: string | null;
};

export const NO_CHATGPT: ChatGptView = {
  loaded: false,
  signedIn: false,
  attempt: null,
  models: null,
  agents: [],
  choices: [],
  working: false,
  choosing: false,
  problem: null,
};

/** The backend refuses in plain text. Anything else is put into words. */
function words(problem: unknown): string {
  if (typeof problem === "string") {
    return problem;
  }
  return problem instanceof Error ? problem.message : String(problem);
}

/** The sign-in behind the screen. */
export function createChatGpt(
  call: BackendCall,
  show: (view: ChatGptView) => void,
  {
    restarted = () => {},
    busy = () => false,
    changing = () => {},
  }: {
    /** Called when a change made the backend start the engine again. */
    restarted?: () => void;
    /** Whether a reply is arriving somewhere in this window. */
    busy?: () => boolean;
    /**
     * Told when a change that starts the engine again begins (true) and
     * when it is over. No reply may begin in between: the backend may be
     * a while checking the change, and then stops the engine.
     */
    changing?: (yes: boolean) => void;
  } = {},
): {
  /** Reads whether the user is signed in, and the models chosen. */
  load(): Promise<void>;
  /** Starts the sign-in. The screen then shows the address to open. */
  signIn(): Promise<void>;
  /** Asks once how the open sign-in stands. Called every few seconds. */
  check(): Promise<void>;
  cancel(): Promise<void>;
  /** Opens OpenAI's page in the user's own browser. */
  open(): Promise<void>;
  signOut(): Promise<void>;
  /** Asks the engine for OpenAI's models, again each time. */
  listModels(): Promise<void>;
  choose(agent: string, model: string): Promise<void>;
  giveBack(agent: string): Promise<void>;
} {
  let view = NO_CHATGPT;
  const set = (change: Partial<ChatGptView>) => {
    view = { ...view, ...change };
    show(view);
  };

  const read = async () => {
    const signedIn = (await call("chatgpt_status")) as boolean;
    const found = (await call("model_choices")) as {
      agents: string[];
      names?: Record<string, string>;
      keyed?: KeyedChoice[];
    };
    set({
      loaded: true,
      signedIn,
      // Signed out, there is no list to show.
      models: signedIn ? view.models : null,
      agents: found.agents,
      names: found.names ?? {},
      choices: (found.keyed ?? []).filter(
        (choice) => choice.provider === OPENAI,
      ),
    });
  };

  const doing = async (work: () => Promise<void>) => {
    set({ working: true });
    try {
      await work();
      set({ working: false, problem: null });
    } catch (problem) {
      set({ working: false, problem: words(problem) });
    }
  };

  const restart = async (work: () => Promise<unknown>) => {
    if (busy()) {
      set({
        problem:
          "A reply is still arriving. Change the model when it has ended.",
      });
      return;
    }
    changing(true);
    set({ choosing: true });
    try {
      await work();
      restarted();
      await read();
      set({ choosing: false, problem: null });
    } catch (problem) {
      set({ choosing: false, problem: words(problem) });
    } finally {
      changing(false);
    }
  };

  return {
    async load() {
      try {
        await read();
        set({ problem: null });
      } catch (problem) {
        set({ loaded: true, problem: words(problem) });
      }
    },
    signIn() {
      return doing(async () => {
        const attempt = (await call("chatgpt_sign_in")) as Attempt;
        set({
          attempt: {
            address: attempt.address,
            instructions: attempt.instructions,
          },
        });
      });
    },
    async check() {
      if (view.attempt === null) {
        return;
      }
      try {
        const progress = (await call("chatgpt_sign_in_state")) as {
          state: "none" | "pending" | "complete" | "ended";
          reason: string | null;
        };
        if (progress.state === "pending") {
          return;
        }
        set({ attempt: null });
        if (progress.state === "complete") {
          await read();
          set({ problem: null });
        } else if (progress.state === "ended") {
          // The app is as it was, and the screen says why.
          set({ problem: progress.reason ?? "The sign-in ended." });
        }
      } catch (problem) {
        set({ problem: words(problem) });
      }
    },
    cancel() {
      return doing(async () => {
        await call("chatgpt_sign_in_cancel");
        set({ attempt: null });
      });
    },
    open() {
      return doing(async () => {
        await call("chatgpt_open_browser");
      });
    },
    async signOut() {
      const inUse = view.choices.length > 0;
      const work = async () => {
        await call("chatgpt_sign_out");
        set({ models: null });
      };
      if (inUse) {
        // The backend starts the engine again when a model of it was used.
        await restart(work);
      } else {
        await doing(async () => {
          await work();
          await read();
        });
      }
    },
    listModels() {
      return doing(async () => {
        set({ models: (await call("chatgpt_models")) as string[] });
      });
    },
    choose(agent, model) {
      return restart(() =>
        call("agent_model_choose_chatgpt", { agent, model }),
      );
    },
    giveBack(agent) {
      return restart(() => call("agent_model_choose", { agent, chosen: null }));
    },
  };
}

export function ChatGptPlan({
  view,
  engineRuns,
  onSignIn,
  onCancel,
  onOpen,
  onSignOut,
  onListModels,
  onChoose,
  onGiveBack,
}: {
  view: ChatGptView;
  /** The sign-in is the engine's, so it needs the engine. */
  engineRuns: boolean;
  onSignIn: () => void;
  onCancel: () => void;
  onOpen: () => void;
  onSignOut: () => void;
  onListModels: () => void;
  onChoose: (agent: string, model: string) => void;
  onGiveBack: (agent: string) => void;
}) {
  const still = view.working || view.choosing || !engineRuns;
  const nameOfAgent = (agent: string) => view.names?.[agent] ?? agent;

  return (
    <section
      aria-label="ChatGPT plan"
      data-signed-in={view.loaded ? view.signedIn : "unknown"}
      data-signing-in={view.attempt !== null}
    >
      <h2>ChatGPT plan</h2>
      <p>
        Use OpenAI's models with your ChatGPT plan, with no key. You sign in on
        OpenAI's own page in your browser. This app never sees your password.
      </p>
      {!engineRuns ? (
        <p data-part="chatgpt-state">
          The sign-in needs the engine, which is not running now.
        </p>
      ) : !view.loaded ? (
        <p data-part="chatgpt-state">Asking the engine.</p>
      ) : view.attempt !== null ? (
        <div data-part="sign-in">
          <p>{view.attempt.instructions}</p>
          <p>
            {"Open this address in your browser: "}
            <code data-part="sign-in-address">{view.attempt.address}</code>
          </p>
          <button
            type="button"
            data-action="open-browser"
            onClick={onOpen}
            disabled={still}
          >
            Open it in my browser
          </button>{" "}
          <button
            type="button"
            data-action="cancel-sign-in"
            onClick={onCancel}
            disabled={still}
          >
            Cancel the sign-in
          </button>
          <p data-part="sign-in-state">
            Waiting for you to finish in your browser.
          </p>
        </div>
      ) : view.signedIn ? (
        <>
          <p data-part="chatgpt-state">
            {"You are signed in. "}
            <button
              type="button"
              data-action="list-models"
              onClick={onListModels}
              disabled={still}
            >
              List OpenAI's models
            </button>{" "}
            <button
              type="button"
              data-action="sign-out"
              onClick={onSignOut}
              disabled={still}
            >
              Sign out
            </button>
          </p>
          {view.models === null ? null : view.models.length === 0 ? (
            <p data-part="models-state">
              The engine lists no OpenAI models for you.
            </p>
          ) : (
            <ul data-part="models">
              {view.models.map((model) => (
                <li key={model}>
                  <span data-part="model-name">{model}</span>
                  {view.agents.map((agent) => (
                    <button
                      key={agent}
                      type="button"
                      data-action="use-model"
                      data-agent={nameOfAgent(agent)}
                      data-model={model}
                      onClick={() => onChoose(agent, model)}
                      disabled={
                        still ||
                        view.choices.some(
                          (choice) =>
                            choice.agent === agent && choice.model === model,
                        )
                      }
                    >
                      {`Use for ${nameOfAgent(agent)}`}
                    </button>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p data-part="chatgpt-state">
          {"You are not signed in. "}
          <button
            type="button"
            data-action="sign-in"
            onClick={onSignIn}
            disabled={still}
          >
            Sign in with ChatGPT
          </button>
        </p>
      )}
      {view.choices.length === 0 ? null : (
        <ul data-part="choices">
          {view.choices.map((choice) => (
            <li key={choice.agent} data-agent={nameOfAgent(choice.agent)}>
              {`${nameOfAgent(choice.agent)} uses ${choice.model} from OpenAI, with your ChatGPT plan. `}
              <button
                type="button"
                data-action="own-model"
                data-agent={nameOfAgent(choice.agent)}
                onClick={() => onGiveBack(choice.agent)}
                disabled={still}
              >
                Use its own model again
              </button>
            </li>
          ))}
        </ul>
      )}
      {view.choosing ? (
        <p data-part="choosing">The engine is starting again.</p>
      ) : null}
      {view.problem === null ? null : <p role="alert">{view.problem}</p>}
    </section>
  );
}
