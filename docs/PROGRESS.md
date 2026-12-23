# Progress

Author: Joshua Walderbach

The running log. Read this first on every pass. It must always be current enough that a fresh session can continue from it alone.

## Where things stand

- Stage: 0.2 Engine (the gate). Its task list is in `docs/TASKS.md`. Joshua approved it on 2026-12-23 with one change, and his decisions for the stage are D38. Stage 0.1 is complete and tagged `v0.1.0`; its summary is in the section "Stage 0.1 summary" below.
- Done in stage 0.2: T0.2-00, T0.2-00a, T0.2-01 (the engine is inside the app, D39).
- Next: T0.2-02, then the tasks of stage 0.2 in order, without waiting for Joshua's go-ahead (his instruction of 2026-12-23). Stop only when he is needed, and write exactly what is needed at the top of "Waiting on Joshua" as well as telling him. T0.2-09 has moved to stage 0.4 and the stage tag does not wait for it.
- Engine files (found on 2026-12-23): OpenCode 2.6.6 is published two ways. As npm packages, one per system, `@opencode/cli-darwin-arm64` and `@opencode/cli-windows-x64`, MIT, no install script, about 235 MB and 274 MB unpacked, from `registry.npmjs.org`, which the sandbox already allows. And as files on the GitHub release `v2.6.6` of `anomalyco/opencode`, with SHA-256 checksums, which `github.com` hands on to `release-assets.githubusercontent.com`, an address not on the list. The task list uses the npm packages.
- State: every task of stage 0.1 is done. One check is still open from T0.1-11: Joshua installs the macOS installer and sees the window open. The repository holds an empty Tauri app that opens one window and shows its name and version.
- Claude Code settings are in `.claude/settings.json` (D35). A guard reads every shell command. It also refuses a harmless command whose text mentions a refused one, so write files with the file tools, not from the shell.
- Shell commands run in a sandbox (D35, D36). Nine files are protected and an agent cannot change them by any route; a change to one is a patch that Joshua reads and applies himself with `! git apply <file>`.
- **Guard findings that branch protection or the sandbox already cover** (Joshua, 2026-12-22, D36): answer the finding with that reason, list it under "Needs Joshua's review", and save the fix as a file in `docs/pending/`. Do not ask Joshua to apply each one as it comes.
- **Waiting for Joshua's next batch of protected-file changes:** `docs/pending/build-plan.md`, a note on what the build plan should lose from stage 0.2 (D38). No saved guard fix is waiting; the one of 2026-12-22 was applied on 2026-12-23.
- **Order after Joshua changes a protected file** (his instruction of 2026-12-22; it applies every time): the sandbox refuses writes to the nine protected files, and that includes git writing them during a checkout. So after such a pull request merges, do not run `git checkout main` while the local `main` is behind. First run `git fetch origin main:main`, which moves the local `main` without touching any file, and only then switch to it.
- If GitHub cancels a job because no machine picked it up, that is a fault at GitHub, not a failing check (Joshua, 2026-12-21). Run the job again, up to three times, and note each time in the log below. If it still has not run after three tries, stop and tell Joshua.
- UI tests: `npm run test:ui`, in the GitHub runs only (D36). It opens the app's window, which the sandbox does not allow. It is not part of `npm run check`.
- Branch protection is on for `main` (see below). A pull request merges only when "Checks on macOS", "Checks on Windows" and "Secret scan" all pass on its final commit and its branch is up to date with `main`.
- Before every commit: `npm run check`. It runs format, lint, typecheck, the header check, the license check and test for the interface and the Rust backend.
- Local builds: always `npm run build:local` (D36). `npm run build:app` is for the GitHub runs. Never build an installer locally (D23).
- Cycle changes (build plan section 4, decisions D11 and D12): make every commit first, with the tracking-file update as the last one, and only then open the pull request, so Codex's one automatic review covers everything. Ask Codex again only after pushing fixes for its findings.

## Waiting on Joshua

