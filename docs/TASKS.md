# Tasks

Author: Joshua Walderbach

The ordered task list for the current stage. Each task follows the cycle in section 4 of `docs/BUILD_PLAN.md`. A task is done only when every check listed under it passes.

Status: approved by Joshua on 2026-12-20, with the GitHub test runs moved up to T0.1-05.

## Stage 0.1 Foundation (supervised, one task at a time)

Stage 0.1 builds the ground the features stand on, so most tasks serve spec principles and F-PLAT-1 rather than a single feature. Working choices for this stage: npm as the package manager, and exact version pins for every dependency.

Until T0.1-05 merges there are no GitHub test runs, so tasks 01 to 04 are proved by the local checks and by Joshua watching. From T0.1-05 on, both test runs must pass before a merge.

### T0.1-01 Tracking files

- Serves: build plan section 3.
- Work: commit `docs/TASKS.md`, `docs/PROGRESS.md`, `docs/IDEAS.md` and `CHANGELOG.md` through a pull request. This is also the first trip through the cycle.
- Checks:
  - All eight files in build plan section 3 exist on `main` after the merge.
  - `git status` is run first. If `AGENTS.md`, `CLAUDE.md`, `NOTICE` or anything under `docs/` is untracked, it goes in this pull request.
  - The pull request receives a Codex review. A Codex response with no findings counts as a review arriving. If none arrives in 20 minutes, stop and tell Joshua, because the stage cannot finish without it.
- Status: done, pull request 1. Codex reviewed with no findings.

### T0.1-02 Record the technology checks

- Serves: build plan section 2.
- Work: check every row of the section 2 table against its current documentation and add new entries to `docs/DECISIONS.md`. Two are already checked (see `docs/PROGRESS.md`): UI testing on macOS, and the OpenCode client library. Still to check: the current Tauri 2 release, the sidecar mechanism, the SQLite and keychain libraries and their licenses, Vitest, and the GitHub Actions macOS and Windows runners.
- Checks:
  - Every row of the section 2 table has a dated entry in `docs/DECISIONS.md` naming the library, its exact version and its license.
  - `git diff main -- docs/DECISIONS.md` shows added lines only. No existing entry is changed.
  - Any choice that differs from the build plan is listed in `docs/PROGRESS.md` for Joshua.
- Status: done. Entries D13 to D21 in `docs/DECISIONS.md`.

### T0.1-03 Empty Tauri app

- Serves: F-PLAT-1.
- Work: scaffold a Tauri 2 app with TypeScript, React and Vite. One empty window. Every source file gets the D5 header. Lockfiles are committed.
- Checks:
  - `npm run build:app` finishes with exit code 0 on the Mac. It builds the app without an installer (decision D23).
  - Joshua starts the app with `npm run tauri dev` and sees one window open, showing the product name and version as text. A blank window cannot be told apart from a failed load.
  - `git status` is clean after a build, which proves build output is ignored.
  - Windows is proved in T0.1-05.
- Status: done, pull request 3. Joshua saw the window showing "AI Coding Helper 0.1.0".

### T0.1-04 One command for each check

- Serves: build plan section 4, step 5.
- Work: add `npm run format`, `npm run lint`, `npm run typecheck`, `npm run test`, and `npm run check`, which runs all of them. Each covers both halves of the app: Prettier and `cargo fmt`, ESLint and `cargo clippy` with warnings as errors, `tsc`, Vitest and `cargo test`. Add one smoke test on each side.
- Tests written first: a Vitest test that the app's root component renders, and a Rust test for one trivial function.
- Checks:
  - Each of the five commands exits 0 on a clean tree.
  - Shown once and then undone, not committed: a badly formatted file makes `format` fail, an unused variable makes `lint` fail, a type error makes `typecheck` fail, and a false assertion makes `test` fail.
  - `npm run check` exits with a failure if any one part fails.
- Status: done. TypeScript is 6.0.3, not 7.1.2 (decision D25).

### T0.1-05 GitHub test runs on macOS and Windows

- Serves: F-PLAT-1.
- Work: a workflow that runs on every pull request, on macOS and on Windows, placed directly after T0.1-04 so every later task is covered by it. It runs `npm run check` and builds the app. The two job names are fixed so branch protection can require them.
- Checks:
  - Both jobs pass on this task's own pull request.
  - The Windows job builds the app, which is the first proof the app builds on Windows.
  - A draft pull request with a deliberately failing test shows both jobs failing. It is closed without merging.
  - Actions used in the workflow are pinned to a commit, not a moving tag.
