// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The Providers screen (features F-PROV-1, F-PROV-5 and F-PROV-6), with a
// pretend backend that keeps keys the way the real one does: it takes
// them in and never gives one back.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import {
  createProviders,
  NO_PROVIDERS,
  Providers,
  type KeyedChoice,
  type Provider,
  type ProvidersView,
} from "./providers";

/** Stands for a user's key. It is not a secret. */
const KEY = "sk-stand-in-0123456789-not-a-real-key";

const OPENAI: Provider = {
  id: "key-openai",
  name: "OpenAI",
  address: "https://api.openai.com/v1",
  endpoint: null,
  has_key: false,
};
const OPENROUTER: Provider = {
  id: "key-openrouter",
  name: "OpenRouter",
  address: "https://openrouter.ai/api/v1",
  endpoint: null,
  has_key: false,
};

function pretend() {
  let providers: Provider[] = [{ ...OPENAI }, { ...OPENROUTER }];
  let keyed: KeyedChoice[] = [];
  const keys = new Map<string, string>();
  const lists = new Map<string, string[] | string>();
  const calls: string[] = [];
  let refuse: string | null = null;
  let next = 1;

  const call = (command: string, args?: Record<string, unknown>) => {
    calls.push(command);
    if (refuse !== null) {
      // The real backend refuses with plain text, not with an Error.
      return Promise.reject(refuse);
    }
    const provider = String(args?.provider ?? "");
    switch (command) {
      case "providers_list":
        return Promise.resolve(
          providers.map((known) => ({ ...known, has_key: keys.has(known.id) })),
        );
      case "model_choices":
        return Promise.resolve({
          agents: ["first", "second"],
          choices: [],
          keyed: keyed.map((choice) => ({ ...choice })),
        });
      case "provider_key_save":
        keys.set(provider, String(args?.key).trim());
        return Promise.resolve(null);
      case "provider_key_remove":
        keys.delete(provider);
        return Promise.resolve(null);
      case "provider_add": {
        const id = `key-endpoint-${next}`;
        providers.push({
          id,
          name: String(args?.name),
          address: String(args?.address),
          endpoint: next,
          has_key: true,
        });
        keys.set(id, String(args?.key));
        next += 1;
        return Promise.resolve(null);
      }
      case "provider_remove": {
        const gone = providers.find(
          (known) => known.endpoint === args?.endpoint,
        );
        providers = providers.filter((known) => known !== gone);
        keyed = keyed.filter((choice) => choice.provider !== gone?.id);
        keys.delete(gone?.id ?? "");
        return Promise.resolve(null);
      }
      case "provider_models": {
        const list = lists.get(provider);
        return typeof list === "string" || list === undefined
          ? Promise.reject(list ?? "Save a key first.")
          : Promise.resolve([...list]);
      }
      case "agent_model_choose_keyed":
        keyed = [
          ...keyed.filter((choice) => choice.agent !== args?.agent),
          {
            agent: String(args?.agent),
            provider,
            model: String(args?.model),
          },
        ];
        return Promise.resolve(null);
      case "agent_model_choose":
        keyed = keyed.filter((choice) => choice.agent !== args?.agent);
        return Promise.resolve(null);
      default:
        return Promise.reject(`no such command: ${command}`);
    }
  };
  return {
    call,
    calls,
    keys,
    lists,
    refuseWith(reason: string | null) {
      refuse = reason;
    },
  };
}

function screen(backend = pretend(), options = {}) {
  const views: ProvidersView[] = [];
  const providers = createProviders(
    backend.call,
    (view) => views.push(view),
    options,
  );
  return {
    backend,
    views,
    providers,
    now: () => views.at(-1) as ProvidersView,
  };
}

const nothing = () => {};
const never = () => Promise.resolve(false);

function render(view: ProvidersView): string {
  return renderToString(
    <Providers
      view={view}
      onSaveKey={never}
      onRemoveKey={nothing}
      onAdd={never}
      onRemove={nothing}
      onListModels={nothing}
      onChoose={nothing}
      onGiveBack={nothing}
    />,
  );
}

test("the providers are listed, and none has a key at first", async () => {
  const { providers, now } = screen();
  await providers.load();

  expect(now().providers.map((provider) => provider.name)).toEqual([
    "OpenAI",
    "OpenRouter",
  ]);
  expect(now().providers.every((provider) => !provider.has_key)).toBe(true);
  const html = render(now());
  expect(html).toContain('aria-label="Providers"');
  expect(html).toContain('data-provider="key-openai"');
  expect(html).toContain('data-has-key="false"');
  // A key is typed into a field that shows dots and is not remembered.
  expect(html).toMatch(
    /<input[^>]*type="password"[^>]*data-part="key"[^>]*autoComplete="off"/,
  );
  // With no key there is nothing to list or to remove.
  expect(html).not.toContain('data-action="list-models"');
  expect(html).not.toContain('data-action="remove-key"');
});

