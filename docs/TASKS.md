# Tasks

Author: Joshua Walderbach

The ordered task list for the current stage. Each task follows the cycle in section 4 of `docs/BUILD_PLAN.md`. A task is done only when every check listed under it passes.

Status: stage 0.5 is the current stage. The agent wrote its list on 2026-12-24 under Joshua's standing rules (top of `docs/PROGRESS.md`) and works through it without waiting. Stages 0.1 to 0.4 are complete, with two tasks of stage 0.4 carried over that wait on Joshua; their lists stay below as the record.

## Stage 0.5 Agents and the main window

Covers F-AGT-1 to F-AGT-5, F-CHAT-1 and F-CHAT-2 (build plan section 7, stage 0.5): the lineup, starter roles, custom agents, a model per agent, handoffs by summary, chat in one window, and reviewing changes as diffs. Under the faster rules (D70) up to three related tasks share a pull request; the groups are named at each task.

Working choices for this stage, each to be confirmed by its task and recorded in `docs/DECISIONS.md`:

- **Agents belong to a project and live in the app's database.** The two fixed agents of stage 0.2, and the two model names fixed in the code, go. The engine learns the agents from the settings the app writes before it starts (D45); a change of agents starts the engine again, as a change of model does now.
- **Safe by default stays as it is.** Every agent is written with the one rule to ask about everything (D45). This stage gives no agent any permission. Permissions are stage 0.6. So an agent that wants to write a file or fetch a page asks first, and the tests answer for it.
- **The four stats are stage 0.8.** The lineup has a place for each of the four and says "not rated yet" in it until the ratings file exists (F-MOD-1, F-MOD-2). The spec's test for F-AGT-1 is held in full only then; this is said in the stage summary.
- **A recommended model, without a list of models in the app.** F-AGT-2 wants each starter agent to have a recommended model for the providers the user connected. Recommendations by rating are stage 0.8. Until then the rule is plain: the first model the first connected provider lists, the same for all four, and the screen says that it is only a first pick. With no provider connected the agents have no model and the screen says to connect one.
- **Handoffs and diffs are the engine's own where it has them.** The engine can summarise a session, and it records the changes a session made to files and can take them back (`session.compact`, `session.diff`, `session.revert` in its client). Each of the two tasks begins with a short trial of what the engine really does, on a time limit, before anything is built on it.
- **Function before looks** (spec principle 3). The main window gets its real arrangement: projects at the side, the lineup, the chat, the changes to review. It gets no styling beyond what makes it usable. Every term on it has a short explanation one tap away (principle 2).
- **No new dependency is expected.** A diff is shown from the patch text the engine gives. If one turns out to be needed, its license is checked first, as always.

### T0.5-00 Task list for stage 0.5

- Serves: build plan section 4.
- Work: this list. No code.
- Checks: the full checks pass.
- Status: done in its pull request (D71).

### T0.5-01 Agents in the database

- Serves: F-AGT-3, F-AGT-4.
- Pull request: with T0.5-02 and T0.5-03.
- Work: a table of agents, each belonging to a project: a name, a role in a few words, instructions, and the model chosen for it (a server or provider and a model name, as choices are kept now). The engine's settings are written from the agents of every project, each with its instructions and its model, under a name the engine takes that is unique across projects. The choices kept for the two fixed agents are carried over or dropped, whichever the task finds right, and that is recorded. Tests first.
- Checks:
  - An agent saved in one project is not listed in another.
  - The engine, started with the settings, lists each agent with its own model and its own instructions.
  - A database from stage 0.4 is brought up to the new layout and keeps its projects, conversations and notes.
  - Nothing but the "ask" rule is written for any agent.
- Status: open

### T0.5-02 Starter roles

- Serves: F-AGT-2.
- Pull request: with T0.5-01 and T0.5-03.
- Work: a new project is given four agents: planner, coder, reviewer and researcher, each with instructions written for the role in plain words. Each gets the first pick of model described above. Projects that exist already are given the four when they are next opened, if they have no agents.
- Checks:
  - The spec's test: a new project has the four agents and each has a model assigned, given a connected provider (a stand-in).
  - With no provider connected, the four exist without a model and the screen says what to do.
  - No model name is in the app's code.
- Status: open

### T0.5-03 Custom agents

- Serves: F-AGT-3.
- Pull request: with T0.5-01 and T0.5-02.
- Work: add, rename, edit and remove an agent on a plain screen, and write its instructions. Removing asks first and says that the agent's past replies stay in the conversation. A name must be unique in its project.
- Checks:
  - The spec's test: a user-created agent can be selected and answers using its own instructions. The stand-in model reports the instructions it was sent.
  - A renamed agent keeps its instructions and its model. A removed agent can no longer be chosen, and its earlier replies are still shown.
  - UI test in the real app: add an agent, write its instructions, send it a message.