- **Later in stage 0.2, not yet: sign the bundled engine in to OpenAI with the ChatGPT plan**, with one command the agent gives once T0.2-02 has fixed the engine's folders. It is needed to try the chat screen of T0.2-10 with a real model, and for nothing before that.
- **For T0.1-11: install the macOS installer and confirm the window opens.** Steps:
  1. On GitHub, open the repository's Actions tab, choose the "Installers" workflow, and open its newest run on `main` or on pull request 13.
  2. At the bottom of the run page, under Artifacts, download `installer-macos-26` and unzip it. Inside is `AI Coding Helper_0.1.0_aarch64.dmg`.
  3. Open the disk image and drag the app to Applications.
  4. Open the app. It is not signed, so macOS will refuse the first time. Go to System Settings, Privacy & Security, scroll down, and choose "Open Anyway" for AI Coding Helper.
  5. Confirm one window opens, titled "AI Coding Helper", showing "AI Coding Helper 0.1.0". Then tell the agent, and delete the app if you like.

## Stage 0.1 summary

Written on 2026-12-22 as part of T0.1-13, the last task of the stage. The tag `v0.1.0` is made after that task's pull request merges.

- **What exists.** An empty Tauri app that opens one window and shows its name and version, defined in one place. One command, `npm run check`, runs format, lint, type checks, the header check, the license check and every test, and `npm run build:local` builds the app. The GitHub runs do the same on macOS and Windows for every pull request, and also run the UI test against the real app, scan for secrets, and build an unsigned installer for each system.
- **How it went.** Fifteen tasks, T0.1-01 to T0.1-13 with T0.1-08a and T0.1-12a added on the way, in fifteen pull requests. No task was blocked. Decisions D11 to D37 were recorded.
- **What the stage taught, now written into the build plan by Joshua (D37).**
  - The UI test works on the real app on both systems, so the browser fallback is not needed.
  - An agent's shell commands run in a sandbox, behind a guard, and nine files can be changed only by Joshua. The UI test and the Tauri build tool cannot run in the sandbox, so they belong to the GitHub runs.
  - The list of network addresses an agent can reach lives in Joshua's own settings.
  - GitHub's macOS machines are short. A job that no machine picks up is run again, not treated as a failure. No other free label is known to be better.
  - Codex reviews are useful on the guard: three reviews found three real gaps in how it read a push.
- **Still open for Joshua.**
  - Install the macOS installer and see the window open (T0.1-11, steps under "Waiting on Joshua").
  - Apply the saved guard fix in `docs/pending/` with his next batch of protected-file changes.
  - Read the list "Needs Joshua's review".
  - Before stage 0.2: add the engine's download address to his network list.
- **Known and not acted on.** GitHub reports four moderate alerts on packages used only by development tools: `css-what`, `minimatch` (two) and `glob`. None is in the app.
- **Not done in this stage, by design.** Nobody has yet started the app from an installer. Signing waits for stage 0.11.

## Branch protection

Joshua turned on branch protection for `main` on 2026-12-21, earlier than the build plan's "end of stage 0.1". The settings, as read back from GitHub:

- A pull request is required. No approving review is required.
- The checks "Checks on macOS", "Checks on Windows" and "Secret scan" must pass (read back on 2026-12-22).
- The branch must be up to date with `main` before it merges. So each task branch starts from the latest `main`, and if `main` moves while a pull request is open, the branch is brought up to date by merging `main` into it, never by force pushing.
- The rules apply to administrators too.

## Technology checks made on 2026-12-20

These are findings. T0.1-02 records them in `docs/DECISIONS.md`.

### 1. Tauri automated UI testing on macOS: it works now

- Tauri's WebDriver page (last updated 2026-11-25) recommends WebdriverIO with `@wdio/tauri-service`, "which works on Windows, Linux, and macOS".
- macOS is supported through an embedded WebDriver server that runs inside the app, supplied by the Rust crate `tauri-plugin-wdio-webdriver`. No outside driver is needed.
- The older route, running `tauri-driver` directly, is still Windows and Linux only, because macOS has no WKWebView driver.
- Versions seen on the registries: `@wdio/tauri-service` 2.0.0 (MIT) and `tauri-plugin-wdio-webdriver` 2.0.0. The crate's license still has to be confirmed in T0.1-02.
- The driver plugin must be in debug builds only. One WebdriverIO page shows it without that guard; the other two say to guard it. We guard it.
- Caution: neither Tauri's nor WebdriverIO's sample GitHub workflow actually runs the tests on macOS. The claim is documented but we have not seen it run. T0.1-10 proves it or falls back.
- Result: the fallback in build plan section 2 is not expected to be needed. It stays as the fallback.

