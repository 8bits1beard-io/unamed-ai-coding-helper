# Changelog

Author: Joshua Walderbach

One entry per merged task, grouped by version. Versions follow section 6 of `docs/BUILD_PLAN.md`: each completed stage is tagged `v0.<stage>.0`.

## Unreleased (stage 0.5 Agents and the main window, will be v0.5.0)

- T0.5-00: wrote the task list for stage 0.5. No code.

## v0.4.0 (stage 0.4 Providers and keys, 2026-12-24)

- T0.4-00: wrote the task list for stage 0.4. No code.
- T0.4-01: the keychain. The backend can save, find and remove a secret in the operating system's own keychain: the macOS Keychain or the Windows Credential Manager. A secret is held in a form that cannot be printed, logged or sent to the interface. Nothing uses it yet; API keys are the next task.
- T0.4-05: local models. The app looks for Ollama and LM Studio on this computer by itself and lists the models each holds. The address of a server on your network can be added; it is saved and its models are listed too. A listed model cannot be chosen for an agent yet.
- T0.4-07, first half: the app says whether Claude Code is installed on the computer and, if it is not, how to get it. It never asks for a Claude login. Using Claude Code for Claude models is not built yet.
- T0.4-04, the local half: a model that Ollama or LM Studio lists can be chosen for either agent, and the agent can be given its own model back. The choice is kept. Changing it starts the engine again.
- The engine fetches its makers' public list of providers and models when the app starts it, so that newer models are known. The request carries the engine's version and nothing about the user. Tests never make it.
- T0.4-02, T0.4-03 and the rest of T0.4-04: providers with a key. Paste a key for OpenAI, Anthropic, Google Gemini or OpenRouter, or add any OpenAI-compatible provider by its address and a key. Keys are kept in the system's keychain and never reach the engine: the app adds the key on the way to the provider. Each provider's models are listed live and can be chosen for an agent.
- T0.4-06: sign in with a ChatGPT plan. The app starts the engine's own sign-in, you finish it on OpenAI's page in your browser, and OpenAI's models can then be listed and chosen for an agent. The app never sees your password, and opens no address but OpenAI's sign-in page.
- Fixed: if another program takes the port the app chose for its engine in the moment before the engine does, the app now tries another port and does not report that the engine failed to start.
- Fixed: a model server added or removed while the servers are being asked is no longer undone on the screen by the older answer. A name that stands for several addresses, such as `localhost`, is tried at each.
- Fixed: two model servers whose addresses differ only in punctuation are no longer taken for one. A model change made while the engine is still starting is refused before it is saved.
- Fixed: if a provider repeats your key in what it sends back, the app takes the key out before it reaches the engine, the chat or the saved conversation.
- Fixed: a message can no longer be sent while a model change is being checked, where the restart would have cut its reply short.
- T0.4-09: end of the stage. The stage summary, and the app's version set to 0.4.0. Installers are now built for version tags only.

## v0.3.0 (stage 0.3 Projects and storage, 2026-12-24)

- T0.3-00: wrote the task list for stage 0.3. No code.
- T0.3-01: the app has a database of its own, one SQLite file in its data folder, with SQLite compiled into the app. An older file is brought up to date step by step; a newer one, another program's, or a file that is not a database is refused and left as it is, and the screen says that nothing will be saved (D52).
- T0.3-02: projects. A project is a name and a folder, kept in the database, and the open one is remembered. The folder is chosen in the system's own folder window. A folder that is missing, holds the app's own files, or is another project's or inside one is refused in plain words (D53).
- T0.3-03: the project sidebar. The app lists the projects beside the chat, with a way to add one and to open one. Each project has its own conversation, which runs in that project's folder, and the backend refuses a session in any other folder (D54).
- T0.3-04: saving as you go. Every message is saved to the app's database when it is sent, before the engine is asked, and its reply is saved as it arrives and when it ends. Each project has its own conversation, engine session and token total, shown again when the project is opened (D55).
- T0.3-05: pick up where you left off. When the app starts it shows the project that was open, its conversation and the agent that answered last. A reply cut short by the app closing is marked as interrupted. The next message carries on in the same engine session, or in a new one, with a note, when the engine no longer has it (D56).
- T0.3-06: project notes. Each project has a short text of goals, decisions and where work stopped. It is written on a plain screen, saved as it changes, and given to every new session in the project before its first message (D57).
- T0.3-07: end of the stage. The stage summary, and the app's version set to 0.3.0.

## v0.2.0 (stage 0.2 Engine, 2026-12-23)

