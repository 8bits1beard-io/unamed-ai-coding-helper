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
