// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Providers that take a key (features F-PROV-1, F-PROV-5 and F-PROV-6).
// The user pastes a key for a well-known provider, or adds an endpoint of
// their own by a name, an address and a key. The backend keeps each key in
// the system's keychain (src-tauri/src/providers.rs) and never gives one
// back: this screen learns only whether a key is saved. The models offered
// are the ones the provider lists when asked. This screen is plain on
// purpose: the main window is built in stage 0.5.

import { useState } from "react";
import type { BackendCall } from "./engine-fetch";

/** A provider, as the backend reports it. There is no key in it. */
export type Provider = {
  id: string;
  name: string;
  address: string;
  /** The number of an endpoint the user added. Nothing for a well-known one. */
  endpoint: number | null;
  has_key: boolean;
};

/** A model of a provider that the user chose for an agent. */
export type KeyedChoice = {
  agent: string;
  provider: string;
  model: string;
};

/** What is known of one provider's models. */
export type Listing = {
  /** The names the provider listed. Nothing until it was asked. */
  names: string[] | null;
  /** Why it could not list them. */
  problem: string | null;
  asking: boolean;
};

/** What the screen shows. No field of it ever holds a key. */
export type ProvidersView = {
  providers: Provider[];
  loaded: boolean;
  /** The agents a model can be chosen for. */
  agents: string[];
  /** The name the user gave each agent, by the engine's name for it. */
  names?: Record<string, string>;
  choices: KeyedChoice[];
  /** Each provider's models, by the provider's id. */
  models: Record<string, Listing>;
  /** Whether something is being saved or removed. */
  working: boolean;
  /** Whether a choice is being made, which starts the engine again. */
  choosing: boolean;
  problem: string | null;
};

export const NO_PROVIDERS: ProvidersView = {
  providers: [],
  loaded: false,
  agents: [],
  choices: [],
  models: {},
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

/** The providers behind the screen. */
export function createProviders(
  call: BackendCall,
  show: (view: ProvidersView) => void,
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
  /** Reads the providers, the agents and the models chosen. */
  load(): Promise<void>;
  /** Saves a pasted key. Says whether it was saved. */
  saveKey(provider: string, key: string): Promise<boolean>;
  removeKey(provider: string): Promise<void>;
  /** Adds an endpoint of the user's own. Says whether it was added. */
  add(name: string, address: string, key: string): Promise<boolean>;
  remove(endpoint: number): Promise<void>;
  /** Asks a provider for its models, again each time it is called. */
  listModels(provider: string): Promise<void>;
  /** Chooses a provider's model for an agent. The engine starts again. */
  choose(agent: string, provider: string, model: string): Promise<void>;
  /** Gives an agent its own model back. The engine starts again. */
  giveBack(agent: string): Promise<void>;
} {
  let view = NO_PROVIDERS;
  const set = (change: Partial<ProvidersView>) => {
    view = { ...view, ...change };
    show(view);
  };

  const read = async () => {
    const providers = (await call("providers_list")) as Provider[];
    const found = (await call("model_choices")) as {
      agents: string[];
      names?: Record<string, string>;
      keyed?: KeyedChoice[];
    };
    // What was known of a provider that is gone, or has no key now, goes.
    const models = Object.fromEntries(
      Object.entries(view.models).filter(([id]) =>
        providers.some((provider) => provider.id === id && provider.has_key),
      ),
    );
    set({
      providers,
      models,
      agents: found.agents,
      names: found.names ?? {},
      choices: found.keyed ?? [],
      loaded: true,
    });
  };

  /** Does one thing that changes what is saved, then reads it all again. */
  const change = async (work: () => Promise<unknown>): Promise<boolean> => {
    set({ working: true });
    try {
      await work();
      await read();
      set({ working: false, problem: null });
      return true;
    } catch (problem) {
      set({ working: false, problem: words(problem) });
      return false;
    }
  };

  /** Does one thing that starts the engine again. */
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
    saveKey(provider, key) {
      if (key.trim() === "") {
        return Promise.resolve(false);
      }
      return change(() => call("provider_key_save", { provider, key }));
    },
    async removeKey(provider) {
      await change(() => call("provider_key_remove", { provider }));
    },
    add(name, address, key) {
      return change(() => call("provider_add", { name, address, key }));
    },
    async remove(endpoint) {
      const used = view.providers.find(
        (provider) => provider.endpoint === endpoint,
      );
      const inUse = view.choices.some((choice) => choice.provider === used?.id);
      if (inUse) {
        // The backend starts the engine again when a model of it was used.
        await restart(() => call("provider_remove", { endpoint }));
      } else {
        await change(() => call("provider_remove", { endpoint }));
      }
    },
    async listModels(provider) {
      const known = (listing: Listing) =>
        set({ models: { ...view.models, [provider]: listing } });
      known({
        names: view.models[provider]?.names ?? null,
        problem: null,
        asking: true,
      });
      try {
        const names = (await call("provider_models", { provider })) as string[];
        known({ names, problem: null, asking: false });
      } catch (problem) {
        known({ names: null, problem: words(problem), asking: false });
      }
    },
    choose(agent, provider, model) {
      return restart(() =>
        call("agent_model_choose_keyed", { agent, provider, model }),
      );
    },
    giveBack(agent) {
      return restart(() => call("agent_model_choose", { agent, chosen: null }));
    },
  };
}

/** A field for a key. What is typed is shown as dots and never kept. */
function KeyField({
  value,
  onChange,
  disabled,
  part,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  part: string;
}) {
  return (
    <input
      type="password"
      data-part={part}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      autoComplete="off"
      spellCheck={false}
      disabled={disabled}
    />
  );
}