### 2. OpenCode's client library for version 2

- The name is `@opencode/client`, version 2.6.6, MIT license, published from `github.com/anomalyco/opencode`. Its version numbers follow the engine's, so it is pinned to exactly 2.6.6.
- It connects to a running server: `OpenCode.make({ baseUrl, headers })`. Events come from `client.event.subscribe()`, which is live only, with no replay and no automatic reconnection.
- `@opencode-ai/sdk` is the version 1 library. Its latest release is 1.19.6 and it has no 2.x release. Do not use it.
- `@opencode/sdk` 2.6.6 also exists but is a different thing: it runs the engine inside the calling program with no network listener. The app runs the bundled engine as a separate process, so `@opencode/client` is the right one.
- OpenCode 2.6.6 is installed on Joshua's Mac, and `opencode serve --help` describes it as "Start the v2 API and web server".

### Things noticed for stage 0.2 (not stage 0.1 work)

- The document at `https://opencode.ai/docs/openapi.json` gives its own version as `0.0.1` and calls itself experimental. It cannot be tied to engine 2.6.6 by its version number. Stage 0.2 should take the interface from the pinned 2.6.6 package rather than trust the live address.
- The client's documentation shows sign-in through request headers and does not mention a server password. The spec's engine test saw `opencode serve` protect itself with a password. Stage 0.2 must work out exactly how the password is passed for 2.6.6 before F-ENG-2 is built.
- From Joshua, 2026-12-20: OpenCode's API page describes a pairing flow. `POST /api/pair` gives a single-use code, which is redeemed for a session token that is used as the password. This is the likely answer to the point above and the first thing to test for F-ENG-2.
- OpenCode's documentation installs with `bun`. The packages are ordinary npm packages, so npm is used.

## Blocked tasks

None.

## Needs Joshua's review: Codex findings answered instead of fixed

Every Codex finding that was answered with a reason, rather than fixed, is listed here with a link to the finding and to the reply.

- Pull request 1, T0.1-01. Codex flagged the edit to `docs/BUILD_PLAN.md` as breaking the rule in `AGENTS.md`. Answered: Joshua authorized the two edits, recorded as D11 and D12. Joshua has since said `AGENTS.md` stays as it is and a Codex flag on an authorized edit is expected.
  - Finding: https://github.com/8bits1beard-io/unamed-ai-coding-helper/pull/1#discussion_r4997079499
  - Reply: https://github.com/8bits1beard-io/unamed-ai-coding-helper/pull/1#discussion_r4997082891
- Pull request 14, T0.1-12a. Codex found that the guard does not refuse `git push origin HEAD:heads/main`, a short form git reads as `main`. Answered: correct, but branch protection on GitHub refuses any direct push to `main`, so the gap cannot reach `main`; the fix is saved as `docs/pending/guard-push-names.diff` and waits for Joshua (D36). Fixed since: Joshua applied the saved fix on 2026-12-23 (D38).
  - Finding: https://github.com/8bits1beard-io/unamed-ai-coding-helper/pull/14#discussion_r5017144014
  - Reply: https://github.com/8bits1beard-io/unamed-ai-coding-helper/pull/14#discussion_r5017468528
- Pull request 15, T0.1-13. Codex flagged the edits to `docs/SPEC.md` and `docs/BUILD_PLAN.md` under the "Stay inside the spec" rule, noting that D37 records Joshua's authorization but that the rule has no exception for the owner. Answered: the edits are Joshua's own, placed by him and recorded as D37; `AGENTS.md` stays as it is by his earlier decision.
  - Finding: https://github.com/8bits1beard-io/unamed-ai-coding-helper/pull/15#discussion_r5017991791
  - Reply: https://github.com/8bits1beard-io/unamed-ai-coding-helper/pull/15#discussion_r5019040162

## Pull requests merged without a full Codex review

- Pull request 15: the last commit was pushed after Codex's review and was not reviewed. It only lists that review's finding and notes the re-runs, in this file.

- Pull request 14: the last commit was pushed after Codex's third review and was not reviewed. It answers that review's finding instead of fixing it, saves the fix under `docs/pending/`, exempts those two saved files from the header check by exact path, and updates the tracking files.

