// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The local models screen (feature F-PROV-4), with a pretend backend. The
// real backend, with servers that answer as Ollama and LM Studio do, is
// tested in src-tauri/src/local.rs, and the real app in the UI tests.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import {
  createServers,
  LocalModels,
  type Server,
  type ServersView,
} from "./local-models";

const OLLAMA_HERE: Server = {
  id: null,
  kind: "ollama",
  name: "Ollama",
  address: "http://127.0.0.1:11434",
  running: true,
  models: ["llama4:latest", "qwen3-coder:30b"],
  problem: null,
};
const LM_STUDIO_HERE: Server = {
  id: null,
  kind: "lmstudio",
  name: "LM Studio",
  address: "http://127.0.0.1:1234",
  running: false,
  models: [],
  problem: null,
};
const REMOTE: Server = {
  id: 4,
  kind: "ollama",
  name: "Ollama",
  address: "http://192.168.1.20:11434",
  running: true,
  models: ["mistral-next:7b"],
  problem: null,
};

/** A pretend backend that keeps added servers, as the real one does. */
function pretend(start: Server[] = [OLLAMA_HERE, LM_STUDIO_HERE]) {
  let servers = [...start];
  const calls: string[] = [];
  let refuse: string | null = null;

  const call = (command: string, args?: Record<string, unknown>) => {
    calls.push(`${command} ${JSON.stringify(args ?? null)}`);
    if (refuse !== null) {
      // The real backend refuses with plain text, not with an Error.
      return Promise.reject(refuse);
    }
    if (command === "local_servers") {
      return Promise.resolve(servers.map((server) => ({ ...server })));
    }
    if (command === "local_server_add") {
      const added = { ...REMOTE, address: String(args?.address) };
      servers.push(added);
      return Promise.resolve({ ...added });
    }
    if (command === "local_server_remove") {
      servers = servers.filter((server) => server.id !== args?.id);
      return Promise.resolve(null);
    }
    return Promise.reject(new Error(`unexpected command ${command}`));
  };

  return {
    call,
    calls,
    refuse: (reason: string | null) => {
      refuse = reason;
    },
    change: (next: Server[]) => {
      servers = [...next];
    },
  };
}

function shown() {
  const all: ServersView[] = [];
  return { all, show: (view: ServersView) => all.push(view) };
}

const screen = (view: ServersView) =>
  renderToString(
    <LocalModels
      view={view}
      onAdd={() => Promise.resolve(false)}
      onRemove={() => {}}
      onLook={() => {}}
    />,
  );

test("the models of a running Ollama appear without any settings", async () => {
  const { call, calls } = pretend();
  const { all, show } = shown();
  const servers = createServers(call, show);

  await servers.load();

  // Asked once, with nothing: the user set nothing.
  expect(calls).toEqual(["local_servers null"]);
  const view = all.at(-1);
  expect(view).toMatchObject({ loaded: true, looking: false, problem: null });
  expect(view?.servers).toEqual([OLLAMA_HERE, LM_STUDIO_HERE]);

  const html = screen(view as ServersView);
  expect(html).toContain("llama4:latest");
  expect(html).toContain("qwen3-coder:30b");
  expect(html).toContain("Ollama");
  expect(html).toMatch(/data-kind="ollama"[^>]*data-running="true"/);
});

test("a program that is not running is said to be not running, and nothing fails", async () => {
  const { call } = pretend([
    { ...OLLAMA_HERE, running: false, models: [] },
    LM_STUDIO_HERE,
  ]);
  const { all, show } = shown();
  await createServers(call, show).load();

  const html = screen(all.at(-1) as ServersView);
  expect(html).not.toContain('role="alert"');
  expect(html).toContain("Ollama is not running on this computer.");
  expect(html).toContain("LM Studio is not running on this computer.");
});

test("while the servers are being asked the screen says so", async () => {
  const { call } = pretend();
  const { all, show } = shown();
  const loading = createServers(call, show).load();

  expect(all.at(-1)).toMatchObject({ loaded: false, looking: true });
  expect(screen(all.at(-1) as ServersView)).toContain(
    "Looking for Ollama and LM Studio.",
  );
  await loading;
});

test("a remote address the user enters is added and its models appear", async () => {
  const { call, calls } = pretend();
  const { all, show } = shown();
  const servers = createServers(call, show);
  await servers.load();

  expect(await servers.add("192.168.1.20:11434")).toBe(true);

  expect(calls.at(-1)).toBe(
    'local_server_add {"address":"192.168.1.20:11434"}',
  );
  const view = all.at(-1) as ServersView;
  expect(view.adding).toBe(false);
  expect(view.servers.at(-1)).toMatchObject({
    id: 4,
    models: ["mistral-next:7b"],
  });
  const html = screen(view);
  expect(html).toContain("mistral-next:7b");
  // Only a server the user added can be removed.
  expect(html.split("Remove").length - 1).toBe(1);

  // It is still there when the servers are asked again, as after a restart.
  await servers.load();
  expect(all.at(-1)?.servers).toHaveLength(3);
});

