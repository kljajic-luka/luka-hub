# Autonomous improvement runs (ADR 0026, ADR 0027)

While Luka is at work, each signed-in Google account (A1 to A3) runs Antigravity on **Gemini 4 Hydrogen (High)**. Each run picks one gap in Luka Hub, builds the fix, verifies it and commits it. The runner then pushes the branch, opens a PR labelled `auto-run`, waits for the `verify` CI check, and squash-merges.

Since ADR 0027, the hub server owns the runner (`AutoRunService` in `apps/server/src/autoRun/service.ts`) so the Mac and iPhone apps can watch, stop, steer, discard and revert runs live.

## Supervisor (Mac and iPhone)

- **Header pill and sheet:** A pill in the top bar next to the usage pill shows one line across A1 to A3 ("3 building", "A2 needs you", "2 merged today"). Tapping it opens the supervisor (a bottom sheet on phones, a right-side sheet on wider screens) with one card per account (lane, topic, acceptance test, live `now` step, phase, elapsed time, files touched), Start all, Stop all, per-account Pause/Resume, today's cap and the kill switch.
- **Go inside:** Each run creates a hidden hub thread on the Luka Hub repo workspace (`threads.auto_run_id`) whose worktree is the run's worktree. Opening a run shows the activity panel, phase track, file chips, narrator, What's happening card and `/btw`. Auto-run threads are kept out of the regular thread lists; `/api/chat/stream` and normal git edits refuse them so turns cannot bypass the guardrails.
- **Today / Yesterday timeline and Revert:** Finished runs appear with their reasons, PR link, and **Discard** (removes a kept worktree) or **Revert** (for merged runs: opens a revert PR labelled `auto-run`, waits for `verify`, and squash-merges under the same merge gate).
- **Notifications and Morning Brief:** ntfy pushes only on a run that needs Luka (`ready` or `failed`) plus one calm batch summary when a batch finishes (linking to `/?autoRuns=1`). The 07:15 Morning Brief includes an **Auto-runs** section covering the last 24 hours and any paused accounts.

## Stop and Steer

- **Stop:** Sends `SIGTERM` to `agy`'s whole process group and `SIGKILL` after 5 s (`agentTurn.ts`), then waits for the group to exit. The worktree and commits stay so Luka can steer or discard. During publishing (`git push`, `gh pr create`, `gh pr merge`), Stop is never called mid-command: it waits for the active step and checks between steps, so nothing is ever half-merged (an already-opened PR becomes `ready`). Stopping during the CI wait ends the wait right away.
- **Steer:** Interrupts a live run in `preparing`, `building`, or `checking` (or resumes a `held`, `stopped`, or `failed` run that still has its worktree and conversation) and runs `agy --conversation <id>` on the same account in the same worktree with Luka's message. If resume fails, it falls back once to a fresh conversation with a handoff brief. Steered runs go through the same diff guardrails, local checks and merge gate.

## Kill switch and daily cap

- **Kill switch:** Turning on the kill switch in the supervisor (or `touch .hub/auto-run/STOP`) stops every live run and blocks new ones until turned off. Turning it off only allows new runs.
- **Daily cap:** Default 3 real runs per day (`AUTO_RUN_DAILY_CAP`, valid 0 to 15). Dry runs do not count against the cap. The cap can be changed from the supervisor; that setting is saved in `.hub/auto-run/ledger.json` and wins over `AUTO_RUN_DAILY_CAP`.

## Run it from the CLI

`npm run auto-run` asks the running hub (`POST /api/auto-runs/start`) so the app can watch and steer the batch. If the hub is unreachable or `HUB_AUTO_RUNS=off`, the CLI falls back to running the batch in its own process, and the hub displays those runs read-only from `.hub/auto-run/ledger.json`.

```bash
npm run auto-run                       # ask the hub; all signed-in accounts
npm run auto-run -- --accounts 1,3     # only A1 and A3
npm run auto-run -- --dry-run          # stop before pushing (worktrees stay in .hub/auto-run)
npm run auto-run -- --no-merge         # open PRs, leave merging to Luka
npm run auto-run -- --wait             # follow the batch from the terminal until every run finishes
npm run auto-run -- --local            # run in this CLI process even when the hub is up
npm run auto-run -- --cap 5            # daily cap for a local run (the hub uses its own cap)
npm run auto-run -- --status           # today's runs from the ledger
```

Schedule it for weekdays at 09:41 (Mac mini; add `--force` on another Mac):

```bash
npm run build && npm run setup:launchd -- --auto-run --install
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.luka.auto-run.plist
```

