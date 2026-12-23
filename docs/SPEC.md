# Product spec

Author: Joshua Walderbach
Status: approved 2026-12-20. Revised 2026-12-22.
Working title: undecided. The placeholder is "AI Coding Helper" (the repository is `unamed-ai-coding-helper`)

This is the single source of truth for what version 1.0 contains. Agents build from it and may not change it. New ideas go in `docs/IDEAS.md` for Joshua to approve.

## 1. What the app is

A desktop app for macOS and Windows that lets a person set up a small team of AI agents, give each agent its own model, and use them to chat and to write code, with cost and permissions visible at all times.

It is built for beginners first. Everything must be usable by someone who has never opened a terminal. Experienced users get the same screens plus an advanced panel on each one.

## 2. Principles

Every feature is judged against these, in this order.

1. **Safe by default.** A new user cannot accidentally let an agent do something they did not expect.
2. **Plain language.** No term appears on screen without a one-tap explanation.
3. **Function before looks.** A feature works and is tested before it is styled.
4. **Simple first, advanced available.** Defaults are recommended and pre-selected. Every default can be changed.
5. **Nothing hidden about cost.** Tokens and money are shown where the spending happens.
6. **Credit.** Joshua Walderbach is credited as the original author in every source file and inside the app.

## 3. Decisions already made

| Decision | Choice | Why |
| --- | --- | --- |
| App framework | Tauri 2 | One codebase for macOS and Windows |
| Agent engine | OpenCode, pinned to 2.6.6, bundled inside the app | Per-agent models, cost records and a headless server mode, all confirmed by test on 2026-12-20 |
| Runner-up engine | Goose | Fallback only if OpenCode fails stage 0.2 |
| License | GPL version 3 or later, with an added author-attribution term under section 7(b), written out in `NOTICE` | Credit must travel with every copy and show inside the app |
| Release shape | One full-featured 1.0, reached through private 0.x milestones | No stripped-down first version |
| Repository | Public on GitHub | Free branch protection and free test runs |

The reasons behind each decision are kept in `docs/DECISIONS.md`. Agents do not reopen them.

## 4. What the engine test established

These are facts about OpenCode 2.6.6 observed on Joshua's Mac. Features below rely on them.

- Each agent in the config takes its own `model` (`provider/model-id`) and a list of permission rules (`action`, `resource`, `effect` of `allow`, `ask` or `deny`).
- `opencode run --agent <name>` ran two custom agents on two different models, and the usage summary listed both models separately.
- The usage summary (`opencode stats --json`) groups by model only. It has no per-agent breakdown.
- The session record (`opencode session export <id>`) has, on every assistant step: `agent`, `model.id`, `model.providerID`, `cost`, `tokens` (`input`, `output`, `reasoning`, `cache.read`, `cache.write`), and `time` (`created`, `firstToken`, `streamed`, `completed`). Tool calls carry their name, input, status and exit code.
- The usage summary also reports, per tool, how many calls succeeded and failed.
- A session's token total can be higher than the sum of its steps (6,173 against 5,722 in the test). The difference is treated as engine overhead.
- A one-line request used about 5,500 input tokens before the user's words were counted. That is the engine's fixed overhead per request.
- Signed in with a ChatGPT plan, every `cost` field is 0. Tokens are still counted.
- By default the engine ran a shell command without asking.
- `opencode serve` runs with no screen, prints an address and protects itself with a password.

## 5. Features

Each feature has an ID, what the user gets, and the tests that prove it. A feature is done only when every listed test exists and passes.

### 5.1 Engine and platform

**F-ENG-1 Bundled engine.** The app ships with OpenCode 2.6.6 inside the installer. The user installs one thing.
- Test: on a machine with no OpenCode installed, the app starts the engine and reports its version as 2.6.6.
- Test: quitting the app stops the engine process.

**F-ENG-2 Private engine connection.** The app starts the engine in headless mode, holds its password in memory only, and never shows or logs it.
- Test: the password does not appear in any log file, settings file or screen.
- Test: a request to the engine without the password is refused.

**F-ENG-3 Engine version guard.** The app refuses to run against any engine version other than the pinned one and says why.
- Test: with a mismatched engine, the app shows a clear message and starts no session.