- Pull request 1: the last commit (D12) was pushed after Codex's second review began and was not reviewed.
- Pull request 3: the commits that set the placeholder name (D24) were pushed after Codex's review. They change `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`, `index.html` and one line of `docs/SPEC.md`. The commits that make the window show the name and version were also pushed after the review. They change `src/App.tsx`, `src/product.d.ts`, `vite.config.ts` and `tsconfig.json`.

## Usage per task

| Task | Rough usage | Notes |
| --- | --- | --- |
| Stage 0.1 planning | One short session | Technology checks and task list. No code. |
| T0.1-01 | Small, same session | Documents only. |
| T0.1-02 | Small, same session | Registry lookups and one documentation pass. Documents only. |
| T0.1-03 | Small to medium, same session | Scaffold written by hand, several builds, two changes asked for by Joshua before the merge. |
| T0.1-04 | Small, same session | One question to Joshua about the lint tool. |
| T0.1-05 | Small, new session day | Mostly waiting: about ten minutes for the first runs on each platform. |
| T0.1-06 | Small, same session | Tests, one small function, five fault demonstrations. |
| T0.1-07 | Small, same session | Tests, one script, six fault demonstrations. |
| T0.1-08 | Small, same session | Tests, one script, two fault demonstrations, one reading of the Foundation's license list. |
| T0.1-08a | Small, same session | Tests and one change to the script. |
| T0.1-09 | Small, same session | One workflow file, one local scan and demonstration. |
| T0.1-10 | Medium, same session | Two documentation passes, about ten local builds and runs, one stop for a license decision. |
| T0.1-11 | Small, same session | One script, one workflow, one trial run on GitHub. |
| T0.1-12 | Small to medium, same session | One documentation pass, one guard script with sixteen tests, two live demonstrations. |
| T0.1-12a | Medium, same session | Three Codex reviews, three sets of changes prepared for Joshua to apply, sandbox trials, three documentation passes. |
| T0.1-13 | Small, same session | A README, two files placed by Joshua, the stage summary. |

## Log

