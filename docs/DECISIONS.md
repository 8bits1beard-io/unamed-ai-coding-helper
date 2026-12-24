# Decisions

Author: Joshua Walderbach

Each entry is a decision and its reason. Agents add entries and never reverse one. A decision changes only when Joshua says so, and the change is recorded as a new entry.

## D1. App framework: Tauri 2 (2026-12-16)

One codebase produces the macOS and Windows apps, so there are not two versions to maintain.

## D2. Agent engine: OpenCode, borrowed, not written (2026-12-16)

Writing an agent engine takes months and is the part users never see. OpenCode gives each agent its own model, records tokens and cost, runs in a headless server mode, and is MIT licensed, which is compatible with this project's license. Goose was the runner-up and is the fallback if OpenCode fails stage 0.2.

## D3. Engine version: OpenCode 2.6.6, pinned and bundled (2026-12-20)

Version 2 is a rewrite with a different config format and programming interface from version 1. 2.6.6 is the version tested on 2026-12-20. Bundling it means users install one thing and an engine update cannot break the app.

## D4. License: GPL version 3 or later, with an attribution term (2026-12-20)

The goal is credit: anyone who copies or modifies the app must keep Joshua Walderbach named as the original author, including inside the app. Section 7(b) of GPL version 3 allows that requirement. "Or later" lets the work also be used under future versions of the GPL. How the attribution term carries over to a later version depends on that version's text, which is one reason the wording in `NOTICE` should be read by a lawyer before 1.0. This license does not forbid selling copies; that was accepted.

## D5. Source file header (2026-12-20)

Every source file starts with these three lines, in the comment style of its language:

```
Copyright (C) 2026 Joshua Walderbach
SPDX-License-Identifier: GPL-3.0-or-later
Additional terms under GPL version 3 section 7(b) apply. See NOTICE.
```

A test fails if any source file lacks them. The year is the year the file was created.

## D6. One full 1.0, built in private stages (2026-12-16)

There is no stripped-down first release. Stages 0.1 to 0.11 are milestones for building and review, not public releases.

## D7. Claude Code builds, Codex reviews (recorded 2026-12-20)

Claude Code does the building because that is where the larger usage allowance is. Codex reviews every pull request, which uses less of its smaller allowance. Two agents writing code at once would conflict.

## D8. Public repository (2026-12-20)

On a free GitHub account, branch protection and unlimited test runs are only available for public repositories. The code is visible while unfinished; the license and commit history establish authorship from the first commit.

## D9. Safest permission default (2026-12-16)

New agents start in "ask every time". OpenCode's own default ran a shell command without asking in the 2026-12-20 test, so the app must write its own permission rules for every agent it creates.

## D10. Tests are the definition of done (recorded 2026-12-20)

Every task names the tests that prove it. Nothing is committed or merged while a check fails. Each task is committed separately so any step can be rolled back.

## D11. Tracking files are updated before the merge, not after (2026-12-20)

Section 4 of the build plan had the task's updates to `docs/TASKS.md`, `docs/PROGRESS.md` and `CHANGELOG.md` as step 12, after the merge. Nothing may be pushed to `main` directly, so an update made after the merge had no way to reach `main` except inside the next task's pull request. The two steps are now swapped: the tracking-file update is the last commit on the task branch, and the merge waits for the test runs to pass on that final commit.

Joshua authorized this one edit to `docs/BUILD_PLAN.md` on 2026-12-20, made in the pull request for task T0.1-01. Nothing else in the build plan changed, and the rule that agents never edit it stands.

## D12. The pull request opens only when the task branch is complete (2026-12-20)

Codex reviews a pull request once, automatically, when it is opened. It does not review commits pushed afterwards unless asked, and each extra request uses its smaller allowance (D7). So every commit for a task, including the tracking-file commit from D11, is made before the pull request is opened, and Codex's one automatic review covers the whole change. A second review is requested only if fixes are pushed after Codex's findings.

Joshua authorized this second edit to section 4 of `docs/BUILD_PLAN.md` on 2026-12-20. It reorders steps 8 to 11 and adds the two sentences about Codex. Nothing else in the build plan changed.

## D13. Technology checks for stage 0.1 (2026-12-20)

Section 2 of the build plan asks for each working choice to be checked against its current documentation. Entries D14 to D21 are those checks, one per row of the section 2 table. Versions and licenses were read from the npm and crates.io registries on 2026-12-20. Every dependency is pinned to an exact version in the task that first adds it. No check found a blocker, and no choice in the build plan changed.

## D14. App shell: Tauri 2.13.1 (2026-12-20)

- Rust crates: `tauri` 2.13.1 and `tauri-build` 2.8.1. License: Apache-2.0 OR MIT. They need Rust 1.92 or later.
- npm packages: `@tauri-apps/cli` 2.13.1 and `@tauri-apps/api` 2.13.0. License: Apache-2.0 OR MIT.
- Tauri 3 exists only as an alpha (3.0.0-alpha.7). The app stays on Tauri 2, as D1 says. Registry tools show the alpha as the newest version, so versions are always written out in full and never taken as "latest".
- Tauri's documentation gives macOS 10.15 and Windows 7 as the oldest supported systems, with WebView2 already present on Windows 10 from version 1803.

## D15. Interface: TypeScript, React and Vite (2026-12-20)

- `typescript` 7.1.2, Apache-2.0.
- `react` and `react-dom` 19.3.1, MIT.
- `vite` 8.4.4 and `@vitejs/plugin-react` 6.3.1, MIT.
- Formatting and linting, used from T0.1-04: `prettier` 3.10.3 and `eslint` 10.17.0, both MIT.
- Package manager: npm, with the lockfile committed.

## D16. Engine: bundled as a Tauri sidecar (2026-12-20)

- Tauri's sidecar page (updated 2026-12-06) confirms the mechanism. The binary is listed under `bundle.externalBin` in the Tauri config, and a copy must exist for each platform with the target name on the end, for example `opencode-aarch64-apple-darwin`.
- It is started from Rust through `tauri-plugin-shell` 2.6.0 (Apache-2.0 OR MIT), with a permission entry that names that one binary and nothing else.
- The engine is started from the Rust side only. The interface is given no permission to start programs.
- The page says nothing about stopping the sidecar when the app quits. The app must do that itself, and F-ENG-1 has a test for it. This is stage 0.2 work.
- OpenCode stays at 2.6.6 (D3). Its license is MIT.

## D17. Engine API: `@opencode/client` 2.6.6 (2026-12-20)

- The client library for OpenCode version 2 is the npm package `@opencode/client`, MIT, published from `github.com/anomalyco/opencode`. Its version numbers follow the engine's, so it is pinned to exactly 2.6.6.
- `@opencode-ai/sdk` is the version 1 library. Its newest release is 1.19.6 and it has no 2.x release. It is not used.
- `@opencode/sdk` 2.6.6 runs the engine inside the calling program with no network listener. The app runs the engine as a separate process, so it is not used either.
- The document at `https://opencode.ai/docs/openapi.json` gives its own version as `0.0.1` and calls itself experimental, so the live address cannot be tied to engine 2.6.6. Stage 0.2 takes the interface from the pinned 2.6.6 packages and treats the live document as a reference only.
- How the server's password is passed is not settled by the documentation read so far. Stage 0.2 settles it before F-ENG-2 is built.

## D18. Local storage: SQLite through `rusqlite` 0.44.0 (2026-12-20)

- `rusqlite` 0.44.0, MIT. SQLite itself is in the public domain.
- The database is read and written from the Rust side only. The interface asks for data through named commands and never sends SQL.
- The alternative was Tauri's own `tauri-plugin-sql` 2.7.0, which lets the interface send SQL directly. It was not chosen, because the usage log, budgets and permissions live in this database and principle 1 of the spec is safe by default.
- The build option that compiles SQLite into the app, so that users install nothing extra, is confirmed when the database is first added in stage 0.3.

## D19. Secrets: the operating system keychain through `keyring` 4.2.0 (2026-12-20)

- `keyring` 4.2.0, MIT OR Apache-2.0. Its default features include the macOS Keychain store and the Windows Credential Manager store.
- Keys are read and written from the Rust side only.
- Its behavior on both systems is proved by the F-PROV-1 test in stage 0.4.

## D20. Tests: Vitest, `cargo test` and WebdriverIO (2026-12-20)

- Unit tests: `vitest` 5.1.2, MIT, for the interface, and `cargo test`, which is part of Rust, for the backend.
- UI tests: `webdriverio` and `@wdio/cli` 10.2.0 with `@wdio/tauri-service` 2.0.0, all MIT, and the Rust crate `tauri-plugin-wdio-webdriver` 2.0.0, MIT, which needs Rust 1.92 or later.
- Tauri's WebDriver page (updated 2026-11-25) says this route works on Windows, Linux and macOS. On macOS it works through a driver built into the app by that crate, because macOS has no outside driver for its web view.
- So the real app is driven on both systems, and the fallback in section 2 of the build plan is not expected to be needed. It remains the fallback if task T0.1-10 cannot make the macOS run pass. Neither Tauri's nor WebdriverIO's sample GitHub workflow runs the tests on macOS, so this is documented but not yet seen working.
- The driver crate is included in debug builds only and never in a release build.
- License checking, used from T0.1-08: `cargo-deny` 0.22.3, MIT OR Apache-2.0, for Rust. The npm tool is chosen in that task.

## D21. Test runs: GitHub Actions on macOS and Windows (2026-12-20)

- GitHub's documentation says standard hosted runners are free and unlimited for public repositories, which matches D8.
- `macos-latest` is currently macOS 26 on Apple Silicon (arm64). `windows-latest` is currently Windows Server 2025 on x64.
- The workflow names the exact images, `macos-26` and `windows-2025`, so that a change to what "latest" means cannot alter the test runs unannounced.
- The macOS runner is Apple Silicon only. Whether the macOS installer must also run on Intel Macs is a question for Joshua before T0.1-11.
- The Rust version is pinned in the repository so that the Mac, the Windows runner and Joshua's machine all build with the same one. The Mac has Rust 1.100.1.

## D22. Installers for 1.0: Apple Silicon on macOS, x64 on Windows (2026-12-20)

Joshua decided this on 2026-12-20. It answers the question left open in D21.

- For 1.0 the macOS installer is built for Apple Silicon (arm64) only, and the Windows installer for x64 only. These are the two kinds of machine the GitHub test runs use, so every installer that ships has been built and tested by them.
- An installer for Intel Macs and a native installer for Windows on ARM are not part of 1.0. Both are listed in `docs/IDEAS.md`.
- Nothing is written in a way that would prevent adding them later. The platform is never hardcoded in the app's code. The list of platforms to build lives in one place in the workflow, and the bundled engine is chosen by the name of the platform being built, so supporting another platform means adding to that list and supplying the engine for it.

## D23. Local builds never make an installer (2026-12-20)

Joshua decided this on 2026-12-20, after the first local build in T0.1-03.

- Building the macOS installer on the Mac opened a disk image window and made macOS ask for permission to control Finder. A prompt like that would stall an unattended run, and it changes things outside the repository folder.
- So every local build check builds the app only, with no installer: `npm run build:app`, which runs `tauri build --debug --no-bundle`.
- Installers are built only in the GitHub test runs (task T0.1-11).
- Installer settings stay switched on in the Tauri config, because the GitHub runs need them. Agents never run `tauri build` locally without `--no-bundle`.

## D24. Product name: undecided, with the placeholder "AI Coding Helper" (2026-12-20)

Joshua decided this on 2026-12-20.

- The earlier working title is dropped and is not to appear anywhere in the code, the app or the documents. Until Joshua chooses the final name (spec question Q1), the placeholder is "AI Coding Helper".
- The name is defined in exactly one place: `productName` in `src-tauri/tauri.conf.json`. The window title is read from it when the app starts. Nothing else spells the name out, so the final rename is one change. Task T0.1-06 adds the tests that keep it that way.
- Joshua authorized one edit to `docs/SPEC.md` for this: the working-title line now says the name is undecided and gives the placeholder. Nothing else in the spec changed.
- The app identifier, `io.github.8bits1beard-io.agents-app`, does not contain the name. Joshua approved it as it is.
- The old title remains in the history of two commits on the T0.1-03 branch, made before this decision. History is never rewritten, because force pushing is not allowed.

## D25. TypeScript 6.0.3, not 7.1.2, and the lint tools (2026-12-20)

Joshua decided this on 2026-12-20, during task T0.1-04. It replaces the TypeScript version given in D15. The rest of D15 stands.

- D15 named TypeScript 7.1.2 and ESLint 10.17.0. They cannot be used together. ESLint reads TypeScript through the `typescript-eslint` package, and its newest release, 8.76.0, supports TypeScript only below 6.1. TypeScript 7 is a rewritten compiler without the programming interface that package relies on.
- The choices were to step TypeScript back, or to keep 7.1.2 and replace ESLint with oxlint or Biome. Joshua chose `typescript` 6.0.3, Apache-2.0, the newest release the lint tools support. Every tool built on TypeScript keeps working, and moving to 7 later is a change to one version number.
- Lint packages: `eslint` 10.17.0, `@eslint/js` 10.0.1, `typescript-eslint` 8.76.0 and `eslint-plugin-react-hooks` 7.1.1, all MIT. The rule sets are ESLint's recommended set, the strict TypeScript set and the React hooks set. Warnings count as failures.
- The interface smoke test renders the app to text with `react-dom`, which is already a dependency, so no simulated browser is installed for it.
- The check commands are `npm run format`, `lint`, `typecheck` and `test`, and `npm run check` for all four. Each covers the interface and the Rust backend. `npm run format:fix` rewrites files; `npm run format` only checks.
- Prettier does not touch Markdown documents, `LICENSE` or `NOTICE`. Agents may not edit the spec or the build plan, so no tool is allowed to rewrite a document.

## D26. The GitHub test runs (2026-12-21)

- The workflow is `.github/workflows/checks.yml`. It runs on every pull request, on `macos-26` and `windows-2025`. On each it runs `npm run check` and then builds the app without an installer.
- The two jobs are named "Checks on macOS" and "Checks on Windows". Branch protection will require them by these names, so the names do not change.
- The list of platforms is in one place, the matrix at the top of that file (D22).
- Every action is pinned to a commit, with its release written beside it: `actions/checkout` v7.0.1, `actions/setup-node` v7.2.0 and `actions/cache` v6.1.0. All three are GitHub's own. The jobs have read-only access to the repository.
- Node is 26.15.1, the version on Joshua's Mac. Rust comes from `rust-toolchain.toml`.
- `.gitattributes` gives text files the same line endings on both systems. Without it the format check would fail on Windows.
- A change to the workflow is tried first on a draft pull request. Codex does not review drafts, so this uses none of its allowance.