test("a saved key shows only as saved, and nothing the screen holds contains it", async () => {
  const { backend, providers, views, now } = screen();
  await providers.load();

  expect(await providers.saveKey("key-openai", KEY)).toBe(true);

  expect(backend.keys.get("key-openai")).toBe(KEY);
  expect(now().providers[0].has_key).toBe(true);
  expect(now().providers[1].has_key).toBe(false);
  // The spec's rule for the interface: the key is nowhere in what it keeps.
  expect(JSON.stringify(views)).not.toContain(KEY);
  const html = render(now());
  expect(html).not.toContain(KEY);
  expect(html).toContain('data-has-key="true"');
  expect(html).toContain("A key is saved.");
  expect(html).toContain('data-action="remove-key"');

  await providers.removeKey("key-openai");
  expect(backend.keys.has("key-openai")).toBe(false);
  expect(now().providers[0].has_key).toBe(false);
});

test("an empty key is not sent, and a refusal is shown without the key", async () => {
  const { backend, providers, views, now } = screen();
  await providers.load();
  const before = backend.calls.length;

  expect(await providers.saveKey("key-openai", "   ")).toBe(false);
  expect(backend.calls.length).toBe(before);

  backend.refuseWith("The keychain did not answer.");
  expect(await providers.saveKey("key-openai", KEY)).toBe(false);
  expect(now().problem).toBe("The keychain did not answer.");
  expect(now().working).toBe(false);
  expect(JSON.stringify(views)).not.toContain(KEY);
  expect(render(now())).toContain('role="alert"');
});

test("a provider of the user's own is added by name, address and key, and removed", async () => {
  const { backend, providers, views, now } = screen();
  await providers.load();

  expect(await providers.add("Mine", "http://192.168.1.20:8080/v1", KEY)).toBe(
    true,
  );

  const mine = now().providers.at(-1) as Provider;
  expect(mine).toMatchObject({ name: "Mine", has_key: true, endpoint: 1 });
  expect(JSON.stringify(views)).not.toContain(KEY);
  const html = render(now());
  expect(html).toContain('data-own="true"');
  expect(html).toContain('data-action="remove-provider"');
  // A key sent over http is not encrypted on the way, and the screen says so.
  expect(html).toContain('data-part="not-encrypted"');
  expect(html.split('data-part="not-encrypted"').length - 1).toBe(1);

  await providers.remove(1);
  expect(now().providers.map((provider) => provider.name)).toEqual([
    "OpenAI",
    "OpenRouter",
  ]);
  expect(backend.keys.size).toBe(0);
});

test("the models shown are exactly what the provider lists, each time it is asked", async () => {
  const { backend, providers, now } = screen();
  await providers.load();
  await providers.saveKey("key-openai", KEY);

  backend.lists.set("key-openai", ["alpha", "vendor/beta:free"]);
  await providers.listModels("key-openai");
  expect(now().models["key-openai"]).toEqual({
    names: ["alpha", "vendor/beta:free"],
    problem: null,
    asking: false,
  });
  const html = render(now());
  expect(html).toContain('<span data-part="model-name">alpha</span>');
  expect(html).toContain(
    '<span data-part="model-name">vendor/beta:free</span>',
  );
  // One button for each agent beside each model.
  expect(html.split('data-action="use-model"').length - 1).toBe(4);

  // The provider's list changes, and the picker follows.
  backend.lists.set("key-openai", ["gamma"]);
  await providers.listModels("key-openai");
  expect(now().models["key-openai"].names).toEqual(["gamma"]);
  const again = render(now());
  expect(again).toContain('<span data-part="model-name">gamma</span>');
  expect(again).not.toContain("alpha");

  backend.lists.set("key-openai", []);
  await providers.listModels("key-openai");
  expect(render(now())).toContain("OpenAI lists no models.");
});

