// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type ChatAgent,
  ChatScreen,
  type Earlier,
  type Turn,
  Turns,
} from "./chat";
import { connectToEngine } from "./conversation";
import { EngineNotice, type EngineStatus, watchEngine } from "./engine";
import {
  backendCall,
  ENGINE_THROUGH_BACKEND,
  fetchThroughBackend,
} from "./engine-fetch";
import {
  createProjects,
  type Project,
  type ProjectsView,
  Sidebar,
} from "./projects";
import { inFlight, loadWhenSettled, saverFor } from "./saving";

/** The replies this window is working on, by project. */
const FLIGHTS = inFlight();
import {
  ChatGptPlan,
  type ChatGptView,
  createChatGpt,
  NO_CHATGPT,
} from "./chatgpt";
import { type ClaudeCode, ClaudePlan, readClaudeCode } from "./claude-plan";
import { createServers, LocalModels, type ServersView } from "./local-models";
import {
  createProviders,
  NO_PROVIDERS,
  Providers,
  type ProvidersView,
} from "./providers";
import { Notes, notesByProject, type NotesView } from "./notes";
import { readStorage, type Storage, StorageNotice } from "./storage";

/**
 * The chat screen of one project, once the engine runs and its agents are
 * known. Its session runs in the project's folder.
 */