## D27. Name and version: one definition, and tests that guard it (2026-12-21)

- The product name and the version are both defined in `src-tauri/tauri.conf.json`, as `productName` and `version`. This extends D24, which covered the name.
- The name is written nowhere else in the code. The window title and the line of text in the window both read it from the definition. A test fails if the name appears in any other tracked file, apart from documents and images.
- The version has to be repeated in four files that their tools require: `package.json`, `package-lock.json`, `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock`. A test fails, and names the file, if any of them differs from the definition. To raise the version, change the definition, then change the copies the test names.
- The final rename (spec question Q1) is a change to one line.

## D28. What the header check covers (2026-12-21)

This carries out D5. Joshua approved the exemption rule and asked for the metadata test on 2026-12-21, during task T0.1-07.

- `npm run headers` checks every file Git tracks or would track, and is part of `npm run check`. It fails and names the file if a source file does not start with the three D5 lines. The year may be any year, because it is the year the file was created. The author, the license and the pointer to `NOTICE` must match exactly.
- The list of what counts as a source file is in `scripts/headers.ts` and nowhere else. Today it is:
  - `.ts`, `.tsx`, `.js` and `.rs` files, with `//` comments.
  - `.toml` and `.yml` files, and `.gitattributes`, `.gitignore` and `.prettierignore`, with `#` comments.
  - `.html` files, with the three lines inside a comment that opens on line 1.
- A file with no header is exempt only by its exact path, and only if it cannot hold a comment, is rewritten by a tool, or is a legal text: `package.json`, `package-lock.json`, `tsconfig.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.lock`, the five icon files under `src-tauri/icons/`, `LICENSE` and `NOTICE`.
- Markdown documents (`.md`) are documents, not source files, and carry no header. They name their author in their own text. This is a rule for the whole file type, not a list of names. It is the one choice here Joshua has not seen; it is listed for him in `docs/PROGRESS.md`.
- Any other file fails the check as undecided. A new kind of file, a new JSON file or a new image needs a line in `scripts/headers.ts` before it can be committed.
- `package.json` cannot carry the header, so it names the author and the license in its own `author` and `license` fields. `src-tauri/Cargo.toml` does the same in `authors` and `license`, as well as carrying the header. A test fails if any of the four is missing or differs from "Joshua Walderbach" and `GPL-3.0-or-later`.
- The scripts are TypeScript run directly by Node 26, which needs no extra package.

## D29. The dependency license check and the allowed list (2026-12-21)

Made during task T0.1-08. Two points in it are for Joshua to confirm and are listed in `docs/PROGRESS.md`.

- `npm run licenses` is part of `npm run check`. It reads every npm package from `package-lock.json` and every Rust crate from `cargo metadata`, which follows `src-tauri/Cargo.lock`. Both cover every platform, not only the one the check runs on. Today that is 215 npm packages and 378 crates.
- A dependency fails if it states no license, if its license expression cannot be read, or if the expression is not met by the allowed list. With "OR", one allowed choice is enough. With "AND", every part must be allowed. A license with an exception counts only if that exact pair is on the list.
- The allowed list is in `scripts/licenses.ts` and nowhere else. Anything not on it fails.
  - On the Free Software Foundation's license list as compatible with the GPL, read on 2026-12-21: `0BSD`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `LGPL-2.1-or-later`, `MIT`, `MIT-0`, `MPL-2.0`, `Unicode-3.0`, `Unlicense`, `Zlib`.
  - This project's own license: `GPL-3.0-or-later`.
  - `Apache-2.0 WITH LLVM-exception`. The Foundation's list does not name it. It is Apache-2.0 with an added permission, so it allows whatever Apache-2.0 allows. One crate needs it: `target-lexicon`, used while building.
  - `BlueOak-1.0.0`. The Foundation's list does not name it. It is a short permissive license. Two npm packages need it, `minimatch` and `@isaacs/nonrecursive-glob-match`. Both belong to the lint tools and are not part of the app.
  - `CC-BY-4.0`. The Foundation lists it for works other than software and, as far as the page could be read, as compatible with the GPL. One npm package needs it: `caniuse-lite`, a table of browser data used by the build tools and not part of the app.
- The last three entries are a judgement, not a reading of the Foundation's list. Joshua should confirm them.
- To add a license: check it against the Foundation's list, add it to `scripts/licenses.ts`, and record it here in a new entry.
- This replaces one line of D21, which named `cargo-deny` 0.22.3 for the Rust side and left the npm tool open. No tool is installed instead. The check is a script in this repository that uses only Node and Cargo, which the build already needs. Reasons: one rule and one list for both halves of the app; nothing to install outside the repository folder, which agents may not do; and no added dependency whose own license would need checking. What is given up: `cargo-deny` can also check for security advisories and banned crates. That is not part of this task. If it is wanted later it goes in `docs/IDEAS.md` first.
- The check trusts the license each package states about itself. It does not read license files.

## D30. Two tiers of allowed licenses (2026-12-21)

Joshua decided this on 2026-12-21. It changes the allowed list in D29. The rest of D29 stands, and Joshua confirmed it: the check is a script in the repository and `cargo-deny` is not used. He also confirmed the rule in D28 that Markdown documents carry no header.

- The allowed list is now two lists, both in `scripts/licenses.ts`.
  - Allowed in the app, and for tools: every license in D29's first two groups, and `Apache-2.0 WITH LLVM-exception`.
  - Allowed for build tools only: `BlueOak-1.0.0` and `CC-BY-4.0`.
- The license check fails if a dependency under a tools-only license would be part of the app. A test covers this for both licenses.
- What counts as part of the app:
  - An npm package, unless `package-lock.json` marks it `dev`, which npm does only when nothing the app needs depends on it. Today 4 of 215 count: the app itself, `react`, `react-dom` and `scheduler`.
  - A Rust crate that the app reaches through ordinary dependencies alone. A crate reached only through a build dependency or a test dependency is a tool. Today 356 of 378 count.
  - Where there is doubt the stricter reading is used. Crates that write code while the app is compiled count as part of the app.

## D31. Secret scanning (2026-12-21)

Joshua approved the scanner and the job name on 2026-12-21, during task T0.1-09.

- The workflow is `.github/workflows/secret-scan.yml`. Its one job is named "Secret scan". Branch protection requires it by this name, so the name does not change.
- It runs on every push to any branch and on every pull request, and scans every commit on every branch, not only the newest.
- The scanner is `gitleaks` 8.30.1, MIT, with its default rules. It is downloaded from its GitHub release and checked against the SHA-256 checksum published with that release before it runs. A download that does not match stops the job. The version and the checksum are two lines at the top of the job and change together.
- The official gitleaks action is not used. It needs a license key for organization accounts, and a pinned download does the same work with nothing to sign up for.
- The job runs on `ubuntu-24.04`, which starts fastest. It needs nothing from macOS or Windows.
- Anything the scanner finds is hidden in the log, so a run cannot itself publish a secret.
- The scanner is not installed on anyone's machine and is not part of `npm run check`. For a local run, download the same release into a scratch folder outside the repository. A local scan of the folder, rather than of the history, also reads ignored build output and reports two false alarms in Rust build files. The history scan is the one that counts.
- GitHub's own secret scanning and push protection are also on, turned on by Joshua on 2026-12-21. They are a second, separate guard.

## D32. More tools-only licenses and one named exception (2026-12-21)

Joshua approved all of this on 2026-12-21, during task T0.1-10. It adds to D30.

- Three licenses join the tools-only tier. Each is needed by one package that the UI test tools bring in, and none of those packages is part of the app.
  - `PSF-2.0`, for `argparse` 3.0.5, needed by the test framework mocha.
  - `CC-BY-3.0`, for `spdx-exceptions` 2.5.0, a data list needed by the WebdriverIO command line tool.
  - `CC0-1.0`, for `spdx-license-ids` 3.0.24, a data list needed by the same tool.
- A new kind of entry: a named exception. It allows one exact package and version that states no license in its package data, as a build tool only. The list is `EXCEPTIONS` in `scripts/licenses.ts`. Each entry carries its reason.
  - `css-value` 0.0.1, from npm. Its `package.json` has no license field. Its `Readme.md` ends with the full text of the MIT license. `webdriverio` needs it.
- An exception does not cover another version, a package that would be part of the app, a Rust crate of the same name, or a package that states a license that is not allowed. Tests cover each case. A new version of `css-value` fails the check until someone looks at it.
- A new exception needs Joshua's approval and a new entry here.
- The license check now runs `cargo metadata` with every optional feature on, so the crates that only the UI test driver brings in are checked too. They are held to the rules for the app, the stricter case, and all pass. The count is now 587 npm packages and 397 crates.

## D33. The UI test (2026-12-21)

Made during task T0.1-10. This carries out D20.

- `npm run test:ui` builds the app for the tests and runs WebdriverIO against the real app. The tests are in `ui-tests/`, the settings in `wdio.conf.ts`. Both GitHub jobs run it and keep its screenshot. It is not part of `npm run check`, because it opens a window.
- Packages, all MIT and all exact: `@wdio/cli`, `@wdio/local-runner`, `@wdio/mocha-framework` and `@wdio/spec-reporter` 10.2.0, `@wdio/tauri-service` 2.0.0, and the Rust crate `tauri-plugin-wdio-webdriver` 2.0.0.
- The driver is the embedded one, built into the app, as D20 chose. It worked on macOS at the first attempt. The build plan's fallback is not needed.
- The driver lets another program control the app, so it must never reach users. Three guards:
  - It is an optional Cargo feature, `ui-test`. Only `npm run build:ui-test` turns it on. A test reads Cargo's own list of what an ordinary build contains and fails if the driver is on it.
  - A release build with the feature on does not compile.
  - The driver starts only when the test runner names a port for it.
- The helper plugin `tauri-plugin-wdio` is not used. It would have to be imported by the interface itself, which would put test code in the app. Without it the tests read the page with `browser.execute` instead of finding elements, because each element lookup would wait five seconds for that plugin.
- To read the real window's title, the test build is given two things the app does not have: Tauri's interface switched on in the page, and the right to read the window title. Both are in `src-tauri/tauri.ui-test.conf.json`, which only `npm run build:ui-test` uses. Tests fail if that file grants anything more, or if the app's own settings gain either. This means the test build differs from the app by exactly that file and the driver.
- `npm run build:ui-test` writes to the same place as `npm run build:app`. Whichever ran last is the build on disk. Neither is ever given to users.
- npm does not run the install scripts of the browser driver packages that WebdriverIO brings in, and the embedded driver does not need them.

## D34. Installers from the GitHub runs (2026-12-22)

Made during task T0.1-11. This carries out D22 and D23.

- The workflow is `.github/workflows/installers.yml`. It runs for every pull request and for every tag that starts with `v`. Its jobs are named "Installer for macOS" and "Installer for Windows".
- macOS gets a disk image for Apple Silicon. Windows gets a setup program for x64, the NSIS kind, which is one file and needs no extra tool on the user's machine. Tauri can also make an MSI package; it is not built, and adding it later is one line.
- Each job builds on a machine with the right processor, so nothing is cross-built. The list of platforms is in two places that are changed together: the list of jobs in the workflow, and `INSTALLERS` in `scripts/installers.ts`. Adding a platform is one line in each.
- After the build, `node scripts/installer.ts check` fails unless the build wrote exactly one installer and its file name carries the product name and version from `src-tauri/tauri.conf.json` and the right processor. The run then keeps the installer for download. GitHub keeps such files for 90 days.
- The installers are release builds with no test feature. They are not signed. macOS and Windows will warn about them until signing is set up in stage 0.11.
- No command in `package.json` can build an installer, and a test fails if one is added. The only place that asks Tauri for an installer is the workflow.
- The installer jobs are not required by branch protection. They are slow, and a pull request that breaks the installer still shows a failed job. Joshua can require them if he wants; the names will not change.

## D35. Claude Code settings for unattended work (2026-12-22)

Made during task T0.1-12. Joshua must approve these settings on the pull request before it merges.

- The settings are in `.claude/settings.json`, which every Claude Code session in this repository loads. They have three parts: commands that may run without asking, things that are blocked, and a guard that reads every shell command before it runs.
- Nine files are protected, meaning an agent may not change them by any route: `docs/SPEC.md`, `docs/BUILD_PLAN.md`, `LICENSE`, `NOTICE`, `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json`, `scripts/agent-guard.ts` and `scripts/agent-guard-hook.ts`. The first four are the documents that define the work. The next two are the rules agents follow. The last three are what holds agents to the rules, so an agent cannot loosen them. A change to any of them is made by Joshua, or written by an agent as a patch that Joshua reads and applies himself.
- Blocked by Claude Code's own rules: editing any of the nine protected files with the file tools; the plain forms of a push to `main`, a forced push, a change to repository settings, a merge with the administrator option, and administrator commands. The mode that skips all permission checks is switched off.
- The guard is `scripts/agent-guard.ts`, run by `scripts/agent-guard-hook.ts`. Claude Code's block rules for shell commands match only the plain form of a command and its documentation says so: an option in another place gets past them. The guard reads the words of the command instead. It refuses:
  - a push that names `main`, a push of everything, a forced push in any spelling, a push from `main` that does not say what it pushes, and a push with any option the guard does not know, because such an option could change what the push means;
  - `gh` commands that change repository settings, secrets, variables or rules, that switch a workflow on or off, or that read or change the GitHub sign-in;
  - a GitHub request through `gh api` that changes anything other than a comment on a pull request or issue;
  - a merge with the administrator option;
  - shell commands that change or remove a protected file;
  - a patch that changes a protected file, and any patch the guard cannot read, such as one that arrives through a pipe;
  - a Tauri build that would make an installer (D23);
  - administrator commands.
