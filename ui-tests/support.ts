// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Steps that more than one UI test takes in the real app.
//
// The app keeps its projects from one test file to the next, because each
// file starts the app again on the same data folder. So these steps look
// at what is there before they add to it.
//
// The page is read and clicked with browser.execute, for the reason given
// in window.spec.ts.

/** What the sidebar shows now. */
export type SidebarState = {
  /** Whether the list has been read from the backend. */
  loaded: boolean;
  projects: { id: string; name: string; open: boolean }[];
  chosenFolder: string;
  alerts: string[];
};

export function readSidebar(): Promise<SidebarState> {
  return browser.execute(() => {
    const nav = document.querySelector('nav[aria-label="Projects"]');
    const buttons = [...(nav?.querySelectorAll("button[data-project]") ?? [])];
    return {
      loaded:
        buttons.length > 0 ||
        (nav?.textContent ?? "").includes("No projects yet"),
      projects: buttons.map((button) => ({
        id: button.getAttribute("data-project") ?? "",
        name: button.textContent ?? "",
        open: button.getAttribute("aria-current") === "true",
      })),
      chosenFolder:
        nav?.querySelector('[data-part="chosen-folder"]')?.textContent ?? "",
      alerts: [...(nav?.querySelectorAll('[role="alert"]') ?? [])].map(
        (alert) => alert.textContent ?? "",
      ),
    };
  });
}

/** Waits until the sidebar has its list, and returns what it shows. */
export async function sidebarReady(): Promise<SidebarState> {
  await browser.waitUntil(async () => (await readSidebar()).loaded, {
    timeout: 60_000,
    timeoutMsg: "the sidebar never showed its list",
  });
  return readSidebar();
}

function click(selector: string): Promise<boolean> {
  return browser.execute((query) => {
    const target = document.querySelector<HTMLElement>(query);
    target?.click();
    return target !== null;
  }, selector);
}

/** Opens the project with this id by clicking it in the sidebar. */
export async function openProject(id: string): Promise<void> {
  expect(await click(`button[data-project="${id}"]`)).toBe(true);
  await browser.waitUntil(
    async () =>
      (await readSidebar()).projects.some(
        (project) => project.id === id && project.open,
      ),
    { timeout: 10_000, timeoutMsg: `project ${id} never became the open one` },
  );
}

/**
 * Adds a project the way a user does: choose a folder, type a name, press
 * the button. The build for the UI tests is given folders in turn where
 * the system's folder window would open (see wdio.conf.ts). A folder that
 * an earlier test file already made a project of is refused, as it should
 * be, and the next one is chosen. Returns the new project's id.
 */
export async function addProject(name: string): Promise<string> {
  const before = await sidebarReady();
  const known = new Set(before.projects.map((project) => project.id));

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const folderBefore = (await readSidebar()).chosenFolder;
    expect(await click('[data-action="choose-folder"]')).toBe(true);
    await browser.waitUntil(
      async () => {
        const now = (await readSidebar()).chosenFolder;
        return now !== folderBefore && !now.includes("No folder chosen");
      },
      { timeout: 10_000, timeoutMsg: "no folder was chosen" },
    );

    await $('[data-part="project-name"]').setValue(name);
    expect(await click('[data-action="add-project"]')).toBe(true);

    let added: string | undefined;
    let refused = false;
    await browser.waitUntil(
      async () => {
        const now = await readSidebar();
        added = now.projects.find((project) => !known.has(project.id))?.id;
        refused = now.alerts.some((alert) => alert.includes("already belongs"));
        return added !== undefined || refused;
      },
      {
        timeout: 10_000,
        timeoutMsg: "the project was neither added nor refused",
      },
    );
    if (added !== undefined) {
      return added;
    }
  }
  throw new Error("every folder given to the UI tests was already a project");
}

/** Makes sure a project is open, adding the first one if there is none. */
export async function withAnOpenProject(): Promise<string> {
  const sidebar = await sidebarReady();
  const open = sidebar.projects.find((project) => project.open);
  if (open !== undefined) {
    return open.id;
  }
  const first = sidebar.projects[0];
  if (first !== undefined) {
    await openProject(first.id);
    return first.id;
  }
  return addProject("UI test project");
}

/** The questions of the conversation on the screen, oldest first. */
export function readQuestions(): Promise<string[]> {
  return browser.execute(() =>
    [
      ...document.querySelectorAll(
        'section[aria-label="Conversation"] ol > li > p:first-child',
      ),
    ].map((question) => question.textContent ?? ""),
  );
}

