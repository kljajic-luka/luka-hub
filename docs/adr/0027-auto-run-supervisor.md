# 0027. Auto-run supervisor on the Mac and the iPhone

- Date: 2026-12-08
- Status: Accepted
- Deciders: Luka (7 interactive answers), Claude Code
- Amends: ADR 0026 (the runner moves into the hub server; the CLI becomes a thin client with a local fallback)

## Context

ADR 0026 lets the three Google AI Pro accounts (A1, A2, A3) improve Luka Hub on their own while Luka is at his day job. Slice 1 (PR #38) runs them from `npm run auto-run`: a CLI process that nobody can see or steer. Its only traces are `.hub/auto-run/ledger.json`, the run folders and the PR comments. `agy` ran with `--output-format json`, so `agy.log` stayed empty until a run ended. To stop a run, Luka had to find the process and kill it by hand.

**Acceptance test.** Today, when I want to know what my three auto-runs are doing, I have to open `ledger.json` and tail an `agy.log` that stays empty until the run ends, and to stop one I have to kill a process in a terminal. After this change, I can glance at a pill on the Mac or the iPhone, open one card per agent, go inside a live run, ask it a side question, stop or steer it, and read today's and yesterday's receipts with a Revert button.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Indicator | **Header pill on every screen.** A small pill in the top bar next to the usage pill, on Home and inside threads, on the Mac and the iPhone: three A1 to A3 dots plus one line ("3 building", "A2 needs you", "2 merged today"). Tapping it opens the supervisor: a bottom sheet on the phone, a right-side sheet on wider screens. |
| 2 | Go inside | **Each run is a real hub thread, hidden from the thread list.** The thread lives on the Luka Hub repo workspace, its worktree is the run's worktree, and the agent's turns stream through the hub's run registry. Opening a run is opening its thread: the activity panel, phase track, file chips, narrator, What's happening card and `/btw` work unchanged. The thread list leaves these threads out (three a day would crowd it); the supervisor and "finished while you were away" lead to them. |
| 3 | Stop and steer | **Stop kills now; steering resumes the same conversation.** Stop sends SIGTERM to agy's whole process group and SIGKILL after 5 s. The worktree and commits stay, so Luka can steer or discard. Once pushing or merging has started, Stop waits for that one step, so nothing is ever half-merged. Steer = stop plus Luka's message, resumed with `agy --conversation` on the same account in the same worktree, then the normal guardrails, checks and merge gate. Steering also works on a held, stopped or failed run that still has its worktree. |
| 4 | Push | **Needs you, plus one batch summary.** A push as soon as a run needs Luka: a PR left for him, a failed run, an account paused after a quota pushback. When every run in a batch has finished, one calm summary ("2 merged, 1 held") that opens the supervisor. No push per merge. |
| 5 | Schedule | **launchd asks the hub; the CLI falls back.** The weekday 09:41 LaunchAgent keeps running the CLI. The CLI asks the running hub to start the batch, so the app sees and controls it. If the hub can't be reached, the CLI runs the batch itself as before, and the hub shows those runs read-only from the ledger. |
| 6 | Revert | **A revert PR that merges on green.** After a confirm, the hub makes a revert branch from `main`, opens a PR labelled `auto-run`, waits for `verify` and squash-merges it under the same merge gate. Luka pressed Revert, so the merge is his decision. The receipt then shows "Reverted" with both links. |
| 7 | Morning Brief | **A short Auto-runs section.** The brief (ADR 0024) gets the runs from the last 24 hours: merged, ready, held, failed or stopped, each with its one-line reason and PR link, plus any paused account. It reads the same ledger. The supervisor sheet stays the full view. |

## Design

### Server

- **`AutoRunService`** (`apps/server/src/autoRun/service.ts`) lives in the hub server, like `WatchService`, and owns the `AutoRunner`. It holds every live run's control handle, so Stop really kills agy. It also creates one hub thread per run (`threads.auto_run_id`) and registers each agent turn in the hub's `RunManager` with that thread id. Any client can then attach with the existing `/api/threads/:id/run` and `/api/runs/:id/stream`. The narrator (Hydrogen low) and `/btw` read the same run.
- **Live progress.** The runner calls agy with `--output-format stream-json` through `AntigravityAdapter.stream()`, so the stream is parsed once, by the existing `parseAntigravityNdjsonLine`. `AgentRequest.addDirs` becomes `--add-dir`. A spawn wrapper starts agy in its own process group, copies every raw line into `agy.log` as it arrives, and kills the group on Stop.
- **Phases.** `preparing → building → checking → publishing → waiting for CI → merging`, plus the final statuses `merged | ready | held | failed | stopped`. Every phase change is written to the ledger, so a restart, the CLI and the Morning Brief all see the same state.
- **Stop safety.** The agent and the local checks run under an abort signal. `git push`, `gh pr create` and `gh pr merge` never do: a Stop that arrives during publishing is checked between those steps. Before the push, nothing leaves the machine and the run is `stopped`. After the PR exists but before the merge, the PR stays open and the run is `ready` ("Stopped by Luka before merging"). While the CI wait is sleeping, the wait ends at once.
- **Crash recovery.** Each live run records the hub's pid and its agy process group in the ledger. On startup the service checks every `running` row. A row owned by another live process (the CLI fallback) is left alone and shown read-only. Otherwise an orphaned agy group is killed, but only if its command line still names the run's folder. A run with an open PR is asked about on GitHub: merged becomes `merged`, open becomes `ready`, closed becomes `held`. A run with no PR becomes `stopped` ("The hub restarted while this run was working"). Worktrees under `.hub/auto-run/worktrees/` that no unfinished run owns are removed, and `git worktree prune` runs.
- **Routes** (`apps/server/src/autoRun/routes.ts`, behind the hub's `/api/*` auth, ADR 0020): `GET /api/auto-runs` (state), `GET /api/auto-runs/stream` (SSE state snapshots), `POST /api/auto-runs/start`, `POST /api/auto-runs/stop-all`, `POST /api/auto-runs/:id/stop`, `POST /api/auto-runs/:id/steer`, `POST /api/auto-runs/:id/discard`, `POST /api/auto-runs/:id/revert`, `PUT /api/auto-runs/accounts/:slot/pause`, `PUT /api/auto-runs/kill-switch`, `PUT /api/auto-runs/cap`. `/api/chat/stream` refuses an auto-run thread, so a normal turn never runs outside the guardrails in a run's worktree.
- **Claim and promise.** The standing prompt asks the agent to write its claim file as the topic plus its acceptance test ("Today, when I ___, I have to ___. After this change, I can ___."). The card shows both while the run works.
- **Kill switch.** Turning it on stops every running run and blocks new ones (the `.hub/auto-run/STOP` file, as before). Turning it off only allows new runs.
- **Today's cap** can be changed from the app. It is stored in the ledger and wins over `AUTO_RUN_DAILY_CAP`.

### App

- One responsive build for both shells (ADR 0019, ADR 0022): `AutoRunPill` in the header and `AutoRunSheet`, which has one card per account, the controls and the Today/Yesterday timeline with receipts. Actions answer at once: pending, then done or failed with Retry.
- In an auto-run thread, the composer becomes "Steer A2" and a slim bar offers Stop. `/btw` works as in any thread.
- Calm by default (ADR 0023): no motion except one breathing dot while a run builds, no motion at all with Reduce Motion, touch targets of at least 44 pt on the phone.

### Guardrails stay as strong

`guardrails.ts` keeps its behavior: the same protected paths, size limits, merge gate and `verify` requirement. A steered run goes through the same checks again. A revert PR goes through the same merge gate.

## Consequences

- The hub server now owns long-running child processes. A hub restart stops running agents, and recovery records what happened. Runs started by the CLI fallback keep running in their own process.
- Every auto-run adds one hidden thread to the hub database (about 3 a day). Deleting a thread does not touch the ledger.
- The supervisor needs the hub to be reachable. When it isn't, the ledger, the PR comments and `npm run auto-run -- --status` are still there.

## Open

- Whether `agy --conversation` resumes a conversation after its turn was killed mid-tool. When it can't, the steer falls back to a fresh conversation with a handoff brief (the original prompt plus Luka's message), and the thread says so.
- Branch protection on `main` (requires `verify`) is still off, so the runner's merge gate is the only check.