- The guard also approves three kinds of command outright, when the command is a single plain command it has read in full: a push it has not refused, a pull request merge without the administrator option, and a `gh api` request it has not refused. These cannot be written as allow rules, because an allow rule loose enough to cover them would also cover stop list actions.
- If the guard cannot read its input it refuses the command.
- The sandbox for shell commands is on, as Joshua decided on 2026-12-22. Outside the repository folder a shell command may write only to a temporary folder and to the build tools' own folders, `~/.cargo`, `~/.rustup` and `~/.npm`. A command the sandbox stops may not be tried again outside it, and if the sandbox cannot start, commands do not run. `gh` and the git commands that talk to GitHub run outside the sandbox, as Claude Code's documentation advises on macOS; they still pass through the guard. The settings took effect in the running session without a restart.
- Limits, stated plainly:
  - The guard is a seat belt, not a wall. A command written to hide what it does, for example one that builds its text at run time, can get past it. Branch protection on GitHub is what actually stops a push to `main` or a merge with failing checks.
  - The guard reads the whole command line, so it also refuses a harmless command that only mentions a refused one, such as text written to a file by a shell command. The file tools are not affected.
  - The sandbox covers shell commands only. Claude Code's file tools are not inside it.
  - Tried under the sandbox on 2026-12-22: `npm run check` passes. `npm run build:app` and `npm run test:ui` fail, because the sandbox refuses the file watching that the Tauri build tool starts, and an app with a window does not start inside it. Until the settings change, those two commands work only when Joshua runs them. What to allow is listed for him in `docs/PROGRESS.md`.
  - The list of allowed network addresses is not a hard limit in every mode. In the mode this session ran in, a request to an address not on the list went through. Claude Code's documentation says the list is enforced without exception only in the mode that refuses anything not allowed, or by a setting that a repository cannot set and only the user's own settings can.
  - The allow list applies only after the folder is trusted in Claude Code. The block rules and the guard apply at once.
- The settings do not choose a permission mode. An unattended run should be started in the mode that refuses anything not allowed, rather than asking.

## D36. What runs on this machine, where the network list lives, and a tighter guard (2026-12-22)

Decided by Joshua on 2026-12-22, after the sandbox was tried. It changes parts of D35.

- **Every build and test command stays inside the sandbox.** None is added to the list of commands that run outside it.
- **The UI test runs only in the GitHub runs**, like installers (D23). `npm run test:ui` and `npm run build:ui-test` are off the allow list. The app opens a window, and a program with a window does not start inside the sandbox.
- **The local build check is `npm run build:local`.** It builds the interface and then runs `cargo build` directly, with the feature that puts the interface into the app. It works inside the sandbox. `npm run build:app` uses the Tauri command line tool, which watches files, and the sandbox refuses that, so it too is for the GitHub runs only and is off the allow list. The GitHub runs are unchanged: they still build with the Tauri tool and run the UI test on both systems.
- **The list of allowed network addresses lives in Joshua's own Claude Code settings** (`~/.claude/settings.json`), not in the repository. Why: the list is a hard limit only with `sandbox.network.strictAllowlist`, and Claude Code accepts that setting only from the user's own settings. Once it is on, Claude Code ignores any list in a repository's settings; this was seen, not only read: with the strict setting on and the list only in the repository, all seven addresses were refused. With the seven in Joshua's settings, they pass and an address off the list is refused. The seven are `github.com`, `api.github.com`, `registry.npmjs.org`, `crates.io`, `index.crates.io`, `static.crates.io` and `static.rust-lang.org`. The repository's settings no longer carry a list. Anyone else who works here with an agent needs the strict setting and the list in their own settings.
- **The guard fails closed.** Claude Code's documentation says a guard that crashes, is missing or runs out of time does not stop the command unless the settings say so. The settings now say so in two ways: `onFailure` set to `block`, which needs Claude Code 2.1.295 or later (2.1.352 is installed), and a command that ends with exit code 2 whenever the script fails, which works in any version.
- **The sandbox also refuses writes to the nine protected files.** Claude Code already applies the block rules for editing to commands in the sandbox: on 2026-12-22 the system reported all nine as not writable from a sandboxed command, and ordinary files as writable. The settings now also name the nine under `sandbox.filesystem.denyWrite`, so the protection does not rest on that link alone.
- **The guard is tighter in four places.**
  - A protected file is known by its name alone, without its folder, so `cd docs` followed by a change to `SPEC.md` is refused, and so is the same through `git -C` or a patch applied with a folder option. Any file with one of those nine names, anywhere, is treated as protected. That refuses a little too much, which is the safe side.
  - A push is refused if a name in it holds a wildcard, or ends in a colon, which means every branch with the same name on both sides. Codex found this gap on pull request 14.
  - A push is refused if git is given any option before the word `push`, because such an option can change which branches a plain push sends.
  - The word "patch" counts as the patch program only where a program can run: as the first word of a command, or after words that only lead into a command, such as `env`, `xargs` or `bash -c`. Before this, a commit message that used the word was refused.
- **Guard findings that something stronger already covers are answered, not fixed at once** (Joshua, 2026-12-22). When Codex finds a gap in the guard that branch protection on GitHub or the sandbox already closes, the agent answers the finding with that reason, lists it under "Needs Joshua's review" in `docs/PROGRESS.md`, and saves the fix as a file in `docs/pending/`. Joshua applies the saved fixes together, the next time he changes protected files. The first is `docs/pending/guard-push-names.diff`, with its tests beside it: Codex's third review found that `HEAD:heads/main`, a short form git reads as `main`, is not refused. The fix turns the check around, so that a push may go only to `origin` and name only a task branch, a version tag or `HEAD`.
- Limits, stated plainly:
  - Until that fix is applied, the guard does not refuse a push that names `main` by a short or roundabout form. Branch protection refuses the push itself.
  - The narrowing for "patch" works from a list of lead-in words. A wrapper program that is not on the list would hide the patch program from the guard. The sandbox's refusal of writes to the protected files does not depend on the guard.
  - A push can still be redirected by a git setting stored in the repository beforehand. Branch protection on GitHub remains the wall.
  - `onFailure` could not be tried live, because that would mean breaking the guard on purpose. The exit code route is covered by a test.

## D37. Joshua revised the spec and the build plan at the end of stage 0.1 (2026-12-22)

- Joshua wrote corrected copies of `docs/SPEC.md` and `docs/BUILD_PLAN.md` and placed them in the working tree himself. He authorized these two edits. The agent did not write or change either file; it committed them as placed, in the pull request for T0.1-13. Both files remain protected.
- His reasons: the two documents now record what stage 0.1 changed, and they add a plain chat screen at the end of stage 0.2.
- What changed in the spec:
  - Its status is "approved 2026-12-20, revised 2026-12-22".
  - F-PLAT-1 names the platforms: macOS on Apple Silicon and Windows on x64 (D22).
  - Out of scope for 1.0: an installer for Intel Macs and a native installer for Windows on ARM. Nothing in the code may rule them out later.
- What changed in the build plan:
  - Section 2 records the outcome of the technology checks: the engine's client package is the source of truth for its interface, the UI test drives the real app on both systems in the GitHub runs only, and a new row names what confines an agent (the sandbox, the guard and branch protection).
  - The task cycle's local step is `npm run check` and `npm run build:local` (D36). A finding answered instead of fixed goes on the "Needs Joshua's review" list.
  - Three new rules: cancelled runs are re-run up to three times; the nine protected files are changed only by Joshua, with `git fetch origin main:main` before switching to `main` afterwards; sandboxed commands reach only the addresses in Joshua's own settings.
  - The stop list names the nine protected files, forbids working around the sandbox, the guard or a refused command, forbids weakening a required check, and words the license rule to match the two lists of D30.
  - Stage 0.2 ends with one plain screen where Joshua types a message, picks one of two agents, and sees the reply and its token count from the bundled engine. Before the stage starts, Joshua adds the engine's download address to his network list.
  - Section 9 records that branch protection was turned on during stage 0.1, and lists Joshua's standing tasks for protected files and the network list.
- Read back on 2026-12-22 to match section 9: the required checks on `main` are "Checks on macOS", "Checks on Windows" and "Secret scan".
- Codex is expected to flag these edits under the rule against editing the spec and the build plan. The answer is this entry, and the finding goes on the "Needs Joshua's review" list.

## D38. Stage 0.2: Joshua's decisions before the work starts (2026-12-23)

All decided by Joshua on 2026-12-23, after reading the task list for stage 0.2.

