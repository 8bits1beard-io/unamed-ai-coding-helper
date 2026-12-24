// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The agents of the open project (features F-AGT-2 and F-AGT-3): the four
// a project starts with, and the ones the user makes. Each has a name, a
// role and instructions, and all three can be changed.
//
// The engine is told of an agent and its instructions when it starts, so
// adding or removing an agent, or changing its instructions, starts the
// engine again. Changing a name or a role does not.

import { useState } from "react";

/** An agent as the backend shows it. */
export type Agent = {
  id: number;
  /** The name the engine knows it by. */
  engine: string;
  /** The name the user gave it. */
  name: string;
  role: string;
  instructions: string;
  /** The model it uses now, as "provider/model". Empty for none. */
  model: string;
};

export type AgentsView = {
  agents: Agent[];
  loaded: boolean;
  /** Whether a change is being made. */
  working: boolean;
  problem: string | null;
};

export const NO_AGENTS: AgentsView = {
  agents: [],
  loaded: false,
  working: false,
  problem: null,
};

type Call = (command: string, args?: Record<string, unknown>) => unknown;

function words(problem: unknown): string {
  return problem instanceof Error ? problem.message : String(problem);
}

export type AgentsOptions = {
  /** Told when the engine was started again. */
  restarted?: () => void;
  /** Whether a reply is arriving, which a restart would cut short. */
  busy?: () => boolean;
  /** Told while a change that starts the engine again is being made. */
  changing?: (yes: boolean) => void;
  /** Told after every change that was made. */
  changed?: () => void;
};

/** What a person fills in for an agent. */
export type AgentText = { name: string; role: string; instructions: string };

export function createAgents(
  call: Call,
  project: number,
  show: (view: AgentsView) => void,
  options: AgentsOptions = {},
): {
  load(): Promise<void>;
  /** Resolves true if the agent was added. */
  add(text: AgentText): Promise<boolean>;
  /** Resolves true if the agent was changed. */
  change(id: number, text: AgentText): Promise<boolean>;
  remove(id: number): Promise<void>;
} {
  let view = NO_AGENTS;
  const set = (changes: Partial<AgentsView>) => {
    view = { ...view, ...changes };
    show(view);
  };
  const read = async () => {
    const agents = (await call("agents_list", { project })) as Agent[];
    set({ agents, loaded: true });
  };

  /**
   * Makes one change. `restarts` says whether the engine is started
   * again by it; such a change waits for a reply that is arriving.
   */
  const make = async (
    restarts: boolean,
    work: () => Promise<unknown>,
  ): Promise<boolean> => {
    if (view.working) {
      return false;
    }
    if (restarts && options.busy?.() === true) {
      set({
        problem:
          "A reply is still arriving. Change the agents when it has ended.",
      });
      return false;
    }
    if (restarts) {
      options.changing?.(true);
    }
    set({ working: true });
    try {
      // The backend says whether it started the engine again.
      const restarted = (await work()) !== false && restarts;
      if (restarted) {
        options.restarted?.();
      }
      await read();
      set({ working: false, problem: null });
      options.changed?.();
      return true;
    } catch (problem) {
      set({ working: false, problem: words(problem) });
      return false;
    } finally {
      if (restarts) {
        options.changing?.(false);
      }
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
    add(text) {
      return make(true, async () => call("agent_add", { project, ...text }));
    },
    change(id, text) {
      const before = view.agents.find((agent) => agent.id === id);
      // Only new instructions start the engine again.
      const restarts = before?.instructions !== text.instructions;
      return make(restarts, async () => call("agent_change", { id, ...text }));
    },
    async remove(id) {
      await make(true, async () => call("agent_remove", { id }));
    },
  };
}

/** The fields of one agent, to be filled in or changed. */
function Fields({
  text,
  onChange,
  disabled,
}: {
  text: AgentText;
  onChange: (text: AgentText) => void;
  disabled: boolean;
}) {
  return (
    <>
      <label>
        Name
        <input
          data-part="agent-name"
          value={text.name}
          maxLength={40}
          onChange={(event) => onChange({ ...text, name: event.target.value })}
          disabled={disabled}
        />
      </label>
      <label>
        Role
        <input
          data-part="agent-role"
          value={text.role}
          maxLength={120}
          onChange={(event) => onChange({ ...text, role: event.target.value })}
          disabled={disabled}
        />
      </label>
      <label>
        Instructions
        <textarea
          data-part="agent-instructions"
          value={text.instructions}
          rows={4}
          onChange={(event) =>
            onChange({ ...text, instructions: event.target.value })
          }
          disabled={disabled}
        />
      </label>
    </>
  );
}

/** One agent: what it is, and the form that changes it. */
function One({
  agent,
  disabled,
  onChange,
  onRemove,
}: {
  agent: Agent;
  disabled: boolean;
  onChange: (id: number, text: AgentText) => Promise<boolean>;
  onRemove: (id: number) => void;
}) {
  const [text, setText] = useState<AgentText>({
    name: agent.name,
    role: agent.role,
    instructions: agent.instructions,
  });
  const same =
    text.name === agent.name &&
    text.role === agent.role &&
    text.instructions === agent.instructions;
  return (
    <li data-agent={agent.name} data-engine-name={agent.engine}>
      <p>
        <strong>{agent.name}</strong>
        {agent.role === "" ? "" : `: ${agent.role}`}
        {` (${agent.model === "" ? "no model yet" : agent.model})`}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void onChange(agent.id, text);
        }}
      >
        <Fields text={text} onChange={setText} disabled={disabled} />
        <button
          type="submit"
          data-action="save-agent"
          disabled={disabled || same || text.name.trim() === ""}
        >
          Save
        </button>
        <button
          type="button"
          data-action="remove-agent"
          disabled={disabled}
          onClick={() => onRemove(agent.id)}
        >
          Remove
        </button>
      </form>
    </li>
  );
}