/** The form that takes a key for one provider. It forgets it once saved. */
function KeyForm({
  provider,
  disabled,
  onSave,
}: {
  provider: Provider;
  disabled: boolean;
  onSave: (provider: string, key: string) => Promise<boolean>;
}) {
  const [key, setKey] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const pasted = key;
        // The field is emptied before the answer comes, whatever it is.
        setKey("");
        void onSave(provider.id, pasted);
      }}
    >
      <label>
        {`Key for ${provider.name}`}
        <KeyField
          part="key"
          value={key}
          onChange={setKey}
          disabled={disabled}
        />
      </label>
      <button type="submit" data-action="save-key" disabled={disabled}>
        Save the key
      </button>
    </form>
  );
}

export function Providers({
  view,
  onSaveKey,
  onRemoveKey,
  onAdd,
  onRemove,
  onListModels,
  onChoose,
  onGiveBack,
}: {
  view: ProvidersView;
  onSaveKey: (provider: string, key: string) => Promise<boolean>;
  onRemoveKey: (provider: string) => void;
  onAdd: (name: string, address: string, key: string) => Promise<boolean>;
  onRemove: (endpoint: number) => void;
  onListModels: (provider: string) => void;
  onChoose: (agent: string, provider: string, model: string) => void;
  onGiveBack: (agent: string) => void;
}) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [key, setKey] = useState("");
  const still = view.working || view.choosing;
  const nameOfAgent = (agent: string) => view.names?.[agent] ?? agent;
  const nameOf = (id: string) =>
    view.providers.find((provider) => provider.id === id)?.name ?? id;

  return (
    <section aria-label="Providers">
      <h2>Providers</h2>
      <p>
        Model providers that ask for a key. A key you paste here is kept in your
        computer's keychain and in no file, and is sent only to the provider it
        is for.
      </p>
      {!view.loaded ? (
        <p data-part="providers-state">Reading the providers.</p>
      ) : (
        <ul data-part="providers">
          {view.providers.map((provider) => {
            const listing = view.models[provider.id];
            return (
              <li
                key={provider.id}
                data-provider={provider.id}
                data-has-key={provider.has_key}
                data-own={provider.endpoint !== null}
              >
                <p>
                  <span data-part="provider-name">{provider.name}</span>
                  {` at ${provider.address} `}
                  {provider.endpoint === null ? null : (
                    <button
                      type="button"
                      data-action="remove-provider"
                      onClick={() => onRemove(provider.endpoint as number)}
                      disabled={still}
                    >
                      Remove
                    </button>
                  )}
                </p>
                {provider.address.startsWith("http://") ? (
                  <p data-part="not-encrypted">
                    This address begins with http, so the key is not encrypted
                    on its way there. Use it only for a server on your own
                    network.
                  </p>
                ) : null}
                {provider.has_key ? (
                  <p>
                    {"A key is saved. "}
                    <button
                      type="button"
                      data-action="list-models"
                      onClick={() => onListModels(provider.id)}
                      disabled={listing?.asking === true}
                    >
                      {listing?.asking === true
                        ? "Asking for its models."
                        : "List its models"}
                    </button>{" "}
                    <button
                      type="button"
                      data-action="remove-key"
                      onClick={() => onRemoveKey(provider.id)}
                      disabled={still}
                    >
                      Remove the key
                    </button>
                  </p>
                ) : (
                  <KeyForm
                    provider={provider}
                    disabled={still}
                    onSave={onSaveKey}
                  />
                )}
                {listing?.problem == null ? null : (
                  <p data-part="models-problem">{listing.problem}</p>
                )}
                {listing?.names == null ? null : listing.names.length === 0 ? (
                  <p data-part="models-state">{`${provider.name} lists no models.`}</p>
                ) : (
                  <ul data-part="models">
                    {listing.names.map((model) => (
                      <li key={model}>
                        <span data-part="model-name">{model}</span>
                        {view.agents.map((agent) => (
                          <button
                            key={agent}
                            type="button"
                            data-action="use-model"
                            data-agent={nameOfAgent(agent)}
                            data-model={model}
                            onClick={() => onChoose(agent, provider.id, model)}
                            disabled={
                              still ||
                              view.choices.some(
                                (choice) =>
                                  choice.agent === agent &&
                                  choice.provider === provider.id &&
                                  choice.model === model,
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
              </li>
            );
          })}
        </ul>
      )}
      {view.choices.length === 0 ? null : (
        <ul data-part="choices">
          {view.choices.map((choice) => (
            <li key={choice.agent} data-agent={nameOfAgent(choice.agent)}>
              {`${nameOfAgent(choice.agent)} uses ${choice.model} from ${nameOf(choice.provider)}. `}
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
      <form
        data-part="add-provider"
        onSubmit={(event) => {
          event.preventDefault();
          const pasted = key;
          // The key leaves the field before the answer comes.
          setKey("");
          void onAdd(name, address, pasted).then((added) => {
            if (added) {
              setName("");
              setAddress("");
            }
          });
        }}
      >
        <h3>Another provider</h3>
        <p>
          Any provider or server that speaks the OpenAI-compatible way can be
          added by its address and a key.
        </p>
        <label>
          Name
          <input
            data-part="provider-name-field"
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={still}
          />
        </label>
        <label>
          Address
          <input
            data-part="provider-address"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="https://api.example.com/v1"
            disabled={still}
          />
        </label>
        <label>
          Key
          <KeyField
            part="provider-key"
            value={key}
            onChange={setKey}
            disabled={still}
          />
        </label>
        <button type="submit" data-action="add-provider" disabled={still}>
          {view.working ? "Saving." : "Add the provider"}
        </button>
      </form>
      {view.problem === null ? null : <p role="alert">{view.problem}</p>}
    </section>
  );
}
