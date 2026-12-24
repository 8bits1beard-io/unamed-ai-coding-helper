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

/** What the screen shows. */
export type ServersView = {
  servers: Server[];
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
): {
  /** Asks every server for its models, again each time it is called. */
  load(): Promise<void>;
  /** Adds the server at a typed address. Says whether it was added. */
  add(address: string): Promise<boolean>;
  /** Forgets a server the user added. */
  remove(id: number): Promise<void>;
} {
  let view: ServersView = {
    servers: [],
    loaded: false,
    looking: false,
    adding: false,
    problem: null,
  };
  const set = (change: Partial<ServersView>) => {
    view = { ...view, ...change };
    show(view);
  };

  return {
    async load() {
      set({ looking: true });
      try {
        const servers = (await call("local_servers")) as Server[];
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
}: {
  view: ServersView;
  onAdd: (address: string) => Promise<boolean>;
  onRemove: (id: number) => void;
  onLook: () => void;
}) {
  const [address, setAddress] = useState("");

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
                      <li key={model}>{model}</li>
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
