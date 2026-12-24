// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// The project sidebar in the real app (feature F-PROJ-1): add projects,
// see them listed, open each. The folders come from wdio.conf.ts, because
// a test cannot work the system's folder window.

import { mkdirSync } from "node:fs";
import {
  addProject,
  openProject,
  readSidebar,
  sidebarReady,
} from "./support.ts";

const SCREENSHOTS = "ui-tests/screenshots";

/** The part of Tauri's own interface that this test uses. */
type TauriGlobal = {
  core: {
    invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
  };
};

describe("the project sidebar", () => {
  it("lists two projects that were added, and opens each", async function () {
    this.timeout(180_000);

    // An earlier test file may have added a project already.
    let sidebar = await sidebarReady();
    while (sidebar.projects.length < 2) {
      await addProject(`Project ${sidebar.projects.length + 1}`);
      sidebar = await readSidebar();
    }
    expect(sidebar.projects.length).toBeGreaterThanOrEqual(2);

    // A project that was just added is the open one, and only one is open.
    expect(sidebar.projects.filter((project) => project.open)).toHaveLength(1);

    for (const project of sidebar.projects.slice(0, 2)) {
      await openProject(project.id);

      // The conversation shown is that project's.
      const shown = await browser.execute(() => {
        const conversation = document.querySelector(
          'section[aria-label="Conversation"]',
        );
        return {
          project: conversation?.getAttribute("data-project"),
          heading: conversation?.querySelector("h2")?.textContent,
        };
      });
      expect(shown).toEqual({ project: project.id, heading: project.name });
    }

    mkdirSync(SCREENSHOTS, { recursive: true });
    const picture = await browser.saveScreenshot(`${SCREENSHOTS}/projects.png`);
    expect(picture.length).toBeGreaterThan(1000);
  });

  it("remembers the open project when the list is read again", async () => {
    const sidebar = await sidebarReady();
    const open = sidebar.projects.find((project) => project.open);
    expect(open).toBeDefined();

    const list = (await browser.execute(() =>
      (window as unknown as { __TAURI__: TauriGlobal }).__TAURI__.core.invoke(
        "projects_list",
        {},
      ),
    )) as { open: number | null };

    expect(String(list.open)).toBe(open?.id);
  });

  it("refuses a session in a folder that is not a project's", async () => {
    const outcome = await browser.execute(() =>
      (window as unknown as { __TAURI__: TauriGlobal }).__TAURI__.core
        .invoke("engine_open", {
          method: "POST",
          path: "/api/session",
          body: JSON.stringify({
            agent: "first",
            location: { directory: "/" },
          }),
        })
        .then(
          () => "opened",
          (reason: unknown) => String(reason),
        ),
    );

    expect(outcome).toContain("one of your projects");
  });
});