- Status: open

### T0.5-04 A model for each agent

- Serves: F-AGT-4.
- Pull request: with T0.5-05 and T0.5-06.
- Work: one dropdown for each agent, holding every model the connected providers and servers list now, grouped by where it comes from. It replaces the "Use for ..." buttons of stage 0.4. Changing one agent's model changes nothing for the others.
- Checks:
  - The spec's test: two agents set to different models each record their own model on their steps.
  - Changing one agent's model leaves every other agent's model as it was, in the database and in the engine's settings.
  - A model that its provider no longer lists is shown as such, not silently replaced.
- Status: open

### T0.5-05 The lineup

- Serves: F-AGT-1.
- Pull request: with T0.5-04 and T0.5-06.
- Work: the main screen shows the open project's agents side by side, each with its role, its model and four places for its stats, which say "not rated yet" until stage 0.8. Each term has a short explanation one tap away.
- Checks:
  - Every agent of the project appears with its role, its model and the four places.
  - An agent added or removed appears or goes without a restart of the app.
  - UI test in the real app.
- Status: open

### T0.5-06 One window, and speaking to an agent by name

- Serves: F-CHAT-1.
- Pull request: with T0.5-04 and T0.5-05.
- Work: the main window's arrangement: projects at the side, the lineup, the chat, and the Providers part reached from the same window. A message can be addressed to an agent by name, by beginning it with the name after an at sign or by picking the agent in the lineup. A message addressed to nobody goes to the agent that answered last.
- Checks:
  - The spec's test: a message addressed to the reviewer is answered by the reviewer.
  - A name that is no agent's is said to be unknown before anything is sent.
  - Everything the earlier stages' UI tests look at is still there.
  - A message typed and not yet sent is still there after the engine was started again for a change of model (noted with Codex's finding on pull request 40).
- Status: open

### T0.5-07 Handoffs by summary

- Serves: F-AGT-5.
- Pull request: with T0.5-08.
- Work: first a trial of what the engine offers for passing work on and for summarising, recorded in `docs/DECISIONS.md`. Then: the user, or an agent's reply, passes the work to another agent; that agent is sent a summary of what was done and what is asked, not the transcript. The summary is shown in the conversation, so the user sees what was passed on.
- Checks:
  - The spec's test: the request the second agent receives is shorter than the first agent's full transcript and contains the summary. The stand-in model reports what it received.
  - The handoff is recorded in the conversation and is still there after a restart.
- Status: open

### T0.5-08 Reviewing changes

- Serves: F-CHAT-2.
- Pull request: with T0.5-07.
- Work: first a trial of the engine's record of changed files and of taking a change back. Then: the files an agent changed in a turn are listed with their diff; each can be accepted or rejected; a rejected file goes back to what it held before. The agent still has to ask before it writes at all (stage 0.6 gives the user more to say about that); the tests answer the question for it.
- Checks:
  - The spec's test: a rejected file is restored to its previous contents, byte for byte. A new file that is rejected is gone.
  - An accepted file keeps the change. Rejecting one file leaves the others as they are.
  - Nothing outside the project's folder is ever written or restored.
  - UI test in the real app with the stand-in model changing two files.
- Status: open

### T0.5-09 End of the stage

- Serves: build plan section 7, "Each stage ends with a tag".
- Work: write the stage summary in `docs/PROGRESS.md`. Set the version to 0.5.0. Tag `v0.5.0`. The task list for stage 0.6 is the next task.
- Checks:
  - Every task above is done, or is recorded as waiting on Joshua.
  - "Checks on macOS" passed on the last commit of the stage's last pull request, and every open Codex finding is fixed or listed (D70).
  - The tag's run produced both installers.
- Status: open

### Carried over from stage 0.4

- **T0.4-07, second half: using Claude Code.** Waits on Joshua for spec question Q3. Built when he answers, in whatever stage is current then.
- **T0.4-08: real dollar figures with a per-token key.** Waits on Joshua for a key. Run once, by hand, with him.

## Stage 0.4 Providers and keys

Covers F-PROV-1 to F-PROV-6 (build plan section 7, stage 0.4): keychain storage, key entry, ChatGPT sign-in, Claude Code detection, local model detection, custom endpoints, and the live model list. It also takes in the real dollar check that Joshua moved here from stage 0.2 (D38). The agent wrote this list on 2026-12-24 under Joshua's standing rules and works through it without waiting; he reads it when he likes.

Two tasks need Joshua and are placed last, so that nothing else waits for them: the Claude plan (spec question Q3) and the real dollar check (spec question Q4, which needs a per-token key he does not have). Everything before them is built and tested with stand-ins, as in stages 0.2 and 0.3.

Working choices for this stage, each to be confirmed by its task and recorded in `docs/DECISIONS.md`:

- **Where a secret lives.** In the operating system's keychain, written and read from the Rust side only (D18): the macOS Keychain and the Windows Credential Manager. The interface hands a key to the backend once, when the user pastes it, and never gets it back. It can ask only whether a provider has a key.
- **How the engine gets a key.** (Changed on the day it was written: see D60. The environment is not safe for a user's key, and the choice is with Joshua.) Not through a file. The first thing to try is the engine's own settings, which can name an environment variable for a provider's key: the app reads the key from the keychain when it starts the engine and puts it in that one process's environment, in memory. The engine's own way of keeping a key writes a file in its data folder, which the spec's test for F-PROV-1 forbids. T0.4-02 finds out which of the two the engine allows.
- **The engine is restarted when a provider changes.** Its settings are written before it starts (D45). Adding a key or an endpoint writes the settings again and starts the engine again. Sessions survive that (D56).
- **Stand-ins.** The stand-in model already is an OpenAI-compatible endpoint. It gains a model list of its own, the answers Ollama and LM Studio give, and a check of the key it is sent. No real provider and no key is needed for any test in the GitHub runs.
- **The network.** The app itself reaches only the addresses the user chose: a provider the user connected, a local server on this machine, an address the user typed. The engine's fetch of a model catalogue from its makers stays off (Joshua, 2026-12-23) unless T0.4-04 shows that a provider's own list cannot be had without it; that would be put to Joshua first.
- **No new look.** One plain "Providers" screen. Stage 0.5 builds the main window.
- **New dependencies.** One is expected: a keychain crate. Its license is checked before it is added, as always.

### T0.4-00 Task list for stage 0.4

- Serves: build plan section 4 and section 7.
- Work: this list, through the normal cycle. No code.
- Checks: the GitHub jobs pass and a Codex review arrives.
- Status: done, pull request 36 (D58). The same pull request made the installers run on version tags only (D70).

### T0.4-01 The keychain

- Serves: F-PROV-1, "Keys are stored in the operating system's secure keychain, never in a plain file".
- Work: the backend can save, find and remove a named secret in the operating system's keychain, under the app's own name. Nothing of a secret is logged, shown or returned to the interface.
- Tests written first:
  - A secret that was saved is read back by a second opening, and is gone after it is removed.
  - A secret that is not there is "not there", not an error.
  - On the GitHub runners of both systems, against the real keychain of each.
  - No command gives the interface a secret back, and no error message contains one.
- Checks: the tests pass on both systems.
- Status: done, pull request 37 (D59). The tests against the real keychain passed on Windows and on macOS in the GitHub runs.

### T0.4-02 API keys

- Serves: F-PROV-1.
- Work: on a plain Providers screen the user picks a provider and pastes a key. The key goes to the keychain, and the engine is given it when it starts, without any file. The screen shows which providers have a key and lets the user remove one.
- Tests written first:
  - The spec's test: after saving a key, no file under the app's data folder contains it. Checked after the save, and again after a prompt was answered with that key.
  - The stand-in, told to refuse a wrong key, answers a prompt after the key is saved and refuses after it is removed.
  - The key is not in the engine's settings file, in the interface's memory after the save, or in any message the backend returns.
  - UI test, in the GitHub runs: paste a key for the stand-in provider and get a reply.
- Checks: the tests pass on both systems.
- Status: done, pull request 39 (D60, D67, D68). The key never enters the engine. Codex's finding, that a provider repeating the key got it back to the engine, is fixed in pull request 40. No real key was tried at the four well-known providers; that is Joshua's hand check.

### T0.4-03 Other providers

- Serves: F-PROV-5.
- Work: the user adds an OpenAI-compatible endpoint by a name, an address and a key. It is kept in the database, its key in the keychain, and it can be removed. Only `http` and `https` addresses are taken.
- Tests written first:
  - The spec's test: a custom endpoint entered by the user can run a prompt. The stand-in is the endpoint.
  - The endpoint is still there after a restart, and its key is in no file.
  - An address that is not `http` or `https`, or has a name and password inside it, is refused.
- Checks: the tests pass on both systems.
- Status: done, pull request 39 (D68).

### T0.4-04 The live model list

- Serves: F-PROV-6.
- Work: the models offered come from each connected provider at run time. The two agents of the chat screen choose their models from that list, in place of the two fixed ones. A provider that cannot be reached shows why, and the others still list.
- Tests written first:
  - The spec's test: the model picker shows exactly what the provider returns. The stand-in's list is changed between two readings and the picker follows.
  - No model name is written in the app's code or settings outside tests (a source check).
  - A provider that is down gives an error for itself and does not empty the list of another.
- Checks: the tests pass on both systems.
- Status: done, pull requests 38 (local servers, D63) and 39 (providers with a key, D68). The two fixed model names stay as what an agent uses until one is chosen (Joshua, 2026-12-24).

### T0.4-05 Local models

- Serves: F-PROV-4.
- Work: the app looks for Ollama and LM Studio at their usual addresses on this machine and lists their models with no settings. The user can also enter the address of a server on their network, which is saved.
- Tests written first:
  - The spec's test: with Ollama running, its models appear without any settings. A stand-in answers as Ollama does, and one as LM Studio does.
  - The spec's test: a remote address entered by the user is saved and its models appear.
  - With neither running, the screen says so plainly and nothing fails.
  - The app asks only this machine unless the user entered an address.
- Checks: the tests pass on both systems.
- Status: done, pull request 37 (D61). Codex's two findings are fixed in pull request 38.

### T0.4-06 ChatGPT plan sign-in

- Serves: F-PROV-2.
- Work: a button on the Providers screen starts the engine's own OpenAI sign-in and shows its progress; when it is done, OpenAI models are in the model list. The app never sees the user's password. This task also ends the exception of D38: it decides, and records, where the engine keeps what the sign-in gives it, and whether that can be the keychain.
- Tests written first:
  - With a stand-in for the sign-in service: the flow completes and the provider's models appear in the model list (the spec's test).
  - A sign-in that is cancelled or fails leaves the app as it was and says why.
  - Nothing the sign-in gives is returned to the interface or written to a log.
- Checks: the tests pass on both systems. Joshua's own sign-in with his plan is a hand check and holds up nothing (standing rule 4).
- Status: done, pull requests 38 (the catalogue, D64) and 39 (the sign-in, D69). A real sign-in from start to finish is Joshua's hand check; nobody else may do it.

### T0.4-07 Claude plan

- Serves: F-PROV-3.
- Work: if Claude Code is installed and signed in on the machine, the app can use it for Claude models. If it is not installed, the app explains how to get it. The app never asks for a Claude login itself.
- Tests written first:
  - The spec's test: with Claude Code absent, the app shows the "how to get it" step and no login form.
  - The app has no field for a Claude password or key under this feature (a source check).
- Waits on Joshua: spec question Q3. Anthropic's current terms must allow driving a user's own installed Claude Code from a third-party app. The part that only detects Claude Code and explains how to get it is built without waiting. The part that uses it is not built until he answers.
- Checks: the tests pass on both systems.
- Status: the first half is done, pull request 37 (D62): the app finds Claude Code and explains how to get it, with no login form. The second half, using it, waits on Joshua (Q3) and is carried over; the stage tag does not wait for it (Joshua, 2026-12-24).

### T0.4-08 Real dollar figures with a per-token key

- Serves: spec question Q4; moved here from stage 0.2 (T0.2-09, D38).
- Work: with Joshua present, one short session on a real model, using a per-token key that he pastes on the Providers screen. Compare the cost the engine reports with the provider's published prices for the tokens used, and record the figures and the answer to Q4 in `docs/DECISIONS.md`. Run once, by hand, not in `npm run check` or the GitHub runs.
- Waits on Joshua: a per-token key, which costs money. The stage tag does not wait for it, as the tag of stage 0.2 did not.
- Status: waiting on Joshua for a per-token key. Carried over; it blocks nothing (Joshua, 2026-12-24).

### T0.4-09 End of the stage

- Serves: build plan section 7, "Each stage ends with a tag".
- Work: write the stage summary in `docs/PROGRESS.md`. Set the version to 0.4.0. Tag `v0.4.0`. The task list for stage 0.5 is the next task.
- Checks:
  - Every task above is done, or is recorded as waiting on Joshua.
  - The tag's run produced both installers.
- Status: done in its pull request, 40. The summary and the version are in it; the tag `v0.4.0` is pushed once it is merged and "Checks on macOS" has passed on its last commit (D70). T0.4-07's second half and T0.4-08 are recorded as waiting on Joshua.

## Stage 0.3 Projects and storage

Covers F-PROJ-1 to F-PROJ-3 (build plan section 7, stage 0.3): the database, the project sidebar, saving as you go, restoring after a crash, and project notes. The agent wrote this list on 2026-12-23 under Joshua's standing rules and works through it without waiting; he reads it when he likes.

Working choices for this stage, each to be confirmed by its task and recorded in `docs/DECISIONS.md`:

- **The database.** SQLite through `rusqlite` 0.44.0, read and written from the Rust side only (D18). SQLite is compiled into the app, so users install nothing. The file lives in the app's own data folder, beside the engine's folder and not inside it.
- **What the app keeps and what the engine keeps.** The engine keeps its sessions in its own data folder. The app keeps, in its database, everything it needs to show a project again without asking the engine: the projects, each project's conversation as it was shown, its agents and its notes. The engine's session is carried on when it is still there.
- **What a project is.** A name and a folder (F-PERM-7 speaks of "its project folder"). In this stage the folder is where the engine's sessions for the project run. Nothing in it is read or changed without a permission, and no permission can be given yet (stage 0.6).
- **Tests.** As in stage 0.2: the stand-in model, the real engine under the runner, and the UI test in the GitHub runs. No real model is needed.
- **No new look.** The sidebar and the notes are plain, like the chat screen. Stage 0.5 builds the main window.

### T0.3-00 Task list for stage 0.3

- Serves: build plan section 4 and section 7.
- Work: this list, through the normal cycle. No code.
- Checks: the GitHub jobs pass and a Codex review arrives.
- Status: done, pull request 28 (D51). Codex reviewed with no findings.

### T0.3-01 The database

- Serves: build plan stage 0.3, "the database". Groundwork for F-PROJ-1 and F-PROJ-2.
- Work: add `rusqlite` 0.44.0 with SQLite compiled in. The backend opens one database file in the app's data folder at start, creating it when it is not there. The file records the version of its own layout, and the app brings an older layout up to date one step at a time. The interface gets no way to send SQL (D18).
- Tests written first:
  - A database made in an empty folder has the newest layout, and opening it again changes nothing.
  - A database with an older layout is brought up to date and keeps its rows.
  - A database with a newer layout than the app knows is refused with a clear message and is not changed.
  - A file that is not a database is refused with a clear message and is not overwritten.
  - The license check passes with the new crate, and the app's settings still give the interface no access to the database.
- Checks: the tests pass on both systems; `npm run build:local` passes; the installers still build.
- Status: done, pull request 29 (D52). Codex reviewed with no findings.

### T0.3-02 Projects

- Serves: F-PROJ-1.
- Work: a project has a name and a folder. The backend can add a project, list the projects and remember which one is open, through named commands. The user chooses the folder with the system's own folder window. A name that is empty, or a folder that is missing or already belongs to another project, is refused in plain words.
- Tests written first:
  - A project that was added is listed after the database is closed and opened again, with its name and folder.
  - Two projects cannot share a folder, and a project needs a name and a folder that exists.
  - The open project is remembered across a restart.
- Checks: the tests pass on both systems.
- Status: done, pull request 30 (D53). Codex reviewed with no findings. The folder window itself cannot be worked by a test; Joshua sees it when he tries the sidebar of T0.3-03.

### T0.3-03 The project sidebar

- Serves: F-PROJ-1, "A sidebar lists projects".
- Work: a plain list of the projects beside the chat screen, with a way to add one and to open one. With no project yet, the app asks for the first one before any message can be sent. The chat screen belongs to the open project: its session runs in that project's folder.
- Tests written first:
  - With a pretend backend: the sidebar lists the projects, marks the open one, and opening another one shows that project's chat.
  - With the real engine and the stand-in: a session opened for a project runs in that project's folder.
  - UI test, in the GitHub runs: add two projects, see both in the sidebar, open each.
- Checks: the tests pass on both systems.
- Status: done, pull request 31 (D54). Codex reviewed with no findings.

### T0.3-04 Saving as you go, and projects that share nothing

- Serves: F-PROJ-1 and F-PROJ-2, "Everything is saved as it happens".
- Work: every message is saved to the database when it is sent, and what comes back is saved as it arrives and when it ends: the reply, the agent and model, the tokens, an error. Each project has its own conversation, its own engine session and its own usage totals.
- Tests written first:
  - A message sent in project A is not in project B's history or usage (the spec's test for F-PROJ-1), in the database and in the engine's own record.
  - A message is in the database before its reply has finished.
  - A reply that failed is saved as failed, with what had arrived marked as not a complete reply.