- **The task list stands**, with the change below.
- **The engine files come from npm.** The packages `@opencode/cli-darwin-arm64` and `@opencode/cli-windows-x64`, exactly 2.6.6, MIT, from `registry.npmjs.org`, which is already on the network list. No address is added. The same files on the GitHub release would have needed `release-assets.githubusercontent.com`.
- **Two exact commands may add packages without asking.** The allow list gained one rule for the two engine packages and one for `@opencode/client` 2.6.6, each naming the package and the version and switching off install scripts. Joshua applied them himself, with the guard fix that had been saved in `docs/pending/` (D36): a push may now go only to `origin` and name only a task branch, a version tag or `HEAD`.
- **The real dollar check moves to stage 0.4.** Joshua has monthly plans and no per-token key. Task T0.2-09 leaves stage 0.2 and joins stage 0.4, where the key screens are built. The stage 0.2 tag does not wait for it. Spec question Q4 stays open until then. The build plan still lists the check under stage 0.2; `docs/pending/build-plan.md` holds the change for Joshua's next edit of the protected files.
- **The chat screen of T0.2-10 uses OpenAI through Joshua's ChatGPT plan sign-in, not a key.** The two agents use `openai/gpt-6.3-astra` and `openai/gpt-6.1-terra`. With a plan sign-in the engine reports every cost as 0 and still counts tokens (spec section 4), so the screen shows tokens.
- **A known exception to "secrets in the keychain or in memory only", until stage 0.4.** A plan sign-in is stored by the engine itself, in a file inside the engine's data folder. Joshua accepts that file, in the app's own engine folder, for stage 0.2 and 0.3. The limits: Joshua signs in himself with one command; the app never reads, copies, moves or shows that file; and nothing from it appears in a log, a setting or an error message. T0.2-10 has a test for this. Stage 0.4 decides where sign-ins and keys live for good.
- **Agreed for later:** when the app needs a per-token key before the key screens exist, it reads one named keychain entry and nothing else.
- Found while preparing this, with the OpenCode 2.6.6 on Joshua's Mac, reading help only:
  - The engine keeps its files under the folders named by `XDG_DATA_HOME`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME` and `XDG_CACHE_HOME`. Pointed at a temporary folder, it used that folder. Seen on macOS only.
  - Without that, the engine cannot even print its version inside the sandbox, because it first opens a log file under `~/.local/share/opencode`.
  - Sign-in is `opencode auth login [target]`. The exact line for the bundled engine is given to Joshua once T0.2-02 has fixed the engine's folders.

## D39. How the engine gets inside the app (2026-12-23, task T0.2-01)

- **Source.** Two optional npm dependencies, each pinned to exactly 2.6.6: `@opencode/cli-darwin-arm64` and `@opencode/cli-windows-x64`. npm installs only the one for the system it runs on. Each package holds one program and its `package.json`, and runs no install script. `package-lock.json` records a SHA-512 checksum for each package.
- **Placing.** `scripts/place-engine.ts` copies the program for the current system to `src-tauri/binaries/`, under the name Tauri expects for a program that ships with the app (`opencode-aarch64-apple-darwin`, `opencode-x86_64-pc-windows-msvc.exe`). That folder is not committed. It runs at the start of `npm run build`, which every build and check command already runs, so no new command was needed.
- **Checksums.** The script copies nothing unless the program's SHA-256 checksum is the one recorded in `scripts/engine.ts`, and it removes a wrong file already in place. Taken on 2026-12-23 from the packages on `registry.npmjs.org`:
  - macOS, Apple Silicon: `6cf372013e95085a93ebfad70addd126c32fa7c4792d3c933021fb38f158756f`, 235,042,336 bytes.
  - Windows, x64: `0288c42bedd7c7694e382157f9cbb1b1ea98881b90247ba6c993eed02539cb9b`, 273,736,584 bytes.
  - A new engine version means new checksums. Only Joshua changes the version (AGENTS.md).
- **In the app.** `src-tauri/tauri.conf.json` lists `binaries/opencode` under `bundle.externalBin`. Tauri puts the program beside the app's own program in every build and inside every installer.
- **The installer check** now refuses an installer smaller than 50 MB, because one that small cannot hold the engine. Without the engine the installers were about 2 MB. Their size with the engine is written in the log of `docs/PROGRESS.md` once a GitHub run has built them.
- **The version check.** A test places the engine and runs it with `--version`. It answers `opencode v2.6.6`. The test gives the engine folders of its own through the four `XDG_*_HOME` settings (D38).
- **License.** Both packages are MIT, and the license check counts them as part of the app. The MIT notice of OpenCode must be shown with the app. That is the "Licenses" screen of F-PLAT-2, built in a later stage; until then no installer is given to anyone but Joshua.

## D40. How the app starts and stops the engine (2026-12-23, task T0.2-02)

- **Server mode.** The app runs the engine as `opencode serve --hostname 127.0.0.1 --port <a free port>`. The engine's answer to `/api/info` lists the one address it listens on, and a test checks it is that address and that the machine's outside address does not answer.
- **Its own folders.** The engine is given the four `XDG_*_HOME` settings, all inside the app's data folder under `engine/`, and works in `engine/work`. On macOS that is `~/Library/Application Support/io.github.8bits1beard-io.agents-app/engine/`. A test tells the engine that an empty folder is the user's home and checks the folder stays empty.
- **A supervisor between the app and the engine.** The engine does not stop when its input closes (tried), and the standard library has no way to tie a child's life to its parent on both systems. So the app starts its own program a second time with the argument `--engine-supervisor`. That copy starts the engine, then waits for the line from the app to close, and stops the engine when it does. The operating system closes that line however the app ends: quit, window closed, failure, or stopped by force. The app also stops the engine itself when it exits normally. This needed no new dependency.
  - Not covered: if the supervisor itself is stopped by force while the app lives on, the engine keeps running until the app is next started. Nothing in the app does that.
- **The password.** The engine protects `/api/` with a user name, `opencode`, and a password, sent as HTTP Basic. How the app gets that password changed in T0.2-04: see D42, which replaces what T0.2-02 first built (the app made a password and handed it to the engine in its environment).
- **The engine must not replace itself.** The supervisor sets `OPENCODE_DISABLE_AUTOUPDATE=1`. Not yet shown: that this setting is honoured. T0.2-03 refuses any other version in any case.
- **An engine that ends by itself is noticed.** The supervisor ends when the engine does, and the app asks about the supervisor each time the interface asks for the status. The status then says "failed", not "running".
- **What the engine reaches when it starts.** Left alone, with no model in use, it tries one address, `models.opencode.ai` on port 443, to fetch a model list; seen in the sandbox, which refused it. The app switches that off with `OPENCODE_DISABLE_MODELS_FETCH=1`, because the app reaches the network only where the user chose it. With the setting on, the sandbox reported no attempt at all, and the engine started and answered the same. Whether the model list is ever fetched, and when the user is asked, is for Joshua (see "Waiting on Joshua"). Nothing was added to the network list.
- **Tests that start the engine run inside the sandbox**, on this machine, in about two seconds.
- **Dependencies.** `serde` 1.0.230 and `serde_json` 1.0.157 are now named in `src-tauri/Cargo.toml`. Both were already part of the app through Tauri, at these versions, with licenses already on the allowed list. (`getrandom` was named too until D42 made it unnecessary.)
- **What the interface is told:** a command `engine_status` returns the state, the version and, after a failure, the reason. A test holds it to those three fields.

## D41. Refusing the wrong engine version, and how the interface asks the backend (2026-12-23, task T0.2-03)

- **Where the check is.** `Engine::start` reads the version from the engine's first answer. If it is not exactly `2.6.6`, the engine is stopped and no engine is handed back, so nothing in the app can start a session on it. The comparison is exact: `2.6.60`, `v2.6.6` and `2.6.6-beta` are refused.
- **The message** names both versions, and says that the engine was stopped, that no session was started, and that installing the app again puts the right engine back. The backend writes it; the interface shows it as an alert.
- **One definition of the version.** `ENGINE_VERSION` in `scripts/engine.ts` and in `src-tauri/src/engine.rs`. A Rust test reads the script and fails if the two differ. The UI test imports the script's value.
- **The stand-in engine of the task list is the real engine held against a version it does not have.** A test starts the real engine while requiring version `9.9.9`. To the app the case is the same as a wrong engine: the version reported is not the one required. A separate stand-in program would have meant a second program inside the app's package, built only for tests.
- **How the interface calls the backend: a judgment call by the agent, for Joshua to confirm.** The interface now has to ask the backend one thing, the engine's status. There were three ways:
  1. Tauri's JavaScript library, `@tauri-apps/api`. The usual way. It is a new dependency, and no command on the allow list adds it.
  2. Switch on `withGlobalTauri` in the app's settings. A test from stage 0.1, "the app's own settings give the interface no access to the backend", forbids that, and the test was left as it is.
  3. Call `window.__TAURI_INTERNALS__.invoke` directly. That is the function the library itself calls. Tauri gives it to every page of the app whatever the settings say.
  - The agent chose the third, in one function, `readEngineStatus` in `src/engine.tsx`. No setting changed and no capability was added: the app's settings still grant the interface none of Tauri's own features, only the app's own command. The cost: the name is Tauri's internal one and could change in a later Tauri version. Tauri is pinned exactly, and the UI test of the real app fails if the call stops working.
  - If Joshua prefers the library, it is one allow rule and a small change. It is listed under "Waiting on Joshua" as not urgent.

## D42. How the engine's password stays private (2026-12-23, task T0.2-04)

What engine 2.6.6 offers, found by trial:

- It protects everything under `/api/` with HTTP Basic: user name `opencode` and a password. Without the password, or with a wrong one, it answers 401.
- **Left alone it makes a new password at every start and prints it once**, on its standard output, as the line `server password <value>`. It writes that password to none of its files.
- **Given a password** in the setting `OPENCODE_SERVER_PASSWORD` it uses that one and prints none. That password is not written to its files either.
- **The pairing flow** (`POST /api/pair`) needs the password first. It answers with a single-use code that lasts 300 seconds, for handing access to another program such as a browser. The app is the engine's only client and already holds the password, so it has no use for pairing. It is not used.

What the app does:

- **The engine makes its own password.** The supervisor reads what the engine prints, passes the one password line to the app, and throws the rest away. Only the supervisor can read the engine's output, and only the app can read the supervisor's. So the password is in the memory of three programs (the engine, the supervisor for a moment, the app) and nowhere else: no file, no log, no setting, no command line, no environment.
- **Why not hand the engine a password, as T0.2-02 first did.** A program's environment can be read by other programs of the same user, and the engine hands its environment to every command it runs, which later means commands that agents run. The engine offered a way to avoid both, so the app takes it. The supervisor also removes `OPENCODE_SERVER_PASSWORD` and `OPENCODE_PASSWORD` from what the engine inherits, in case the user has one set.
- **A new password at every start.** A test shows the old one stops working.
- **Errors.** The password is held in a type that prints as `<hidden>` and gives its value only to the code that builds a request. No message the app writes is built from it. The interface is never given it: the status it receives has three fields and a test holds it to those.

The tests, with the real engine: a request with no password or a wrong one gets 401 on three paths; after a start, a request and a stop the password is in no file under the app's folders, including the engine's log and database; and, in the GitHub runs on macOS, what the operating system shows other programs about the engine and the supervisor (their command lines and environments) does not hold it.

What the app cannot close:

- **A program running as the same user that is allowed to read another program's memory** can find the password in any of the three programs. Nothing an app can do prevents that; the operating system decides who may.
- **The engine itself is open to every program on this machine that knows the password**, and only to those. It listens on 127.0.0.1, so other machines cannot reach it, but other programs of other users on the same machine can reach the port. They get 401 without the password.
- **The port accepts plain HTTP.** Traffic between the app and the engine stays inside the machine. A program able to watch this machine's internal traffic, which needs administrator rights, could read the password from a request.
- Not checked on Windows: what other programs can see of the two processes. The design is the same there, and nothing is put on a command line or in an environment on either system. The other tests run on both.

## D43. The stand-in model, and three more things the engine does when left alone (2026-12-23, task T0.2-05)

The stand-in:

- **The interface.** Engine 2.6.6 accepts a provider the user adds in its settings file, under `provider`, with `npm` set to `@ai-sdk/openai-compatible`, a `baseURL`, and a list of `models`, each with a `cost` (dollars for a million tokens, `input` and `output`) and a `limit`. It then sends `POST <baseURL>/chat/completions` and reads the reply as server-sent events, with the token counts in a last event. That provider code is inside the engine program; nothing was downloaded.
- **What the stand-in is.** `scripts/test-support/stand-in-model.ts`: a small server on 127.0.0.1 that offers two models, `standin/alpha` and `standin/beta`. Each streams its own fixed reply in six pieces and reports its own token counts, and the test settings give each its own price. It keeps a record of every request, so a test can see exactly what the engine sent a model.
- **It is for tests only.** A test fails if the app's source, the backend's settings or the built interface refer to it.
- **Shown:** the real engine, pointed at the stand-in, completes a request on each model with no network: in the sandbox, with no refused request reported. The engine sends two requests for a first message: one to answer it and one to give the conversation a title.
- For now the tests reach the engine as a command (`opencode run --standalone`). T0.2-06 replaces that with the client and the app's own engine.

Found with it, and fixed, because the stand-in shows what the engine sends:

- **Left alone, the engine sends the user's own Claude Code files to the model.** With a pretend home folder holding `~/.claude/CLAUDE.md` and a skill under `~/.claude/skills/`, both turned up in the request. The app now sets `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=1` and `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS=1`, and a test with marked files checks that nothing from them reaches the model. The app's agents get only what the user gives them in the app. No prompt had been sent by any merged version of the app before this.
- **Left alone, the engine offers ten models hosted by its makers that need no key** (the `opencode/...` models). A prompt sent to one would go to their servers. The app sets `OPENCODE_DISABLE_FREE_MODELS=1`; the engine then lists only the providers in its settings.
- The app now sets five switches on the engine. One list in the Rust code, one in the test support, and a test that fails if they differ.
- Still to look at in T0.2-07: the engine also watches for `AGENTS.md` and `CLAUDE.md` in the folder it works in. For a project folder that is expected. The folder the app starts it in is the app's own and holds neither.

## D44. Where the engine's client runs, and how it reaches the engine (2026-12-23, task T0.2-06)

- **The client runs in the interface.** `@opencode/client` 2.6.6 is a JavaScript package, and the screens that will use it are in the interface. It is the only way the app talks to the engine about sessions (D17). It brings four packages with it, all MIT: `@opencode/protocol` and `@opencode/schema` 2.6.6, `effect` 4.1.0 and `@standard-schema/spec` 1.1.0.
- **The interface is never given the engine's address or its password.** The client accepts a `fetch` of the caller's own. The app gives it one (`src/engine-fetch.ts`) that hands each request to the backend as a method, a path and a body, through three commands: `engine_open`, `engine_read` and `engine_close`. The backend adds the address and the password, sends the request, and hands the reply back in pieces as the interface asks for them, so a reply that streams is seen as it arrives. Nothing is stored anywhere: the password stays where D42 put it, in the backend's memory.
- **Why not hand the address and password to the interface.** That was the other choice. It would put the password in the web view's memory, need the engine to accept requests from the app's pages, and need the app's content rules loosened to let the interface reach a network address. With the relay, the content rules stay as they are (`default-src 'self'`), and the interface still needs no permission to reach the network.
- **What the relay passes on.** Only `GET`, `POST`, `PUT`, `PATCH` and `DELETE`, only to paths under `/api/`, and only paths made of plain visible characters, so nothing in a path can add a line of its own to the request. `/api/pair`, which gives out a code that lets another program use the engine, is refused: the app has no use for it. At most 64 replies are open at once. Every open reply is closed when the app ends.
- **Pieces are asked for, not pushed.** The interface asks for the next piece and the backend answers when there is one. Tauri has a way to push data to the interface, but using it needs Tauri's JavaScript library, which is not a dependency (D41). Asking needs only the door the app already uses.
- **How a reply is read** (`src/conversation.ts`). The engine reports a session as a stream of events. The first event on a stream says it is connected; the prompt is sent only after that, so no event is missed. `session.text.delta` carries a piece of the reply, `session.execution.succeeded` ends it, and `session.execution.failed` or `session.execution.interrupted` fails it.
- **A reply that stops half way.** Found by trial with a stand-in that breaks off after two pieces: the engine tries again by itself, about a dozen times, each time as a new attempt with its own name, and then reports the failure. The app shows each piece as it comes, announces each new attempt so that the pieces of a failed attempt are not taken for the reply, and ends with an error that carries what had arrived. It never reports a half reply as a reply.
- **How long the engine keeps trying is not predictable.** Its waits between attempts are announced as 2 to 10 seconds, but on the development Mac they sometimes ran to 17 and 25 seconds, and the whole dozen took between 80 seconds and more than five minutes. So the code that sends a prompt takes a limit on the engine's retries. Past the limit it interrupts the session, which was seen to stop the engine asking the model, and reports the failure. With no limit given, the engine decides. What limit the chat screen uses is for T0.2-10.
- **Tests reach the real engine through a runner** (`scripts/test-support/engine-runner.ts`) that stops the engine when the test's line to it closes, which the operating system does however the test ends, and after five minutes in any case. The same runner is used for trials by hand, after Joshua's instruction of 2026-12-23 that every trial server must be stopped by the command that started it or run on a time limit.
- **Shown:** in the tests, a whole conversation with the real engine and the stand-in through the three commands, with nothing handed over that names the engine's address or carries its password. In the backend's tests, the relay against the real engine: a question, a request with a body, a stream read while open and closed from outside, and each refusal. In the UI test, the three commands in the real app on both systems.
- **Not yet shown:** the client itself running inside the real app's web view. No screen uses it yet. T0.2-10 is the first that does.

## D45. The engine never starts without the app's own permission rules (2026-12-23, task T0.2-06)

Codex's finding on pull request 23: with the prompt path in place, a prompt sent to the engine's own default agent could run a shell command without asking (D9). It was right. This part of T0.2-07 is brought forward so that no merged state has a prompt path and no rules.

- **Shown by trial with the real engine and the stand-in**, which can now ask for a tool the way a model does. With the engine's own rules, a shell command the model asked for was run and its file appeared. With one rule in the settings file, `{"action":"*","resource":"*","effect":"ask"}` under `permissions`, the engine reported `permission.asked`, the command did not run and no file appeared. The rule holds over the engine's default agent, whose own rule is `allow`.
- **The app writes that rule before every start**, as the engine's whole settings file (`config/opencode/opencode.json` inside the app's engine folder), replacing whatever was there. A file left behind that allows something does not survive a start. The file holds no secret. T0.2-07 adds the agents to the same file, each with "ask" rules of its own.
- **The app writes no rule that lets anything through.** One list in the Rust code, one in the test support, and a test that fails if they differ.
- **Nothing gives a permission yet.** When the engine asks, the code that sends a prompt stops the session and fails the reply, saying what was asked for. A screen where the user answers such a question belongs to a later stage.
- Both tests are kept: the command is not run with the app's rules, and it is run with the engine's own. The second shows that the first fails for the right reason.

## D46. Two agents on two models (2026-12-23, task T0.2-07)

- **Where an agent lives.** In the engine's settings file, under `agents`, by name, with a `model` written as "provider/model", `mode` set to `primary` and its own `permissions`. `default_agent` names the one a new session gets. Found in the engine's own schema package and shown by trial.
- **What the app writes.** For every agent: its model, and one rule, ask about everything. That is on top of the same rule for the whole engine (D45). No rule that lets anything through is written. A name or a model that is not made of letters, digits and `-`, `_`, `.`, `/` is refused, and so are two agents with one name, so nothing in a name can add settings of its own.
- **The two agents of stage 0.2** are `first` on `openai/gpt-6.3-astra` and `second` on `openai/gpt-6.1-terra`, the models Joshua chose for the plain chat screen (D38). They are fixed in the code. Agents the user makes come in a later stage.
- **One session, two agents.** A session is opened as an agent, and `switchAgent` hands it to another from the next prompt on. The model follows the agent. In the engine's record every answer names its own agent and its own model.
- **Shown:** with the stand-in, one session answered first by `first` on one model and then by `second` on the other, and the record says so. Neither agent ran a shell command the model asked for: the engine asked, and the reply failed saying so. The engine starts with the two OpenAI agents before anyone has signed in; it then lists no provider and no model.
- **One list in Rust, one in the test support,** both held to the file `src-tauri/tests/fixtures/settings-two-agents.json` by a test each.
- **Not done here, and noted:** the engine still has its own built-in agents (`build` and others), and a session can be opened as one of them. The rule for the whole engine covers them (D45 shows `build` asking), but the app does not yet hide them. The engine's settings allow an agent to be marked `disabled`; whether to do that is for the stage that builds the agent screens.
- **Also noted for review:** the engine's interface has a call that runs a shell command in a session directly, with no model involved. Only the app's own interface can reach the engine (D44), and nothing in it uses that call. If it should be refused at the relay, that is a small change; it is listed under "Needs Joshua's review".
- **Not known until Joshua signs in:** whether the engine offers the two OpenAI models with its model list fetch off. Their names are inside the engine program, which suggests it carries a list of its own.

## D47. The plain chat screen, and a relay that passes on only what the app uses (2026-12-23, task T0.2-10)

The screen:

- **What it is.** One screen under the app's name: every message so far and what came back, a choice between the two agents with the model each uses, a place to type and a button. No styling. It appears once the engine runs. Later stages replace it.
- **One session.** The first message opens a session as the chosen agent. Later messages go to the same session, which is handed to the other agent when the choice changes.
- **What is shown.** The reply as it arrives; when it finishes, the tokens it used, added up over its steps (the engine reports them with each step that ends). A new attempt by the engine is announced and the failed attempt's pieces are taken away. An error is shown as an error, and what had arrived is shown beside it as "not a complete reply".
- **The limit on new attempts is 2** (D44 left it to this task). A failing model is then reported in well under a minute in the usual case.
- **Not signed in.** Found by trial: with no sign-in the engine starts, lists no provider and no model, accepts the prompt and then reports a failure of the kind `provider.no-route`. The screen turns that into plain words that name the model and say the engine is probably not signed in.
- **No permission can be given on this screen.** An agent that asks for one is stopped (D45).
- **The agents come from the backend** through one new command, `engine_agents`: their names and models, no secret.

The relay:

- **It now passes on only what the app uses**, by name: the engine's version, its events, opening and listing sessions, and for one session its prompt, its interrupt, its change of agent and its messages. Before, it passed on everything under `/api/` but pairing.
- **Why.** Reading the client package for this task showed how wide the engine's interface is. It can read and write files, run a shell command with no model involved, hand out what it knows of a sign-in, and change its own settings. D38 says the app must not read or copy the engine's sign-in file; with the old relay the interface could have asked the engine to do it. Nothing in the interface did. Now nothing can.
- **A session cannot bring permission rules of its own.** The engine lets whoever opens a session give it rules, `allow` included. The relay refuses a request to open a session that carries any, so the only rules are the ones the app wrote into the settings.
- **One earlier test changed, to ask for more.** It had said that a path that only looks like the pairing path is let through. It now says that path is refused too.
- This answers the second note under D46. The first, the engine's own built-in agents, stands.

The sign-in file (D38):

- **Tests.** The backend's source opens no file to read it and copies or moves none: it writes one file, the engine's settings, and makes folders. With a marked pretend sign-in in the engine's data folder, a whole session through the relay hands the app nothing that holds the mark, every request that could reach it is refused, and the files are as they were.
- **Where the engine keeps a sign-in is not known for certain**, because nobody has signed this engine in yet. The engine program names `auth.json` and `credentials.json`; the test marks both.

The UI test:

- **The real app runs against the stand-in.** The build made for the UI tests, and only that build, reads one setting from the program that starts it, naming the providers and the models to use in place of the two OpenAI models. The agents keep their names and their "ask" rules, and the setting cannot add a rule. The code that reads it is compiled only with the `ui-test` feature, which a release build refuses.

Not known until Joshua signs in: whether the engine offers the two OpenAI models, and the `openai` sign-in itself, while its model list fetch is off (D40, and Joshua's instruction to keep it off until stage 0.4). The two model names are inside the engine program. If the sign-in or the first message fails for that reason, the switch is Joshua's to decide.

## D48. The session record in the app's own form (2026-12-23, task T0.2-08)

- **What the engine keeps**, found by trial with the stand-in. A session's list of messages holds one entry of the kind `assistant` for every step, with its agent, its model and provider, its cost in dollars, its tokens (input, output, reasoning, cache read, cache write) and its times (created, first token, streamed, completed). The session itself holds a total cost and total tokens. The list comes in pages, newest first unless asked otherwise; the engine's cursor carries the order and it refuses a request that names both.
- **The cost is the price times the tokens.** With the stand-in's prices, 100 tokens in and 20 out at 1 and 2 dollars a million came back as 0.00014 dollars, and 200 and 40 at 10 and 20 as 0.0028.
- **The total is more than the steps**, as the spec's engine test found. In the trial the difference was exactly one more answer from the first model, 100 tokens in and 20 out: the engine asks a model for the session's title, and that is in the total and in no step. The app keeps the total as the engine reports it and reports the difference beside it as the engine's overhead. A difference below zero would be passed on as it is.
- **A step that failed** is in the record with an error and with no cost and no tokens. The app reads it as a failed step with no usage, which is not a usage of zero. The same holds for a step that has not ended. A finished step must report both.
- **Nothing is guessed.** A field that is missing or of the wrong kind refuses the whole record with an error that names the step and the field and repeats nothing the engine sent. A cost must be a number of zero or more; a token count must also be whole.
- **Where it lives.** In the interface, `src/record.ts`, beside the client (D44). It reads the list and then the session, so the total is never older than the steps.
- **The relay passes on one more request**: a read of one session by its name, for its total. Nothing else about a session by its name is passed on; removing or changing one is refused (D47).
- **Not covered.** The stand-in reports no reasoning or cache tokens, so those are read from the engine as zero in the engine tests and with other values only in the tests on samples. Real dollar figures wait for stage 0.4 (T0.2-09).

## D49. Both real models answered, and how the work goes on from here (2026-12-23, Joshua)

- **Joshua tried the chat screen** in the installed build, signed in through his ChatGPT plan. The first agent (`openai/gpt-6.3-astra`) replied "Hello, lovely to meet you!" with "Tokens: 5055 in, 11 out". The second (`openai/gpt-6.1-terra`) replied "Hello, I hope you're well!" with "Tokens: 4521 in, 11 out". That is the last check of T0.2-10.
- **This answers what D47 left open.** With its model list fetch off, the engine offers the `openai` sign-in and both models. The fetch stays off (Joshua's instruction, until stage 0.4).
- **It also shows the app from an installer starts and opens its window**, which was the open check of T0.1-11. The agent counts that check as met; listed for Joshua's review.
- **About 4,500 to 5,000 tokens go in with a one-line message.** That is the engine's own instructions and tool descriptions for the agent. Noted for the cost features; nothing is changed.
- **New standing rules from Joshua**, written at the top of `docs/PROGRESS.md`: do not stop between tasks or stages; make routine decisions, record them here and list each in one line for his review; what needs him goes under "Waiting on Joshua" while everything else carries on; his hands-on checks never block a task or a tag; a high-severity Dependabot alert in something that ships in the app is fixed as a normal task, and the rest are listed.

## D50. The app's version follows the stage tag (2026-12-23, task T0.2-11)

- The build plan tags each completed stage `v0.<stage>.0`. The app's own version, defined once in `src-tauri/tauri.conf.json` and copied to `package.json`, `Cargo.toml` and the two lockfiles (D27), is set to the same number in the stage's last task, so that the installers of the tag `v0.2.0` say 0.2.0 on the screen and in their file names.
- Stage 0.1 did not need this, because the version already was 0.1.0.
- Made by the agent under Joshua's standing rule for routine decisions, and listed for his review.

## D51. How stage 0.3 is laid out (2026-12-23, task T0.3-00)

Working choices behind the task list, made by the agent under Joshua's standing rules and listed for his review. Each is confirmed or changed by its task.

- **The app's database and the engine's own data are two things.** The engine keeps its sessions. The app keeps, in SQLite (D18), what it needs to show a project again by itself: projects, the conversation as shown, agents, notes. The reason: F-PROJ-2 must hold even if the engine's data is gone or a later engine keeps it differently.
- **A project is a name and a folder.** The spec's F-PERM-7 speaks of "its project folder". Found by trial: one engine runs sessions in different folders, each opened with its folder, and tells the model about that folder only.
- **The engine's session is carried on after a restart.** Found by trial: a session and its messages are still there after the engine is stopped and started again on the same data folder.
- **Notes go in at the head of a new session, with no reply asked for.** Found by trial: the client's `session.synthetic` with `resume: false` does that, and the first request to the model then holds the notes before the user's first message. T0.3-06 decides whether to use it.
- **The folder is chosen with the system's own folder window.** That needs Tauri's dialog plugin, a new dependency; T0.3-02 checks its license and records it, or uses another way if it does not pass.
- **Not in this stage:** renaming or removing a project. The spec does not ask for either; both are in `docs/IDEAS.md`.

## D52. The app's database (2026-12-23, task T0.3-01)

- **What and where.** One SQLite file, `app.sqlite`, in the app's data folder, beside the engine's folder and not in it. `rusqlite` 0.44.0 with its `bundled` feature, which compiles SQLite 3.55.0 into the app; this confirms the point D18 left open. It brought 12 crates, all MIT, Apache-2.0 or Zlib, and the license check passes.
- **Only the backend touches it** (D18). One Rust file opens a database, the app opens exactly one, and a test holds both. The interface has no SQL in it and no way to send any.
- **The file knows its own layout.** SQLite's `user_version` counts the steps taken, and `application_id` marks the file as this app's. A step is SQL that is only ever added to the end of a list; each is taken whole or not at all, with the version raised in the same change.
- **A file the app cannot safely use is refused and left exactly as it is**, byte for byte: a layout newer than the app knows, a database that belongs to another program, and a file that is not a database. Nothing is written before those three checks. The app then runs without a database, and the screen says in an alert why, and that nothing will be saved until it is put right. It does not move the file aside or start a fresh one: that would hide the user's earlier work from them without asking.
- **Safe against a crash.** Write-ahead logging with full synchronous writes, so a change is in the file before the app goes on and a change cut short is undone at the next start. Foreign keys are on.
- **The first layout** holds one table, for small things the app remembers between runs by name. The tables for projects come with their tasks.
- **The sign-in condition (D38) still holds.** The source check of T0.2-10 forbids the backend's ordinary ways of reading a file, and still passes: the database is opened through `rusqlite`, at one fixed path outside the engine's folder.

## D53. Projects, and who may name a folder (2026-12-23, task T0.3-02)

- **A project is a name and a folder**, in a `projects` table (layout step 2). The folder is kept as the system itself names it, so two ways of writing one folder are one folder. On Windows the system's `\\?\` prefix is taken off an ordinary lettered-drive path, because not every program accepts it. The open project is one of the things the app remembers by name.
- **Which folders can be a project.** The folder must already exist; the app makes none. It must not be the app's own data folder, be inside it, or hold it: the engine's files are there, its sign-in among them (D38). And no project's folder may be another's or inside another's, in either direction. The spec says projects do not share context, and its F-PERM-7 will hold an agent to its project folder; a folder inside a folder would be shared. This is stricter than the task list said ("already belongs to another project") and is listed for Joshua's review.
- **Only the user names a folder.** The system's own folder window is opened by the backend, and the folder chosen there is kept in the backend until a project is made of it. The interface is told the folder, to show it, and sends only the project's name. So nothing that goes wrong in the interface can make a project of a folder the user did not pick. A test holds the command to that.
- **The folder window comes from the crate `rfd` 0.18.0**, MIT, used directly, with its default features off. It brought one other crate, `objc2-uniform-type-identifiers` (Zlib OR Apache-2.0 OR MIT). Tauri's own dialog plugin wraps the same crate but also brings Tauri's file-system plugin, which exists to give an interface access to files; the app has no use for that and leaves it out.
- **The build for the UI tests** cannot work a system window, so that build alone takes its folders from the program that starts it, one for each time the window would have opened. The code is compiled only with the `ui-test` feature, which a release build refuses (D33).
- **Not shown by any test:** the real folder window opening and returning a folder, on either system. The code compiles on both. Joshua sees it when he tries the sidebar (T0.3-03); that check does not hold up a task.
- **A name** is one line of at most 80 characters, with the spaces at its ends taken off. Two projects may have the same name; their folders tell them apart.

## D54. The project sidebar, and sessions held to project folders (2026-12-23, task T0.3-03)

- **What is on the screen.** Under the app's name: the sidebar, then the open project's conversation. The sidebar says in one sentence what a project is, lists the projects with their folders, marks the open one, and has a small form for a new one: choose a folder, type a name, add. With no project open, the app says to add or open one, and there is no place to type a message. No styling.
- **The sidebar needs the database and the chat needs the engine.** Each appears when its own part of the app is ready, so a slow or failed engine does not hide the projects.
- **A conversation belongs to its project.** Its session is opened in the project's folder, and opening another project shows that project's own conversation. Shown with the real engine: two sessions in two folders, and each model was told of its own folder only.
- **The backend refuses a session anywhere else.** The request that opens a session must name a folder, and the folder must be one of the projects'. A request with no folder, or any other folder, is refused before it reaches the engine. So the interface cannot start an agent in a folder the user did not make a project of. This is on top of D47, which already refuses a session that brings permission rules.
- **Until the next task, a conversation lives in the screen only.** Opening another project and coming back shows an empty conversation. T0.3-04 saves conversations as they happen and T0.3-05 brings them back.
- **Two earlier UI tests changed with the screen.** The chat test now opens a project before it looks for the place to type, and presses the Send button inside the conversation, because the screen has more than one button now. What it checks about the reply and the tokens is unchanged.
- **The UI tests keep their projects from one test file to the next**, because every file starts the app again on the same data folder. The shared steps look at what is there before adding to it. A later task uses the same fact to test a restart.

## D55. Conversations are saved as they happen, by project (2026-12-24, task T0.3-04)

- **What is saved.** A conversation is a project's turns. A turn is one message and what came back: the agent and model, the message, the reply, any notes, the tokens, an error. The database's third layout step adds two tables: the turns, and for each project the engine session its conversation runs in and the agent that answers there now.
- **When.** The message is saved when it is sent, before the engine is asked. The reply is saved while it arrives, at most twice a second, and once more when it ends. The session is saved when it is opened and when it is handed to another agent.
- **A message that cannot be saved is not sent.** The turn shows why. What is on the screen must be in the database, and a message the app could not keep should not cost anything.
- **A reply that cannot be saved is still shown**, with a note on the turn that it was not saved. Hiding a reply the user has paid for would be worse than showing it unsaved.
- **A turn that has ended is history.** The backend refuses to change it again. A reply that failed is saved as failed with what had arrived, and the error marks that text as not a complete reply. A failure always ends the turn, and a count of tokens is never below zero; the backend refuses anything else.
- **Projects share nothing.** Every command takes the project and reads or writes that project's rows only. The engine keeps its own record by session, and each project has its own session, in its own folder (D54). Shown with the real engine: a message in one session is not in the other's record, no step is in both, and asking more in one leaves the other's total as it was.
- **Usage on the screen is tokens for now**: "Tokens used in this project", the sum of the project's saved replies. Dollar figures come in stage 0.4, from the engine's record (D48). The engine's total for a session is a little more than the replies add up to, because the engine asks a model for a title; that difference is the overhead of D48 and is not shown yet.
- **Opening a project reads its conversation back** and carries it on in its saved session. Nothing can be typed until it has been read. What happens when the saved session is gone, or when a reply was still arriving as the app closed, is T0.3-05.
- **The interface names the turn it saves to.** The backend accepts a save only for a turn whose reply is still arriving. The interface is the app's own code (D18), so this is a guard against faults, not against an attacker.
- **Added after Codex's review of the pull request, two findings, both right and both fixed.** First: a session is saved before anything is asked in it, and when saving it fails it is saved again before the next message is asked. Before the fix, a later message could be answered in a session the database did not know, and the next opening of the project would have started a new session without that context. Second: when a project is opened again while its reply is still arriving, the screen reads the conversation again twice a second and shows the reply as it grows, and a message can be written only when the reply has ended. The screen that asked goes on saving the reply in the meantime. Before the fix, the reopened screen showed the half reply for good. Known gap until T0.3-05, the next task: a reply cut short by the app ending is still saved as arriving, so its project would wait without end; T0.3-05 marks such a reply as interrupted when the app starts.
- **Added after Codex's second review, one more finding, right and fixed.** A turn saved as arriving says only that its end was not saved; it does not say that anything is still at work on it. So the window counts, by project, the replies its screens are working on, and a reopened project waits for a reply only while that count says one is under way. A reply saved as arriving that nothing is working on is shown as ended and marked as not a complete reply. The end of a reply is also saved up to three times before it is given up, since it is what marks the turn as over. This closes most of the gap named above: a project no longer waits without end. What is left for T0.3-05 is to write the mark into the database when the app starts.
- **Added after Codex's third review, one more finding, right and fixed.** Whether a reply is under way is asked before the conversation is read, not after. A reply that ends while the reading is on its way makes what was read out of date, not abandoned, so it is read again.
- **Added after Codex's fourth review, one more finding, right and fixed.** A message counts as under way from before it is first saved, not from after, so nothing can read it from the database and find it unattended. One assertion written two commits earlier in this same pull request said the opposite for a message that could not be saved, and was changed with the behaviour: such a message is now under way while it is being saved and over when saving has failed.

## D56. Picking up where you left off (2026-12-24, task T0.3-05)

- **A reply cut short by the app ending is marked when the app next starts.** At that moment no reply can be arriving, so every turn still saved as arriving was cut short. It is ended as failed, with the text "This reply was interrupted: the app closed before it finished. What is shown is not the whole reply." What had arrived is kept. No new state was added to the database: a failed turn with this text is an interrupted one, and the screen already shows a failed turn's text as not a complete reply.
- **Shown by a test that really ends a process without warning.** A second process saves half a reply and aborts, with nothing closed. The first then opens the database as the next start of the app would: the finished turn is as it was, the half reply is marked, the session and its agent are intact, and the other project is untouched.
- **The session is looked for before its first use.** A saved session is from an earlier start of the app. Before the first message goes to it, the engine is asked whether it still has it. If it has, the conversation carries on there, and the model is sent what was said before: shown with the real engine, stopped and started again on the same folder. If it has not, a new session is opened in the project's folder and saved, and the turn says: "The engine no longer has this conversation, so this message starts a new session. The model does not know what was said before." If the engine cannot be asked, the message fails and says why; nothing is guessed.
- **Earlier messages are not sent again to a new session.** The old turns stay on the screen and in the database, but the model in the new session has not seen them, and the note says so. Replaying a conversation into a new session is not in the spec for this stage. Project notes (T0.3-06) are the spec's way to carry what matters into a new session.
- **The agent offered first is the one that answered last**, when the app still has an agent of that name; otherwise the first agent. That is what "its agents as they were" can mean while agents come from the app's fixed settings; agent setup by the user is stage 0.5.
- **The project that was open is opened again** by what T0.3-02 already keeps. No code was needed for it here; the UI test now shows it.
- **The UI test spans two test files.** `restart-1-before.spec.ts` sends a message; `restart-2-after.spec.ts` is the same app started again, and looks before it clicks anything. Test files run in the order of their names and share the data folder (D54). If the order ever changed, the second file would fail, not pass by accident: it requires the first file's message to be the last one on the screen.
- **One assertion of T0.3-04 gained a line**: carrying on a saved conversation now asks the engine for the session first, so the list of calls that test expects has that call in it.
- **One check in T0.3-04's UI test was replaced by a stricter one.** It compared two projects' token totals and expected them to differ, which holds only while one project is empty. It now records the other project's questions and total before the message is sent and expects exactly the same afterwards. Nothing that was checked before is left unchecked.
- **Added after Codex's review, one finding, right and fixed.** Replies are marked as interrupted at the start only when this is the only running copy of the app. The app takes a lock on a file `app.lock` beside the database and holds it until it ends; the system lets go of it however the app ends. A second copy started while the first is receiving a reply does not get the lock, so it marks nothing, and the first goes on saving its reply. A copy that cannot tell whether it is alone marks nothing either; the screen then shows such a reply as not saved to its end (D55). Whether a second copy of the app should be allowed to run at all is a wider question that the spec does not settle; it is noted in `docs/IDEAS.md`.
- **Added after Codex's second review, one more finding, right and fixed.** With the first fix, a copy that did not get the lock held nothing, so once the first copy ended a third could find itself alone and mark the second's reply. Now every running copy holds the lock, shared. A copy is alone only when it can take the lock for itself, which the system allows only while no copy holds it; it marks, lets go, and then holds it shared like the rest. In the moment between, another copy could start and find itself alone, but it would find nothing of the first's to mark: no reply can be arriving before the window is shown.
- **Added after Codex's third review, one more finding, right and fixed.** A copy that starts at the very moment another is marking found the lock taken, gave up, and ran without holding it. It now waits for the shared lock. The wait is short: the lock is held alone only for the one change to the database that marks the replies.

## D57. Project notes (2026-12-24, task T0.3-06)

- **Where they are kept.** With the project: the database's fourth layout step adds a `notes` text to each project, empty for a project without notes. A database from before this step gains it and keeps its projects.
- **How they reach the model.** When a new session is opened for a project, the notes are put into it before the first message, with the engine's own way of adding text to a session without asking a model. The first request to the model then carries them, under one line that says what they are: "Project notes. The user wrote these for every new session in this project: its goals, what was decided, and where work stopped." Shown with the real engine: the first request holds the notes, later requests in the session still hold them once and not once more for each message, another project's session holds its own notes and none of the first's, and a project with no notes sends nothing.
- **"Every new session" includes one opened because the engine lost the old one** (D56). That is the case the notes are for: the model no longer knows what was said, and the notes tell it where things stand.
- **The notes given are the ones in the database.** A save that is on its way is waited for first. Notes that could not be saved, for instance because they are too long, are not given: the model gets what the user would find after a restart.
- **If the notes cannot be put into the session, the message is not sent**, and the turn says why. The next message tries again in the same session. A first message that silently went without the notes would break the feature's one promise.
- **One more part of the engine's interface is passed on by the backend**: adding text to a named session (`POST /api/session/<name>/synthetic`). It gives the interface nothing it did not have: it could already send text to a session as a prompt. Everything else stays closed (D47).
- **A limit of 16 KiB.** The notes go into every new session and every byte of them is paid for on every request after that, so the backend refuses longer ones and says so. The spec calls them short and names no figure; this is the agent's figure.
- **Saved as they change.** Every change on the screen is sent to the database. One save runs at a time, and a change made meanwhile is picked up when it finishes, so the last text is the one that stays. The screen says "Saved." or "Saving.", or why saving failed.
- **On the screen** the notes are beside the conversation, below it, and need only the database: they can be read and written while the engine is still starting.
- **The interface tests for notes in the chat were written together with the code**, after the engine test had been seen to fail. The tests of the notes screen were seen to fail first.
- **The chat UI test changed with the screen, again as in D54.** It looked for the one place to type on the page. With the notes there are two, so it now names the one in the conversation. What it checks is unchanged.
- **Added after Codex's review, two findings, both right and both fixed.** First: a project's notes have one control for as long as the window is open, shared by every opening of the project. Before, a project left while its notes were being saved, and opened again, read the database before that save and could show, and later save, an older text. Second: notes that cannot be read are not treated as no notes. The new session's first message is not sent, the turn says why, and the next message tries again.

## D58. How stage 0.4 is laid out (2026-12-24, task T0.4-00)

Working choices behind the task list, made by the agent under Joshua's standing rules and listed for his review. Each is confirmed or changed by its task.

- **The order.** The keychain first, because every later task keeps a secret in it. Then API keys, other endpoints, the live model list, local models and the ChatGPT sign-in. The two tasks that need Joshua come last: the Claude plan (spec question Q3) and the real dollar check (spec question Q4, moved here by D38). Nothing else waits for them, and the stage tag does not wait for the dollar check, as in stage 0.2.
- **The Claude plan task is split by what needs an answer.** Finding out whether Claude Code is installed, and explaining how to get it, touches no one's terms and is built without waiting. Using it for Claude models is not built until Joshua has answered Q3.
- **A key reaches the engine without a file.** The spec's test for F-PROV-1 is that no file under the app's data folder contains a saved key. The engine's own way of keeping a key writes one. So the plan is to keep the key in the keychain and hand it to the engine process in its environment when the app starts it, named from the engine's settings. Whether the engine's settings allow that is the first thing T0.4-02 finds out; if they do not, the task stops and the choice is put to Joshua, because any other way puts a key in a file.
- **The interface never gets a secret back.** It hands a key over once. After that it can ask only whether one is there.
- **Changing a provider restarts the engine.** The engine reads its settings when it starts (D45), and sessions survive a restart (D56).
- **The engine's own catalogue of models stays off** (Joshua, 2026-12-23), so the live list of F-PROV-6 is to come from each provider's own answer. If T0.4-04 finds that it cannot, that is put to Joshua before anything is switched on.
- **Tests use stand-ins only.** The stand-in model gains a model list, a key check, and the answers of Ollama and LM Studio. A stand-in plays the sign-in service for F-PROV-2. No real provider, key or sign-in is used in any automated test. Joshua's own sign-in and the dollar check are hand checks.
- **One new dependency is expected**, a keychain crate, with its license checked first. The newest release seen on 2026-12-24 was a pre-release; T0.4-01 takes the newest stable one.
- **One plain Providers screen**, with no look of its own, until stage 0.5.

## D59. Secrets in the system's keychain (2026-12-24, task T0.4-01)

Made by the agent under Joshua's standing rules and listed for his review.

- **The crate.** `keyring` 3.6.3, exactly, licensed MIT or Apache-2.0, with only the two systems' own stores switched on: the macOS Keychain and the Windows Credential Manager. It is the newest stable release; 5.0.0 was a pre-release on 2026-12-24. With it came `security-framework`, `security-framework-sys`, one more `core-foundation` and one more `windows-sys` with its target crates, all MIT or Apache-2.0. The license check passes with them.
- **One file talks to the keychain**, `src-tauri/src/secrets.rs`, on the backend side. A source check holds that.
- **A secret has a type of its own, `Credential`, that cannot be shown.** Nothing is derived for it: it cannot be printed, compared, copied or serialized, so no command can return one to the interface. Its text is read by one method, `expose`, and the file of commands does not call it. Source checks hold both. The engine's server password keeps its own older type in `engine.rs`.
- **What a secret may be.** Not empty, at most 1024 bytes, and no control character such as a line break. The Windows Credential Manager takes 2560 bytes and stores two for most characters. A message that refuses a secret never repeats it.
- **Names.** A secret is kept under the app's name and a short name of small letters, digits, dots and dashes, so that it means the same on both systems. The app's name for the keychain is decided where it is first used, in T0.4-02.
- **Errors never carry the secret.** The crate's own error can hold the bytes it was given. The app writes its own message for each kind and passes on only the system's reason for a failure.
- **"Not there" is an answer, not an error**, for finding and for removing.
- **The tests against the real keychain run on GitHub only.** The sandbox the agent works in lets a command read Joshua's keychain but not write to it, and that is as it should be: the agent did not look for a way around it. So those six tests are a test target of their own, `src-tauri/tests/keychain.rs`, which `cargo test` leaves out and `npm run test:keychain` runs. The checks job on GitHub runs it on macOS and on Windows, as a new step, and a source check holds the step in place. The tests of what needs no keychain (what a secret and a name may be, what an error says) are unit tests and run everywhere. This is the same shape as the UI tests (D23). No existing step of the workflow was changed.
- **Not done.** The memory a secret was in is not wiped when it is let go. That would need another crate, and the spec does not ask for it.
- **For later, on a Mac during development.** The macOS Keychain ties an entry to the program that made it. An app that is rebuilt without a signature counts as a different program, so macOS asks before a new build reads an entry an older build made. A signed build does not have this. It matters from T0.4-02 on, for Joshua's hand checks only.

## D60. A provider's key reaches the engine through its environment (2026-12-24, task T0.4-02)

Made by the agent under Joshua's standing rules and listed for his review. The task is not finished; this entry grows with it.

- **Found with the real engine and a stand-in that asks for a key** (`scripts/engine-tests/keys.test.ts`): the engine's settings can name an environment variable for a provider's key (`env: ["NAME"]`), with no key in the settings. Started with the key in that variable, the engine answered a prompt, and no file under its folders held the key. Without the variable, or with a wrong key in it, the provider refused and the turn said so. So the plan of D58 stands: the key lives in the keychain, and the app puts it into the environment of the one engine process it starts, in memory only.
- **Also seen, for T0.4-04:** with the catalogue fetch off, the engine's lists of providers and models (`/api/provider`, `/api/model`) were empty when asked plainly, even with a provider that answered prompts. Where the live model list comes from is that task's first question.
- **The stand-in model can ask for a key.** A chat request without it gets 401. It asks for none unless a test tells it to, so every older test is unchanged.
- **Correction, the same day: the environment is not a safe place for a user's key, and the agent should have seen that before writing D58.** D42 already decided it for the engine's password, for two reasons that hold here with more force. A program's environment can be read by other programs of the same user. And the engine hands its environment to every command it runs, which means every command an agent runs: one `env` that the user allowed would show the model the key. `engine.rs` says so above the function that builds the engine's environment. So the test above shows what the engine can do, not what the app should do.
- **This is not a routine decision, and it is put to Joshua** (under "Waiting on Joshua" in `docs/PROGRESS.md`). The three ways, as far as they are known:
  1. **The key never enters the engine (the agent's recommendation).** The engine is told that the provider is at an address on this machine that the app itself listens on. The app's backend takes each request, adds the key from the keychain, and sends it on to the real provider over HTTPS. No engine file, no environment and no agent command can hold the key. The cost: the backend needs a way to make HTTPS requests, which is a new dependency with licenses to check; the listener must be closed to every other program by a token made at each start; and each kind of provider carries its key in its own way. It is the most work of the three.
  2. **The engine's environment.** Works today and is tested. Leaves the key open to any command an agent is allowed to run and to other programs of the same user. Against D42.
  3. **The engine's own store.** A file in the engine's data folder (D38). The spec's test for F-PROV-1 fails as written, so it would need an exception from Joshua like the one for the sign-in file.
- **Until he answers,** T0.4-02 (API keys) and T0.4-03 (other endpoints, which have a key) wait, and so does the part of T0.4-04 that needs a key. What T0.4-01 built, the keychain, is right for all three ways. The work goes on with what needs no key: local models (T0.4-05) and finding Claude Code (the first half of T0.4-07).

## D61. Local models: what the app asks, and of whom (2026-12-24, task T0.4-05)

Made by the agent under Joshua's standing rules and listed for his review. Done before T0.4-02 to T0.4-04 because it needs no key (D60).

- **What the app asks.** One request of each server: its list of models. Ollama is asked at `/api/tags`, LM Studio at `/v1/models`. Nothing of the user's is sent, and no key or cookie.
- **Whom it asks without being told.** This machine only, at the two usual ports: 11434 for Ollama and 1234 for LM Studio. That is the spec's "without any settings". Any other machine is asked only at an address the user typed.
- **An address the user types** is a machine and a port, with `http://` or without. A path, a query, a name or a password in it, and `https`, are refused: the two programs serve plain HTTP, and the backend has no way to make HTTPS requests (which is also part of the choice in D60). It is kept only if Ollama or LM Studio answers there, and the app finds out which by asking; the user does not have to say. Kept addresses are in the database (layout step 5, a table `servers`), not in the engine's settings.
- **Not running is not a problem.** Nothing listening at a usual address on this machine means the program is not running, and the screen says that plainly. Something that answers but is neither program is reported as a problem beside that server, and the others still list.
- **Limits.** Three seconds for each step, one megabyte for an answer, 500 models from one server, 200 bytes for a name. Servers are asked at the same time.
- **No new dependency.** The request is written by hand over a plain connection, as the engine's are (`engine.rs`).
- **The backend does the asking**, not the interface, so the interface still cannot reach any address by itself.
- **What this task does not do.** A listed model cannot be chosen for an agent yet. Telling the engine about a local server and choosing a model from the live list is T0.4-04, and its local half does not wait for D60.
- **Tests.** Backend: servers inside the tests that answer as each program does, as something else, or not at all; the address rules; saving, restart and removal. Screen: a pretend backend. The real app, in the GitHub runs: a stand-in for Ollama at Ollama's real port on the runner, a stand-in for LM Studio at another port playing the server on the network, nothing at LM Studio's port; and after two restarts the added server is still listed. If a runner ever has something at port 11434 the UI tests fail at once and say so.

