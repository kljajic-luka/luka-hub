# Auto-runs

Add a problem to Luka Hub and the dispatcher starts a job when an agent has room. Auto tries Claude, then Gemini in account order. Pick Claude, Gemini or Codex, with its model and effort, for one job. A picked engine stays with the job. The hub's own QA findings wait for approval, and matching reports join the open job.

## Card and job page

Open the Auto-runs pill for a Mac popover or iPhone sheet. Its label prioritizes Needs you, building, paused and fixed today. The card shows the active job, waiting jobs, up to two jobs that need a decision, QA finds and foldable day summaries. The flag, **Queue as Auto Run** in a message menu, and `/?autoRuns=1` open the same card. Notes can be up to 4,000 characters.

Pause lets running jobs finish and holds automatic starts. Resume also lifts legacy hand-set account pauses and the `.hub/auto-run/STOP` file. Provider quota pauses expire on their own. The hub starts at most 12 real runs per day.

The job page opens in the job's thread. It starts with the ending, actual model and elapsed time, before and after when there was a visible change, and the next action. **Details** has the conversation, PR, diff, checks and proof. Messages can steer a running job, add detail, answer a decision, or start a follow-up after a finished fix. Undo asks once and opens a revert PR.

## Waiting and endings

| What happened | What follows |
| --- | --- |
| Merged | Fixed in the day summary. Undo is available. |
| Already fixed, proven | Fixed, with the original fix linked on the page. Still happens reopens the job. |
| Unproven claim or first failure to reproduce | A second opinion checks the claim. After two inconclusive tries, Add detail. |
| Protected or too large | Fix it in a normal thread, with the diagnosis and original note ready. |
| Product decision | Answer in the same job conversation. |
| PR waits for a decision | Look opens the page. Merge or Close is available. |
| Missing result file, crash, timeout or budget limit | A missing result gets one repair turn. Retryable failures can use another agent. After three counted tries, Try again. |
| Quota wall or low usage | Auto can move once in the same worktree. A picked engine stays selected. If no eligible account has room, wait for reset. |
| No eligible sign-in | Sign in through Usage. |
| Hub interrupted | The dispatcher resumes the job without charging a try. |
| Main moved, conflict or red CI | Refresh or repair and run the gate again. After two failed CI repairs, an open PR waits for a decision. |
| GitHub unavailable | Retry with backoff and keep the work. |
| Stopped, PR closed or undone | Show the ending. A stopped job starts again only with Try again. |
| Daily limit or duplicate | Wait until tomorrow, or join the job already in progress. |
| Dry run or another run took over | Record the ending in the run history. |

The runner records the ending and its sentence. Older rows are read through `endOf` in `apps/server/src/autoRun/endings.ts`. Merged and empty worktrees are cleaned up. Unfinished worktrees are removed after seven days with their commits kept on a branch.

## Merge gate

The runner claims one finding with a lease and checks its fencing token before pushing or merging. The change must fit the size policy and keep out of protected paths. The frozen test must fail on the base and pass on the change, with passing controls. Web changes also need a clean screenshot audit. Automatic merge requires green `verify` and a complete independent review on the same PR head. Moving the head requires new proof and review.

An **Already fixed** claim puts the test on the parent of the named fix and on current main. A separate reviewer must agree that the test covers the reported problem. An explicit **Merge** from the page stands in for proof and review. The label, exact-head check, CI, size limits and protected paths still apply. [ADR 0032](adr/0032-verified-upgrade-loop-decisions.md) · [ADR 0065](adr/0065-auto-runs-glance.md)

## Operator access and QA

`npm run auto-run -- --status` reads the ledger. The CLI can request a batch from the running hub through `POST /api/auto-runs/start`. Its local fallback accepts `--cap` or `AUTO_RUN_DAILY_CAP` to lower the limit and has no automatic reviewer. The STOP file blocks starts and is read by both paths. Historical ratings and yield records remain available through local reporting with `node ops/auto-run-usage.mjs`.

Run `node ops/qa/checks.mjs` for the unit tests and craft gate. The browser rehearsals use a scratch hub and stub agents.

```sh
node ops/qa/rehearsals/auto-run-glance.mjs
node ops/qa/rehearsals/auto-run-card-pictures.mjs
node ops/qa/rehearsals/auto-run-page-pictures.mjs
```
