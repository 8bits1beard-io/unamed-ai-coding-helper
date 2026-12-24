// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// For tests only. Starts the real engine, set up the way the app sets it
// up and pointed at the stand-in model, and hands a test what it needs to
// talk to it. The engine runs under engine-runner.ts, so it stops when the
// test ends, however it ends, and after a time limit in any case.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { engineFor, placeEngine } from "../engine.ts";
import { engineEnvironment } from "./stand-in-model.ts";

/** A running engine for one test. */
export type TestEngine = {
  /** Where the engine listens. */
  baseUrl: string;
  /** The header that carries the engine's password. */
  authorization: string;
  /** The folder the engine works in. */
  work: string;
  /** Stops the engine and waits until it is gone. */
  stop(): Promise<void>;
};

/** The longest any test engine may run, in seconds. */
const TIME_LIMIT_SECONDS = 300;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function ended(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
    } else {
      child.once("exit", () => resolve());
    }
  });
}

/**
 * Starts the engine with `settings` as its settings file, inside `folder`.
 * Everything the engine keeps goes under `folder`. `extra` is added to
 * the engine's environment, in memory only.
 */
export async function startTestEngine(
  folder: string,
  settings: object,
  extra: Record<string, string> = {},
): Promise<TestEngine> {
  const engine = engineFor(process.platform, process.arch);
  const problem = placeEngine(engine, process.cwd());
  if (problem !== null || engine === undefined) {
    throw new Error(problem ?? "no engine");
  }

  const home = join(folder, "engine");
  const user = join(folder, "user");
  const work = join(home, "work");
  const environment = engineEnvironment(home, user);
  mkdirSync(work, { recursive: true });
  mkdirSync(user, { recursive: true });
  mkdirSync(join(environment.XDG_CONFIG_HOME, "opencode"), { recursive: true });
  writeFileSync(
    join(environment.XDG_CONFIG_HOME, "opencode", "opencode.json"),
    JSON.stringify(settings),
  );

  const port = await freePort();
  // The engine makes its own password; one the developer has set is not
  // passed on.
  const inherited = { ...process.env };
  delete inherited.OPENCODE_SERVER_PASSWORD;
  delete inherited.OPENCODE_PASSWORD;

  const runner = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./engine-runner.ts", import.meta.url)),
      join(process.cwd(), engine.destination),
      work,
      String(port),
      String(TIME_LIMIT_SECONDS),
    ],
    {
      // `extra` is for this engine alone: a provider's key, for example.
      env: { ...inherited, ...environment, ...extra },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );

  const stop = async () => {
    runner.stdin.end();
    await ended(runner);
  };

  const password = await new Promise<string>((resolve) => {
    const lines = createInterface({ input: runner.stdout });
    lines.once("line", (line) => resolve(line.trim()));
    runner.once("exit", () => resolve(""));
  });
  if (password === "") {
    await stop();
    throw new Error("the test engine did not start");
  }

  const baseUrl = `http://127.0.0.1:${port}`;
  const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;

  // The password is printed just before the engine starts to listen.
  const limit = Date.now() + 60_000;
  for (;;) {
    const answered = await fetch(`${baseUrl}/api/info`, {
      headers: { authorization },
    }).then(
      (response) => response.ok,
      () => false,
    );
    if (answered) {
      break;
    }
    if (Date.now() > limit) {
      await stop();
      throw new Error("the test engine did not answer");
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  return { baseUrl, authorization, work, stop };
}