- Status: done. The draft pull request with the failing test was number 5, closed without merging.

### T0.1-06 Product name and version in one place

- Serves: spec question Q1, F-PLAT-2, build plan section 6.
- Work: define the name and the version once. Every other place that needs them (window title, `package.json`, `Cargo.toml`, the Tauri config) reads from that one place or is checked against it.
- Tests written first: a test that fails if any copy of the name or version differs from the single source, and a test that the window title equals the product name.
- Checks:
  - Both tests fail before the code is written and pass after.
  - Shown once and then undone: changing the name in the single source and nowhere else leaves `npm run check` passing and changes the window title.
  - The version is `0.1.0`.
- Status: done. The definition is `src-tauri/tauri.conf.json` (decision D27).

### T0.1-07 Header check

- Serves: spec principle 6, decision D5, build plan section 6.
- Work: a script that fails if any source file lacks the three D5 header lines. It runs as part of `npm run check`.
- Tests written first: the checker accepts a file with the header in each comment style in use, and rejects a file with no header, a file with a changed author name, and a file where the header is not at the top.
- Checks:
  - The checker's own tests pass.
  - The checker passes on the whole repository.
  - Shown once and then undone: removing the header from one real source file makes `npm run check` fail and names the file.
  - The list of what counts as a source file is written in the script and recorded in `docs/DECISIONS.md`.
  - Added by Joshua on 2026-12-21: `package.json` and `Cargo.toml` name Joshua Walderbach as author and `GPL-3.0-or-later` as license in their own fields, and a test fails if either is missing or different.
- Status: done. The rules are in `scripts/headers.ts` (decision D28).

### T0.1-08 Dependency license check

- Serves: AGENTS.md rule on GPL-compatible dependencies.
- Work: check the licenses of every npm and Rust dependency against a list of licenses compatible with GPL version 3 or later. It runs as part of `npm run check`.
- Tests written first: the check fails on a sample dependency list that contains an incompatible license, and passes on one that contains only compatible licenses.
- Checks:
  - Those tests pass.
  - The check passes on the real dependency tree.
  - The allowed list is recorded in `docs/DECISIONS.md`. The tools used for the check are themselves on it.
- Status: done. The check is a script that uses only Node and Cargo, so it adds no tool (decision D29).

### T0.1-08a Two tiers of allowed licenses

- Serves: AGENTS.md rule on GPL-compatible dependencies. Added by Joshua on 2026-12-21 as a follow-up to T0.1-08.
- Work: split the allowed list into licenses allowed in the shipped app and licenses allowed for build-time tools only. `Apache-2.0 WITH LLVM-exception` goes in the first. `BlueOak-1.0.0` and `CC-BY-4.0` go in the second.
- Tests written first: the check fails if a package under either tools-only license would be bundled into the app, and passes when the same package is a build tool.
- Checks:
  - Those tests fail before the code is written and pass after.
  - The check passes on the real dependency tree.
  - Shown once and then undone: marking a real tools-only package as part of the app makes `npm run check` fail and name it.
- Status: done (decision D30).

### T0.1-09 Secret scanning on push

- Serves: AGENTS.md rule on secrets.
- Work: add a secret scanner to the workflow so it runs on every push and every pull request, over the full history.
- Checks:
  - The scan passes on the repository's full history.
  - Shown locally only: the scanner fails on a temporary file outside the repository that contains a made-up key in a known format. The file is never committed.
  - The scan appears as a run on a pushed branch.
- For Joshua: also turn on GitHub's own secret scanning and push protection in the repository settings. Agents may not change repository settings.
- Status: done. gitleaks 8.30.1 in a job named "Secret scan" (decision D31). Joshua turned on GitHub's secret scanning and push protection on 2026-12-21.

### T0.1-10 UI test that drives the real app

