# Agent rules

Original author: Joshua Walderbach. License: GPL version 3 or later, with an attribution term (see `LICENSE` and `NOTICE`).

This file is read on every request, so it stays short. The detail is in the documents it points to.

## Read first

1. `docs/SPEC.md`: what version 1.0 contains. Never edit it.
2. `docs/BUILD_PLAN.md`: how the work is done. Never edit it.
3. `docs/PROGRESS.md`: where the work stands. Keep it current.
4. `docs/TASKS.md`: the next task.

## How to work

- Do one task at a time, using the cycle in section 4 of the build plan.
- Write the test before the code. Run the full checks before every commit.
- Never commit while any check is failing.
- Every change reaches `main` through a pull request with passing test runs.
- After three failed attempts at a task, stop, record why, mark it blocked, and move on.
- Put ideas that are not in the spec in `docs/IDEAS.md`. Do not build them.

## Never

- Edit the spec, the build plan or the license.
- Delete, skip or weaken a test to make it pass.
- Push to `main` directly, force push, or merge with failing checks.
- Remove or change an author or copyright line.
- Commit keys, passwords, tokens or personal data.
- Add a dependency that is not compatible with GPL version 3 or later.
- Change the pinned OpenCode version (2.6.6).

## Every source file

Starts with the three-line header in `docs/DECISIONS.md`, entry D5: the copyright line naming Joshua Walderbach, the license identifier `GPL-3.0-or-later`, and the pointer to `NOTICE`.

## Code Review Rules

### Tests are never weakened

Flag any change that deletes a test, skips one, loosens an assertion, or changes a test only so that failing code passes. The rollback plan depends on every commit on `main` being a working state. The safe path is to fix the code, or to stop and record the task as blocked.

### Required checks are never weakened

Flag any change to `.github/workflows` that removes or weakens a step in a required job. Branch protection only proves what those jobs actually run, so a job that still passes after losing a step proves less than it appears to. The safe path is to fix what the step found, or to stop and record the task as blocked.

### No secrets and no way to leak them

Flag any key, token, password or the engine's server password appearing in code, tests, logs, settings files or error messages. The repository is public and the app handles users' API keys. Secrets belong in the operating system keychain or in memory only.

### Safe by default

Flag any change that lets an agent read, write, run a command or reach the network without a permission the user chose, or that writes an `allow` rule into the engine config that the user did not pick. New users must not be able to grant access by accident.

### Stay inside the spec

Flag features, settings or dependencies that `docs/SPEC.md` does not call for, and any edit to the spec, the build plan or the license.
