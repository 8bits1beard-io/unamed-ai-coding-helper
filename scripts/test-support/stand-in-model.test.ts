// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The stand-in model plays the part of two models for the tests, so they
// are free, repeatable and need no key or network (task T0.2-05). These
// tests check the stand-in itself, that the real engine can use it, and
// that it is not part of the app.

import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { afterEach, expect, test } from "vitest";
import { engineFor, placeEngine } from "../engine.ts";
import {
  APP_PERMISSIONS,
  ENGINE_SWITCHES,
  STAND_IN_AGENTS,
  appSettingsFor,
  STAND_IN_MARKER,
  STAND_IN_MODELS,
  STAND_IN_PROVIDER,
  type StandIn,
  engineEnvironment,
  engineSettingsFor,
  startStandIn,
} from "./stand-in-model.ts";

const run = promisify(execFile);

const standIns: StandIn[] = [];
const folders: string[] = [];

async function standIn(): Promise<StandIn> {
  const started = await startStandIn();
  standIns.push(started);
  return started;
}

function scratchFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "stand-in-test-"));
  folders.push(folder);
  return folder;
}

afterEach(async () => {
  for (const started of standIns.splice(0)) {
    await started.stop();
  }
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** Asks the stand-in the way an OpenAI-compatible client does. */
function ask(url: string, model: string): Promise<Response> {
  return fetch(`${url}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [{ role: "user", content: "Say hello." }],
    }),
  });
}

/** The data of every event in a streamed reply, in order. */
function events(text: string): string[] {
  return text
    .split("\n\n")
    .filter((event) => event.startsWith("data: "))
    .map((event) => event.slice("data: ".length));
}

test("the stand-in offers two models with different replies, token counts and prices", () => {
  const { alpha, beta } = STAND_IN_MODELS;

  expect(alpha.pieces.join("")).not.toBe(beta.pieces.join(""));
  expect(alpha.tokens).not.toEqual(beta.tokens);
  expect(alpha.price).not.toEqual(beta.price);
  for (const model of [alpha, beta]) {
    expect(model.pieces.length).toBeGreaterThan(2);
    expect(model.tokens.input).toBeGreaterThan(0);
    expect(model.tokens.output).toBeGreaterThan(0);
    expect(model.price.input).toBeGreaterThan(0);
    expect(model.price.output).toBeGreaterThan(0);
  }
});

test("the stand-in streams its reply in several pieces and then reports token counts", async () => {
  const { url } = await standIn();

  const response = await ask(url, "alpha");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/event-stream");

  const all = events(await response.text());
  expect(all.at(-1)).toBe("[DONE]");
  const chunks = all.slice(0, -1).map(
    (data) =>
      JSON.parse(data) as {
        model: string;
        choices: { delta: { content?: string }; finish_reason?: string }[];
        usage?: { prompt_tokens: number; completion_tokens: number };
      },
  );

  const pieces = chunks
    .map((chunk) => chunk.choices[0]?.delta.content ?? "")
    .filter((piece) => piece !== "");
  expect(pieces).toEqual(STAND_IN_MODELS.alpha.pieces);
  expect(chunks.every((chunk) => chunk.model === "alpha")).toBe(true);
  expect(
    chunks.some((chunk) => chunk.choices[0]?.finish_reason === "stop"),
  ).toBe(true);
  expect(chunks.at(-1)?.usage).toMatchObject({
    prompt_tokens: STAND_IN_MODELS.alpha.tokens.input,
    completion_tokens: STAND_IN_MODELS.alpha.tokens.output,
  });
});

test("the stand-in can stop half way through a reply, as a failing model would", async () => {
  const started = await startStandIn({ cutAfter: 2 });
  standIns.push(started);

  const response = await ask(started.url, "alpha");
  const text = await response.text().catch(() => "the connection broke");

  // Two pieces at most, and neither the end of the reply nor its token counts.
  expect(text).not.toContain("[DONE]");
  expect(text).not.toContain("finish_reason");
  expect(text).not.toContain(STAND_IN_MODELS.alpha.pieces[2]);
});

test("the stand-in can ask for a tool once, as a model that wants something done would", async () => {
  const callTool = { name: "shell", input: { command: "echo hello" } };
  const started = await startStandIn({ callTool });
  standIns.push(started);
  const request = (extra: object) =>
    fetch(`${started.url}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "alpha", stream: true, ...extra }),
    }).then((response) => response.text());
  const user = { role: "user", content: "Say hello." };
  const tools = [{ type: "function", function: { name: "shell" } }];

  // Tools are on offer and none has answered: the tool is asked for.
  const first = await request({ messages: [user], tools });
  expect(first).toContain('"finish_reason":"tool_calls"');
  expect(first).toContain('"name":"shell"');
  expect(first).toContain(JSON.stringify(JSON.stringify(callTool.input)));
  expect(first).not.toContain(STAND_IN_MODELS.alpha.pieces[0]);

  // The tool has answered: the usual reply.
  const second = await request({
    messages: [user, { role: "tool", content: "hello" }],
    tools,
  });
  expect(second).not.toContain("tool_calls");
  expect(second).toContain(STAND_IN_MODELS.alpha.pieces[0]);

  // No tools on offer, as when the engine asks for a title: the usual reply.
  const third = await request({ messages: [user] });
  expect(third).not.toContain("tool_calls");
  expect(third).toContain(STAND_IN_MODELS.alpha.pieces[0]);
});

