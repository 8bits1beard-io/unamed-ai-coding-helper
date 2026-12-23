# AI Coding Helper

Original author: Joshua Walderbach

"AI Coding Helper" is a placeholder name. The final name is not decided.

## What it is

A desktop app for macOS and Windows that lets a person set up a small team of AI agents, give each agent its own model, and use them to chat and to write code, with cost and permissions visible at all times. It is built for beginners first.

The app is not usable yet. Today the repository holds an empty app that opens one window and shows its name and version. What version 1.0 will contain is in `docs/SPEC.md`, and where the work stands is in `docs/PROGRESS.md`.

## Run the checks

You need Node 26.15.1 and Rust 1.100.1.

```
npm ci
npm run check
npm run build:local
```

- `npm run check` runs format, lint, type checks, the header check, the license check and every test.
- `npm run build:local` builds the interface and then the app, without an installer.

The UI test and the installers are built by the GitHub runs on every pull request, not on your machine.

## License

GPL version 3 or later, with an attribution term. See `LICENSE` and `NOTICE`.