const EMPTY: AgentText = { name: "", role: "", instructions: "" };

/** The agents of the open project and the form that adds one. */
export function Agents({
  view,
  onAdd,
  onChange,
  onRemove,
}: {
  view: AgentsView;
  onAdd: (text: AgentText) => Promise<boolean>;
  onChange: (id: number, text: AgentText) => Promise<boolean>;
  onRemove: (id: number) => void;
}) {
  const [fresh, setFresh] = useState<AgentText>(EMPTY);
  if (!view.loaded) {
    return null;
  }
  return (
    <section aria-label="Agents">
      <h2>Agents</h2>
      <p>
        Each agent has a name, a role and instructions. An agent asks before it
        does anything. Adding or removing an agent, or changing its
        instructions, starts the engine again.
      </p>
      {view.problem === null ? null : <p role="alert">{view.problem}</p>}
      {view.agents.length === 0 ? (
        <p data-part="no-agents">This project has no agents. Add one.</p>
      ) : (
        <ul>
          {view.agents.map((agent) => (
            // Shown anew when it was changed elsewhere, with what is saved.
            <One
              key={`${agent.id} ${agent.name} ${agent.role} ${agent.instructions}`}
              agent={agent}
              disabled={view.working}
              onChange={onChange}
              onRemove={onRemove}
            />
          ))}
        </ul>
      )}
      <form
        data-part="add-agent"
        onSubmit={(event) => {
          event.preventDefault();
          void onAdd(fresh).then((added) => {
            if (added) {
              setFresh(EMPTY);
            }
          });
        }}
      >
        <h3>Add an agent</h3>
        <Fields text={fresh} onChange={setFresh} disabled={view.working} />
        <button
          type="submit"
          data-action="add-agent"
          disabled={view.working || fresh.name.trim() === ""}
        >
          Add the agent
        </button>
      </form>
    </section>
  );
}
