# Build plan

Author: Joshua Walderbach
Status: approved 2026-12-20. Revised 2026-12-22 with what stage 0.1 taught; the reasons are in `docs/DECISIONS.md`.

This plan takes the repository from empty to version 1.0 of the app described in `docs/SPEC.md`. It is written so that Claude Code can work through it unattended, with Codex reviewing, and so that any step can be rolled back.

## 1. Who does what

| Who | Job |
| --- | --- |
| Claude Code | Builds. Writes tests and code, opens pull requests, fixes review findings, merges when the rules allow. |
| Codex | Reviews every pull request automatically on GitHub and flags serious problems. |
| GitHub | Runs the checks, the UI test, the secret scan and the installer builds on macOS and Windows for every pull request, and refuses merges that fail. |
| Joshua | Approves this plan and the spec, does the tasks only a person can do (section 9), and reviews each tagged milestone. His review does not block the build. |

## 2. Technology

These are the working choices. Stage 0.1 checks each one against its current documentation and records the result in `docs/DECISIONS.md`. A choice changes only if the check finds a real blocker, and the change is logged there.

| Part | Choice |
| --- | --- |
| App shell | Tauri 2 (Rust backend, web interface) |
| Interface | TypeScript, React, Vite |
| Engine | OpenCode 2.6.6, bundled as a Tauri sidecar and run in headless server mode |
| Engine API | The `@opencode/client` package, pinned to 2.6.6. The live document at `opencode.ai/docs/openapi.json` carries no engine version, so it is not the source of truth. |
| Local storage | SQLite for projects, sessions, the usage log and settings |
| Secrets | The operating system keychain |
| Unit tests | Vitest for the interface, `cargo test` for Rust |
| UI tests | WebdriverIO driving the real app and saving screenshots, in the GitHub runs only |
| Test runs | GitHub Actions on macOS and Windows |
| Confinement | Claude Code's sandbox, the command guard in `scripts/agent-guard.ts`, and branch protection on GitHub |

Stage 0.1 checked every row. Exact versions and licenses are in `docs/DECISIONS.md`. Automated UI testing of the real app works on both macOS and Windows, so the browser fallback is not used.

## 3. Files the build keeps up to date

| File | Purpose |
| --- | --- |
| `docs/SPEC.md` | What 1.0 is. Read-only for agents. |
| `docs/BUILD_PLAN.md` | This file. Read-only for agents. |
| `docs/TASKS.md` | The ordered task list for the current stage. Each task names the spec feature it serves and the tests that prove it. |
| `docs/PROGRESS.md` | The running log: what was done, what failed, what is next, and usage per task. The loop reads it first on every pass. |
| `docs/DECISIONS.md` | Decisions and their reasons. Agents add to it and never reverse an entry. |
| `docs/IDEAS.md` | Anything an agent thinks of that is not in the spec. For Joshua to approve. |
| `CHANGELOG.md` | One entry per merged task, grouped by version. |
| `AGENTS.md` | The short rules both agents follow. `CLAUDE.md` points to it. |

## 4. The cycle for every task

One task is one small, testable change. Every task follows these steps, in this order.

1. Read `docs/PROGRESS.md` and take the next open task from `docs/TASKS.md`.
2. Create a branch named `task/<task-id>-<short-name>` from the latest `main`.
3. Write the tests named in the task. Run them and confirm they fail for the right reason.
4. Write the code.
5. Run everything locally: `npm run check` (format, lint, type checks, headers, licenses and the full test suite, not only the new tests) and `npm run build:local`. The UI test, the Tauri build and the installers run in the GitHub runs only, because they cannot run inside the sandbox.
6. If anything fails, fix it and rerun. Nothing is committed while a check is failing.
7. Commit, with a message that names the task ID.
8. Update `docs/TASKS.md`, `docs/PROGRESS.md` and `CHANGELOG.md` as the last commit on the task branch.
9. Push the branch and open a pull request that links the task and the spec feature. Open it only when every commit for the task, including the tracking-file commit, is on the branch, so that Codex's one automatic review covers the whole change.
10. Wait for the GitHub test runs. If they fail, fix on the same branch.
11. Read the Codex review. Fix every finding it raises, or reply on the pull request with the reason a finding does not apply. Every finding answered instead of fixed goes on the "Needs Joshua's review" list in `docs/PROGRESS.md`, with links to the finding and the reply. Ask Codex for a second review only if fixes were pushed after its findings.
12. Merge when the test runs pass on the final commit and no Codex finding is left open, then start the next task.

### Rules that keep the cycle safe

