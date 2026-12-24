# Ideas

Author: Joshua Walderbach

Anything an agent thinks of that is not in `docs/SPEC.md` goes here for Joshua to approve. Nothing on this page is built until he moves it into the spec.

Each idea is one entry: the date, a one-line description, why it might be worth doing, and which task raised it.

## Open

- 2026-12-20. **Intel Mac installer.** A macOS installer that runs on Intel Macs, either separate or combined with the Apple Silicon one. Why: some users still have Intel Macs. 1.0 ships Apple Silicon only (decision D22). Raised by Joshua when deciding D22.
- 2026-12-20. **Windows on ARM native installer.** A Windows installer built for ARM processors. Why: it would run faster on those machines than the x64 build does through Windows' translation layer. 1.0 ships x64 only (decision D22). Raised by Joshua when deciding D22.
- 2026-12-23. **Rename and remove a project.** Why: the spec's F-PROJ-1 lists projects and says nothing about renaming one or taking one off the list, and users will want both. Removing must say plainly what happens to the folder (nothing) and to the saved conversation. Raised by T0.3-00.
- 2026-12-24. **Only one running copy of the app.** Starting the app a second time would bring the first copy's window to the front instead of running a second copy. Why: two copies share one data folder and each starts its own engine there; T0.3-05 makes sure a second copy does not mark the first's reply as interrupted (D56), but nothing else has been thought through for two copies. Raised by T0.3-05, from a Codex finding.

## Approved by Joshua

None yet.

## Declined

None yet.
