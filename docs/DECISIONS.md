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