**F-PLAT-1 macOS and Windows.** Every feature works on both: macOS on Apple Silicon and Windows on x64.
- Test: the full test suite passes on macOS and on Windows in the GitHub test runs.

**F-PLAT-2 Credit in the app.** An About screen names Joshua Walderbach as the original author, shows the license, and lists the open source components used, including OpenCode and its MIT notice.
- Test: the About screen contains the author line and the OpenCode notice.

### 5.2 Projects

**F-PROJ-1 Multiple projects.** A sidebar lists projects. Each project has its own chats, agents, model choices, permissions and usage totals. Projects do not share context.
- Test: a message sent in project A does not appear in project B's history or usage.

**F-PROJ-2 Pick up where you left off.** Everything is saved as it happens. After the app closes, crashes or the computer restarts, each project reopens in the state it was left.
- Test: kill the app mid-session; on restart the conversation and agent setup are intact.

**F-PROJ-3 Project notes.** Each project keeps a short running summary: goals, decisions and where work stopped. A new session reads it first, so the user does not re-explain the project.
- Test: start a new session in an existing project; the first request sent to the model includes the notes.
- Test: the user can view and edit the notes.

### 5.3 Providers and models

**F-PROV-1 API keys.** The user picks a provider and pastes a key. Keys are stored in the operating system's secure keychain, never in a plain file.
- Test: after saving a key, no file under the app's data folder contains it.

**F-PROV-2 ChatGPT plan.** The user can sign in with a ChatGPT plan through the engine's OpenAI sign-in, with no key.
- Test: the sign-in flow completes and OpenAI models appear in the model list.

**F-PROV-3 Claude plan.** If Claude Code is installed and signed in on the machine, the app can use it for Claude models. If it is not installed, the app explains how to get it. The app never asks for a Claude login itself.
- Test: with Claude Code absent, the app shows the "how to get it" step and no login form.
- Note: Anthropic's terms on third-party use of plan credentials must be re-read before this ships. See Open questions.

**F-PROV-4 Local models.** The app detects Ollama and LM Studio on the same machine and lists their models. The user can also enter the address of a server on their network.
- Test: with Ollama running, its models appear without any settings.
- Test: a remote address entered by the user is saved and its models appear.

**F-PROV-5 Other providers.** Any OpenAI-compatible endpoint can be added by address and key.
- Test: a custom endpoint entered by the user can run a prompt.

**F-PROV-6 Live model list.** The list of models comes from each connected provider at run time. No model list is hardcoded.
- Test: the model picker shows exactly what the provider returns.

### 5.4 Agents and roles

**F-AGT-1 The lineup.** The main screen shows the project's agents side by side, each with its role, its model and its stats.
- Test: every agent in the project appears with role, model and the four stats.

**F-AGT-2 Starter roles.** A new project starts with four agents: planner, coder, reviewer and researcher (web retrieval), each with a recommended model for the providers the user connected.
- Test: a new project has the four agents and each has a model assigned.

**F-AGT-3 Custom agents.** The user can add, rename, edit and remove agents, and write each agent's instructions.
- Test: a user-created agent can be selected and answers using its own instructions.

**F-AGT-4 Model per agent.** Each agent has its own model, chosen from a dropdown. Changing one agent's model does not affect the others.
- Test: two agents set to different models each record their own model on their steps.

**F-AGT-5 Handoffs.** When one agent passes work to another, it passes a summary, not the full history, so a small-context model is not overloaded.
- Test: the request received by the second agent is shorter than the first agent's full transcript and contains the summary.

**F-CHAT-1 One window.** The user chats, has code written and manages agents in a single window, and can address a specific agent by name.
- Test: a message addressed to the reviewer is answered by the reviewer.

**F-CHAT-2 Reviewing changes.** Code changes an agent makes are shown as a diff before they are accepted, and can be accepted or rejected per file.
- Test: a rejected file is restored to its previous contents.

### 5.5 Permissions and safety

**F-PERM-1 Safest default.** Every new agent starts in "ask every time". Nothing that reads, writes, runs or goes online happens without a prompt until the user loosens it.
- Test: a new agent asked to run a command produces a permission prompt and runs nothing until approved.
- Test: the engine config the app writes contains no `allow` rule the user did not choose.