The job runs the CLI from this checkout's `apps/server/dist`, so keep the checkout on `main` and rebuild after pulling. Logs go to `~/Library/Logs/luka-auto-run.*.log`.

## Server routes

All routes live in `apps/server/src/autoRun/routes.ts` behind the hub's `/api/*` auth (loopback only unless `HUB_TOKEN` or `TAILSCALE_ALLOWED_USER` is set).

- `GET /api/auto-runs`: current state snapshot (accounts, cap, kill switch, today/yesterday runs). Returns `{ "enabled": false }` when `HUB_AUTO_RUNS=off`.
- `GET /api/auto-runs/stream`: SSE stream emitting `state` snapshots and `ping` heartbeats.
- `POST /api/auto-runs/start`: start a batch (`{ accounts?, dryRun?, noMerge? }`).
- `POST /api/auto-runs/stop-all`: stop every live hub-driven run.
- `POST /api/auto-runs/seen`: mark finished runs seen (`{ ids }`).
- `POST /api/auto-runs/:id/stop`: stop one live run.
- `POST /api/auto-runs/:id/steer`: steer a live or finished run (`{ message }`).
- `POST /api/auto-runs/:id/discard`: remove a finished run's worktree and local branch.
- `POST /api/auto-runs/:id/revert`: start a revert PR for a merged run.
- `PUT /api/auto-runs/accounts/:slot/pause`: pause or resume an account (`{ hours? }` or `{ resume: true }`).
- `PUT /api/auto-runs/kill-switch`: toggle the kill switch (`{ on }`).
- `PUT /api/auto-runs/cap`: set today's daily cap (`{ cap }`, 0 to 15).

## Environment variables

- `HUB_AUTO_RUNS`: set to `off` to disable the hub supervisor (enabled by default). The CLI still works locally.
- `AUTO_RUN_DAILY_CAP`: default daily cap (0 to 15, default `3`). Overridden by the cap set in the supervisor.
- `AUTO_RUN_CI_POLL_SECONDS`: seconds between PR `verify` check polls (1 to 300, default `30`).

## How a run works

1. The runner refuses to start if the kill switch is on, if `gh` isn't signed in as `kljajic-luka`, if `origin` isn't `kljajic-luka/luka-hub`, or if today's cap is used up. An account paused after a quota pushback (or by Luka) is skipped. A run stops if `gemini-4-hydrogen-high` isn't in that account's `agy models`.
2. Each account gets its own lane, so parallel runs don't pick the same gap: A1 **Day one**, A2 **Coming back**, A3 **On the phone**. Runs write their topic and acceptance test to `.hub/auto-run/claims/<day>/` and read the other runs' claims there.
3. `agy` runs in a fresh worktree from `origin/main` (`.hub/auto-run/worktrees/<id>`), using the account's own `HOME` and streaming `--output-format stream-json`. The hub's agent guards apply, so the agent can't push or use `gh`. It commits, then writes `result.json` (type, slug, title, PR body, phone notice).
4. The runner checks the diff (`guardrails.ts`). It holds the run if it touches `STATE.md`, `AGENTS.md`, `CLAUDE.md`, `.github/`, `docs/adr/`, `ops/prompts/`, `apps/server/src/autoRun/`, `apps/server/src/auth.ts`, `packages/core/src/adapters/agentGuards.ts`, `package.json` or lockfiles, `.env*` or `.hub/`; if it is over 800 lines or 40 files; or if it has no commits. It then runs `npm ci` (if needed), typecheck, lint, test and build in the worktree.
5. Publishing goes one run at a time. The runner rebases on `main`, and if `main` moved, it re-checks the diff and runs the checks again. It then names the branch `<type>/auto-<slug>-a<n>-<yyyymmdd-hhmm>`, pushes, and opens the PR. It waits up to 40 minutes for `verify` and squash-merges only when the merge gate passes. Last, it posts a receipt comment with the merge commit.
6. Each phase (`preparing`, `building`, `checking`, `publishing`, `waiting-ci`, `merging`) and final status (`merged`, `ready`, `held`, `failed`, `stopped`) is saved in `.hub/auto-run/ledger.json`. On hub startup, crash recovery kills orphaned `agy` process groups owned by the hub, reconciles any open PRs on GitHub, marks interrupted runs `stopped`, and prunes unowned worktrees. Run files stay in `.hub/auto-run/runs/<id>/`: `prompt.md`, `agy.log`, `checks.log`, `result.json`.

## Open

- Branch protection on `main`. GitHub reports `main` as unprotected, so the runner's own merge gate is the only thing that requires a green `verify`.