- Checks: the tests pass on both systems.
- Status: done, pull request 32 (D55). Codex had five findings over four reviews, all right and all fixed.

### T0.3-05 Pick up where you left off

- Serves: F-PROJ-2.
- Work: when the app starts, it opens the project that was open and shows its conversation and its agents as they were. A reply that was still arriving when the app ended is shown as interrupted, not as complete. The next message carries on in the same engine session when the engine still has it, and in a new one when it does not.
- Tests written first:
  - The spec's test: end the app without warning in the middle of a reply; on restart the conversation and the agent setup are intact, and the half reply is marked as interrupted.
  - After a restart, the next message is answered with the earlier conversation still known to the model (the stand-in receives the earlier messages).
  - UI test, in the GitHub runs: send a message, restart the app, see the message and its reply.
- Checks: the tests pass on both systems.
- Status: done, pull request 33 (D56). Codex had three findings over four reviews, all right and all fixed.

### T0.3-06 Project notes

- Serves: F-PROJ-3.
- Work: each project has notes: a short text of goals, decisions and where work stopped. The user can read and change them on a plain screen, and they are saved as they change. The first request of every new session in the project includes the notes.
- Tests written first:
  - The spec's test: start a new session in an existing project; the first request the stand-in receives includes the notes.
  - Notes changed on the screen are in the database, and are still there after a restart.
  - A project with no notes sends none, and one project's notes never reach another project's session.