- Serves: F-PLAT-1, build plan section 2 (UI tests).
- Work: add WebdriverIO with `@wdio/tauri-service`, using its embedded driver, which is the documented route for macOS. The driver plugin is included in debug builds only and never in a release build. Add `npm run test:ui` and run it in both GitHub jobs.
- Tests written first: one UI test that starts the built app, confirms the window title equals the product name, and saves a screenshot.
- Checks:
  - `npm run test:ui` passes on the Mac and leaves a screenshot.
  - It passes in both the macOS and the Windows GitHub jobs, and each job uploads its screenshot.
  - A test or build check confirms the driver plugin is absent from a release build.
- Fallback: if the macOS run cannot be made to work in three attempts, use the build plan's fallback (browser against a simulated backend on the Mac, the real app on Windows), record it in `docs/DECISIONS.md` and mark it for Joshua.
- Status: done. The embedded driver worked on macOS and Windows, so the fallback was not needed (decisions D32 and D33).

### T0.1-11 Installers from the test runs

- Serves: build plan section 7 (each stage ends with installers built by the test runs).
- Work: the workflow builds an unsigned release installer on each platform and uploads it: Apple Silicon on macOS and x64 on Windows (decision D22). Installers are built in the GitHub runs only, never locally (decision D23). Signing waits for stage 0.11.
- Checks:
  - A macOS installer and a Windows installer are attached to the run and can be downloaded.
  - Joshua installs the macOS one and sees the window open.
  - The installer's version matches the single source from T0.1-06.
- Status: built and checked (decision D34). One check is still open: Joshua installs the macOS installer and sees the window open.

### T0.1-12 Claude Code permission settings

- Serves: build plan section 7 (settings for unattended work), section 5 (stop list).
- Work: a project settings file that allows the build, test, git and GitHub commands the cycle uses, and blocks direct pushes to `main`, force pushes, edits to `docs/SPEC.md`, `docs/BUILD_PLAN.md`, `LICENSE` and `NOTICE`, changes to repository settings, and commands outside the repository folder.
- Tests written first: a test that reads the settings file and fails if any required block rule is missing, or if any allow rule matches a stop list action.
- Checks:
  - That test passes.
  - Joshua reads the settings and approves them on the pull request before the merge. This task does not merge without his approval.
  - Shown once: with the settings active, an attempt to push to `main` is refused.
- Status: written and tested (decision D35). Joshua approved the settings on 2026-12-22, with T0.1-12a to follow before T0.1-13.

### T0.1-12a Hardening of the guard and the settings

- Serves: build plan section 7 and section 5, as T0.1-12. Asked for by Joshua on 2026-12-22. Done inside pull request 14, because its fix for a Codex finding was needed before that pull request could merge.
- Work: the guard fails closed; protected files are refused when named without their folder; the sandbox denies writes to the nine protected files; a push with a wildcard, of all matching branches, or with a git option before `push` is refused; the word "patch" in a message is no longer taken for the patch program; the UI test and the Tauri build are for the GitHub runs only, and `npm run build:local` is the local build check; the network list moves to Joshua's own settings. Joshua applied the changes to the guard and the settings himself.
- Tests written first: tests for each point above, which failed until the patch was applied.
- Checks:
  - Those tests pass.
  - Shown once: inside the sandbox, a script that tries to write to `AGENTS.md` is refused.
  - Shown once: the hook command ends with exit code 2 when the guard file does not exist.
- Status: done (decision D36).

### T0.1-13 Trivial pull request through the whole cycle, then tag

- Serves: build plan section 7, "Done when" for stage 0.1.
- Work: one small real change (a short `README.md` saying what the project is and how to run the checks) taken through all twelve steps of the cycle with nothing skipped. Then write the stage summary in `docs/PROGRESS.md` and tag `v0.1.0`.
- Checks:
  - Both GitHub jobs, the secret scan and the UI test pass on the pull request.
  - A Codex review arrives and every finding is fixed or answered.
  - The merge happens only after both.
  - `docs/TASKS.md`, `docs/PROGRESS.md` and `CHANGELOG.md` are updated.
  - The tag `v0.1.0` exists and its run produced both installers.
- Then, for Joshua: turn on branch protection for `main` as described in build plan section 9. Done early, on 2026-12-21.
- Added by Joshua on 2026-12-22: the same pull request carries his corrected `docs/SPEC.md` and `docs/BUILD_PLAN.md`, which he placed himself (decision D37).
- Status: done, except the tag, which is made after the merge.