test("a provider that cannot list its models says why, and the other still lists", async () => {
  const { backend, providers, now } = screen();
  await providers.load();
  await providers.saveKey("key-openai", KEY);
  await providers.saveKey("key-openrouter", KEY);
  backend.lists.set("key-openai", "OpenAI did not answer: connection refused.");
  backend.lists.set("key-openrouter", ["one"]);

  await providers.listModels("key-openrouter");
  await providers.listModels("key-openai");

  expect(now().models["key-openai"]).toEqual({
    names: null,
    problem: "OpenAI did not answer: connection refused.",
    asking: false,
  });
  expect(now().models["key-openrouter"].names).toEqual(["one"]);
  const html = render(now());
  expect(html).toContain('data-part="models-problem"');
  expect(html).toContain('<span data-part="model-name">one</span>');
  // It is that provider's own trouble, not the screen's.
  expect(now().problem).toBeNull();
});

test("choosing a model starts the engine again, and the agent can have its own back", async () => {
  let restarts = 0;
  const { backend, providers, now } = screen(pretend(), {
    restarted: () => {
      restarts += 1;
    },
  });
  await providers.load();
  await providers.saveKey("key-openai", KEY);
  backend.lists.set("key-openai", ["alpha"]);
  await providers.listModels("key-openai");

  await providers.choose("second", "key-openai", "alpha");

  expect(restarts).toBe(1);
  expect(now().choices).toEqual([
    { agent: "second", provider: "key-openai", model: "alpha" },
  ]);
  const html = render(now());
  expect(html).toContain("second uses alpha from OpenAI. ");
  expect(html).toContain('data-action="own-model"');
  // The model in use cannot be chosen again for the same agent.
  expect(html).toMatch(
    /data-action="use-model" data-agent="second" data-model="alpha"[^>]*disabled/,
  );
  expect(html).not.toMatch(
    /data-action="use-model" data-agent="first" data-model="alpha"[^>]*disabled/,
  );

  await providers.giveBack("second");
  expect(restarts).toBe(2);
  expect(now().choices).toEqual([]);
});

test("no model is changed while a reply is arriving", async () => {
  const { backend, providers, now } = screen(pretend(), { busy: () => true });
  await providers.load();
  const before = backend.calls.length;

  await providers.choose("first", "key-openai", "alpha");

  expect(backend.calls.length).toBe(before);
  expect(now().problem).toContain("A reply is still arriving");
});

test("removing the key takes the provider's models off the screen", async () => {
  const { backend, providers, now } = screen();
  await providers.load();
  await providers.saveKey("key-openai", KEY);
  backend.lists.set("key-openai", ["alpha"]);
  await providers.listModels("key-openai");
  expect(now().models["key-openai"].names).toEqual(["alpha"]);

  await providers.removeKey("key-openai");

  expect(now().models["key-openai"]).toBeUndefined();
  expect(render(now())).not.toContain('data-part="models"');
});

test("before anything is read the screen says so and offers the form", () => {
  const html = render(NO_PROVIDERS);
  expect(html).toContain('data-part="providers-state"');
  expect(html).toContain('data-part="add-provider"');
  expect(html).toMatch(
    /<input[^>]*type="password"[^>]*data-part="provider-key"/,
  );
});

test("a model change says that it is under way from before the backend is asked until it is over", async () => {
  // The window keeps the chat closed for that long: the provider can be
  // slow to list its models, and the engine is started again at the end.
  const said: string[] = [];
  const backend = pretend();
  const call: typeof backend.call = (command, args) => {
    said.push(command);
    return backend.call(command, args);
  };
  const views: ProvidersView[] = [];
  const providers = createProviders(call, (view) => views.push(view), {
    changing: (yes) => said.push(yes ? "CHANGING" : "CHANGED"),
  });
  await providers.load();
  await providers.saveKey("key-openai", KEY);
  backend.lists.set("key-openai", ["alpha"]);
  said.length = 0;

  await providers.choose("first", "key-openai", "alpha");

  expect(said[0]).toBe("CHANGING");
  expect(said[1]).toBe("agent_model_choose_keyed");
  expect(said.at(-1)).toBe("CHANGED");
  expect(said.filter((word) => word === "CHANGING")).toHaveLength(1);

  // A change the backend refuses is over too.
  backend.refuseWith("The engine is still starting. Try again in a moment.");
  said.length = 0;
  await providers.choose("second", "key-openai", "alpha");
  expect(said).toEqual(["CHANGING", "agent_model_choose_keyed", "CHANGED"]);

  // One that never starts, because a reply is arriving, says nothing.
  const quiet: string[] = [];
  const busy = createProviders(backend.call, () => {}, {
    busy: () => true,
    changing: (yes) => quiet.push(String(yes)),
  });
  await busy.choose("first", "key-openai", "alpha");
  expect(quiet).toEqual([]);
});
