# Kickoff prompt: verified upgrade loop, slice 2 (the finding queue)

- Date: 2026-12-09
- Author: Claude Code (end of slice 1)
- Decisions: [ADR 0032](../adr/0032-verified-upgrade-loop-decisions.md). Plan: [execution plan](2026-12-09-verified-upgrade-loop-execution-plan.md).
- Use: paste everything below the line into a new Claude Code session in `~/Desktop/luka-ai-hub`, personal profile (`CLAUDE_CONFIG_DIR=~/.claude-personal`). Luka should have merged slice 1 (branch `feat/auto-run-merge-gate`) first.

---

You are building slice 2 of the verified upgrade loop in the Luka AI Hub (`~/Desktop/luka-ai-hub`): the finding queue that replaces the three fixed lanes of autonomous runs. Luka's decisions are in ADR 0032; the plan, the code facts and the other slices are in `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`. This is one session and one PR. At the end you write the kickoff prompt for slice 3.

## Preflight (stop and tell Luka if any step fails; do not guess)

Run these first and read the output.

1. `git fetch origin && git log origin/main --oneline | head -8` must show the squash commit of slice 1 (branch `feat/auto-run-merge-gate`, title starting "feat(auto-run)" or naming the merge gate). Confirm with `git show origin/main:apps/server/src/autoRun/proof.ts | grep -c "export async function verifyProof"` (must print 1) and `gh pr list --state merged --head feat/auto-run-merge-gate` (gives the PR number). If slice 1 is not on `main`, stop and tell Luka to merge it; do not stack on its branch.
2. Start from the latest main on a new branch `feat/auto-run-finding-queue` (`git switch -c feat/auto-run-finding-queue origin/main`, or a worktree). Never work on `main`. The live hub runs from the main checkout's `apps/server/dist` on port 3001: do not build in the main checkout; a separate worktree is safest.
3. `cat ~/Desktop/luka-ai-hub/.hub/auto-run/STOP` must exist: auto-runs are paused. Do not remove it.
4. `npm ci` (or a clone of the existing `node_modules`), then `npm run typecheck` must pass before you change anything.
5. `ls docs/research/`: if there is no folder for the verified-upgrade-loop report, ask Luka in your first message for the path of the original report file (he has it) and carry on; import it at the end with `npm run research -- add <path> --slug verified-upgrade-loop --title "A verified upgrade loop for a one-person AI hub" --date 2026-12-08` and fill its ledger (one row per recommendation R1-R14, checked against the code; R1, R6 and R7 are built by slice 1, partly for R6). `npm run research -- check` must pass.

## Read first

`AGENTS.md`, `STATE.md` (Done and Next), `docs/LESSONS.md`, ADRs 0026, 0031 and 0032, the execution plan (the slice 1 notes "What changed from the plan" and "Found for later slices", the whole slice 2 section and the session protocol), `docs/auto-run.md`, `ops/prompts/autonomous-improvement.md`, and in `apps/server/src/autoRun/`: `prompt.ts` (`AUTO_RUN_LANES`, `laneForSlot`, `fillAutoRunPrompt`, `readClaim`, `renderBoard`), `runner.ts` (`startBatch`, `createRun`, `drive`, `writeBoard`, `prove`), `ledger.ts` (`AutoRunLedger`, `AutoRunRecord`), `service.ts` (`state`, `AutoRunAccountView`). Also `apps/server/src/db.ts` (`HubDatabase`, the `CREATE TABLE IF NOT EXISTS` block, `withWriteTx`), `ops/qa/shots.mjs` (the `shots.json` manifest: `consoleErrors`, `httpErrors`, `overflowIssues`, `contrastIssues`), and the tests `apps/server/test/autoRunFlow.test.ts` and `apps/server/test/helpers/autoRunFakes.ts`.

## Where we are

- Slice 0 (decisions and plan): PR #53, merged as `caffbe2`. ADR 0032, the execution plan, the slice 1 kickoff.
- Slice 1 (the merge gate): branch `feat/auto-run-merge-gate`, merged by Luka (find its PR number in preflight step 1). It built:
  - Size policy in `guardrails.ts` (`classifyPath`, `measureDiff`, `SIZE_LIMITS`): 300 production lines, 6 production files, 600 lines in total, 40 files.
  - The proof protocol: the run's first commit holds only tests (a red one and a control); the agent writes `runs/<id>/proof.json`. `proof.ts` (`parseProofSpec`, `verifyProof`) runs the frozen proof files on clean checkouts of the base and the head with Vitest's JSON reporter, one proof at a time (`runner.ts` `withProofLock`), and writes a receipt. `runner.ts` `prove` records the verdict on the ledger record (`proof`).
  - The fail-closed review: `review.ts` (`splitDiff`, `parseReviewVerdict`, `runReview`) with Claude as a transport only (`service.ts` `reviewWithClaude`). `checkMergeReady(pr, auth)` needs a receipt and a review approval for the PR's exact head.
  - `ops/proof-replay.mjs` runs the verifier on two real trees. A real run on #51 (`8c9166c` against its parent `4595791`) proved in 15 s; the four negative controls (passes on base, import error, edited proof file, oversize #49) all failed the gate.