- Checks: the tests pass on both systems.
- Status: done, pull request 34 (D57). Codex had two findings, both right and both fixed.

### T0.3-07 End of the stage

- Serves: build plan section 7, "Each stage ends with a tag".
- Work: write the stage summary in `docs/PROGRESS.md`. Tag `v0.3.0`. Write the task list for stage 0.4.
- Checks:
  - Every task above is done.
  - The tag's run produced both installers.
- Status: done in its pull request. The summary and the version are in it; the tag `v0.3.0` is pushed once it is merged, and the task list for stage 0.4 is its own task, T0.4-00, as T0.3-00 was.

## Stage 0.2 Engine (the gate)

Covers F-ENG-1 to F-ENG-3 and the first slice of F-CHAT-1 (build plan section 7, stage 0.2). This stage decides whether the app is built on OpenCode at all. **If a task here cannot be made to work after three attempts, the build stops**, with a report in `docs/PROGRESS.md`. Nothing later is built on an engine that failed.

Working choices for this stage, each to be confirmed by its task and recorded in `docs/DECISIONS.md`:

- **Where the engine files come from.** The npm packages `@opencode/cli-darwin-arm64` and `@opencode/cli-windows-x64`, both exactly 2.6.6, MIT, published from `github.com/anomalyco/opencode`. Each holds the engine program for one system and runs no install script. They come from `registry.npmjs.org`, which the sandbox already allows, and `package-lock.json` pins their checksums. The same files are also on the project's GitHub release page, which would need a new network address.
- **A stand-in model for the tests.** The automated tests do not call a real model. A small local program, used by tests only, plays the part of two models: it streams a fixed reply and reports token counts, and the test settings give each model a price. This keeps the tests free, repeatable, and able to run in the GitHub runs on both systems with no key. A real model is used once in this stage: when Joshua tries the chat screen, signed in with his ChatGPT plan (D38).
- **Where tests run.** `npm run check` and `npm run build:local` run on this machine inside the sandbox. The UI test runs in the GitHub runs only (D36). Whether a test that starts the engine can run inside the sandbox is not known yet; T0.2-02 finds out.
- **The engine never uses the user's own OpenCode files.** The app gives the engine its own folders for settings and data, so an OpenCode installed on the same machine is neither read nor changed.

