// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The project sidebar (feature F-PROJ-1), with a pretend backend. The
// real backend is tested in src-tauri/src/projects.rs and the real app in
// the UI test.

import { renderToString } from "react-dom/server";
import { expect, test } from "vitest";
import {
  createProjects,
  type Project,
  type ProjectsView,
  Sidebar,
} from "./projects";

const one: Project = { id: 1, name: "Website", folder: "/home/me/website" };
const two: Project = { id: 2, name: "Notes app", folder: "/home/me/notes" };

/** A pretend backend that keeps projects the way the real one does. */
function pretend(start: { projects?: Project[]; open?: number | null } = {}) {
  const projects = [...(start.projects ?? [])];
  let open = start.open ?? null;
  let chosen: string | null = null;
  const calls: string[] = [];
  /** What the folder window gives next. Null is a window closed unused. */
  const folders: (string | null)[] = [];
  let refuse: string | null = null;

  const call = (command: string, args?: Record<string, unknown>) => {
    calls.push(
      args === undefined ? command : `${command} ${JSON.stringify(args)}`,
    );
    if (refuse !== null) {
      const reason = refuse;
      refuse = null;
      // The real backend refuses with plain text, not with an Error.
      return Promise.reject(reason);
    }
    switch (command) {
      case "projects_list":
        return Promise.resolve({ projects: [...projects], open });
      case "project_choose_folder":
        chosen = folders.shift() ?? null;
        return Promise.resolve(chosen);
      case "project_add": {
        const project = {
          id: projects.length + 1,
          name: String(args?.name).trim(),
          folder: chosen ?? "",
        };
        projects.push(project);
        open = project.id;
        chosen = null;
        return Promise.resolve(project);
      }
      case "project_open":
        open = Number(args?.id);
        return Promise.resolve(null);
      default:
        return Promise.reject(new Error(`unexpected command ${command}`));
    }
  };

  return {
    call,
    calls,
    folders,
    refuseNext: (reason: string) => {
      refuse = reason;
    },
  };
}

/** The sidebar's logic with every view it showed. */
function sidebar(backend: ReturnType<typeof pretend>) {
  const views: ProjectsView[] = [];
  const projects = createProjects(backend.call, (view) => views.push(view));
  return { projects, views, last: () => views.at(-1) };
}

const nothing = () => {};
const notAdded = () => Promise.resolve(false);
const render = (view: ProjectsView) =>
  renderToString(
    <Sidebar
      view={view}
      onChoose={nothing}
      onAdd={notAdded}
      onOpen={nothing}
    />,
  );

test("the sidebar lists the projects and marks the open one", async () => {
  const { projects, last } = sidebar(
    pretend({ projects: [one, two], open: 2 }),
  );
  await projects.load();

  expect(last()).toMatchObject({ projects: [one, two], open: 2, loaded: true });
  const html = render(last() as ProjectsView);
  expect(html).toContain("Website");
  expect(html).toContain("Notes app");
  expect(html).toContain("/home/me/notes");
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  expect(html).toMatch(/aria-current="true"[^>]*>Notes app</);
});

test("with no project yet, the sidebar says so and asks for the first one", async () => {
  const { projects, last } = sidebar(pretend());
  await projects.load();

  const html = render(last() as ProjectsView);
  expect(last()).toMatchObject({ projects: [], open: null, loaded: true });
  expect(html).toContain("No projects yet");
  expect(html).not.toContain("aria-current");
});

test("opening another project tells the backend and shows it as the open one", async () => {
  const backend = pretend({ projects: [one, two], open: 1 });
  const { projects, last } = sidebar(backend);
  await projects.load();

  await projects.open(2);

  expect(backend.calls).toContain('project_open {"id":2}');
  expect(last()?.open).toBe(2);
});

test("a new project is made of the folder the user chose, and becomes the open one", async () => {
  const backend = pretend({ projects: [one], open: 1 });
  backend.folders.push("/home/me/notes");
  const { projects, last } = sidebar(backend);
  await projects.load();

  await projects.chooseFolder();
  expect(last()?.chosenFolder).toBe("/home/me/notes");
  expect(render(last() as ProjectsView)).toContain("/home/me/notes");

  const added = await projects.add("Notes app");

  expect(added).toBe(true);
  // The interface sends the name only. The folder never leaves the backend.
  expect(backend.calls).toContain('project_add {"name":"Notes app"}');
  expect(last()).toMatchObject({
    projects: [one, two],
    open: 2,
    chosenFolder: null,
    problem: null,
  });
});

test("closing the folder window without choosing changes nothing", async () => {
  const backend = pretend();
  backend.folders.push("/home/me/website", null);
  const { projects, last } = sidebar(backend);
  await projects.load();
  await projects.chooseFolder();

  await projects.chooseFolder();

  expect(last()?.chosenFolder).toBe("/home/me/website");
  expect(last()?.problem).toBeNull();
});

test("a refusal from the backend is shown as an alert, in its own words", async () => {
  const backend = pretend();
  backend.folders.push("/home/me/website");
  const { projects, last } = sidebar(backend);
  await projects.load();
  await projects.chooseFolder();
  backend.refuseNext('That folder already belongs to the project "Website".');

  const added = await projects.add("Again");

  expect(added).toBe(false);
  expect(last()?.problem).toContain("already belongs");
  // The choice is kept, so the user can put things right.
  expect(last()?.chosenFolder).toBe("/home/me/website");
  const html = render(last() as ProjectsView);
  expect(html).toContain('role="alert"');
  expect(html).toContain("already belongs");
});

test("a problem goes away once something works again", async () => {
  const backend = pretend({ projects: [one, two], open: 1 });
  const { projects, last } = sidebar(backend);
  await projects.load();
  backend.refuseNext("There is no such project.");
  await projects.open(7);
  expect(last()?.problem).toContain("no such project");
  expect(last()?.open).toBe(1);

  await projects.open(2);

  expect(last()?.problem).toBeNull();
});

test("a list that cannot be read is a problem, not an empty list", async () => {
  const backend = pretend({ projects: [one] });
  backend.refuseNext("The app cannot use its database file.");
  const { projects, last } = sidebar(backend);

  await projects.load();

  expect(last()?.loaded).toBe(false);
  expect(last()?.problem).toContain("database");
  expect(render(last() as ProjectsView)).not.toContain("No projects yet");
});

test("a project cannot be added before a folder is chosen and a name is typed", () => {
  const waiting: ProjectsView = {
    projects: [],
    open: null,
    chosenFolder: null,
    problem: null,
    loaded: true,
  };

  const html = render(waiting);

  expect(html).toContain("No folder chosen yet");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Add project</);
});

test("the sidebar says what a project is, in plain words", () => {
  const html = render({
    projects: [],
    open: null,
    chosenFolder: null,
    problem: null,
    loaded: true,
  });

  expect(html).toContain("A project is a folder on your computer");
});