test("the stand-in listens on the port it is given", async () => {
  // Find a free port, give it back, and ask the stand-in to use it.
  const free = await startStandIn();
  const port = Number(new URL(free.url).port);
  await free.stop();

  const started = await startStandIn({ port });
  standIns.push(started);

  expect(started.url).toBe(`http://127.0.0.1:${port}/v1`);
  expect((await ask(started.url, "alpha")).status).toBe(200);
});

test("the stand-in keeps a record of what it was asked", async () => {
  const started = await standIn();

  await (await ask(started.url, "beta")).text();

  expect(started.requests).toHaveLength(1);
  expect(started.requests[0].model).toBe("beta");
  expect(started.requests[0].body).toContain("Say hello.");
});

test("the stand-in refuses a model it does not offer, and anything but a chat request", async () => {
  const { url } = await standIn();

  expect((await ask(url, "gamma")).status).toBe(404);
  expect((await fetch(`${url}/embeddings`, { method: "POST" })).status).toBe(
    404,
  );
});

test("the stand-in can ask for a key, and refuses a request without it", async () => {
  const started = await startStandIn({ key: "sk-stand-in-test-key" });
  standIns.push(started);
  const askWith = (authorization?: string) =>
    fetch(`${started.url}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(authorization === undefined ? {} : { authorization }),
      },
      body: JSON.stringify({
        model: "alpha",
        stream: true,
        messages: [{ role: "user", content: "Say hello." }],
      }),
    });

  for (const wrong of [undefined, "Bearer sk-another-key", "Bearer "]) {
    const refused = await askWith(wrong);
    expect(refused.status).toBe(401);
    const said = await refused.text();
    expect(said).toContain(STAND_IN_MARKER);
    // It does not say what the key is.
    expect(said).not.toContain("sk-stand-in-test-key");
  }
  expect(started.refused).toBe(3);
  expect(started.requests).toHaveLength(0);

  const taken = await askWith("Bearer sk-stand-in-test-key");
  expect(taken.status).toBe(200);
  await taken.text();
  expect(started.requests).toHaveLength(1);
  expect(started.refused).toBe(3);
});

test("the stand-in can answer to other names, as a local server's models have their own", async () => {
  const started = await startStandIn({
    aliases: { "stand-in-llama:latest": "beta" },
  });
  standIns.push(started);

  const response = await ask(started.url, "stand-in-llama:latest");
  expect(response.status).toBe(200);
  expect(await response.text()).toContain(STAND_IN_MODELS.beta.pieces[0]);
  expect(started.requests[0]).toMatchObject({
    model: "beta",
    asked: "stand-in-llama:latest",
  });
  // A name it was not given is still refused.
  expect((await ask(started.url, "another:latest")).status).toBe(404);
});

test("the stand-in can be a whole local server: it lists its other names and answers as them", async () => {
  const started = await startStandIn({
    aliases: { "one:latest": "alpha", "two:7b": "beta" },
    listAs: "ollama",
  });
  standIns.push(started);
  const root = started.url.replace(/\/v1$/, "");

  const list = (await (await fetch(`${root}/api/tags`)).json()) as {
    models: { name: string }[];
  };
  expect(list.models.map((model) => model.name)).toEqual([
    "one:latest",
    "two:7b",
  ]);
  expect((await ask(started.url, "two:7b")).status).toBe(200);
  // Asking for the list is not a chat request and is not counted as one.
  expect(started.requests).toHaveLength(1);

  // Without being told to, it lists nothing.
  const plain = await standIn();
  expect(
    (await fetch(`${plain.url.replace(/\/v1$/, "")}/api/tags`)).status,
  ).toBe(404);
});

test("a stand-in that asks for a key asks for it before it lists its models too", async () => {
  const started = await startStandIn({
    aliases: { "keyed-one": "alpha" },
    listAs: "lmstudio",
    key: "sk-stand-in-test-key",
  });
  standIns.push(started);

  const without = await fetch(`${started.url}/models`);
  expect(without.status).toBe(401);
  const wrong = await fetch(`${started.url}/models`, {
    headers: { authorization: "Bearer sk-another" },
  });
  expect(wrong.status).toBe(401);
  expect(started.refused).toBe(2);

  const right = await fetch(`${started.url}/models`, {
    headers: { authorization: "Bearer sk-stand-in-test-key" },
  });
  expect(right.status).toBe(200);
  const list = (await right.json()) as { data: { id: string }[] };
  expect(list.data.map((model) => model.id)).toEqual(["keyed-one"]);
});

test("the stand-in asks for no key unless it is told to", async () => {
  const started = await standIn();

  expect((await ask(started.url, "alpha")).status).toBe(200);
  expect(started.refused).toBe(0);
});

test("the stand-in listens on this machine's own address only", async () => {
  const { url } = await standIn();

  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
});

test("the engine settings name the stand-in's two models and give each its price", () => {
  const settings = engineSettingsFor("http://127.0.0.1:1/v1");
  const provider = settings.provider[STAND_IN_PROVIDER];

  expect(provider.options.baseURL).toBe("http://127.0.0.1:1/v1");
  expect(Object.keys(provider.models)).toEqual(["alpha", "beta"]);
  expect(provider.models.alpha.cost).toEqual(STAND_IN_MODELS.alpha.price);
  expect(provider.models.beta.cost).toEqual(STAND_IN_MODELS.beta.price);
  // Nothing in the settings grants a permission, and everything is asked.
  expect(JSON.stringify(settings)).not.toContain("allow");
  expect(settings.permissions).toEqual([
    { action: "*", resource: "*", effect: "ask" },
  ]);
});

test("the permission rules are the same ones the app writes for the engine", () => {
  // The app writes the engine's settings file in Rust. The tests that run
  // the engine themselves use this list. The two must not drift apart.
  const rust = readFileSync("src-tauri/src/engine.rs", "utf8");
  const written = /pub const ENGINE_SETTINGS: &str =\s*r#"(.*)"#;/.exec(rust);

  expect(written).not.toBeNull();
  expect(JSON.parse(written?.[1] ?? "null")).toEqual({
    permissions: APP_PERMISSIONS,
  });
});

/** Runs the real engine once, as a command, against the stand-in. */
async function engineReply(
  started: StandIn,
  model: string,
  folder: string,
): Promise<string> {
  const engine = engineFor(process.platform, process.arch);
  expect(placeEngine(engine, process.cwd())).toBeNull();

  const home = join(folder, "engine");
  const user = join(folder, "user");
  const environment = engineEnvironment(home, user);
  mkdirSync(join(home, "work"), { recursive: true });
  mkdirSync(join(environment.XDG_CONFIG_HOME, "opencode"), { recursive: true });
  writeFileSync(
    join(environment.XDG_CONFIG_HOME, "opencode", "opencode.json"),
    JSON.stringify(engineSettingsFor(started.url)),
  );

  // The command reads a message from its input when one is piped to it, so
  // the input is closed at once. If the command fails, what it printed is
  // put in the error, with any password line taken out.
  const running = run(
    join(process.cwd(), engine?.destination ?? ""),
    [
      "run",
      "--standalone",
      "-m",
      `${STAND_IN_PROVIDER}/${model}`,
      "Say hello.",
    ],
    {
      cwd: join(home, "work"),
      env: { ...process.env, ...environment },
      timeout: 90_000,
    },
  );
  running.child.stdin?.end();
  const { stdout } = await running.catch(
    (error: { message: string; stdout?: string; stderr?: string }) => {
      const printed = `${error.stdout ?? ""}\n${error.stderr ?? ""}`
        .replace(/server password \S+/g, "server password <hidden>")
        .slice(-3000);
      throw new Error(
        `${error.message}\nprinted: ${printed}\n` +
          `requests the stand-in got: ${started.requests.length}`,
      );
    },
  );
  return stdout;
}

test(
  "the real engine, pointed at the stand-in, completes a request on each model",
  { timeout: 240_000 },
  async () => {
    const started = await standIn();
    const folder = scratchFolder();

    for (const name of ["alpha", "beta"] as const) {
      const printed = await engineReply(started, name, join(folder, name));

      expect(printed).toContain(STAND_IN_MODELS[name].pieces.join(""));
      expect(started.requests.some((request) => request.model === name)).toBe(
        true,
      );
    }
    // The engine asked for no model but the two it was given.
    const asked = new Set(started.requests.map((request) => request.model));
    expect([...asked].sort()).toEqual(["alpha", "beta"]);
  },
);

test(
  "the engine sends a model nothing from the user's own Claude Code or OpenCode files",
  { timeout: 120_000 },
  async () => {
    const started = await standIn();
    const folder = scratchFolder();

    // A pretend home with the files the engine would pick up if left alone.
    // Seen on 2026-12-23: without the switches, the first two reach the model.
    const user = join(folder, "user");
    mkdirSync(join(user, ".claude", "skills", "marked"), { recursive: true });
    mkdirSync(join(user, ".config", "opencode"), { recursive: true });
    writeFileSync(
      join(user, ".claude", "CLAUDE.md"),
      "MARKER-CLAUDE-PROMPT follow this\n",
    );
    writeFileSync(
      join(user, ".claude", "skills", "marked", "SKILL.md"),
      "---\nname: marked\ndescription: MARKER-CLAUDE-SKILL a skill\n---\nbody\n",
    );
    writeFileSync(
      join(user, ".config", "opencode", "AGENTS.md"),
      "MARKER-USER-OPENCODE\n",
    );

    await engineReply(started, "alpha", folder);

    expect(started.requests.length).toBeGreaterThan(0);
    for (const request of started.requests) {
      expect(request.body).not.toContain("MARKER-");
    }
  },
);

test("the settings for two agents are the ones the app writes, and let nothing through", () => {
  // The Rust code is held to the same file by a test of its own.
  const written: unknown = JSON.parse(
    readFileSync("src-tauri/tests/fixtures/settings-two-agents.json", "utf8"),
  );
  const settings = appSettingsFor(STAND_IN_AGENTS);

  expect(settings).toEqual(written);
  expect(JSON.stringify(written)).not.toContain("allow");
  // Each agent has its own model and its own rule to ask.
  expect(settings.agents?.first?.model).toBe("standin/alpha");
  expect(settings.agents?.second?.model).toBe("standin/beta");
  for (const agent of Object.values(settings.agents ?? {})) {
    expect(agent.permissions).toEqual([
      { action: "*", resource: "*", effect: "ask" },
    ]);
  }
});

test("the engine's switches are the same ones the app sets", () => {
  // The app sets them in Rust. This list is used by the tests that run the
  // engine as a command. The two must not drift apart.
  const rust = readFileSync("src-tauri/src/engine.rs", "utf8");
  const inTheApp = [
    ...rust.matchAll(/\("(OPENCODE_[A-Z_]+)", "1"\.into\(\)\)/g),
  ]
    .map((match) => match[1])
    .sort();

  expect(inTheApp).toEqual([...ENGINE_SWITCHES].sort());
  expect(inTheApp).toEqual([
    "OPENCODE_DISABLE_AUTOUPDATE",
    "OPENCODE_DISABLE_CLAUDE_CODE_PROMPT",
    "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
    "OPENCODE_DISABLE_FREE_MODELS",
    "OPENCODE_DISABLE_MODELS_FETCH",
  ]);
});

/** Every file under a folder, however deep. */
function filesUnder(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

test("the app does not contain the stand-in", () => {
  // Nothing in the interface's source reaches into the test support folder.
  for (const file of filesUnder("src")) {
    expect(readFileSync(file, "utf8"), file).not.toContain("test-support");
  }
  // Nothing in the backend's source or settings names it.
  for (const file of [
    ...filesUnder("src-tauri/src"),
    "src-tauri/tauri.conf.json",
    "src-tauri/Cargo.toml",
    "src-tauri/build.rs",
  ]) {
    const text = readFileSync(file, "utf8");
    expect(text, file).not.toContain("test-support");
    expect(text, file).not.toContain("stand-in-model");
  }
  // The built interface, which is what ships, does not hold it. The GitHub
  // runs always build before testing; there this part must not be skipped.
  if (process.env.CI !== undefined) {
    expect(existsSync("dist"), "the interface was not built").toBe(true);
  }
  if (existsSync("dist")) {
    for (const file of filesUnder("dist")) {
      expect(readFileSync(file, "utf8"), file).not.toContain(STAND_IN_MARKER);
    }
  }
});