### T0.2-00 Task list for stage 0.2

- Serves: build plan section 4 and section 7.
- Work: this list, through the normal cycle. It also corrects the log of stage 0.1 in two places (see the log entry of 2026-12-23 in `docs/PROGRESS.md`). No code.
- Checks:
  - The GitHub jobs pass and a Codex review arrives.
  - Joshua reads the list. He approved it on 2026-12-23 with one change (D38).
- Status: done, pull request 16. Codex reviewed with no findings.

### T0.2-00a The saved guard fix, two allow rules, and Joshua's decisions

- Serves: build plan section 4 (protected files) and D36.
- Work: Joshua applied one change to the guard and the settings: the push fix saved in `docs/pending/`, and two exact rules that let the engine packages and the client be added without asking. The agent adds the saved tests, removes the saved files, and records Joshua's decisions for the stage as D38, with a note in `docs/pending/build-plan.md` for his next edit of the build plan.
- Tests written first: the eighteen push forms saved with the fix, which failed until the guard was changed.
- Checks: `npm run check` passes; the GitHub jobs pass; a Codex review arrives.
- Status: done in its pull request.

### T0.2-01 The engine inside the app

- Serves: F-ENG-1 (the app ships with OpenCode 2.6.6 inside the installer), D16.
- Work: add the two engine packages as optional dependencies, pinned to exactly 2.6.6. A script copies the engine program for the current system to the place Tauri expects (`src-tauri/binaries/opencode-<target>`), which is not committed, and refuses a file whose SHA-256 checksum differs from the one recorded in the repository. List the engine under `bundle.externalBin`. The copy runs as part of the existing build commands, so no new command needs allowing. Record the checksums, the size the installers grow by, and where the engine's MIT notice will be shown (F-PLAT-2, built later).
- Tests written first:
  - The script maps each supported system to the right package and file name, and fails on any other system.
  - The script refuses a file with the wrong checksum, and a missing file.
  - The license check still passes, with both packages counted as part of the app.