function Chat({
  project,
  notes,
  paused,
}: {
  project: Project;
  /** Reads the project's notes as they are now, for a new session. */
  notes: () => Promise<string>;
  /** Whether sending waits while a model is being changed. */
  paused: boolean;
}) {
  const call = useMemo(() => backendCall(), []);
  const [agents, setAgents] = useState<ChatAgent[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The project's conversation as it was saved. Nothing can be typed
  // until it has been read, so that nothing is added to a part of it.
  const [earlier, setEarlier] = useState<Earlier | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  // A reply that was still arriving when the project was opened again.
  const [arriving, setArriving] = useState<Turn[] | null>(null);
  const saver = useMemo(
    () => (call === null ? undefined : saverFor(call, project.id)),
    [call, project.id],
  );
  const underWay = useMemo(() => FLIGHTS.mark(project.id), [project.id]);
  const conversations = useMemo(
    () =>
      call === null
        ? null
        : connectToEngine({
            baseUrl: ENGINE_THROUGH_BACKEND,
            fetch: fetchThroughBackend(call),
          }),
    [call],
  );

  useEffect(() => {
    if (call === null) {
      return;
    }
    let gone = false;
    call("engine_agents").then(
      (found) => {
        if (!gone) {
          setAgents(found as ChatAgent[]);
        }
      },
      (reason: unknown) => {
        if (!gone) {
          setProblem(reason instanceof Error ? reason.message : String(reason));
        }
      },
    );
    loadWhenSettled(call, project.id, {
      show: setArriving,
      wait: () => new Promise((resolve) => setTimeout(resolve, 500)),
      gone: () => gone,
      live: () => FLIGHTS.has(project.id),
    }).then(
      (saved) => {
        if (saved !== null) {
          setEarlier(saved);
        }
      },
      (reason: unknown) => {
        if (!gone) {
          setUnread(typeof reason === "string" ? reason : String(reason));
        }
      },
    );
    return () => {
      gone = true;
    };
  }, [call, project.id]);

  if (unread !== null) {
    return (
      <p role="alert">
        The app could not read this project&apos;s conversation: {unread}
      </p>
    );
  }
  if (problem !== null) {
    return <p role="alert">The app could not list its agents: {problem}</p>;
  }
  if (earlier === null && arriving !== null) {
    return (
      <section>
        <Turns turns={arriving} />
        <p data-part="still-arriving">
          This reply is still arriving. You can write again when it has ended.
        </p>
      </section>
    );
  }
  if (conversations === null || agents === null || earlier === null) {
    return null;
  }
  if (agents.length === 0) {
    return <p role="alert">The app has no agents to talk to.</p>;
  }
  return (
    <ChatScreen
      conversations={conversations}
      agents={agents}
      folder={project.folder}
      saver={saver}
      earlier={earlier}
      underWay={underWay}
      notes={notes}
      paused={paused}
    />
  );
}

const NOTES_UNREAD: NotesView = {
  text: "",
  loaded: false,
  state: "saved",
  problem: null,
};

/** The notes of the projects opened in this window (see notes.tsx). */
let NOTES: ReturnType<typeof notesByProject> | null = null;

/** The open project: its name, its notes and its conversation. */
function OpenProject({
  project,
  engineRuns,
  paused,
}: {
  project: Project;
  engineRuns: boolean;
  /** Whether sending waits while a model is being changed. */
  paused: boolean;
}) {
  const call = useMemo(() => backendCall(), []);
  const [view, setView] = useState<NotesView>(NOTES_UNREAD);
  const notes = useMemo(
    () =>
      call === null
        ? null
        : (NOTES ??= notesByProject(call)).open(project.id, setView),
    [call, project.id],
  );
  const current = useMemo(
    () => () => notes?.current() ?? Promise.resolve(""),
    [notes],
  );

  useEffect(() => {
    void notes?.load();
  }, [notes]);

  return (
    <>
      <section aria-label="Conversation" data-project={project.id}>
        <h2>{project.name}</h2>
        {/* A conversation belongs to its project and is not carried over. */}
        {engineRuns ? (
          <Chat project={project} notes={current} paused={paused} />
        ) : null}
      </section>
      {/* The notes need the database only, so they do not wait for the engine. */}
      {notes === null ? null : (
        <Notes view={view} onChange={(text) => notes.change(text)} />
      )}
    </>
  );
}

const NO_PROJECTS: ProjectsView = {
  projects: [],
  open: null,
  chosenFolder: null,
  problem: null,
  loaded: false,
};

/**
 * The projects beside the open project's chat. The projects need the
 * database and the chat needs the engine, so each appears when its own
 * part of the app is ready.
 */
function Workspace({
  engineRuns,
  paused,
}: {
  engineRuns: boolean;
  /** Whether sending waits while a model is being changed. */
  paused: boolean;
}) {
  const call = useMemo(() => backendCall(), []);
  const [view, setView] = useState<ProjectsView>(NO_PROJECTS);
  const projects = useMemo(
    () => (call === null ? null : createProjects(call, setView)),
    [call],
  );

  useEffect(() => {
    void projects?.load();
  }, [projects]);

  if (projects === null) {
    return null;
  }
  const open = view.projects.find((project) => project.id === view.open);
  return (
    <>
      <Sidebar
        view={view}
        onChoose={() => void projects.chooseFolder()}
        onAdd={(name) => projects.add(name)}
        onOpen={(id) => void projects.open(id)}
      />
      {!view.loaded ? null : open === undefined ? (
        <p data-part="no-project">
          Add a project, or open one, to start a conversation.
        </p>
      ) : (
        <OpenProject
          key={open.id}
          project={open}
          engineRuns={engineRuns}
          paused={paused}
        />
      )}
    </>
  );
}

const NO_SERVERS: ServersView = {
  servers: [],
  agents: [],
  choices: [],
  choosing: false,
  loaded: false,
  looking: false,
  adding: false,
  problem: null,
};

/**
 * The models on the user's own machines. They need neither the engine
 * nor the database to be looked for, so they appear by themselves.
 */
function Local({
  storageReady,
  starts,
  onEngineRestart,
  onChanging,
}: {
  storageReady: boolean;
  /** How often the engine was started again, here or elsewhere. */
  starts: number;
  onEngineRestart: () => void;
  /** Told while a change that starts the engine again is being made. */
  onChanging: (yes: boolean) => void;
}) {
  const call = useMemo(() => backendCall(), []);
  const [view, setView] = useState<ServersView>(NO_SERVERS);
  const servers = useMemo(
    () =>
      call === null
        ? null
        : createServers(call, setView, {
            restarted: onEngineRestart,
            // Starting the engine again would cut a reply short.
            busy: () => FLIGHTS.any(),
            changing: onChanging,
          }),
    [call, onEngineRestart, onChanging],
  );

  useEffect(() => {
    void servers?.load();
  }, [servers]);
  // The choices are kept in the database. Another part of the page can
  // change them, and the engine starts again when one does.
  useEffect(() => {
    if (storageReady) {
      void servers?.readChoices();
    }
  }, [servers, storageReady, starts]);

  if (servers === null) {
    return null;
  }
  return (
    <LocalModels
      view={view}
      onAdd={(address) => servers.add(address)}
      onRemove={(id) => void servers.remove(id)}
      onLook={() => void servers.load()}
      onChoose={(agent, server, model) =>
        void servers.choose(agent, server, model)
      }
    />
  );
}

/**
 * The providers that take a key. They are kept in the database, and
 * their keys in the keychain.
 */
function Keyed({
  storageReady,
  starts,
  onEngineRestart,
  onChanging,
}: {
  storageReady: boolean;
  starts: number;
  onEngineRestart: () => void;
  /** Told while a change that starts the engine again is being made. */
  onChanging: (yes: boolean) => void;
}) {
  const call = useMemo(() => backendCall(), []);
  const [view, setView] = useState<ProvidersView>(NO_PROVIDERS);
  const providers = useMemo(
    () =>
      call === null
        ? null
        : createProviders(call, setView, {
            restarted: onEngineRestart,
            // Starting the engine again would cut a reply short.
            busy: () => FLIGHTS.any(),
            changing: onChanging,
          }),
    [call, onEngineRestart, onChanging],
  );

  useEffect(() => {
    if (storageReady) {
      void providers?.load();
    }
  }, [providers, storageReady, starts]);

  if (providers === null || !storageReady) {
    return null;
  }
  return (
    <Providers
      view={view}
      onSaveKey={(provider, key) => providers.saveKey(provider, key)}
      onRemoveKey={(provider) => void providers.removeKey(provider)}
      onAdd={(name, address, key) => providers.add(name, address, key)}
      onRemove={(endpoint) => void providers.remove(endpoint)}
      onListModels={(provider) => void providers.listModels(provider)}
      onChoose={(agent, provider, model) =>
        void providers.choose(agent, provider, model)
      }
      onGiveBack={(agent) => void providers.giveBack(agent)}
    />
  );
}

/** How often an open sign-in is asked about, in milliseconds. */
const SIGN_IN_CHECK = 2000;

/** Signing in with a ChatGPT plan, and OpenAI's models after that. */
function ChatGpt({
  storageReady,
  engineRuns,
  starts,
  onEngineRestart,
  onChanging,
}: {
  storageReady: boolean;
  engineRuns: boolean;
  starts: number;
  onEngineRestart: () => void;
  /** Told while a change that starts the engine again is being made. */
  onChanging: (yes: boolean) => void;
}) {
  const call = useMemo(() => backendCall(), []);
  const [view, setView] = useState<ChatGptView>(NO_CHATGPT);
  const chatgpt = useMemo(
    () =>
      call === null
        ? null
        : createChatGpt(call, setView, {
            restarted: onEngineRestart,
            // Starting the engine again would cut a reply short.
            busy: () => FLIGHTS.any(),
            changing: onChanging,
          }),
    [call, onEngineRestart, onChanging],
  );

  useEffect(() => {
    if (storageReady && engineRuns) {
      void chatgpt?.load();
    }
  }, [chatgpt, storageReady, engineRuns, starts]);

  // While a sign-in is open, the engine is asked how it stands.
  const signingIn = view.attempt !== null;
  useEffect(() => {
    if (!signingIn || chatgpt === null) {
      return;
    }
    const timer = setInterval(() => void chatgpt.check(), SIGN_IN_CHECK);
    return () => clearInterval(timer);
  }, [chatgpt, signingIn]);

  if (chatgpt === null || !storageReady) {
    return null;
  }
  return (
    <ChatGptPlan
      view={view}
      engineRuns={engineRuns}
      onSignIn={() => void chatgpt.signIn()}
      onCancel={() => void chatgpt.cancel()}
      onOpen={() => void chatgpt.open()}
      onSignOut={() => void chatgpt.signOut()}
      onListModels={() => void chatgpt.listModels()}
      onChoose={(agent, model) => void chatgpt.choose(agent, model)}
      onGiveBack={(agent) => void chatgpt.giveBack(agent)}
    />
  );
}

/** Whether Claude Code is on this computer, and how to get it if not. */
function Claude() {
  const call = useMemo(() => backendCall(), []);
  const [found, setFound] = useState<ClaudeCode | null>(null);

  useEffect(() => {
    let gone = false;
    if (call !== null) {
      void readClaudeCode(call).then((answer) => {
        if (!gone) {
          setFound(answer);
        }
      });
    }
    return () => {
      gone = true;
    };
  }, [call]);

  return call === null ? null : <ClaudePlan found={found} />;
}

export function App() {
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [storage, setStorage] = useState<Storage | null>(null);
  // Counts the times the engine was started again, to watch each start.
  const [starts, setStarts] = useState(0);
  const engineRestarted = useCallback(
    () => setStarts((count) => count + 1),
    [],
  );
  // Counts the changes of a model that are being made now.
  const [changes, setChanges] = useState(0);
  const modelChanging = useCallback(
    (yes: boolean) =>
      setChanges((count) => Math.max(0, count + (yes ? 1 : -1))),
    [],
  );

  useEffect(() => {
    let gone = false;
    void watchEngine({ show: setEngine, stopped: () => gone });
    return () => {
      gone = true;
    };
  }, [starts]);

  useEffect(() => {
    let gone = false;
    void readStorage(backendCall()).then((found) => {
      if (!gone) {
        setStorage(found);
      }
    });
    return () => {
      gone = true;
    };
  }, []);

  return (
    // The states are carried on the screen so that the UI tests of the real
    // app can read them. They are not shown.
    <main
      data-engine={engine?.state ?? "unknown"}
      data-storage={storage?.state ?? "unknown"}
    >
      <p>
        {__PRODUCT_NAME__} {__PRODUCT_VERSION__}
      </p>
      <StorageNotice storage={storage} />
      <EngineNotice status={engine} />
      {engine?.state === "starting" ? <p>The engine is starting.</p> : null}
      {storage?.state === "ready" ? (
        // While a model is being changed no reply may begin: the engine
        // is about to be stopped. Sending waits; what is typed stays.
        <Workspace
          engineRuns={engine?.state === "running"}
          paused={changes > 0}
        />
      ) : null}
      {/* Last on the page, after everything the earlier stages put there. */}
      <Local
        storageReady={storage?.state === "ready"}
        starts={starts}
        onEngineRestart={engineRestarted}
        onChanging={modelChanging}
      />
      <Claude />
      <Keyed
        storageReady={storage?.state === "ready"}
        starts={starts}
        onEngineRestart={engineRestarted}
        onChanging={modelChanging}
      />
      <ChatGpt
        storageReady={storage?.state === "ready"}
        engineRuns={engine?.state === "running"}
        starts={starts}
        onEngineRestart={engineRestarted}
        onChanging={modelChanging}
      />
    </main>
  );
}
