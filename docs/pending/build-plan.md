# Changes waiting for the build plan

Author: Joshua Walderbach

`docs/BUILD_PLAN.md` is a protected file. Only Joshua changes it. This note lists what he has decided should change the next time he edits protected files. An agent keeps the list current and removes an item once the build plan holds it.

## 1. Stage 0.2 loses the real dollar check (decision D38, 2026-12-23)

In section 7, under "0.2 Engine (the gate)", remove this line:

```
- Confirm real dollar figures with a per-token key (spec question Q4).
```

Add the same check to "0.4 Providers and keys", where the key screens are built.

In section 9, the row for stage 0.2 that reads "Provide a per-token API key in the keychain for the cost test. Never in the repository." moves to stage 0.4.

Until then, `docs/TASKS.md` and D38 say what applies: the stage 0.2 tag does not wait for that check.

## 2. Faster rules (decision D70, 2026-12-24)

Joshua decided these on 2026-12-24. Until the build plan says the same, standing rule 7 in `docs/PROGRESS.md` and D70 are what applies. Wherever the build plan says otherwise, it should be brought into line:

- The task cycle (section 4) and anything that says one task for each pull request: up to three related tasks may share one pull request.
- The list of required checks: "Checks on Windows" and "Secret scan". "Checks on macOS" is not required for a merge. A merge also needs the local `npm run check` to have passed on Joshua's Mac.
- The Codex review: waited for at most ten minutes; findings, late or not, are the first item of the next pull request.
- Installers: built on stage tags only, not on every pull request.
- Any step that breaks something on purpose to show that a check fails: removed. Writing tests for every feature stays.
- Before a stage tag: "Checks on macOS" must have passed on the commit being tagged, and every open Codex finding must be fixed or listed.