test("an address that is refused is not added, and the reason is shown", async () => {
  const backend = pretend();
  const { all, show } = shown();
  const servers = createServers(backend.call, show);
  await servers.load();

  backend.refuse("Nothing answers at http://192.168.1.99:11434.");
  expect(await servers.add("192.168.1.99:11434")).toBe(false);

  const view = all.at(-1) as ServersView;
  expect(view.servers).toHaveLength(2);
  expect(view.adding).toBe(false);
  expect(view.problem).toBe("Nothing answers at http://192.168.1.99:11434.");
  expect(screen(view)).toMatch(
    /role="alert"[^>]*>[^<]*Nothing answers at http:\/\/192\.168\.1\.99:11434\./,
  );

  // The next thing that works takes the reason away.
  backend.refuse(null);
  expect(await servers.add("192.168.1.20:11434")).toBe(true);
  expect(all.at(-1)?.problem).toBeNull();
});

test("an empty address is not sent", async () => {
  const { call, calls } = pretend();
  const servers = createServers(call, () => {});
  await servers.load();

  expect(await servers.add("   ")).toBe(false);
  expect(calls).toHaveLength(1);
});

test("a removed server is gone from the screen and from the backend", async () => {
  const { call, calls } = pretend([OLLAMA_HERE, LM_STUDIO_HERE, REMOTE]);
  const { all, show } = shown();
  const servers = createServers(call, show);
  await servers.load();

  await servers.remove(4);

  expect(calls.at(-1)).toBe('local_server_remove {"id":4}');
  expect(all.at(-1)?.servers).toEqual([OLLAMA_HERE, LM_STUDIO_HERE]);
  await servers.load();
  expect(all.at(-1)?.servers).toHaveLength(2);
});

test("a server that answers wrongly shows why, and the others still list", async () => {
  const broken: Server = {
    ...REMOTE,
    models: [],
    problem: "What answered did not send a list of models the way Ollama does.",
  };
  const { call } = pretend([OLLAMA_HERE, LM_STUDIO_HERE, broken]);
  const { all, show } = shown();
  await createServers(call, show).load();

  const html = screen(all.at(-1) as ServersView);
  expect(html).toContain("did not send a list of models");
  expect(html).toContain("llama4:latest");
});

test("a saved server that does not answer is said not to answer", async () => {
  const { call } = pretend([
    OLLAMA_HERE,
    LM_STUDIO_HERE,
    { ...REMOTE, running: false, models: [] },
  ]);
  const { all, show } = shown();
  await createServers(call, show).load();

  expect(screen(all.at(-1) as ServersView)).toContain(
    "Nothing answers at http://192.168.1.20:11434.",
  );
});

test("a running server with no models says so", async () => {
  const { call } = pretend([{ ...OLLAMA_HERE, models: [] }, LM_STUDIO_HERE]);
  const { all, show } = shown();
  await createServers(call, show).load();

  expect(screen(all.at(-1) as ServersView)).toContain(
    "Ollama is running and holds no models yet.",
  );
});

test("looking again shows what is there now", async () => {
  const backend = pretend([
    { ...OLLAMA_HERE, running: false, models: [] },
    LM_STUDIO_HERE,
  ]);
  const { all, show } = shown();
  const servers = createServers(backend.call, show);
  await servers.load();
  expect(all.at(-1)?.servers[0].running).toBe(false);

  // The user starts Ollama and looks again.
  backend.change([OLLAMA_HERE, LM_STUDIO_HERE]);
  const looking = servers.load();
  // What was there stays on the screen while the app looks.
  expect(all.at(-1)).toMatchObject({ loaded: true, looking: true });
  await looking;
  expect(all.at(-1)?.servers[0].models).toEqual(OLLAMA_HERE.models);
});

test("when the servers cannot be asked at all the screen says why", async () => {
  const backend = pretend();
  backend.refuse("The app stopped before the model servers answered.");
  const { all, show } = shown();
  await createServers(backend.call, show).load();

  const view = all.at(-1) as ServersView;
  expect(view).toMatchObject({ loaded: true, looking: false, servers: [] });
  expect(screen(view)).toContain(
    "The app stopped before the model servers answered.",
  );
});

test("a model's name is shown as text, whatever it holds", async () => {
  const { call } = pretend([
    { ...OLLAMA_HERE, models: ['<img src=x onerror="alert(1)">'] },
    LM_STUDIO_HERE,
  ]);
  const { all, show } = shown();
  await createServers(call, show).load();

  const html = screen(all.at(-1) as ServersView);
  expect(html).not.toContain("<img");
  expect(html).toContain("&lt;img");
});