/**
 * Types a message in the open project's conversation, sends it, and waits
 * until its reply has ended.
 */
export async function sendMessage(text: string): Promise<void> {
  // The place to type appears once the engine runs and the project's
  // saved conversation has been read.
  const message = $('section[aria-label="Conversation"] textarea');
  await message.waitForExist({ timeout: 120_000 });
  const before = (await readQuestions()).length;

  await message.setValue(text);
  expect(
    await click('section[aria-label="Conversation"] section > button'),
  ).toBe(true);

  await browser.waitUntil(
    () =>
      browser.execute(
        (count) =>
          document.querySelectorAll(
            'section[aria-label="Conversation"] ol > li[data-done="true"]',
          ).length > count,
        before,
      ),
    { timeout: 90_000, timeoutMsg: "the reply never finished" },
  );
}

/**
 * The message the first of the two restart test files sends, and the
 * second looks for after the app was started again.
 */
export const ASKED_BEFORE_THE_RESTART = "Asked before the restart.";

/** The last turn of the conversation on the screen. */
export function readLastTurn(): Promise<{
  question: string;
  reply: string;
  done: boolean;
  notes: string[];
  alerts: string[];
} | null> {
  return browser.execute(() => {
    const last = [
      ...document.querySelectorAll(
        'section[aria-label="Conversation"] ol > li',
      ),
    ].at(-1);
    if (last === undefined) {
      return null;
    }
    const texts = (query: string) =>
      [...last.querySelectorAll(query)].map((part) => part.textContent ?? "");
    return {
      question: last.querySelector("p")?.textContent ?? "",
      reply: last.querySelector('[data-part="reply"]')?.textContent ?? "",
      done: last.getAttribute("data-done") === "true",
      notes: texts('[data-part="note"]'),
      alerts: texts('[role="alert"]'),
    };
  });
}

/** The agent that is chosen for the next message. */
export function readChosenAgent(): Promise<string | null> {
  return browser.execute(
    () =>
      document.querySelector<HTMLInputElement>(
        'section[aria-label="Conversation"] input[type="radio"]:checked',
      )?.value ?? null,
  );
}

/** The notes the notes test file writes, and the restart test looks for. */
export const NOTES_WRITTEN = "Goal: pass the UI tests. Stopped at: the notes.";

/** What the notes screen of the open project shows. */
export function readNotes(): Promise<{
  text: string;
  enabled: boolean;
  state: string;
  alerts: string[];
} | null> {
  return browser.execute(() => {
    const section = document.querySelector(
      'section[aria-label="Project notes"]',
    );
    const box = section?.querySelector<HTMLTextAreaElement>("textarea");
    if (!section || !box) {
      return null;
    }
    return {
      text: box.value,
      enabled: !box.disabled,
      state: section.getAttribute("data-state") ?? "",
      alerts: [...section.querySelectorAll('[role="alert"]')].map(
        (alert) => alert.textContent ?? "",
      ),
    };
  });
}

/** Waits until the open project's notes have been read and are saved. */
export async function notesSettled(): Promise<void> {
  await browser.waitUntil(
    async () => {
      const notes = await readNotes();
      return notes !== null && notes.enabled && notes.state === "saved";
    },
    { timeout: 30_000, timeoutMsg: "the notes were never read or saved" },
  );
}

/** What the stand-in for Ollama on this machine holds (see wdio.conf.ts). */
export const MODELS_ON_THIS_MACHINE = {
  "stand-in-llama:latest": "beta",
  // Answers as the stand-in's first model does. The app's second agent
  // normally gets the second model's reply, so a reply from this one
  // shows that the agent's model was changed.
  "stand-in-coder:7b": "alpha",
} as const;

/** The stand-in that plays a server on the user's network, and its models. */
export const SERVER_ON_THE_NETWORK_PORT = 47632;
export const MODELS_ON_THE_NETWORK = ["maker/stand-in-remote"];

/** A model server as the local models section shows it. */
export type ShownServer = {
  kind: string;
  address: string;
  running: boolean;
  removable: boolean;
  models: string[];
  state: string;
};