**F-PERM-2 Three levels.** Ask every time; ask only for risky actions (deleting, running commands, installing, touching files outside the project, sending data online); full autopilot.
- Test: in the middle level, reading a project file does not prompt and deleting one does.

**F-PERM-3 Helpful prompts.** Each prompt says in plain words what the agent wants to do, offers "always allow this", and links straight to the setting that controls it.
- Test: choosing "always allow" stops the same kind of prompt from appearing again in that project.
- Test: the link opens the matching setting.

**F-PERM-4 Permissions page.** One page lists everything the user has allowed, with a switch to take each one back.
- Test: switching a permission off makes the prompt return.

**F-PERM-5 Undo.** A checkpoint is saved before every change an agent makes. One click restores it.
- Test: after an agent edits three files, undo restores all three exactly.

**F-PERM-6 Activity trail.** Every command an agent ran and every file it changed is listed per session.
- Test: the trail matches the tool calls in the engine's session record.

**F-PERM-7 Project boundary.** An agent cannot read or write outside its project folder unless the user explicitly allows that folder.
- Test: an attempt to write outside the project is blocked or prompts.

### 5.6 Usage and cost

**F-USE-1 Per-step log.** The app records every model call with its project, session, agent, provider, model, token counts, cost, billing type and timings, read from the engine's session records.
- Test: the app's totals for a session equal the sum of the engine's step records for that session.

**F-USE-2 Live meter.** While an agent works, the current task's tokens and dollars update on screen, with dollars prominent.
- Test: the meter changes after each step completes.

**F-USE-3 Project totals.** A usage page shows the project's total spend and tokens, its share by model, its share by agent, and spend per day.
- Test: the by-agent shares add up to the project total.
- Test: the view can switch between dollars and tokens.

**F-USE-4 Billing types.** A per-token key shows dollars. A subscription shows tokens and the label "included in your plan". A local model shows tokens and, optionally, what the work would have cost on a paid model.
- Test: a subscription session never shows "$0.00" as if it were free; it shows the plan label.

**F-USE-5 Overhead shown.** The fixed engine overhead per request and the instructions file's share are shown as their own lines.
- Test: the usage page lists overhead separately from agent work.

**F-USE-6 Budgets.** The user can set a spending limit per project and per day. The app warns at 80 percent and stops new calls at the limit.
- Test: with a limit set, a call that would exceed it does not start.

**F-USE-7 Context gauge.** Each chat shows how full the model's context is.
- Test: the gauge rises as the conversation grows.

**F-USE-8 Export.** Usage can be exported as CSV.
- Test: the exported rows equal the per-step log.

### 5.7 Model stats and recommendations

**F-MOD-1 Four stats.** Every model shows reasoning, speed, cost and context, each on the same five-step scale: one to five brains for reasoning, a turtle-to-rabbit slider for speed, one to five dollar signs for cost, and a five-step gauge for context.
- Test: every listed model shows all four stats.

**F-MOD-2 Ratings file.** The default ratings live in one data file that updates without a new app release.
- Test: replacing the ratings file changes the displayed defaults without rebuilding the app.

**F-MOD-3 User overrides.** The user can change any rating. Overrides are stored separately, survive ratings updates, and can be reset to default.
- Test: after a ratings update, the user's override is unchanged; reset restores the default.

**F-MOD-4 Explainers.** Tapping any stat opens a one or two sentence explanation of what it means for the user, with an everyday example.
- Test: each of the four stats has an explainer.

**F-MOD-5 Measured speed.** The app measures real response times from the step timings and adjusts the speed rating for that user's setup.
- Test: after enough calls, the speed shown reflects the measured timings.

**F-MOD-6 Agent-capable flag.** A model that cannot use tools, or fails tool calls often, is marked as unsuitable for working roles and is never recommended for one.
- Test: a model with repeated tool failures is flagged.

**F-MOD-7 Recommendations.** For each role the app pre-selects a recommended model and gives a one-line reason. The user can always pick another.
- Test: every starter role has a recommendation and a reason.

**F-MOD-8 Fallbacks.** If a model is down or rate limited, the agent switches to a backup the user has approved and says so.
- Test: a simulated rate limit triggers the switch and a visible notice.