- Checks:
  - `npm run build:local` passes on this machine with the engine in place.
  - In the GitHub runs, both installers are built and each contains the engine. The installer check fails if the engine is missing.
  - The engine file placed by the script, asked for its version, answers 2.6.6 on both systems.
- Status: done, pull request 18 (D39). With the engine inside, the Windows installer is 104.7 MB and the macOS installer 116.7 MB.

### T0.2-02 Start and stop the engine with the app

- Serves: F-ENG-1 (both tests), D16.
- Work: the backend starts the engine in headless server mode when the app starts, on this machine's own address only (127.0.0.1) and on a free port, with its own folders for settings and data. It waits until the engine answers, and stops the engine when the app quits, when the window is closed, and when the app fails. Find out and record: every network address the engine tries to reach when it starts with no model in use, and whether a test that starts the engine can run inside the sandbox.
- Tests written first:
  - Started by the backend, the engine answers and reports version 2.6.6.
  - After the backend stops it, no engine process is left. The same after the backend is ended abruptly.
  - The engine does not listen on any address other than 127.0.0.1.
  - The user's own OpenCode folders are not read or written (the test points them at an empty folder and checks it stays empty).
  - UI test, in the GitHub runs: after the app quits, no engine process is left.
- Checks:
  - The tests pass on macOS and Windows in the GitHub runs.
  - If the engine needs a network address to start, the agent stops and tells Joshua which one. It does not look for another route.