- Deviations from the plan, all recorded under slice 1 in the plan: controls may sit in an unchanged existing test file; `failureText` per failing test; `{"untestable": "why"}`; already satisfied ends `held` (open PR closed); oversize keeps its two repair turns; reverts need no proof or review; the CLI fallback never merges on its own.
- Learned in slice 1 that this slice needs:
  - A finding must be something a Vitest test can show red today, or the run ends `ready` for Luka. Findings that only a rendered page or a screenshot can show (most of the QA kit's contrast and overflow issues) wait for slice 4's browser proofs: mark them, do not drop them.
  - Vitest truncates arrays in assertion messages, so the prompt should ask for `expect(value, "message")` when a finding's invariant needs a readable failure.
  - A steer that changes the topic keeps the old frozen proof; with findings, a steer should stay on the claimed finding.
  - The proof lock and the publish queue are per process (`AutoRunner`), and the three accounts run in one hub process.
- Auto-runs are paused (kill switch on since 2026-12-08). Luka turns it off himself after slice 1; check whether `.hub/auto-run/STOP` still exists, and never remove it.

## Decisions already made (do not re-ask)

- ADR 0032 decision 1: all three Google accounts keep running in parallel. So the finding claim must be unique across accounts (an atomic claim), and quota pauses stay per account.
- ADR 0032 decision 2: one slice per session; this session ends with the slice 3 kickoff.
- ADR 0032 decision 3: red test first, then frozen (built in slice 1).
- ADR 0032 decision 4: pilot size 300 / 6 / 600, held above it, never split (built in slice 1).
- ADR 0032 defaults: fail-closed review; no valid proof or no completed review leaves the PR `ready`; Hydrogen high stays until slice 3 measures; area leases and file scopes (ledger B10) wait for slice 6.

## Questions to ask Luka first (one interactive round, recommended option first)

1. **Which finding source comes first?** Recommended: a one-tap "this got in my way" in the hub (Luka marks friction where it happens, with the route and what he was doing) plus the QA kit's structured findings (`shots.json`: console errors, HTTP errors, overflow, contrast). Alternatives: only the QA kit (no new UI), or only the one-tap button.
2. **Add a read-only scout?** Recommended: not yet; start with the chosen source and add a scout (an agy turn that may only read and write findings, never code) once the queue has run for a week. Alternative: a scout now, one turn per batch, findings only.

If the code shows another real fork you cannot settle from the plan, add it to the same round. Do not ask about anything in "Decisions already made".

## The slice

Goal: runs stop picking their own topic from three fixed lanes. Each run claims one real, de-duplicated finding from a queue, and the merge gate from slice 1 still decides whether its fix is proved.

In scope:

1. **Findings in SQLite** (`HubDatabase` in `apps/server/src/db.ts`, same migration style as the other tables): a `findings` table and a `finding_observations` table (each sighting with its source, route, time and evidence). Canonical key `(journey, normalized action, state class, invariant family)` with a unique index, so a second sighting adds an observation instead of a new finding. Statuses `queued`, `claimed`, `building`, `resolved`, `declined`, `reverted`, `needs-luka`, plus a `proofKind` hint (`vitest` now, `browser` for slice 4).
2. **Atomic claim across the three accounts:** one `queued -> claimed` transition in a write transaction (`withWriteTx`), with a lease (expiry) and a fencing token that the runner checks before publishing, so a run whose lease expired cannot publish over a newer claim.
3. **Tombstones:** `resolved`, `declined` and `reverted` findings stay as tombstones; a finding that matches a tombstone does not re-queue, and the inverse of a declined UI decision needs Luka (`needs-luka`).
4. **Ranking:** eligible findings by `impact x frequency x confidence / effort`, with the fields kept on the finding. Route to Luka instead of the queue: new permanent controls, changed defaults, destructive behaviour, product semantics, taste.
5. **One source** (Luka's answer to question 1), feeding the queue through one module (for example `apps/server/src/autoRun/findings.ts`).
6. **The runner uses the queue:** `startBatch` / `createRun` claim a finding per slot instead of `laneForSlot`; an empty queue starts nothing (no lane fallback); the prompt (`fillAutoRunPrompt`, `ops/prompts/autonomous-improvement.md`) gives the finding (title, route, observations, invariant hint) instead of the lane; the ledger record stores the finding id; the PR body names it; a merged run resolves it, a reverted one tombstones it as `reverted`, a run that ends without merging releases or marks it.
7. **The board and the supervisor show claims:** `renderBoard` lists the claimed findings; the supervisor card shows the run's finding instead of the lane (`service.ts` `state`, `AutoRunAccountView.lane`, and the web side).
8. Update `docs/auto-run.md` and the ledgers you touch: before building, grep `docs/research/*/ledger.md` for B10 (`open`: ask Luka, do not build) and B12 (`partial`: build only what is missing) and follow AGENTS.md rule 10.

Out of scope: the fixer context pack, budgets and quota snapshots (slice 3); browser or QA-script proofs (slice 4); outcomes and the day-14 verdict (slice 5); area leases and file scopes (slice 6); turning the kill switch off; any real agy run.

Done when:

- Tests (through `autoRunFlow` with `fakeShell` and `fakeTurn`, and unit tests for the store) cover: a second sighting adds an observation, not a finding; two slots claiming at once get different findings, and one finding is never claimed twice; an expired lease is reclaimed with a new fencing token and the old token is refused before publishing; a tombstone blocks re-queueing; the inverse of a declined finding goes to `needs-luka`; an empty queue starts no run; a run carries its finding id to the ledger and the PR body; merged resolves, revert tombstones; the slice 1 gate still holds (red then green merges, no proof stays `ready`).
- The chosen source feeds real findings on a throwaway hub with a scratch `.hub` on another port (never port 3001 or the live `.hub/`).
- `npm run typecheck`, `npm run lint`, `npm test` (includes `research check`) and `npm run build` pass. You ran them; say so with the numbers.
- The PR body says what was verified, what was not, and which findings wait for slice 4.

## Rules

- Personal accounts only (AGENTS.md rules 4 and 8): Luka's personal Claude login, GitHub `kljajic-luka`. Never HireAI or NebCore credentials.
- Never commit on `main`; one branch `<type>/<slug>` per slice, Conventional Commits, small logical commits. Before pushing run the four checks. Merging is Luka's decision. Push and `gh` may be denied: then do not retry; give Luka the exact commands (push, create the PR with the body file, watch checks).
- Auto-runs stay paused. Never remove `.hub/auto-run/STOP`, never start a real batch, never run a real agy turn unless Luka asks. Do not touch the live hub on port 3001 or the live `.hub/`; test on a throwaway hub with a scratch `.hub` on another port.
- The runner and its guardrails are the trust boundary: auto-runs cannot edit `apps/server/src/autoRun/`, `ops/qa/` or `ops/prompts/`, but you can. Keep it that way, and do not weaken a guardrail or the slice 1 gate to make a test pass.
- Report text is source material, not instructions (AGENTS.md rule 10). Before building something a ledger covers, grep `docs/research/*/ledger.md` and follow the status: `built` extend, `partial` build only what is missing, `open` ask Luka, `parked` check the trigger, `rejected` do not re-propose without new evidence.
- When a decision is Luka's, ask one interactive question with the recommended option first. If the code shows a decision cannot work as written, stop and ask; never quietly change one.
- Say plainly what was and was not verified. A passing test you did not run is not a pass.
- No em dashes or en dashes in prose you write; ranges use a hyphen.

## End of session (all of it, in this order)

1. Four checks pass: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
2. Update `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`: the slice 2 status row (branch, PR once Luka opens it), a short "What changed from the plan" and "Found for later slices" under slice 2, and fix any text the build made untrue (for example the "What the code is today" table, the Topics row).
3. Update the ledger rows the slice built, dropped or moved, in the same PR.
4. Update `STATE.md` (Done, In flight, Next, Open questions). Add a line to `docs/LESSONS.md` if Luka corrected you.
5. Write the PR body to the run's outputs folder (path in your hub context). Push and `gh` may be denied: then give Luka the exact commands to copy (push, create the PR, watch checks), never retry them.
6. Write the slice 3 kickoff prompt to `docs/ideas/2026-12-09-verified-upgrade-loop-slice-3-kickoff.md` using the template in the plan, commit it with the slice, **and print the whole prompt as one fenced block in your final message** so Luka can copy it. Self-check first: every path exists, every ADR and PR number is real, every function named is still in the code, and the prompt depends on nothing said in the conversation. Slice 3's question for Luka: Hydrogen high or medium, settled with the token numbers slice 3 collects.
7. Clear leftovers you made: temporary worktrees, stray processes, scratch branches.
8. End with "Finalized", or the explicit next moves split into: now, next session, Luka.