- **Retry limit.** If a task fails its checks three times, stop work on it, discard the branch's uncommitted changes, write what went wrong in `docs/PROGRESS.md`, mark the task blocked, and move to the next task that does not depend on it.
- **Blocked tasks.** If every remaining task depends on a blocked one, stop the loop and say so in `docs/PROGRESS.md`.
- **Codex unavailable.** If no Codex review arrives within 20 minutes, note it in `docs/PROGRESS.md`, add the pull request to a "needs review" list for the milestone, and merge only if the test runs pass. Milestones with unreviewed pull requests are flagged for Joshua.
- **Cancelled runs.** If GitHub cancels a job because no machine picked it up, that is a fault at GitHub, not a failing check. Run the job again, up to three times, noting each in `docs/PROGRESS.md`. If it still has not run, stop and say so. Never change code to "fix" a cancelled run.
- **Protected files.** The nine files in section 5 can be changed only by Joshua. If a task needs one changed, write the change as a patch outside the repository, test it on a copy, record what is needed at the top of "Waiting on Joshua" in `docs/PROGRESS.md`, and go on with any task that does not depend on it. After Joshua's change merges, run `git fetch origin main:main` before switching to `main`, because the sandbox refuses a checkout that would rewrite a protected file.
- **Network.** Sandboxed commands can reach only the addresses listed in Joshua's own Claude Code settings. If a task needs a new download source, stop and ask him to add it. Do not look for another route.
- **Usage limits.** When Claude's usage limit is reached, the work simply pauses. `docs/PROGRESS.md` must always be current enough that the next pass can resume from it with no other context.
- **Usage record.** After each task, record roughly how much usage it consumed, so the remaining work can be compared with the plan's limits.

## 5. The stop list

An agent never does any of these. If a task seems to need one, the agent stops and writes the reason in `docs/PROGRESS.md`.

- Change any of the nine protected files, by any means: `docs/SPEC.md`, `docs/BUILD_PLAN.md`, `LICENSE`, `NOTICE`, `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json`, `scripts/agent-guard.ts`, `scripts/agent-guard-hook.ts`.
- Work around the sandbox, the guard or a refused command. A refusal is a reason to stop and ask.
- Remove or weaken a step in a required check in `.github/workflows`.
- Delete, skip, weaken or rewrite a test to make it pass.
- Push to `main` directly, force push, or change repository settings.
- Merge with failing checks.
- Remove or change an author or copyright line.
- Commit a key, password, token or any personal data.
- Add a dependency whose license is not on the allowed list, or ship one that is allowed for build tools only.
- Add a feature that is not in the spec.
- Change the pinned OpenCode version.
- Run commands that affect anything outside the repository folder.

## 6. Version numbers, credit and history

- **Versions.** Three numbers: major, minor, patch. The build stays at 0.x until release. Each completed stage is tagged `v0.<stage>.0`. A fix to a tagged stage raises the last number. The full feature set is `v1.0.0`.
- **Not every commit is a version.** Git already tracks each commit. Versions mark stages.
- **File headers.** Every source file starts with a copyright line naming Joshua Walderbach and the year, plus the license identifier. A test fails if any source file lacks it.
- **Commits.** All commits are made under Joshua's git name and email.
- **Rollback.** One bad task is undone with `git revert`. Every commit on `main` passed the checks, so any of them is a working state. Each tag is a named point to return to.

## 7. Stages

Each stage ends with a tag, installers for macOS and Windows built by the test runs, and a short summary in `docs/PROGRESS.md` for Joshua's review. The build continues to the next stage without waiting.

Feature IDs refer to `docs/SPEC.md`.

### 0.1 Foundation (supervised, not looped)

Everything later depends on this, so Joshua watches it.

- Empty Tauri app that opens a window on macOS and Windows.
- Format, lint, type check and test commands, each runnable with one command.
- GitHub test runs on macOS and Windows for every pull request.
- The header check, secret scanning on push, and a dependency license check.
- `AGENTS.md`, `CLAUDE.md`, and the files in section 3.
- Claude Code permission settings for unattended work: allow the build, test, git and GitHub commands the cycle needs; block direct pushes to `main` and anything on the stop list. Joshua approves these settings.
- Technology checks from section 2, recorded in `docs/DECISIONS.md`.
- Product name and version defined in one place.

Done when: a trivial pull request goes through the whole cycle, including a Codex review and a merge. Branch protection was turned on during this stage, as soon as the test runs existed.

### 0.2 Engine (the gate)

Covers F-ENG-1 to F-ENG-3. This stage repeats the manual engine test of 2026-12-20 as automated tests.

- Bundle OpenCode 2.6.6 for each platform and start and stop it with the app.
- Handle the engine's password privately.
- Send a prompt and receive the streamed reply.
- Run two agents on two different models and confirm each step records its own agent and model.
- Read the session record and confirm it contains agent, model, tokens, cost and timings per step.
- Confirm real dollar figures with a per-token key (spec question Q4).
- End with something Joshua can use: one plain screen in the app where he types a message, picks one of two agents, and sees the reply and its token count come back from the bundled engine. No styling. It is the first slice of F-CHAT-1, and later stages replace it.

