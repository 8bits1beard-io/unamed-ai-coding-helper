// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The project sidebar (feature F-PROJ-1): the list of projects, which one
// is open, and a way to add one. It is plain, like the chat screen, and a
// later stage builds the main window around it.
//
// The backend keeps the projects. A project's folder is chosen in the
// system's own folder window, which the backend opens; the interface is
// told the folder so that it can show it, and sends only the project's
// name (decision D53).

import { useState } from "react";
import type { BackendCall } from "./engine-fetch";

/** A project, as the backend names it. */
export type Project = {
  id: number;
  name: string;
  /** The folder, in full. */
  folder: string;
};

/** Everything the sidebar shows. */
export type ProjectsView = {
  projects: Project[];
  /** The open project's id, if one is open. */
  open: number | null;
  /** The folder chosen for the next project, until it is added. */
  chosenFolder: string | null;
  /** Why the last thing asked for did not happen, in plain words. */
  problem: string | null;
  /** Whether the list has been read from the backend. */
  loaded: boolean;
};

/** The backend refuses in plain text. Anything else is put into words. */
function inWords(reason: unknown): string {
  if (typeof reason === "string") {
    return reason;
  }
  return reason instanceof Error ? reason.message : String(reason);
}

/**
 * The sidebar's logic. `show` is called with the whole view each time
 * something changes.
 */
export function createProjects(
  call: BackendCall,
  show: (view: ProjectsView) => void,
): {
  /** Reads the list from the backend. */
  load(): Promise<void>;
  /** Opens the system's folder window for the next project's folder. */
  chooseFolder(): Promise<void>;
  /** Makes a project of the chosen folder. Resolves true if it was made. */
  add(name: string): Promise<boolean>;
  /** Makes another project the open one. */
  open(id: number): Promise<void>;
} {
  let view: ProjectsView = {
    projects: [],
    open: null,
    chosenFolder: null,
    problem: null,
    loaded: false,
  };
  const change = (changes: Partial<ProjectsView>) => {
    view = { ...view, ...changes };
    show(view);
  };

  async function read(): Promise<Partial<ProjectsView>> {
    const list = (await call("projects_list")) as {
      projects: Project[];
      open: number | null;
    };
    return { projects: list.projects, open: list.open, loaded: true };
  }

  async function load(): Promise<void> {
    try {
      change({ ...(await read()), problem: null });
    } catch (reason) {
      change({ problem: inWords(reason) });
    }
  }

  async function chooseFolder(): Promise<void> {
    try {
      const folder = (await call("project_choose_folder")) as string | null;
      // A window closed without a choice leaves the last choice in place,
      // as the backend does.
      change(
        folder === null
          ? { problem: null }
          : { chosenFolder: folder, problem: null },
      );
    } catch (reason) {
      change({ problem: inWords(reason) });
    }
  }

  async function add(name: string): Promise<boolean> {
    try {
      await call("project_add", { name });
      change({ ...(await read()), chosenFolder: null, problem: null });
      return true;
    } catch (reason) {
      change({ problem: inWords(reason) });
      return false;
    }
  }

  async function open(id: number): Promise<void> {
    try {
      await call("project_open", { id });
      change({ open: id, problem: null });
    } catch (reason) {
      change({ problem: inWords(reason) });
    }
  }

  return { load, chooseFolder, add, open };
}

/** The sidebar. */
export function Sidebar({
  view,
  onChoose,
  onAdd,
  onOpen,
}: {
  view: ProjectsView;
  onChoose: () => void;
  /** Called with the name typed. Resolves true if the project was made. */
  onAdd: (name: string) => Promise<boolean>;
  onOpen: (id: number) => void;
}) {
  const [name, setName] = useState("");

  const add = () => {
    void onAdd(name).then((added) => {
      if (added) {
        setName("");
      }
    });
  };

  return (
    <nav aria-label="Projects">
      <h2>Projects</h2>
      <p>
        A project is a folder on your computer and the conversations you have
        about it. Nothing in the folder is read or changed without your
        permission.
      </p>
      {!view.loaded ? null : view.projects.length === 0 ? (
        <p>No projects yet. Add your first one below.</p>
      ) : (
        <ul>
          {view.projects.map((project) => (
            <li key={project.id}>
              <button
                type="button"
                data-project={project.id}
                aria-current={project.id === view.open ? "true" : undefined}
                onClick={() => onOpen(project.id)}
              >
                {project.name}
              </button>{" "}
              <span>{project.folder}</span>
            </li>
          ))}
        </ul>
      )}
      <fieldset>
        <legend>New project</legend>
        <button type="button" data-action="choose-folder" onClick={onChoose}>
          Choose folder…
        </button>
        <p data-part="chosen-folder">
          {view.chosenFolder ?? "No folder chosen yet."}
        </p>
        <label>
          Name
          <input
            type="text"
            data-part="project-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <button
          type="button"
          data-action="add-project"
          disabled={view.chosenFolder === null || name.trim() === ""}
          onClick={add}
        >
          Add project
        </button>
      </fieldset>
      {view.problem === null ? null : <p role="alert">{view.problem}</p>}
    </nav>
  );
}