- Status: done, pull request 19 (D40).

### T0.2-03 Refuse the wrong engine version

- Serves: F-ENG-3.
- Work: before any session, the app asks the engine for its version. If it is not exactly the pinned one, the app stops the engine, starts no session and shows a clear message that names both versions.
- Tests written first:
  - With a stand-in engine that reports another version, the app shows the message and starts no session.
  - With the pinned engine, no message is shown.
  - The pinned version is defined in one place, and a test fails if a second copy differs.
- Checks: the tests pass on both systems.
- Status: done, pull request 20 (D41). The stand-in engine is the real engine held against a version it does not have.

### T0.2-04 The engine's password stays private

- Serves: F-ENG-2 (both tests), spec rule "No secrets and no way to leak them".
- Work: work out how engine 2.6.6 is protected, starting with the pairing flow noted in `docs/PROGRESS.md` (a single-use code exchanged for a session token), and record what was found. The app creates or obtains the secret at start, keeps it in memory only, and sends it with every request. It is never written to a file, a log, a setting, an error message or the screen, and it is not passed where another program on the machine could read it, if the engine offers a way to avoid that.
- Tests written first:
  - A request to the engine without the secret is refused. So is one with a wrong secret.
  - After a full start, one request and a stop, the secret appears in no file under the app's folders and in nothing the app or the engine printed.
  - An error from the engine, shown to the user, does not contain the secret.
- Checks:
  - The tests pass on both systems.
  - What is and is not possible is written down plainly, including any way the secret could still be seen that the engine does not let the app close.
- Status: done, pull request 21 (D42). The pairing flow turned out to be for other clients and is not used.

### T0.2-05 A stand-in model for the tests

- Serves: the tests of T0.2-06 to T0.2-10. Not part of the app.
- Work: a small local program for tests only, speaking a model interface that engine 2.6.6 accepts for a provider the user adds. It offers two models, streams a fixed reply in several pieces, and reports token counts. Test settings for the engine name the two models and give each a price. Find out from the 2.6.6 documentation and packages which interface that is, and record it.
- Tests written first:
  - The stand-in answers a request in the chosen interface with a streamed reply and token counts.
  - A build of the app does not contain the stand-in (the test fails if it is found in what ships).
- Checks:
  - The engine, pointed at the stand-in, completes one request with no network access.
  - If engine 2.6.6 cannot be pointed at a local model at all, stop and tell Joshua. The fallback is tests that use a real model and a key, which changes where and how often they can run.
- Status: done, pull request 22 (D43). The interface is OpenAI-compatible chat completions.

### T0.2-06 Send a prompt and receive the streamed reply

- Serves: build plan stage 0.2, third point. Groundwork for F-CHAT-1.
- Work: add `@opencode/client`, pinned to exactly 2.6.6 (D17). Through it, open a session, send a prompt and receive the reply as it streams. Decide and record where the client runs (the interface or the backend) and how the address and the secret reach it without being stored.
- Tests written first:
  - Against the real engine and the stand-in model: a prompt goes in, the reply arrives in more than one piece, and the pieces join to the expected text.
  - A reply that stops half way is reported as an error, not shown as complete.
  - The license check passes with the new package.