Before this stage starts, Joshua adds the address the engine files are downloaded from to his own Claude Code settings. The first thing to try for the engine's password is the pairing flow noted in `docs/PROGRESS.md`.

**If any of these cannot be made to work, stop the build here** and write a report in `docs/PROGRESS.md`. Nothing else is built on an engine that failed.

### 0.3 Projects and storage

Covers F-PROJ-1 to F-PROJ-3. The database, the project sidebar, saving as you go, restoring after a crash, and project notes.

### 0.4 Providers and keys

Covers F-PROV-1 to F-PROV-6. Keychain storage, key entry, ChatGPT sign-in, Claude Code detection, local model detection, custom endpoints, and the live model list. F-PROV-3 waits for spec question Q3.

### 0.5 Agents and the main window

Covers F-AGT-1 to F-AGT-5, F-CHAT-1 and F-CHAT-2. The lineup, starter roles, custom agents, a model per agent, handoffs by summary, chat, and reviewing changes as diffs.

### 0.6 Permissions and safety

Covers F-PERM-1 to F-PERM-7. This comes before any feature that lets agents act unattended.

### 0.7 Usage and cost

Covers F-USE-1 to F-USE-8. The per-step log is built first, since every other usage feature reads from it.

### 0.8 Model stats and recommendations

Covers F-MOD-1 to F-MOD-8.

### 0.9 Instructions editor and optimizer

Covers F-INS-1 to F-INS-6.

### 0.10 Keep Going loops

Covers F-LOOP-1 to F-LOOP-8. Built after permissions, budgets and undo, because a loop depends on all three.

### 0.11 Onboarding and release readiness

Covers F-ONB-1 to F-ONB-3, F-PLAT-1 and F-PLAT-2. The first-run walkthrough, the About screen, signed installers for macOS on Apple Silicon and Windows on x64, accessibility checks, and user documentation.

### 1.0 Release

Tagged when all of these are true:

- Every feature in the spec has its tests, and all pass on macOS and Windows.
- No task is blocked and no pull request is on a "needs review" list.
- Joshua has installed and used the 0.11 build on both systems.
- The spec's open questions are closed.
- The installers are signed.

## 8. Starting the work

**Stage 0.1** was run by hand in Claude Code, one task at a time, with Joshua present.

**From stage 0.2 on**, the loop runs with this prompt. It is the same prompt on every pass.

```text
You are building the app described in docs/SPEC.md by following docs/BUILD_PLAN.md.
Read AGENTS.md, then docs/PROGRESS.md, then docs/TASKS.md.
Do exactly one task using the cycle in section 4 of the build plan.
If docs/TASKS.md has no open task for the current stage, write the task list for the next
stage from the spec and the build plan, commit it through the normal cycle, and stop this pass.
Obey the stop list in section 5 without exception.
Keep docs/PROGRESS.md accurate enough that a fresh session could continue from it alone.
When every release condition in section 7 under "1.0 Release" is true, reply with exactly:
V1 COMPLETE
```

Started in Claude Code with the Ralph Loop plugin, using the completion phrase `V1 COMPLETE` and a maximum number of passes. Run the first loop with a small maximum, such as five passes, and watch it. Raise the maximum once the first passes look right.

## 9. Tasks only Joshua can do

| When | Task |
| --- | --- |
| Before stage 0.1 | Review and approve `docs/SPEC.md` and this plan. |
| Before stage 0.1 | Turn on Codex code review and automatic reviews for the repository. |
| During stage 0.1 | Approve the Claude Code permission settings. |
| During stage 0.1 | Turn on branch protection for `main`: require a pull request and require the check jobs and the secret scan to pass, with the rules applied to administrators. Do not require an approving review, since Codex comments are not approvals and that would block every merge. |
| Any time | Apply changes to the nine protected files, as a patch the agent prepares or by hand, and add download addresses to the network list in his own Claude Code settings. |
| Before stage 0.2 | Add the address the OpenCode engine files are downloaded from to that network list. |
| Stage 0.2 | Provide a per-token API key in the keychain for the cost test. Never in the repository. |
| Before stage 0.4 | Answer spec question Q3 on Claude plan support. |
| Before stage 0.11 | Set up an Apple developer account and a Windows signing certificate. Both take days, so start early. |
| Each tag | Install the build, use it, and note anything that works but feels wrong. Tests do not catch that. |
| Before 1.0 | Choose the final name. Have a lawyer read the attribution wording in `NOTICE`. |
