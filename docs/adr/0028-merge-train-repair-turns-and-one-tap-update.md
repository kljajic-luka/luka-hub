# 0028. Merge train, repair turns, a QA kit and one-tap update

- Date: 2026-12-08
- Status: Accepted
- Deciders: Claude Code (Luka delegated the design in the audit brief of 2026-12-08; he decides at the PR)
- Amends: ADR 0026 (how a run publishes and what it gets to work with), ADR 0027 (what the supervisor shows; how the apps pick up merged work)

## Context

The first full day of auto-runs (7 runs on A1 to A3, 2026-12-08) scored 7.4 out of 10 in Luka's audit. The work itself was good (8.5) and the server was lean (9.0). The weak parts were around the work:

- **Coordination (6.0).** A1 built 782 lines, passed its checks, then was held with "Conflicts with what merged meanwhile; rebase aborted." Ten minutes later the next A1 run picked the same topic again. App.tsx was touched by 6 of 6 runs.
- **Efficiency (6.5).** One change could run typecheck, lint, test and build four times: in the agent's turn, in the runner, again after a rebase, and in CI. Runs averaged 226 to 238 steps and spent turns probing the Mac for Chrome and writing their own browser scripts.
- **Isolation (6.0).** Every run had the shared claims folder as a writable extra directory, so agents ran `git init` in it for test fixtures. Each worktree ran its own `npm ci`; `.hub/auto-run` reached 273 MB.
- **Supervisor (7.5).** Titles were cut mid-word. The now line could show an older narrator sentence while the tools had moved on, or a raw `/Users/...` path. Three Starts made three batches. Agents heard about the 800 line limit only after they finished, and their screenshots never reached the receipt. After #40 and #41 merged, the Mac and iPhone apps kept running the old build with no way to update from the app.

**Acceptance test.** Today, when two runs touch the same file, the second one is thrown away at the end, and merged work only reaches my apps after I pull, build and restart in a terminal. After this change, a run that conflicts or goes red gets the exact reason and fixes it in the same conversation, I can see each run's diff budget, repairs and place in the merge queue, its screenshots are in the receipt, and one tap on Home puts what merged live on the Mac and the iPhone.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Merge queue | **A local merge train, not GitHub's merge queue.** GitHub's merge queue is for organization repositories (public, or private on Enterprise Cloud); `luka-hub` is a private repo on a personal account. The runner keeps its one-at-a-time publish queue and makes it smarter: rebase before the first checks when `main` moved, check each tested head once, and when GitHub refuses the merge because `main` moved, rebase and push the same PR with `--force-with-lease` and wait for `verify` on that exact head (up to 3 attempts). |
| 2 | Conflicts and red checks | **Repair turns instead of holding.** A conflict, a red check or a guardrail failure resumes the same agy conversation with a short reason: the conflicting files, or the last 40 lines (4 KB, colors stripped) of the failing check. Up to 2 repair turns, then the run is held as before, with "(Still failing after 2 repair turns.)". Every repaired run goes through the same guardrails, checks and merge gate again. |
| 3 | Coordination | **A per-run board instead of a shared claims folder.** Each run reads `runs/<id>/board.md`: its own diff so far against the limits, what the other runs are building and editing right now, and what was built or held today and yesterday ("pick something else"). The runner rewrites it when anything changes. A run's only extra directory is its own run folder, so nothing is shared and writable. The standing prompt asks runs to keep App.tsx and server.ts edits to wiring. |
| 4 | Dependencies | **Clone, don't install.** When the worktree's lockfile matches the checkout's, `node_modules` is an APFS copy-on-write clone (`cp -c`, about 2 s for 223 MB, sharing blocks); otherwise `npm ci --prefer-offline`. `packages/core` is built before the agent starts, so it never has to. |
| 5 | Verification cost | **A QA kit and quiet checks.** `ops/qa/shots.mjs` boots a throwaway hub from the checkout on a free port with sample data and takes screenshots in headless Chrome over the DevTools protocol (1440, 390 and 320 px, light and dark, Reduce Motion, clicks or a script first). `ops/qa/checks.mjs` runs the four checks with one line each and only the failing tail. No new dependencies. Runs run narrow checks while iterating and the full set once at the end; the runner's run is the one that counts. |
| 6 | Visual receipts | **Screenshots travel with the run.** Runs save their final shots in `runs/<id>/shots`. The supervisor shows them as a strip in the receipt with a lightbox; `/api/auto-runs/:id/shots/:file` serves only PNGs from that run's own folder. The PR footer says how many there are. |
| 7 | Supervisor | **Say what is true now.** The now line is the newest of the narrator's sentence and the agent's last step, with paths shown from the worktree. Cards show the repair turn ("Repair 1 of 2: Fixing a red check: npm run lint failed"), a diff budget meter that warns from 80 percent, and the queue ("Next in line to merge"). Titles end at a word. Starting while a batch runs joins it, so one batch gets one summary. |
| 8 | Updates | **One tap on Home, a supervised restart.** The hub compares the commit it started from with `origin/main` every 15 minutes and lists what merged since. "Update now" pulls fast-forward only, installs only when the lockfile changed, builds, waits for work started during the build (up to 10 minutes), then exits with code 75. Its supervisor starts the new build: the Mac app (relaunches on 75) or launchd (KeepAlive). Open pages see a new boot id and reload; the iPhone app is a web view of the same page, so it updates the same way. A failed build resets the checkout and rebuilds the running commit. The update refuses while auto-runs or chats are working, off `main`, with local edits, or when nothing would restart the hub. |

## Design

### Runner (`apps/server/src/autoRun/runner.ts`)

