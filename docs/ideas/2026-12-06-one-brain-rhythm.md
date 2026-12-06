# One brain, Rhythm first: decisions and next-session kickoff

- Date: 2026-12-06
- Agent: Claude Code (brainstorm by interactive questions, per the new AGENTS.md rule 5)
- Status: Decided (8 answers below). Next session executes, starting with step 1 of the plan.

## Goal (Luka's words, condensed)

All of Luka's AI work goes into one hub with one brain: Claude Code, Antigravity, Grok and a day of brainstorming. Decisions stay current. When a topic is decided again, the new decision replaces the old one without losing the context of why it changed. Agent superpowers must be visible in the hub: Claude's iOS simulator, browser control and mockups, and Antigravity's browser testing. The first real project is **Rhythm**, Luka's iOS/desktop app.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Desktop app | **Dock app, start by hand.** Safari → File → Add to Dock on `http://127.0.0.1:3001`. The server is started manually, or by asking Claude; there is no launchd service on the MacBook for now. A native wrapper is deferred. |
| 2 | Agent outputs | **Output cards and a panel.** Every screenshot, simulator capture, mockup or test report an agent produces becomes a card in the thread, and an Outputs panel collects them per project. Agents write to a per-run folder, and the hub indexes and shows it. |
| 3 | Memory model | **Supersede with history.** A decision is a record: topic, decision, why, date, status. A new decision on the same topic marks the old one `superseded`, links back to it and notes what changed and why. Agents read only the current decisions. |
| 4 | Capture | **Agent distills, Luka approves.** At the end of a thread, or on a button, an agent drafts the decisions, ideas and lessons. Luka approves, edits or drops each one before it enters the brain. |
| 5 | Rhythm | **Repo workspace with its own project brain.** Register the Rhythm repo as a workspace. It gets its own brain layer on top of the Global Brain, and agents edit in isolated worktrees. |
| 6 | Verification | **Claude Code builds and runs the simulator.** It builds with `xcodebuild`, runs Rhythm with `xcrun simctl` and saves screenshots as output cards. Antigravity gives a second-opinion review. |
| 7 | Self-improvement | **Read before, propose after.** Before a turn, each agent gets the project's current decisions and lessons. After it, the agent proposes new lessons, which go through the same approval step as decision 4. |
| 8 | Order | **Basics first, then the brain.** Each step is usable on its own (see the plan below). |

## Plan for the next session (in order)

1. **Commit current work.** The scaffold, review fixes, PWA redesign, voice input, usage bars and pickers are all still uncommitted. Ask Luka to confirm first, and propose logical commits. Never push.
2. **Basics.**
   - Restart the hub on 3001.
   - Walk Luka through Safari → File → Add to Dock, and write the start/stop steps in `README.md`.
   - Ask Luka where the Rhythm repo lives, then register it as a workspace.
   - Smoke-test Ask and Edit there, and check the diff drawer.
3. **Decision records.**
   - Add a `decisions` store per brain layer (Global and Rhythm), each record with `id, topic, decision, why, date, status (current|superseded), supersedes, supersededBy`.
   - Add an API and UI to list current decisions and open a topic's history.
   - Change the context bundle to include only current decisions.
   - Migrate the existing ADRs as Global decisions.
4. **Distill and approve.**
   - Add a "Distill" action on a thread. An agent drafts decision, idea and lesson items, using the existing decisions to propose supersedes.
   - Add a review sheet with approve, edit or drop for each item. Approved items are written as records and ideas.
   - After-turn lesson proposals feed the same review sheet (decision 7).
5. **Output cards and panel.**
   - Give each run an output folder (`.hub/runs/<id>/outputs/`) and tell agents about it in the prompt.
   - Index the folder after the run, and show image, HTML-mockup and report cards in the thread plus an Outputs panel per workspace.
   - For Rhythm, Claude saves simulator screenshots there.
6. Then the leftovers listed below.

## Still left from before (not blocking)

- Tailscale on the Mac and iPhone (Luka installs and signs in), then `tailscale serve --bg http://127.0.0.1:3001` and `TAILSCALE_ALLOWED_USER`. This enables iPhone voice and remote use.
- GitHub rulesets on `main` before Claude cloud runs (ADR 0007, push policy P2); then cloud runs, and an `agy acp` adapter.
- Mac Mini move: fix `ops/macos/com.luka.ai-hub.plist` (path and env).
- Open question: let Claude usage also update from Luka's own `claude` sessions (status-line script).

## Kickoff prompt for the next session

> Continue luka-ai-hub (`/Users/luka/Desktop/luka-ai-hub`). Read `AGENTS.md`, `STATE.md` and `docs/ideas/2026-12-06-one-brain-rhythm.md`, and follow its "Plan for the next session" in order.
> - Hard rules: personal accounts only. Claude runs only with `CLAUDE_CONFIG_DIR=~/.claude-personal`, never `~/.claude`. Don't use NebCore memory tools or NebGuard bypass markers. Don't push. Commit only after I confirm.
> - Brainstorming means interactive questions with a recommended option (AGENTS.md rule 5). Use them whenever a choice comes up, for example the decision-record file format or where the Rhythm repo lives.
> - Start with step 1 (commit plan for my approval), then step 2.
> - Update `STATE.md` at the end.