- 2026-12-20: Read the spec, build plan and decisions. Checked the two items in build plan section 2. Wrote the stage 0.1 task list and created the tracking files. Stopped for Joshua's approval.
- 2026-12-20: Joshua approved with three changes: GitHub test runs moved up to T0.1-05, a `git status` check before T0.1-01, and a Codex response with no findings counts as a review. Started T0.1-01. `git status` showed only the four new tracking files untracked; `AGENTS.md`, `CLAUDE.md`, `NOTICE` and the existing `docs/` files were already tracked.
- 2026-12-20: T0.1-01. Opened pull request 1 with the four tracking files. Codex is turned on and working: it started within a minute and finished the first commit with no findings. Joshua authorized one edit to `docs/BUILD_PLAN.md` in this pull request, swapping steps 11 and 12 of section 4, recorded as D11. Codex was asked to review again to cover that commit and this one. How Codex answers: an eyes reaction while it runs, comments if it has findings, a thumbs-up reaction when it finishes with none. It does not review new commits unless asked with a comment.
- 2026-12-20: Joshua authorized a second edit to section 4 of the build plan, recorded as D12, and it was added to pull request 1. This commit was pushed after the second Codex review was requested, so Codex may not have seen it. No third review was requested, in line with D12.
- 2026-12-20: Pull request 1 merged. All eight files in build plan section 3 are on `main`. Codex's second review raised one finding, which was answered and is on the review list above.
- 2026-12-20: T0.1-02. Checked every row of the build plan's section 2 table and recorded D13 to D21. No blocker and no choice differs from the build plan. Two choices the plan left open were made: `rusqlite` for SQLite, used from the Rust side only (D18), and `keyring` for the keychain (D19). Tauri 3 exists as an alpha and is not used (D14).
- 2026-12-20: Joshua decided the 1.0 installers are Apple Silicon only on macOS and x64 only on Windows. Recorded as D22, with the two other installers added to `docs/IDEAS.md`. This was committed on the T0.1-03 branch, not pushed to pull request 2, so that Codex's one review of each pull request covers everything in it (D12).
- 2026-12-20: Pull request 2 merged. Codex reviewed it with no findings.
- 2026-12-20: T0.1-03. Wrote the empty Tauri 2.13.1 app by hand, with the D5 header on every source file, exact version pins, both lockfiles and Rust pinned to 1.100.1. The first build also made an installer, which opened a disk image window and a macOS prompt to control Finder. Joshua stopped it and decided D23: local builds never make an installer. `npm run build:app` passes, `git status` is clean after it, the built app stays running when started, and `npm run tauri dev` got as far as starting the app. The window has not been seen by an agent; Joshua confirms that. The icons are a plain placeholder. The crate is named `app` and the npm package uses the repository name, so the product name does not appear in either.
- 2026-12-20: Codex reviewed pull request 3 with no findings. Before the merge, Joshua dropped the earlier working title and set the placeholder name "AI Coding Helper" (D24), with one authorized edit to the working-title line of `docs/SPEC.md`. The name is now defined only as `productName` in `src-tauri/tauri.conf.json`, and the window title is read from it at startup. Joshua approved the app identifier. These commits were pushed after Codex's review, so they are on the list of changes Codex did not review. Expect Codex to flag the spec edit if it reviews this pull request again.
- 2026-12-20: Joshua ran the app. One window opened with the right title, but it was blank, which looks the same as a failed load. The app now shows one line, the product name and version. Both are read from `src-tauri/tauri.conf.json` by `vite.config.ts` when the interface is built, so the interface repeats neither and needs no permission to ask the backend. A temporary diagnostic, not committed, reported from inside the page in both the built app and development mode: before the change the page had loaded and React had rendered its empty element, with no content security policy violations, script errors or failed loads. After the change the page text is "AI Coding Helper 0.1.0", again with no problems. How it worked, for reuse: a start-up script collecting `securitypolicyviolation`, `error` and `unhandledrejection` events, and a temporary command that printed a report of the page to the terminal.
- 2026-12-20: Joshua ran the app again and saw "AI Coding Helper 0.1.0". T0.1-03 is complete.
- 2026-12-20: Identifier check for `io.github.8bits1beard-io.agents-app`, which has a part that starts with a digit. Apple's rule for bundle identifiers and Tauri's rule for `identifier` are the same: only letters, digits, hyphens and periods, with no rule about what a part starts with. Tauri's Windows installer page puts no limit on it. A test signature made on the Mac with this identifier was accepted and verified. The rule that each part must start with a letter is Android's, and Android also forbids hyphens; mobile apps are out of scope for 1.0. Not tested, because it needs the Apple developer account from stage 0.11: a real Developer ID signature and notarization. Nothing in Apple's documentation suggests they would differ.
- 2026-12-20: Pull request 3 merged.
- 2026-12-20: T0.1-04. Added `npm run format`, `lint`, `typecheck`, `test` and `check`. Found that ESLint's TypeScript tooling does not support TypeScript 7; Joshua chose TypeScript 6.0.3 (D25). Tests were written first. The Rust test failed to compile until the code it needs existed, then passed. The interface test passed on its first run, because the line it checks was added in T0.1-03 at Joshua's request; it was shown to fail when the version was taken out of the app. Eight deliberate faults, four on each side of the app, each made the matching command fail and were undone: bad formatting, a lint error, a type error on the interface side, and a false assertion. `npm run check` failed with one fault present and passes on the clean tree. `npm run build:app` still passes.
- Note for T0.1-05: the Rust lint and test commands run `npm run build` first, so the built interface exists on a fresh checkout. Running the Rust tests locally without it also passed, so this may not be needed, but it has not been tried on a truly clean machine. The GitHub runs will show it.
- 2026-12-20: Pull request 4 merged. Codex reviewed it with no findings.
- 2026-12-21: T0.1-05. Wrote the workflow and tried it first on draft pull request 5, which held one deliberately failing test. Both jobs failed at the test step with the expected message, after format, lint and typecheck had passed, and the app built on both platforms. That is the first proof the app builds on Windows. The draft was closed without merging and its branch deleted. The workflow needed no fixes. The first runs took about ten minutes with nothing saved from earlier runs. Build output is saved for reuse only when a job passes.
- Still unknown: whether the Rust commands need the interface built first. The commands build it first, which costs about a second, so it was left as it is.
- 2026-12-21: Pull request 6 merged after both jobs passed. Codex reviewed it with no findings. Joshua turned on branch protection for `main`.
- 2026-12-21: T0.1-06. The name was already defined once (D24). This task added the version to the same rule and the tests that guard both (D27). The Rust test for the window title was written first and failed until its function existed. The three interface tests passed on their first run, because the code already met them; each was then shown to fail on a deliberate fault: a different version in `package.json`, a different version in `Cargo.toml`, and the name written a second time in the interface. A fourth fault, the name repeated as a window title in the config, failed the Rust test. Changing the name in the definition and nowhere else left `npm run check` passing, and the built app and interface held the new name and not the old one. All faults were undone. The version is 0.1.0.
- Limit of these tests: Tauri's test runtime does not record window titles, so no unit test can read the real window's title. The Rust test checks the function that supplies the title. Joshua has seen the real title, and the UI test in T0.1-10 will check it automatically.
- 2026-12-21: Pull request 7 merged after both jobs passed. Codex reviewed it with no findings. It was the first merge under branch protection.
- 2026-12-21: T0.1-07. Joshua approved exempting files that cannot hold a comment by their exact path, with any new kind of file failing until decided, and added a test of the author and license fields in `package.json` and `Cargo.toml`. The tests were written first and failed until the code existed. The header check passes on all 44 files. Six deliberate faults each failed and were undone: the header removed from `src/App.tsx` made `npm run check` fail and name the file; a new `.css` file failed as undecided; and a changed author or a removed license in `package.json`, and a changed license or removed authors in `Cargo.toml`, each failed the metadata test. New command: `npm run headers` (D28).
- 2026-12-21: Pull request 8 merged after both jobs passed. Codex reviewed it with no findings.
- 2026-12-21: T0.1-08. The tests were written first and failed until the code existed. The license check passes on the real dependencies: 215 npm packages and 378 Rust crates. Two deliberate faults failed and were undone: giving `react` an incompatible license in the lockfile made `npm run check` fail and name it, and taking `MPL-2.0` off the list failed 17 dependencies. New command: `npm run licenses` (D29). The Foundation's license page could be read in full only for its first part; the entries for `CC-BY-4.0`, and the absence of `BlueOak-1.0.0` and the LLVM exception, come from a summary of the rest and are marked for Joshua.
- 2026-12-21: Pull request 9 merged after both jobs passed. Codex reviewed it with no findings.
- 2026-12-21: Joshua confirmed the Markdown rule (D28) and the script in place of `cargo-deny` (D29). He confirmed the three judged licenses on one condition, done as T0.1-08a: two tiers (D30). He turned on GitHub secret scanning, push protection and dependency alerts.
- 2026-12-21: T0.1-08a. The tests were written first and eight failed until the code existed. The earlier license tests keep every assertion; their sample dependencies gained the new "part of the app" field, set to the stricter value. The check passes on the real dependencies. One deliberate fault failed and was undone: with `caniuse-lite` and `minimatch` no longer marked as development tools in the lockfile, `npm run check` failed and named both.
- 2026-12-21: Pull request 10 merged. Codex reviewed it with no findings. Its macOS job was cancelled by GitHub after 15 minutes because no macOS machine picked it up; GitHub's note gave capacity as the reason. The job was run again and passed. If this happens again, run the failed job again before looking for a fault in the code.
- 2026-12-21: T0.1-09. Joshua approved gitleaks, the job name "Secret scan" and the use of the scratch folder for a local run. Locally, gitleaks 8.30.1 was downloaded to the scratch folder and matched its published checksum; a wrong checksum was shown to be refused. The scan of the full history found nothing. That local scan included the one commit of the closed draft pull request 5, which the GitHub job does not fetch. A file holding a made-up key in a known format, written outside the repository and never committed, made the scanner fail, and was deleted. On GitHub, the scan ran on the pushed branch before any pull request existed, checked the download, scanned 29 commits and found nothing. GitHub's secret scanning and push protection were read back as on.
- 2026-12-21: Pull request 11 merged. Codex reviewed it with no findings. Its macOS job was cancelled by GitHub unstarted after 15 minutes, as on pull request 10. Run again once; it passed.
- 2026-12-21: T0.1-10. The embedded driver worked on the Mac at the first attempt: the test started the real app, read its text and saved a screenshot. Two things needed work. The page title is not the window title, so the test build is given the right to ask Tauri for the real title. And the test service waits five seconds before each element lookup for a helper plugin the app does not have, so the tests read the page another way. The saved screenshot was looked at and shows "AI Coding Helper 0.1.0". Shown once: the UI test fails against an ordinary build, which has no driver, and a release build with the driver does not compile.
- 2026-12-21: The license check stopped the task, as it should: four packages the UI test tools need were not allowed. Joshua approved three licenses for the tools-only tier and one named exception (D32). While adding them, a gap in T0.1-08 was found and closed: crates that only an optional feature brings in were not being checked. They are now, and all pass.
- 2026-12-22: Pull request 12 merged. On GitHub the UI test passed at the first run on both platforms, three tests each, and each job kept its screenshot. The Windows screenshot was looked at and shows "AI Coding Helper 0.1.0". Codex reviewed the pull request with no findings. No job needed running again.
- 2026-12-22: T0.1-11. The tests were written first and failed until the code existed. The workflow was tried on draft pull request 13 and both installer jobs passed at the first run, in about four and five minutes. Both installers were downloaded to the scratch folder. The Windows one is a 1.9 MB setup program for x64. The macOS one is a 2.7 MB disk image; it was attached without opening a Finder window and holds the app at version 0.1.0, with the approved identifier, built for Apple Silicon only, with a local signature and no developer identity. The release app contains no trace of the UI test driver. The app from the installer has not been started by anyone yet; that is Joshua's check.
- 2026-12-22: Pull request 13 merged. Codex reviewed it with no findings. Its two macOS jobs waited about twenty minutes for a machine and then ran and passed; GitHub did not cancel them, so no job was run again.
- 2026-12-22: T0.1-12. The tests were written first and failed until the code existed. Claude Code's documentation says its block rules for shell commands match only the plain form of a command, so a guard script was added that reads every shell command before it runs (D35). The settings took effect in the running session as soon as the file existed. Shown once, for real: a direct push to the main branch was refused by the guard, and an edit of the spec with the file tools was refused by the block rule. The guard also refused a harmless command that wrote a test file, because the text of the file mentioned a refused command; the file tools were used instead. An attempt to add one more setting to the settings file from the shell was refused by Claude Code itself, as a change to the agent's own oversight, and was not tried another way. The task waits for Joshua's approval and does not merge without it.
- 2026-12-22: Codex reviewed pull request 14 and found one real gap: a push that names its remote with an option got past the guard. The settings stop an agent from editing the guard, as designed, so the fix was written as a patch, tested on a copy in the scratch folder, and applied by Joshua. At his request the same patch also protects the two rule files for agents, the settings and the guard itself from shell commands and from patches, and switches on the sandbox for shell commands. A new Codex review rule about required checks was added to the rules file before it became protected.
- 2026-12-22: The sandbox took effect in the running session without a restart. Shown once: a write to the home folder was refused, and a write to a build tool's folder was allowed. `npm run check` passes inside it. The app build and the UI test do not, and an address off the allowed list was not refused; all three are listed for Joshua above. A copy made with a shell command from the settings file to the scratch folder was refused by Claude Code as a write to the settings file, which it was not; the copy was written with the file tools instead.
- 2026-12-22: On pull request 14, commit `eb0aa50`, GitHub cancelled "Checks on macOS" and "Installer for macOS" after 15 minutes because no runner picked them up. Re-run once, the first of three tries allowed.
- 2026-12-22: T0.1-12a, inside pull request 14. Codex's second review found that a push of all matching branches or one with a wildcard was not refused. The fix and the hardening Joshua asked for were written as one file of changes, tested on a copy, and applied by Joshua. Decision D36 lists what changed. Shown once, inside the sandbox: a script that opened each of the nine protected files for writing was refused nine times with "Operation not permitted", and the same script was allowed on `README.md`. Shown once: the hook command from the settings ended with exit code 2 when its guard file did not exist, and with 0 for an ordinary command with the real guard. With the strict network setting and the seven addresses in Joshua's own settings, the seven were reached and `example.com` was refused. One existing test was changed, in `scripts/ui-test-driver.test.ts`: it used to flag any script that switches on a feature, and now flags the UI test feature, all features at once and the UI test settings, and requires that the only other feature named is the one the local build needs.
- 2026-12-22: Pull request 14. Codex's third review found one more form of push the guard does not refuse. Joshua decided to merge with the finding answered: branch protection covers it, and the fix is saved under `docs/pending/`. The re-run of the two macOS jobs on commit `eb0aa50` was overtaken by the next push; on that push all six jobs passed first time.
- 2026-12-22: Pull request 14 merged with all six jobs passing on its final commit. T0.1-13: the local `main` was moved with a fetch before the switch, as the new order requires. Joshua placed corrected copies of `docs/SPEC.md` and `docs/BUILD_PLAN.md` in the working tree himself; the agent read the differences, recorded them as D37 and committed the files as placed, with a new README. The required checks on `main` were read back and now include "Secret scan".
- 2026-12-22: On pull request 15, commit `c06dfe8`, GitHub cancelled "Checks on macOS" and "Installer for macOS" after 15 minutes because no runner picked them up. "Checks on macOS" was re-run and cancelled the same way, then re-run a second time. "Installer for macOS" was re-run once. During this, several `gh` commands from this machine timed out reading from `api.github.com`; each was checked before being repeated, so nothing was posted twice. Codex reviewed the pull request and raised one finding, the expected flag on the two edits Joshua authorized; it is answered and listed above.
- 2026-12-23: Two corrections to the log of 2026-12-22 for pull request 15. First, the entry says "Checks on macOS" was "re-run a second time" on commit `c06dfe8`. It was not: that second command timed out on the network and never reached GitHub. The true count on that commit is one re-run, which was cancelled like the first. Second, the entry stops before the final commit. On the final commit `6ca6e02`, "Installer for macOS" was cancelled for lack of a runner, re-run once and cancelled again, re-run a second time and passed. All six jobs then passed and pull request 15 merged as `14296ee`.
- 2026-12-23: One commit on pull request 15, `6ca6e02`, was made while a check was failing: the commit command did not depend on the result of `npm run check`, and three tests had timed out in that run. The checks were run again on the committed state before it was pushed and passed, and the commit changes only this file. Commit commands now depend on the check result.
- 2026-12-23: The tag `v0.1.0` was made on `14296ee` and pushed. Its secret scan passed. Its installer run built the Windows installer; the macOS installer job was still waiting for a runner when this entry was written, and its result goes in the next entry.
- 2026-12-23: T0.2-00. Wrote the task list for stage 0.2. Read from the npm registry and the GitHub release how engine 2.6.6 is published; the findings are under "Where things stand". No code.
- 2026-12-23: The installer run of the tag `v0.1.0` finished on its first try and produced both installers: Windows 1.9 MB and macOS 2.6 MB. Stage 0.1 is closed on the agent's side.
- 2026-12-23: Pull request 16 (T0.2-00) merged as `3edccc0`. Codex reviewed it with no findings. "Checks on macOS" was cancelled once for lack of a runner and passed on its first re-run.
- 2026-12-23: T0.2-00a. Joshua approved the task list with one change and gave his decisions for the stage (D38). He applied one change to the guard and the settings himself: the push fix that had been saved in `docs/pending/`, and two exact rules for adding the engine packages and the client. The agent added the saved tests, removed the two saved files and their exemption from the header check, and wrote `docs/pending/build-plan.md`. The Codex finding on pull request 14 that was answered and listed is now fixed.
- 2026-12-23: Pull request 17 (T0.2-00a) merged as `4418991`. Codex reviewed it with no findings. "Installer for macOS" was cancelled three times for lack of a runner (the first run and two re-runs) and passed on the third re-run, the last one the rule allows.
- 2026-12-23: T0.2-01. Added the two engine packages with the exact command on the allow list. Tests first: `scripts/engine.test.ts` failed because `scripts/engine.ts` did not exist, and the new installer test failed until the size rule was added. The first version test expected `2.6.6`; the engine answers `opencode v2.6.6`, and the test now expects exactly that. `npm run check` passes (115 tests) and `npm run build:local` passes, with the engine, 235 MB, beside the app's program in `src-tauri/target/debug`. Inside the sandbox the engine runs and gives its version when its four folders are redirected. Not yet known: the size of the installers with the engine, and whether the Windows engine runs in the GitHub run. The pull request's jobs answer both.