## D62. Claude plan, the half that needs no answer: finding Claude Code (2026-12-24, task T0.4-07)

Made by the agent under Joshua's standing rules and listed for his review.

- **What is built.** The app says whether Claude Code is on the computer. Where it is not, it shows how to get it. There is nothing on that part of the screen to type into or press, and the app asks for no Claude login anywhere.
- **What is not built, and waits for Joshua's answer to spec question Q3:** using Claude Code for Claude models, and finding out whether it is signed in. Claude Code's documentation gives one way to learn that, the command `claude auth status`, and that means running the user's Claude Code from this app, which is the very thing Q3 asks about. The app does not read Claude Code's own files to find out, in any case.
- **How it looks.** By name only, never by running or opening anything: in the folder where Anthropic's installer puts the program (`.local/bin` in the user's home folder, from Claude Code's documentation), the folder an older installer used (`.claude/local`), and every folder of the search path. On Windows the names are `claude.exe` and `claude.cmd`. An empty or relative entry of the search path is not looked in.
- **Known gap, said on the screen.** An app started from the Dock or the Start menu has a shorter search path than a terminal has, and the documentation does not say where Homebrew, WinGet or npm put the program. A copy that lives only inside an editor's extension is not seen either. So "not installed" can be wrong for those; the screen says to install it the official way in that case. The usual installer's folder is always looked in.
- **The "how to get it" step** is Anthropic's own installer command for the system the app runs on, copied from `code.claude.com/docs/en/setup` on 2026-12-24, with that page named beside it. The app shows it as text and runs nothing.
- **The interface is told whether, not where.** The command returns two things: installed or not, and the system.
- **Tests.** Backend: a pretend home folder and search path, with the program present in each place, absent, a folder of the same name, a longer name. Screen: both cases, and that nothing on it could take a login. The real app in the GitHub runs: no field or button in the section; and, where the runner has no Claude Code, the spec's test as written. Whether GitHub's runners have Claude Code was not known when this was written, so that test reads which case it is in and says so.