- Checks: the tests pass on both systems.
- Status: done, pull request 23 (D44). The client runs in the interface and reaches the engine through the backend, which keeps the address and the password. After Codex's finding on that pull request, the app also writes an "ask about everything" rule into the engine's settings before every start (D45); that part of T0.2-07 was brought forward.

### T0.2-07 Two agents on two models

- Serves: build plan stage 0.2, fourth point. Groundwork for the agent features. Spec rule "Safe by default".
- Work: the app writes the engine's settings for two agents, each with its own model. Every agent the app writes gets permission rules of "ask", never the engine's own default, which ran a shell command without asking (D9). No `allow` rule is written that the user did not choose.
- Tests written first:
  - One session uses both agents. Every step of the record names its own agent and its own model, and the two differ.
  - The settings the app writes contain no `allow` rule.
  - Asked to run a shell command, an agent with these settings does not run it without a permission request.
- Checks: the tests pass on both systems.
- Status: done, pull request 24 (D46). The "ask" rule for the whole engine came first, in T0.2-06 (D45).

### T0.2-08 Read the session record

- Serves: build plan stage 0.2, fifth point. Groundwork for the cost features.
- Work: read a session's record from the engine and turn it into the app's own typed form: for every step, the agent, the model and provider, the cost, the tokens (input, output, reasoning, cache read and cache write) and the times (created, first token, streamed, completed). A session's total is kept as the engine reports it, with the difference from the sum of its steps shown as engine overhead, as the spec's engine test found.
- Tests written first:
  - A record made with the stand-in, with known token counts and prices, is read back with exactly those tokens and the cost those prices give.
  - A record whose total is higher than the sum of its steps is read without error and reports the difference.
  - A record with a missing or malformed field is refused with a clear error, not read as zero.
- Checks: the tests pass on both systems.
- Status: done, pull request 26 (D48). The relay also passes on a read of one session, for its total.

### T0.2-09 Real dollar figures with a per-token key (moved to stage 0.4)

- Joshua moved this task to stage 0.4 on 2026-12-23 (D38), because he has monthly plans and no per-token key. The stage 0.2 tag does not wait for it. Spec question Q4 stays open until then.
- For the task list of stage 0.4: with Joshua present, one short session on a real model, using a per-token key from the keychain. Compare the cost the engine reports with the provider's published prices for the tokens used, and record the figures and the answer to Q4 in `docs/DECISIONS.md`. Run once, by hand, not in `npm run check` or the GitHub runs.
- Status: moved to stage 0.4

### T0.2-10 A plain chat screen

- Serves: build plan stage 0.2, seventh point. The first slice of F-CHAT-1. Later stages replace it.
- Work: one screen in the app. Joshua types a message, picks one of two agents, and sees the reply arrive from the bundled engine, with its token count when it finishes. No styling. If the engine cannot start, has the wrong version, is not signed in or returns an error, the screen says so in plain words. In the real app the two agents use `openai/gpt-6.3-astra` and `openai/gpt-6.1-terra` through Joshua's ChatGPT plan sign-in (D38). Joshua signs the bundled engine in himself with one command, which the agent gives him. The engine keeps that sign-in in its own file; the app never reads, copies or shows it.
- Tests written first:
  - With a pretend engine connection: typing a message and choosing an agent sends that message to that agent; the reply appears as it arrives; the token count appears when it finishes; an error is shown as an error.
  - UI test, in the GitHub runs, with the real engine and the stand-in model: type a message, pick the second agent, see the fixed reply and its token count. A screenshot is saved.
  - After a full session, the app has not opened the engine's sign-in file, and nothing from it is in anything the app wrote or printed.
- Checks:
  - The tests pass on both systems.
  - Joshua installs the build from the GitHub run and sends one real message to each agent.
- Status: done, pull request 25 (D47). The relay now passes on only what the app uses. Joshua installed the build on 2026-12-23 and sent one real message to each agent through his ChatGPT plan; both replied (D49).

### T0.2-11 End of the stage

- Serves: build plan section 7, "Each stage ends with a tag".
- Work: write the stage summary in `docs/PROGRESS.md`, including a plain statement that the engine passed the gate or did not. Tag `v0.2.0`.
- Checks:
  - Every task above is done. T0.2-09 is not among them: it moved to stage 0.4 (D38).
  - The tag's run produced both installers, each with the engine inside.
- Status: done, pull request 27 (D50). The tag `v0.2.0` is on `df3e869`.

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