/** What the local models section shows now. */
export function readLocalModels(): Promise<{
  loaded: boolean;
  servers: ShownServer[];
  alerts: string[];
  typed: string;
  /** The sentences that say which agent uses which chosen model. */
  choices: string[];
  /** How many "use this model" buttons there are. */
  offers: number;
  choosing: boolean;
}> {
  return browser.execute(() => {
    const section = document.querySelector(
      'section[aria-label="Local models"]',
    );
    const list = section?.querySelector('ul[data-part="servers"]');
    return {
      loaded: list !== null && list !== undefined,
      servers: [...(list?.querySelectorAll(":scope > li") ?? [])].map(
        (item) => ({
          kind: item.getAttribute("data-kind") ?? "",
          address: item.getAttribute("data-address") ?? "",
          running: item.getAttribute("data-running") === "true",
          // The Remove button itself: a row also holds the buttons that
          // choose a model, which every server has.
          removable:
            item.querySelector('button[data-action="remove-server"]') !== null,
          // The name alone: beside it are the buttons that choose it.
          models: [
            ...item.querySelectorAll(
              'ul[data-part="models"] > li > [data-part="model-name"]',
            ),
          ].map((model) => model.textContent ?? ""),
          state:
            item.querySelector('[data-part="server-state"]')?.textContent ?? "",
        }),
      ),
      alerts: [...(section?.querySelectorAll('[role="alert"]') ?? [])].map(
        (alert) => alert.textContent ?? "",
      ),
      choices: [
        ...(section?.querySelectorAll('ul[data-part="choices"] > li') ?? []),
      ].map((choice) => choice.firstChild?.textContent?.trim() ?? ""),
      offers:
        section?.querySelectorAll('button[data-action="use-model"]').length ??
        0,
      choosing: section?.querySelector('[data-part="choosing"]') != null,
      typed:
        section?.querySelector<HTMLInputElement>('[data-part="server-address"]')
          ?.value ?? "",
    };
  });
}

/** Waits until the local models section has asked the servers. */
export async function localModelsReady() {
  await browser.waitUntil(async () => (await readLocalModels()).loaded, {
    timeout: 60_000,
    timeoutMsg: "the local models never appeared",
  });
  return readLocalModels();
}

/**
 * For the providers test: a stand-in that asks for a key, as a real
 * provider does, at a port of its own. The key stands for a user's key.
 * It is not a secret.
 */
export const KEYED_PROVIDER_PORT = 47633;
export const KEYED_PROVIDER_KEY = "sk-stand-in-0123456789-not-a-real-key";
export const KEYED_PROVIDER_MODELS = {
  "keyed-writer": "alpha",
  "maker/keyed-reader:free": "beta",
} as const;

/** A provider as the Providers section shows it. */
export type ShownProvider = {
  id: string;
  name: string;
  hasKey: boolean;
  own: boolean;
  notEncrypted: boolean;
  /** The models it lists on the page. Nothing until it was asked. */
  models: string[] | null;
  /** Why it could not list them, if the page says. */
  modelsProblem: string | null;
};

/** What the Providers section shows now. */
export function readProviders(): Promise<{
  loaded: boolean;
  providers: ShownProvider[];
  choices: string[];
  choosing: boolean;
  alerts: string[];
  /** Everything typed into the section's fields, to show a key is gone. */
  typed: string[];
}> {
  return browser.execute(() => {
    const section = document.querySelector('section[aria-label="Providers"]');
    const all = (root: Element | null, query: string) =>
      Array.from(root?.querySelectorAll(query) ?? []);
    return {
      loaded: section?.querySelector('ul[data-part="providers"]') != null,
      providers: all(section, 'ul[data-part="providers"] > li').map((item) => {
        const models = item.querySelector('ul[data-part="models"]');
        const none = item.querySelector('[data-part="models-state"]');
        return {
          id: item.getAttribute("data-provider") ?? "",
          name:
            item.querySelector('[data-part="provider-name"]')?.textContent ??
            "",
          hasKey: item.getAttribute("data-has-key") === "true",
          own: item.getAttribute("data-own") === "true",
          notEncrypted:
            item.querySelector('[data-part="not-encrypted"]') !== null,
          models:
            models !== null
              ? all(models, '[data-part="model-name"]').map(
                  (name) => name.textContent ?? "",
                )
              : none !== null
                ? []
                : null,
          modelsProblem:
            item.querySelector('[data-part="models-problem"]')?.textContent ??
            null,
        };
      }),
      choices: all(section, 'ul[data-part="choices"] > li').map((item) =>
        (item.firstChild?.textContent ?? "").trim(),
      ),
      choosing: section?.querySelector('[data-part="choosing"]') != null,
      alerts: all(section, '[role="alert"]').map(
        (alert) => alert.textContent ?? "",
      ),
      typed: all(section, "input").map(
        (field) => (field as HTMLInputElement).value,
      ),
    };
  });
}
