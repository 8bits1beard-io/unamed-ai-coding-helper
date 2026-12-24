// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

import { useEffect, useMemo, useState } from "react";
import { type ChatAgent, ChatScreen } from "./chat";
import { connectToEngine } from "./conversation";
import { EngineNotice, type EngineStatus, watchEngine } from "./engine";
import {
  backendCall,
  ENGINE_THROUGH_BACKEND,
  fetchThroughBackend,
} from "./engine-fetch";
import { readStorage, type Storage, StorageNotice } from "./storage";

/** The chat screen, once the engine runs and its agents are known. */
function Chat() {
  const call = useMemo(() => backendCall(), []);
  const [agents, setAgents] = useState<ChatAgent[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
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
    return () => {
      gone = true;
    };
  }, [call]);

  if (problem !== null) {
    return <p role="alert">The app could not list its agents: {problem}</p>;
  }
  if (conversations === null || agents === null) {
    return null;
  }
  if (agents.length === 0) {
    return <p role="alert">The app has no agents to talk to.</p>;
  }
  return <ChatScreen conversations={conversations} agents={agents} />;
}

export function App() {
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [storage, setStorage] = useState<Storage | null>(null);

  useEffect(() => {
    let gone = false;
    void watchEngine({ show: setEngine, stopped: () => gone });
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
      {engine?.state === "running" ? <Chat /> : null}
    </main>
  );
}