## D63. The live model list, begun with local models (2026-12-24, task T0.4-04)

Made by the agent under Joshua's standing rules and listed for his review. The task is not finished; this entry grows with it.

- **Found with the real engine** (`scripts/engine-tests/local-models.test.ts`): the engine uses a model of a local server when its settings name a provider at the server's OpenAI-compatible address (`<server>/v1`, which Ollama and LM Studio both serve) and name the model, with nothing else said about it: no price, no limits. The model's own name goes through unchanged, with a tag (`name:latest`), a maker (`maker/name`) or an `@`. So the app can write a model into the settings knowing only the name the server listed.
- **The plan for the local half.** A model is chosen for each of the two agents from the lists the servers gave (D61). The choice is kept in the database. The engine's settings are written from it before each start, and the engine is started again when it changes; a project's session survives that (D56). Until a choice is made, an agent keeps the model it has today. The two fixed model names leave the code when OpenAI's models can be listed after a sign-in (T0.4-06), which is when the spec's test "no model name in the code" can hold.
- **The half that needs a key** waits with T0.4-02 (D60).
- **The backend of the local half** (the screen follows). A choice is an agent, a server and a model's name, kept in the database's `remembered` table. Nothing the interface says about a choice is taken on trust: the agent must be one of the app's, the server must be a usual address on this machine or one the user added, and the server is asked again and must list the model at that moment. The kind of server is the one the app knows, not one the interface names. A kept choice that no longer reads as one counts as none.
- **A model's name** may hold letters, digits and `-`, `_`, `.`, `/`, `:`, `@`, which covers how Ollama and LM Studio name models. A model with any other character is listed but cannot be chosen, and the app says so. The rule for agents' models in the engine's settings was widened by `:` and `@` in the model part only; the test of what is refused there is unchanged and still passes.
- **In the engine's settings** each server in use is one provider named after its kind and address, with the models that are in use and nothing about them but the name. No rule is touched: every agent still asks about everything.
- **A changed choice starts the engine again.** Open replies are closed, the old engine is stopped and a new one started with the new settings. It is refused while the engine is still starting, so two starts never run side by side. A reply that is arriving when the user changes a model is cut short and its turn says so; the screen will not offer the change while a reply is arriving.
- **The screen of the local half.** Beside each listed model is one button for each agent, "Use for first" and "Use for second". Under the lists a line says which agent uses which chosen model, with a button to give the agent its own model back. A model is not changed while a reply is arriving anywhere in the window: the screen says so and does not ask the backend. After a change the page watches the engine start again, and the conversation comes back when it runs.
- **Tests of the local half.** The screen with a pretend backend, seen to fail first. The backend with servers inside the tests. The real engine using a local server's model names. And in the GitHub runs, the real app: the stand-in at Ollama's port now also answers as the models it lists, the second agent is given one of them, its next message is answered by that model, and the agent is put back on its own model, which answers the message after that.
- **What is left of T0.4-04:** the same for providers with a key (waits on D60) and for OpenAI after a sign-in (T0.4-06), and with them the end of the two fixed model names in the code.