### 5.8 Instructions file

**F-INS-1 One editor.** Each project has an Instructions page with a plain editor. The app writes the content to the file each AI tool expects, so the user edits once.
- Test: saving the page updates the file the engine reads.

**F-INS-2 Price on the page.** The page shows how many tokens the instructions add to every message.
- Test: the number matches a token count of the file.

**F-INS-3 Optimize.** An optimize button proposes a tighter version using a strong model. It looks for duplicates, contradictions, filler the model does anyway, and rarely needed sections that can move to a side file read only when needed.
- Test: the proposal for a file containing a known duplicate removes one copy.

**F-INS-4 Line-by-line approval.** Every proposed change is shown with its reason and accepted or rejected one at a time. Nothing is rewritten without approval.
- Test: rejecting all changes leaves the file byte-for-byte unchanged.

**F-INS-5 User rules.** The user can add their own optimization rules, which apply on top of the defaults.
- Test: a rule "never change the Security section" leaves that section untouched.

**F-INS-6 Cost shown first.** The estimated cost of running the optimizer is shown before it runs.
- Test: the estimate appears before any model call is made.

### 5.9 Keep Going (Ralph loop)

**F-LOOP-1 Setup card.** A loop is created by answering three questions: what should be done, how will we know it is finished, and what is the most to spend.
- Test: a loop cannot start without all three.

**F-LOOP-2 Checkable finish line.** The finish line is chosen from checkable options: all tests pass, every item on a list is ticked, or a reviewer agent approves.
- Test: a loop with "all tests pass" stops when the tests pass.

**F-LOOP-3 Fresh start each pass.** Each pass starts with a clean context and reads the project notes and task list.
- Test: pass two does not include pass one's transcript.

**F-LOOP-4 Live view.** The loop shows the pass number, what it just did, whether checks passed, and the spend so far. Pause and stop are always visible.
- Test: stop ends the loop before the next pass.

**F-LOOP-5 Limits.** A loop stops at its spending cap or its maximum number of passes.
- Test: a loop with a cap stops when the cap is reached.

**F-LOOP-6 Stall detection.** If three passes change nothing, the loop stops and asks the user.
- Test: a loop that makes no changes stops after three passes.

**F-LOOP-7 Saved loops.** Loops are saved per project, with starter templates. The feature is named plainly, with "also known as a Ralph loop" in its explainer.
- Test: a saved loop can be run again.

**F-LOOP-8 Coding only in 1.0.** Loops are offered for coding tasks, where a finish line can be checked.

### 5.10 Onboarding

**F-ONB-1 First run.** A short walkthrough connects a provider, picks a starting setup and opens a project. It can be skipped, and skipping gives the safe defaults.
- Test: skipping leaves every agent in "ask every time".

**F-ONB-2 Permission questions.** The walkthrough asks four or five plain questions about what agents may do, each with a line on what it means in practice.
- Test: the answers set the matching permissions.

**F-ONB-3 Missing pieces.** Where a choice needs something installed (Claude Code, Ollama), the app detects it and gives a direct link.
- Test: choosing local models without Ollama or LM Studio shows the install help.

## 6. Out of scope for 1.0

- Mobile apps and Linux installers.
- An installer for Intel Macs, and a native installer for Windows on ARM. Nothing in the code may rule them out later.
- Gemini and Grok subscription sign-in. No supported route was found.
- Loops for writing or research tasks.
- Team features, accounts or any server run by the project.
- Chatting with a user's document library.

## 7. Open questions for Joshua

| # | Question | Needed by |
| --- | --- | --- |
| Q1 | Final product name. It is defined in one place in the code so a rename is one change. | 1.0 |
| Q2 | Decided 2026-12-20: "version 3 or later", with the attribution wording in `NOTICE`. Still open: a lawyer's read of that wording, including how the attribution term carries over to later license versions. | Before 1.0 |
| Q3 | Claude plan support: confirm Anthropic's current terms allow driving a user's own installed Claude Code from a third-party app. | Before stage 0.4 ships F-PROV-3 |
| Q4 | A per-token API key for one provider, so real dollar figures can be tested. | Stage 0.2 |
| Q5 | Apple developer account and a Windows signing certificate. | Stage 0.11 |