- `verify()` is one place for the after-turn gate: sync with `main` (rebase only when `origin/main` isn't an ancestor), the diff guardrails, then the local checks, skipped when this exact head already passed. Each failure becomes a `RepairRequest` (`conflict`, `checks` or `guardrails`) or ends the run.
- `repairOrHold()` turns a request into a repair turn on the same conversation (`TurnSpec.repair`), recorded in the ledger as `repairs: [{ at, kind, summary, endedAt }]`, or holds the run when the repairs are used up or there is no conversation to resume.
- `publish()` is an attempt loop. Attempts after the first push with `--force-with-lease` to the same branch and PR. `waitForCi` waits for `verify` on the head it pushed. The merge still goes through `checkMergeReady` and `gh pr merge --squash --match-head-commit`. `guardrails.ts` and the protected paths are unchanged.
- `diffStat()` measures the diff against the merge base plus untracked files; the ledger keeps `diff: { lines, files }` for the meter and the receipt.

### Server

- `AutoRunService` adds `queuePosition`, `repairing`, `diff` and `shots` to each run view and `limits` to the state, writes repair turns into the run's thread (`kind: "repair"`), and clips titles with `clipWords`.
- `apps/server/src/selfUpdate.ts`: `HubUpdater` (state, refresh, apply) and the routes `GET /api/hub/update`, `POST /api/hub/update/check` and `POST /api/hub/update`, behind the same `/api/*` auth as everything else. `/api/health` adds `boot` (random per start; no commit, since health is public). Its supervisor comes from `LUKA_HUB_SUPERVISOR` (`mac-app` or `launchd`), or launchd's job label. `HUB_SELF_UPDATE=off` turns it off. The update log is `.hub/update.log`.
- `index.ts` shares one clean shutdown between SIGTERM and the update restart, and no longer waits on open SSE streams before exiting.

### Apps

- Mac (`apps/mac/Sources/main.swift`): exit code 75 starts the server again and keeps the page; the app sets `LUKA_HUB_SUPERVISOR=mac-app`. The Swift code itself still updates with `npm run build:mac`, and the card says so when an update touches `apps/mac` (or reinstall from Xcode for `apps/ios`).
- Web: `HubUpdateCard` on Home (what merged, with PR links, then the step, then a reload), `useReloadOnNewBuild` (a page left open on an old build reloads when it comes back into view, before anything is typed), and in the supervisor the diff meter, the repair line and the screenshot strip.

## Research

- **Merge queues.** GitHub's merge queue is available for organization repositories only. Uber's SubmitQueue and Aviator test changes speculatively and treat changes with disjoint targets as independent; at three runs a day a speculation tree is overkill, and a serialized train with rebase-and-retry gets the same outcome. ([GitHub docs](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/merging-a-pull-request-with-a-merge-queue), [Aviator parallel mode](https://docs.aviator.co/mergequeue/concepts/parallel-mode), [Uber SubmitQueue](https://www.uber.com/en-PL/blog/bypassing-large-diffs-in-submitqueue/))
- **Worktrees move conflicts, they don't remove them.** Parallel agent tools (Conductor and the open-source orchestrators) isolate each agent in a worktree, so overlapping edits surface at merge time; some, like agent-orchestrator, automate the CI and conflict fix-up loop. The repair turn is that loop, inside the run's own conversation. ([Augment: open-source agent orchestrators](https://www.augmentcode.com/tools/open-source-agent-orchestrators), [Conductor docs](https://www.conductor.build/docs/guides/parallel-agents/run-multiple-claude-code-sessions), [agent-orchestrator](https://reputagent.com/ecosystem/agentwrapper-agent-orchestrator))
- **Tool output dominates the context.** Tool observations take 70 to 80 percent of a coding agent's tokens in one study; the advice is to keep full logs on disk and feed retries a short, structured failure summary. That is the repair prompt's 40-line tail and the quiet checks runner. ([arXiv 2603.05344](https://arxiv.org/html/2603.05344v1), [aws-samples issue 509](https://github.com/aws-samples/sample-autonomous-cloud-coding-agents/issues/509))
- **Runtime feedback beats self-report.** Agents overrate their own output; real browser checks and a progress file a fresh session can read are what keep long runs honest. That is the QA kit and the board. ([Anthropic: effective harnesses for long-running agents](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents))
- **Calm live status.** Linear's agent sessions replace ephemeral thoughts and actions with the next one and derive status from the latest activity. That is the newest-wins now line. ([Linear agent interaction guidelines](https://linear.app/developers/agent-best-practices))
- **Self-update.** Supervised processes exit with a dedicated code and let the supervisor start the new runtime; the replace step never happens inside the running process. ([OpenClaw restart and supervision](https://docs.openclaw.ai/cli/gateway/restart-and-supervision.md), [Apple Developer Forums 758329](https://developer.apple.com/forums/thread/758329))

## Consequences

- A conflict with what merged meanwhile no longer throws the run away; it costs one repair turn. A run that can't fix it in two is held as before, with its worktree.
- Screenshots in `runs/<id>/shots` are served to the signed-in app. They are the hub's own pages from a throwaway hub with sample data, never the live `.hub`.
- `apps/server/src/autoRun/` stays a protected path, so runs can't change the runner, the board or the gate.
- The updater runs `git pull`, `npm ci` and `npm run build` in the hub's checkout. It never runs while auto-runs or chats are working and never on a dirty or non-main checkout. The Swift apps still need their own rebuild.
- Branch protection: the ruleset `protect-main` already requires `verify` with strict status checks, squash only and linear history. GitHub's classic branch protection API reports "not protected" because rulesets are separate. The runner's gate is no longer the only check.