- T0.2-00: wrote the task list for stage 0.2. No code.
- T0.2-00a: the guard now lets a push go only to `origin` and name only a task branch, a version tag or `HEAD`. Recorded Joshua's decisions for the stage (D38).
- T0.2-01: the OpenCode engine, version 2.6.6, is now inside the app. Every build puts it in place after checking its SHA-256 checksum, and the installer check fails if an installer is too small to hold it.
- T0.2-02: the app starts the engine when it starts and stops it when it ends, however it ends. The engine listens on this machine's own address only and keeps its files in the app's own folder.
- T0.2-03: the app refuses an engine that is not exactly version 2.6.6. It stops that engine, starts no session, and shows a message naming both versions.
- T0.2-04: the engine's password is new at every start and is kept in memory only: in no file, log, setting, command line or environment.
- T0.2-05: a stand-in model for the tests, so they need no key and no network. The app also stops the engine from sending the user's own Claude Code files to a model, and from offering models hosted by the engine's makers.
- T0.2-06: the app can send a prompt to the engine and receive the reply as it streams, through the engine's own client package. The interface reaches the engine through the backend and is never given the engine's address or password. A reply that stops half way is reported as an error. The engine now always starts with the app's own rule that everything is asked about, so an agent cannot run a command without a permission.
- T0.2-07: the app writes two agents into the engine's settings, each with its own model and its own rule to ask before doing anything. One session can be answered by both.
- T0.2-10: a plain chat screen. Type a message, pick one of two agents, and see the reply arrive with its token count. Errors, a missing sign-in included, are said in plain words. The interface can now reach only the parts of the engine the app uses, and nothing about a sign-in.
- T0.2-08: the app reads a session's record from the engine: for every step its agent, model, cost, tokens and times, and the session's total as the engine reports it, with the difference from the steps shown as the engine's overhead. A record with a missing or malformed field is refused, not read as zero (D48).
- T0.2-11: the stage summary. The engine passed the gate. The app's version is now 0.2.0 (D50). End of stage 0.2.

## v0.1.0 (stage 0.1 Foundation, 2026-12-22)

- T0.1-01: added the task list, progress log, ideas page and changelog. Moved the tracking-file update to before the merge in the build plan's task cycle (decision D11), and the opening of the pull request to after the last commit (decision D12).
- T0.1-02: recorded the technology checks for every part of the build plan's section 2 as decisions D13 to D21.
- T0.1-03: added the empty Tauri app that opens one window, and recorded the 1.0 installer platforms (D22), the rule that local builds never make an installer (D23), and the placeholder product name "AI Coding Helper", defined in one place (D24).
- T0.1-04: added one command each for format, lint, typecheck and test, and `npm run check` for all of them, with a smoke test on each side of the app. TypeScript is now 6.0.3 (D25).
- T0.1-05: added the GitHub test runs. Every pull request now runs the full checks and builds the app on macOS and Windows (D26).
- T0.1-06: the product name and version are defined in one place, with tests that fail if a second copy of the name appears or a copy of the version differs (D27).
- T0.1-07: added the header check. `npm run check` now fails if a source file lacks the three header lines, if a new kind of file has no decision, or if `package.json` or `Cargo.toml` does not name the author and the license (D28).
- T0.1-08: added the dependency license check. `npm run check` now fails if any npm package or Rust crate states a license that is not on the allowed list, or states none (D29).
- T0.1-08a: split the allowed licenses into two tiers. `BlueOak-1.0.0` and `CC-BY-4.0` are allowed for build tools only, and the check fails if a dependency under either would be part of the app (D30).
- T0.1-09: added the secret scan. Every push and every pull request now scans the full history for keys, tokens and passwords (D31).
- T0.1-10: added the UI test. `npm run test:ui` starts the real app, checks its window's title and text, and saves a screenshot, on macOS and Windows. The test driver cannot reach a build that users install (D33). Three more tools-only licenses and one named exception were approved (D32).
- T0.1-11: the GitHub runs now build an unsigned installer for every pull request and every version tag: a disk image for Apple Silicon Macs and a setup program for x64 Windows (D34).
- T0.1-12: added Claude Code settings that allow the commands of the task cycle and block the stop list, with a guard that reads every shell command before it runs (D35).
- T0.1-12a: hardened those settings. Shell commands run in a sandbox, nine files are protected from agents by every route, the guard refuses the command if it fails itself, and `npm run build:local` is the local build check (D36).
- T0.1-13: added a README that says what the project is and how to run the checks. Joshua revised the spec and the build plan with what the stage taught and placed both files himself (D37). End of stage 0.1.
