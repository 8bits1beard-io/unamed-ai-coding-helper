// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Models on the user's own machines (feature F-PROV-4). The app looks for
// Ollama and LM Studio on this computer by itself and lists the models
// each holds; the user can add the address of a server on their network.
// The backend does the asking (src-tauri/src/local.rs). This screen is
// plain on purpose: the main window is built in stage 0.5.

import { useState } from "react";
import type { BackendCall } from "./engine-fetch";

/** A model server, as the backend reports it. */
export type Server = {
  /** The saved server's number. Nothing for one found on this computer. */
  id: number | null;
  kind: "ollama" | "lmstudio";
  /** The program's name. */
  name: string;
  address: string;
  /** Whether anything answered at the address. */
  running: boolean;
  /** The models it holds, by name. */
  models: string[];
  /** Why its models could not be read, if something answered. */
  problem: string | null;
};

/** A model the user chose for an agent, as the backend keeps it. */
export type Choice = {
  agent: string;
  kind: Server["kind"];
  address: string;
  model: string;
};

/** What the screen shows. */
export type ServersView = {
  servers: Server[];
  /** The agents a model can be chosen for. None until they are read. */
  agents: string[];
  /** The name the user gave each agent, by the engine's name for it. */
  names?: Record<string, string>;
  /** The model chosen for each agent that has one. */
  choices: Choice[];
  /** Whether a choice is being made, which starts the engine again. */
  choosing: boolean;
  /** Whether the servers were asked at least once. */
  loaded: boolean;
  /** Whether they are being asked now. */
  looking: boolean;
  /** Whether an address the user typed is being tried. */
  adding: boolean;
  /** Why the last thing asked for did not work. */
  problem: string | null;
};

/** The backend refuses in plain text. Anything else is put into words. */
function words(problem: unknown): string {
  if (typeof problem === "string") {
    return problem;
  }
  return problem instanceof Error ? problem.message : String(problem);
}

/** The model servers behind the screen. */
export function createServers(
  call: BackendCall,
  show: (view: ServersView) => void,
  {
    restarted = () => {},
    busy = () => false,
    changing = () => {},
  }: {
    /** Called when a choice made the backend start the engine again. */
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
  /** Reads the agents and the model chosen for each. */
  readChoices(): Promise<void>;
  /**
   * Chooses a server's model for an agent, or with no server gives the
   * agent its own model back. The engine starts again with the change.
   */
  choose(
    agent: string,
    server: Server | null,
    model: string | null,
  ): Promise<void>;
  /** Asks every server for its models, again each time it is called. */
  load(): Promise<void>;
  /** Adds the server at a typed address. Says whether it was added. */
  add(address: string): Promise<boolean>;
  /** Forgets a server the user added. */
  remove(id: number): Promise<void>;
} {
  let view: ServersView = {
    servers: [],
    agents: [],
    choices: [],
    choosing: false,
    loaded: false,
    looking: false,
    adding: false,
    problem: null,
  };
  const set = (change: Partial<ServersView>) => {
    view = { ...view, ...change };
    show(view);
  };

  // What the user added and removed, in order. The servers take a while
  // to answer, and their answer is what was saved when the asking began:
  // whatever the user did since is done to it again.
  const done: (
    { added: Server; removed?: never } | { removed: number; added?: never }
  )[] = [];
  const withWhatWasDoneSince = (servers: Server[], since: number) =>
    done
      .slice(since)
      .reduce(
        (now, change) =>
          change.added !== undefined
            ? now.some((server) => server.id === change.added.id)
              ? now
              : [...now, change.added]
            : now.filter((server) => server.id !== change.removed),
        servers,
      );

  const readChoices = async () => {
    const found = (await call("model_choices")) as {
      agents: string[];
      names?: Record<string, string>;
      choices: Choice[];
    };
    set({
      agents: found.agents,
      names: found.names ?? {},
      choices: found.choices,
    });
  };

  return {
    async readChoices() {
      try {
        await readChoices();
      } catch (problem) {
        set({ problem: words(problem) });
      }
    },
    async choose(agent, server, model) {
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
        await call("agent_model_choose", {
          agent,
          chosen:
            server === null || model === null ? null : [server.address, model],
        });
        restarted();
        await readChoices();
        set({ choosing: false, problem: null });
      } catch (problem) {
        set({ choosing: false, problem: words(problem) });
      } finally {
        changing(false);
      }
    },
    async load() {
      set({ looking: true });
      try {
        const since = done.length;
        const servers = withWhatWasDoneSince(
          (await call("local_servers")) as Server[],
          since,
        );
        set({ servers, loaded: true, looking: false, problem: null });
      } catch (problem) {
        set({ loaded: true, looking: false, problem: words(problem) });
      }
    },
    async add(address) {
      if (address.trim() === "") {
        return false;
      }
      set({ adding: true });
      try {
        const added = (await call("local_server_add", { address })) as Server;
        done.push({ added });
        set({
          servers: [...view.servers, added],
          adding: false,
          problem: null,
        });
        return true;
      } catch (problem) {
        set({ adding: false, problem: words(problem) });
        return false;
      }
    },
    async remove(id) {
      try {
        await call("local_server_remove", { id });
        done.push({ removed: id });
        set({
          servers: view.servers.filter((server) => server.id !== id),
          problem: null,
        });
      } catch (problem) {
        set({ problem: words(problem) });
      }
    },
  };
}