## D64. ChatGPT sign-in: what the engine offers as the app runs it today (2026-12-24, task T0.4-06)

Found by the agent before writing any code for the task, and put to Joshua.

- **Asked of the real engine, started the way the app starts it** (catalogue fetch off, D40, and Joshua's word of 2026-12-23 to keep it off and look again in stage 0.4): its list of sign-in integrations is empty, and it knows no integration called `openai` ("Integration not found"). Its lists of providers and of models are empty too, and it does not know the stand-in provider by name there, although that provider answers prompts. So the two things T0.4-06 and the rest of T0.4-04 need from the engine's own interface, starting the OpenAI sign-in and listing a provider's models, are not there in this state.
- **The likeliest reason** is that those lists are built from the catalogue the engine fetches from its makers at `models.opencode.ai`, which the app has switched off. That is a guess: finding out means letting one trial engine fetch it, which is a new network address and a decision Joshua kept for himself.
- **So T0.4-06 waits on Joshua**, with the keyed half of T0.4-04. The question is under "Waiting on Joshua". No code was written for the task.
- Joshua's own sign-in of stage 0.2, made with the engine's command in a terminal, is not touched by any of this and goes on working (D38).

### D64, continued: the trial, and a correction (2026-12-24)

Joshua allowed the trial and added `models.opencode.ai` to his network list.

- **What the engine sends.** A trial engine was pointed, by the engine's own setting for the list's address, at a recorder on this machine, so that every byte it sent could be read. With the fetch on it sent one request when its first session began: `GET /experimental/v2.0/api.json?type=chat,decision,image,video,realtime,embedding,transcription,speech&include=openai-codex,openai-chatgpt`. No body. Its headers: `user-agent: opencode/latest/2.6.6/cli`, `accept`, `accept-encoding`, `connection`, `host`, and two tracing headers (`b3`, `traceparent`) holding random numbers made new each time the engine starts. Nothing about the user, the projects, the folders or any key. When that address answered "not found" it asked once more for `/api.json`, the same way. As with any request, the server also sees the network address it comes from.
- **What it gets.** The agent fetched both files itself: public JSON, about 14 MB and 7 MB, a list of providers and their models (names, limits, prices, the name of each provider's key variable). No sign-in is needed to read them.
- **Correction to the first part of D64.** The empty lists had another cause. The engine fills its lists for a folder when the first session starts there, and the first look asked before any session. Asked afterwards, **the engine offers the same 342 sign-in integrations with the fetch off as with it on**, from a list built into it, and among them OpenAI with "Sign in with ChatGPT". So the sign-in never needed the fetch. The guess recorded above was wrong.
- **The fetch is on in the app all the same**, on Joshua's word: his condition (a public list down, nothing about him up) holds. What it brings is a list of models newer than the one built into engine 2.6.6. The correction is on the review list so that he can turn it off again knowing that.
- **How.** The app's engine settings carry `fetch_catalogue`. The app sets it; the supervisor is told in a word and leaves the engine's own switch unset. The app names no address or file for the list, so the engine fetches only from where it does by itself; a test holds that. Every engine a test starts, and the app when the UI tests run it, keeps the switch set: no test reaches the network.
- **Found on the way, for the tasks that follow.** The engine's interface can start a sign-in (`connect/oauth`: it returns an address to open and is then asked for the outcome). It lists the providers and models of what is connected, and nothing else. It can also list stored credentials **with their values**: the app must never ask for that list (D38: the app does not read the sign-in). And it can be handed a key to keep (`connect/key`), which Joshua's choice in D60 rules out.

## D65. The macOS jobs run on macos-15 (2026-12-24)

Joshua asked for the most reliably available Apple Silicon runner label in both workflows, with the job names kept.

- GitHub's own list of hosted images (read on 2026-12-24) has two free Apple Silicon labels: `macos-26`, which `macos-latest` also means, and `macos-15`. The larger machines (`-xlarge`) cost money.
- Jobs on `macos-26` were cancelled for lack of a machine on the tags `v0.2.0` and on pull request 35, four times each. So both workflows move to `macos-15`.
- **Not known:** whether `macos-15` is short of machines less often. Nothing GitHub publishes says. The log in `docs/PROGRESS.md` will show, and the label is one line in each workflow.
- The job names are unchanged, so branch protection is untouched. The app is now built and tested on macOS 15, not 26; D21's rule of naming an exact image stands.
- The change went in as a workflow-only commit on pull request 36, and this record on a later branch, because every branch of the stack adds to the end of the same tracking files.

## D66. The engine is offered up to three ports (2026-12-24)

Decided by the agent under the standing rules. A fault found in the app, not a new feature.

- **What was seen.** Twice, in the full checks, the engine test about the sign-in file failed with "the engine did not start, or did not protect itself with a password". It passed every other time: 17 runs of the engine tests alone, in every order tried.
- **The cause that fits.** The app asks the system for a free port, lets go of it, and gives the number to the engine. Until the engine takes it, any program can. The tests start some twenty engines side by side, which makes that likely enough to see. A new test holds a port taken and gives it to the engine: the engine ends at once with exactly that message. That the two failures were this is likely, not proven.
- **The same can happen to a user**, rarely: the app would say the engine did not start.
- **The fix.** The app offers the engine up to three ports. It goes on to the next only when the engine ended at once with that message. A wrong version, an engine that does not answer, or anything slow is reported the first time, as before.
- **No test was changed.** One was added.

## D67. How a key reaches a provider without entering the engine (2026-12-24, task T0.4-02)

Joshua chose option 1 of D60. The detail below was decided by the agent.

- **The app listens on this machine's own address**, on a port the system picks (`src-tauri/src/outbound.rs`). The engine is told that each provider with a key lives there, under the provider's name, and is given **a pass** in place of a key.
- **The pass** is 32 random bytes from the system, made new each time the app starts. A request without it is refused before any provider is reached. The engine puts the pass wherever that provider wants its key (an `Authorization` header, a header of the provider's own, the address); the app puts the key in the same place and sends the request on to the provider's real address. The key is read from the keychain for each request, so a removed key stops working at once.
- **The answer** is passed back piece by piece as it arrives, so replies still appear while they are written.
- **The key goes only to the address kept for that provider.** A redirect is not followed. No error says the key, the address included where a provider takes the key after a question mark.
- **What is weaker than ideal, said plainly.** The pass is in the engine's settings file while the app runs, as the engine's settings are a file. A program of the same user that reads it could send requests through the app, and so spend from the user's key, until the app is closed. It could not learn the key. The other places the pass could go are worse: the engine's environment is handed to every command an agent runs (D42). This is on the review list.
- **A provider could send the key back** in its answer, and the answer goes to the engine. Nothing in the app can prevent that; the provider is the one the user chose.
- **New dependencies**, both allowed for the app: `ureq` 3.6.0 (MIT or Apache-2.0), with only the feature that uses the operating system's own TLS and its own list of trusted certificates, so no second list of certificates is shipped; and `getrandom` 0.4.4 (MIT or Apache-2.0), which was already in the app through Tauri. `ureq` brings `native-tls`, `der`, `pem-rfc7468`, `base64ct`, `rustls-pki-types`, `ureq-proto`, `utf8-zero` and, by system, `security-framework`, `schannel` and `openssl` with its helpers, all MIT, Apache-2.0 or both. The license check passes. The app's request to a provider uses the system's proxy settings from the environment, as `ureq` does unless told otherwise.
- **Tests.** Pretend providers inside the tests: the key arrives where the pass was; without the pass nothing is reached; an unknown provider or one with no key is refused; a removed key stops working; the provider's own refusal comes back as it is; a redirect is not followed; an answer in two pieces arrives as two; a body sent in pieces is put together; a provider that is not there gives an error without the key or the pass.

## D68. Providers with a key, the user's own endpoints, and their models (2026-12-24, tasks T0.4-02, T0.4-03, T0.4-04)

Decided by the agent under the standing rules. This is the backend; the screen follows.

- **Two sorts of provider** (`src-tauri/src/providers.rs`). Four well-known ones are built in by name and public address: OpenAI (`https://api.openai.com/v1`), Anthropic (`https://api.anthropic.com/v1`), Google Gemini (`https://generativelanguage.googleapis.com/v1beta/openai`) and OpenRouter (`https://openrouter.ai/api/v1`). Any other OpenAI-compatible endpoint is added by the user with a name, an address and a key (F-PROV-5), and kept in a new table, `endpoints` (layout step 6). Up to fifty.
- **Every provider is spoken to in the OpenAI-compatible way**, through the app's listener (D67). That is one path to build and test, and all four publish such an interface. Anthropic's own interface is not used; if its OpenAI-compatible one falls short, that is a later task.
- **None of the four was tried with a real key: there is no key to try with** (T0.4-08 waits for one). The addresses are from the providers' public documentation as the agent knows it. A wrong one shows as an error from that provider when its models are asked for, and is one line to change. This is on the review list.
- **An address** is `http` or `https`, a host, perhaps a port and a path, and nothing else: no name or password, no question mark, no hash. `http` is allowed because servers on a home network use it; the screen will say that a key sent over `http` is not encrypted on the way.
- **A key** is kept in the keychain under `provider-` and the provider's name, by the app's own identifier. Space around a pasted key is dropped; one with a space or a line break inside is refused as not copied whole. Removing an endpoint removes its key first.
- **The screen learns only whether a key is saved.** No command returns a key, and `lib.rs` still never takes one out of its wrapper (an existing source check holds that).
- **Models are whatever the provider lists when asked** (F-PROV-6): the app asks `<address>/models` itself, with the key, each time. Nothing is kept. Anthropic is asked with its own two headers, the others with `Authorization: Bearer`.
- **Choosing a model** for an agent works as for local models (D63): the agent must be the app's, the provider must have a key, and it must list that model at that moment. An agent has one choice, from a server or from a provider; a new one replaces the old. The engine is told of the provider at the app's listener with the pass, and is started again.
- **Saving or removing a key does not restart the engine**: the key is read for each request.
- **Tests.** Backend, with a list in memory in place of the keychain and pretend providers: the list and its order; a key saved, shown only as present, removed; keys and endpoints that are refused; nothing kept when the keychain fails; the key in no database file; the models exactly as listed, read three times with three different lists; Anthropic's headers; refusals and a provider that is down, without the key in the message; a keyed choice in the engine's settings.

### D68, continued: the Providers screen (2026-12-24)

- A plain section, "Providers", last on the page (`src/providers.tsx`). Each provider is a row: its name and address, and either a field for a key or "A key is saved" with buttons to list its models and to remove the key. The user's own providers have a Remove button. Below is the form for another provider: name, address, key.
- **A key is typed into a password field, which shows dots, with the browser's own remembering turned off.** The field is emptied the moment the form is sent, before the backend answers. Nothing the screen keeps holds a key; a test reads everything it ever showed.
- A provider whose address begins with `http` carries a sentence saying the key is not encrypted on its way there.
- **Models appear when the user asks for them**, one provider at a time, and are asked for again each time. A provider that cannot list them says why in its own row; the others are not touched.
- Beside each model is one button for each agent, as for local models. The engine starts again on a choice, and both model sections read the choices again whenever it does, so that one does not show what the other replaced.
- **The stand-in model can now ask for its key before listing its models too**, as a real provider does.
- **Tests.** Screen, with a pretend backend that takes keys in and never gives one back: ten tests. The real app, in the GitHub runs (`ui-tests/providers.spec.ts`): the four well-known providers and no key; a provider added with a wrong key is refused in the provider's own words and removed; with the right key the page holds no key afterwards, the models are exactly the stand-in's, one answers an agent's message, and the agent gets its own model back. The key there goes into the runner's real keychain.

### D65, continued: back to macos-26 (2026-12-24)

- On `macos-15` no machine took a job three times out of three (pull request 36: both jobs of the first run, and the first re-run of the checks). In the same hour `macos-26` built the installer of the tag `v0.3.0`, and it carried every pull request of stage 0.3 but one job.
- GitHub's note on the cancelled jobs says macOS arm64 machines as a whole are short, so neither label is safe. Of the two, `macos-26` is the one that has been getting machines. Both workflows are back on it (`2cace01` on pull request 36).
- So Joshua's request is answered as far as it can be: the most reliably available free Apple Silicon label, on what was seen, is the one the workflows had. Standing rule 6 covers the installer job; a required check that finds no machine is still re-run up to three times.

### D69: signing in with a ChatGPT plan (2026-12-24)

Joshua's answer of 2026-12-24: build the ChatGPT sign-in and the live model list. This is F-PROV-2, and the end of the exception of D38.

- **The sign-in is the engine's own.** The engine offers OpenAI three ways; the app uses the one it calls "Sign in with ChatGPT" (`chatgpt-token-sharing`) and not the two it marks as legacy. The app asks its engine to start it and is given an address at `auth.openai.com`. The user finishes it there, in their own browser. The engine, which listens on this machine for the browser's return, tells the app one word: pending, complete, failed or expired. **The user's password is typed into OpenAI's page and nowhere else, and what the sign-in gives never passes through the app.**
- **Only the backend talks to the engine about it** (`src-tauri/src/sign_in.rs`). The interface has eight commands that take no address and no name of a sign-in: status, start, state, cancel, open the browser, list the models, choose a model, sign out. The backend keeps the name of the open sign-in itself. The interface is given the address to show and the engine's sentence of instructions, and nothing else.
- **The address is checked before anything is done with it**: `https`, the host `auth.openai.com` or `chatgpt.com` exactly, no port, no character that could do anything but name a page. Any other address ends the sign-in and the engine is told to drop it. The same check stands in front of the one place the app opens a browser, which hands the address to the system as a single piece (`/usr/bin/open` on macOS, the system's address handler on Windows), never through a shell. The app opens no other address, ever.
- **The app never asks the engine for what a sign-in holds.** It reads whether OpenAI has a connection, which is a yes or a no. To sign out it tells the engine to forget the connection by the number the engine gave it. The request that would return the contents is never sent; tests hold that.
- **Where the sign-in is kept: in the engine's own data, in the app's engine folder. This is the choice to look at.** The spec says keys go in the system keychain. A sign-in is not a key the user gave the app: the engine obtains it, renews it by itself, and offers no way to keep it elsewhere. Putting it in the keychain would mean the app reading it out of the engine and feeding it back at every start, which breaks the rule of D38 that the app never reads or copies it, and puts it in the app's hands for no gain. So D38's exception does not end with a move: it stays, as the answer. The folder is the app's own, readable by the user's account only on macOS, and by the user and administrators on Windows. Signing out removes it. *If Joshua wants it in the keychain regardless, that is new work in the app and a change to D38.*
- **Models.** Signed in, the engine lists OpenAI's models itself (with the list of D64, which is on in the app). The screen shows them when asked, each time anew, and one can be given to an agent, kept the same way as any other choice. The app checks that the engine lists the model at that moment. No model name is in the app's code for this.
- **Signing out** makes the engine forget the sign-in. An agent that used one of OpenAI's models goes back to its own, and the engine starts again only in that case.
- **The backend's own request to the engine** (`engine::ask`) now sends `POST` and `DELETE` as well as `GET`, only to paths under `/api/` made of plain characters. It is separate from the interface's way to the engine, which is unchanged.
- **Tests.** Against a pretend engine: a sign-in that completes and the models that follow (the spec's test), every other ending, cancelling, an address that is not OpenAI's in nine forms, an engine that offers nothing or refuses, signing out, and that nothing a far too talkative engine says comes back from any function. Against the real engine: the sign-in is offered, starts with an address at `auth.openai.com`, is pending, and is gone once cancelled. Screen: nine tests, among them that a failed sign-in leaves everything as it was and says why, and that the screen has no field at all. Real app, in the GitHub runs: the section, a sign-in started and cancelled; the address is never opened.
- **Not tested, and it cannot be here:** a real sign-in from start to finish. Nobody may sign in for Joshua. Whether the engine's way works with his plan, what the models are then called, and whether a prompt is answered, is his hand check. What is known: in stage 0.2 Joshua signed the engine in with his plan by a command of the engine's, outside the app, and both agents answered (D49). What is new and untried is starting that sign-in from the app.

### D70: faster rules (2026-12-24, Joshua)

Joshua's decision, recorded as standing rule 7 at the top of `docs/PROGRESS.md`:

1. Up to three related tasks in one pull request.
2. A pull request is merged when "Checks on Windows" and "Secret scan" pass and `npm run check` passed on Joshua's Mac. "Checks on macOS" is no longer required and is not waited for. Joshua removed it from the required checks himself.
3. Codex is waited for at most ten minutes. Its findings, late or not, are the first item of the next pull request.
4. Installers are built on stage tags only. `.github/workflows/installers.yml` no longer runs on pull requests.
5. The demonstrations in which a check is broken on purpose to show that it fails are stopped. Tests are still written for every feature.
6. Before a stage tag, "Checks on macOS" must have passed on the commit being tagged, and every open Codex finding must be fixed or listed.

What follows from it, so that nobody is surprised:

- The UI tests on macOS and the real macOS keychain are seen at the latest before the tag, no longer on every pull request. The local run covers everything else on macOS. A macOS job that does run and fails is still a failure to fix.
- An installer that does not build is found at the tag, not before. If one fails there, it is fixed and the tag is made again on the fixed commit only with Joshua's word, since moving a pushed tag is his to decide.
- The build plan still describes one task for each pull request, the demonstrations, and installers on every pull request. Only Joshua edits it; what should change is in `docs/pending/build-plan.md`.
- Joshua on D69: the sign-in stays in the engine's own data, and the two fixed model names stay until a model is chosen.

### D70, continued: what "passed on the commit being tagged" means here (2026-12-24)

- The checks run on pull requests only, on the last commit of the pull request. The tag goes on the merge commit on `main`, as every tag so far. The repository only merges a branch that already holds the newest `main`, so the files of the merge commit are exactly the files of that last commit.
- So for a stage tag: "Checks on macOS" must have passed on the last commit of the stage's last pull request, and the tag goes on its merge commit. The agent checks that the two hold the same files before it tags. If the macOS job finds no machine, the runner rule applies (three re-runs, then Joshua).
- **Codex's findings in this stage**: six, two on each of pull requests 37, 38 and 39, all fixed, each in the pull request after. For the tag, the findings on the stage's last pull request are read before tagging and are fixed or listed.
- **The stage is tagged with two tasks carried over**: the second half of T0.4-07 (waits for Q3) and T0.4-08 (waits for a per-token key). Joshua said of both on 2026-12-24 that they block nothing.

### D71: the task list for stage 0.5, and the choices behind it (2026-12-24)

Written by the agent under the standing rules. The list is in `docs/TASKS.md`.

- **Nine tasks in three pull requests**, as D70 allows: agents in the database, starter roles and custom agents; a model for each agent, the lineup and the one window; handoffs and reviewing changes. Then the end of the stage.
- **Agents belong to a project and are kept in the app's database.** The spec speaks of "the project's agents" (F-AGT-1) and of a new project starting with four (F-AGT-2). The engine has one set of settings for all folders, so the agents of every project are written into it under names that cannot collide.
- **No permission is given to any agent in this stage.** F-PERM is stage 0.6, and the build plan puts it "before any feature that lets agents act unattended". Reviewing changes (F-CHAT-2) therefore sits on top of an agent that asks before every write.
- **The four stats of F-AGT-1 are shown as "not rated yet".** They are F-MOD-1 to F-MOD-5, stage 0.8. The lineup is built now with their places, and the spec's test for F-AGT-1 is complete only in stage 0.8. *For Joshua: the other way would be to move the lineup's stats test to stage 0.8 in the build plan; nothing changes in what is built.*
- **The "recommended model" of F-AGT-2 is a first pick, not a judgment**, until the ratings exist: the first model the first connected provider lists. A list of good models written into the app would break F-PROV-6 and go stale. *For Joshua: say if the starter agents should stay without a model until he picks.*
- **Handoffs and diffs start with a trial of the engine**, as the catalogue did in stage 0.4, because what its client offers (`session.compact`, `session.diff`, `session.revert`) is known by name only.

### D72: agents in the database (2026-12-24)

T0.5-01 and T0.5-02, first piece: the table and the starter roles.

- **A table `agents`**, step 7 of the layout: a number, the project, a name, a role and instructions. An agent belongs to one project. A name is unique in its project, with capital and small letters counted as the same, is one line, and has 40 characters at most. A project holds 24 agents at most.
- **The engine knows an agent as `agent-<number>`.** The number is never given out twice (the table counts on, also after a removal), so renaming an agent changes nothing for the engine, and what a removed agent said is never taken for a newer agent's. The model chosen for an agent is kept under that same name, as before, and goes when the agent is removed.
- **The four starter agents** are planner, coder, reviewer and researcher, each with a role in a few words and instructions of three or four plain sentences (`agents::STARTERS`). A project is given them once; the project remembers that, so a user who removes all four does not get them back.
- **No permission is written for any of them.** The instructions say what each is for; what each may do is stage 0.6.