/** What a server without a list of models has to say for itself. */
function stateOf(server: Server): string | null {
  if (server.problem !== null) {
    return server.problem;
  }
  if (!server.running) {
    return server.id === null
      ? `${server.name} is not running on this computer.`
      : `Nothing answers at ${server.address}.`;
  }
  return server.models.length === 0
    ? `${server.name} is running and holds no models yet.`
    : null;
}

export function LocalModels({
  view,
  onAdd,
  onRemove,
  onLook,
  onChoose = () => {},
}: {
  view: ServersView;
  onAdd: (address: string) => Promise<boolean>;
  onRemove: (id: number) => void;
  onLook: () => void;
  onChoose?: (
    agent: string,
    server: Server | null,
    model: string | null,
  ) => void;
}) {
  const [address, setAddress] = useState("");
  const nameOfAgent = (agent: string) => view.names?.[agent] ?? agent;

  return (
    <section aria-label="Local models">
      <h2>Local models</h2>
      <p>
        Models that run on your own machines, with no key and no account. The
        app looks for Ollama and LM Studio on this computer by itself.
      </p>
      {!view.loaded ? (
        <p data-part="servers-state">Looking for Ollama and LM Studio.</p>
      ) : (
        <ul data-part="servers">
          {view.servers.map((server) => {
            const state = stateOf(server);
            return (
              <li
                key={`${server.kind} ${server.address}`}
                data-kind={server.kind}
                data-running={server.running}
                data-address={server.address}
              >
                <p>
                  {server.name} at {server.address}
                  {server.id === null ? null : (
                    <>
                      {" "}
                      <button
                        type="button"
                        data-action="remove-server"
                        onClick={() => onRemove(server.id as number)}
                      >
                        Remove
                      </button>
                    </>
                  )}
                </p>
                {state === null ? (
                  <ul data-part="models">
                    {server.models.map((model) => (
                      <li key={model}>
                        <span data-part="model-name">{model}</span>
                        {view.agents.map((agent) => (
                          <button
                            key={agent}
                            type="button"
                            data-action="use-model"
                            data-agent={nameOfAgent(agent)}
                            data-model={model}
                            onClick={() => onChoose(agent, server, model)}
                            disabled={
                              view.choosing ||
                              view.choices.some(
                                (choice) =>
                                  choice.agent === agent &&
                                  choice.address === server.address &&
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
                ) : (
                  <p data-part="server-state">{state}</p>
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
              {`${nameOfAgent(choice.agent)} uses ${choice.model} from ${choice.kind === "ollama" ? "Ollama" : "LM Studio"} at ${choice.address}. `}
              <button
                type="button"
                data-action="own-model"
                data-agent={nameOfAgent(choice.agent)}
                onClick={() => onChoose(choice.agent, null, null)}
                disabled={view.choosing}
              >
                Use its own model again
              </button>
            </li>
          ))}
        </ul>
      )}
      {view.choosing ? (
        <p data-part="choosing">
          The engine is starting again with the new model.
        </p>
      ) : null}
      <button type="button" onClick={onLook} disabled={view.looking}>
        Look again
      </button>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void onAdd(address).then((added) => {
            if (added) {
              setAddress("");
            }
          });
        }}
      >
        <label>
          A server on your network
          <input
            data-part="server-address"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="http://192.168.1.20:11434"
            disabled={view.adding}
          />
        </label>
        <button type="submit" disabled={view.adding}>
          {view.adding ? "Asking the server." : "Add the server"}
        </button>
      </form>
      {view.problem === null ? null : <p role="alert">{view.problem}</p>}
    </section>
  );
}
