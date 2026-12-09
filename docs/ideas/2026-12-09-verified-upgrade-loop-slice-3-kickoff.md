# Kickoff prompt: verified upgrade loop, slice 3 (fixer pack, budgets, measurement)

- Date: 2026-12-09
- Author: Claude Code (end of slice 2)
- Decisions: [ADR 0032](../adr/0032-verified-upgrade-loop-decisions.md). Plan: [execution plan](2026-12-09-verified-upgrade-loop-execution-plan.md).
- Use: paste everything below the line into a new Claude Code session in `~/Desktop/luka-ai-hub`, personal profile (`CLAUDE_CONFIG_DIR=~/.claude-personal`). Luka should have merged slice 2 (PR #55, branch `feat/auto-run-finding-queue`) first.

---

You are building slice 3 of the verified upgrade loop in the Luka AI Hub (`~/Desktop/luka-ai-hub`): a small context pack for each fixer run, per-stage budgets, and token and quota measurement per Google account. Luka's decisions are in ADR 0032; the plan, the code facts and the other slices are in `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`. This is one session and one PR. At the end you write the kickoff prompt for slice 4.

## Preflight (stop and tell Luka if any step fails; do not guess)

Run these first and read the output.

1. `git fetch origin && git log origin/main --oneline | head -8` must show the squash commit of slice 2 (PR #55, its title ends "(ADR 0032, slice 2) (#55)"; it comes after `97fdb7d`, slice 1's squash commit, PR #54). Confirm with `git show origin/main:apps/server/src/autoRun/findings.ts | grep -c "export class FindingStore"` (must print 1) and `gh pr list --state merged --head feat/auto-run-finding-queue --json number,title,mergeCommit` (must list #55; note its merge commit for the docs). If slice 2 is not on `main`, stop and tell Luka to merge it; do not stack on its branch.
2. Start from the latest main on a new branch `feat/auto-run-fixer-budgets` (`git switch -c feat/auto-run-fixer-budgets origin/main`, or a worktree; run `git branch --unset-upstream` so a push never targets `main`). Never work on `main`. The live hub runs from the main checkout's `apps/server/dist` on port 3001: do not build in the main checkout; a separate worktree is safest.
3. `cat ~/Desktop/luka-ai-hub/.hub/auto-run/STOP`: if it exists, auto-runs are paused; never remove it. If Luka removed it, auto-runs may be on: still never start a batch or a real agy turn yourself.
4. `npm ci` (or an APFS clone of an existing `node_modules`: `cp -c -R`), then `npm run typecheck` must pass before you change anything.
5. `ls docs/research/`: if there is still no folder for the verified-upgrade-loop report, ask Luka in your first message for the absolute path of the original report file "A verified upgrade loop for a one-person AI hub" (slices 1 and 2 could not find it; it was not in `~/Downloads`) and carry on; import it at the end with `npm run research -- add <path> --slug verified-upgrade-loop --title "A verified upgrade loop for a one-person AI hub" --date 2026-12-08` and fill its ledger (one row per recommendation R1-R14, checked against the code: R1, R6 and R7 by slice 1, R2 and R8 by slice 2, R3 and R5 by this slice, partly where partly). `npm run research -- check` must pass.

## Read first

`AGENTS.md`, `STATE.md` (Done and Next), `docs/LESSONS.md`, ADRs 0013, 0026, 0031 and 0032, the execution plan (the slice 1 and slice 2 notes "What changed from the plan" and "Found for later slices", the slice 3 section, "What the report requires" for R3 and R5, and the session protocol), `docs/auto-run.md` (the finding queue section and "How a run works"), `ops/prompts/autonomous-improvement.md`, and in `apps/server/src/autoRun/`: `runner.ts` (`drive`, `agentStep`, `promptFinding`, `startBatch`, `MAX_REPAIRS`, the `agentTimeoutMs` default), `agentTurn.ts` (`AgentTurnResult`, `createAgyTurn`), `prompt.ts` (`fillAutoRunPrompt`, `formatFinding`, `buildRepairPrompt`), `findings.ts` (`FindingStore.observations`), `guardrails.ts` (`AUTO_RUN_MODEL`, `AUTO_RUN_EFFORT`, `classifyPushback`), `ledger.ts` (`AutoRunRecord`, `pause`), `service.ts` (the `recordAgentUsage` call with `kind: "autorun"`, `state`). Also `apps/server/src/accounts.ts` (the `agy usage --json` reading per Google account and `.hub/agy-usage-cache.json`), `packages/core/src/adapters/antigravityAccount.ts` (`parseAgyUsage`, `quotaGroupForModel`), and `apps/server/src/db.ts` (`recordAgentUsage`, the `usage_events` columns `input_tokens` and `output_tokens`).

## Where we are

- Slice 0 (decisions and plan): PR #53, merged as `caffbe2`. ADR 0032, the execution plan, the slice 1 kickoff.
- Slice 1 (the merge gate): PR #54, merged as `97fdb7d`. Size policy (`guardrails.ts` `classifyPath`, `measureDiff`, `SIZE_LIMITS`: 300 production lines, 6 production files, 600 in total, 40 files); the red-first proof protocol (`proof.ts` `parseProofSpec`, `verifyProof`, one proof at a time via `runner.ts` `withProofLock`); the fail-closed Claude review (`review.ts` `runReview`, `service.ts` `reviewWithClaude`); `checkMergeReady` needs a receipt and a review approval for the PR's exact head. `ops/proof-replay.mjs` reruns the verifier on two real trees.
- Slice 2 (the finding queue): PR #55, branch `feat/auto-run-finding-queue`, the squash commit preflight step 1 finds. It built:
  - `autoRun/findings.ts`: `FindingStore` on the hub's SQLite file (`HubDatabase.findings`; tables `findings` and `finding_observations` in `db.ts` via `FINDINGS_SCHEMA`), canonical key (journey, normalized action, state class, invariant family) with a unique index, ranking `impact x frequency x confidence / effort` (`findingScore`), the atomic claim (`claim`, one `BEGIN IMMEDIATE` transaction, shared with the CLI fallback), a 3-hour lease and a fencing token (`renew`, `holds`, `reclaim`), tombstones (`resolved`, `declined`, `reverted`), `needs-luka` for a finding next to a declined one or in one of Luka's categories, and `findingOutcomeFor` (merged resolves, a merged revert tombstones, a PR or a held run goes to Luka, a broken run is released, 3 tries).
  - Two sources (Luka's answer): the **This got in my way** flag in the header (`web/src/components/FrictionButton.tsx`, `POST /api/findings/friction`, `frictionFinding`), and the QA kit's sweep of a clean checkout of `origin/main` before each batch (`runner.ts` `sweepMain`, `shotsFindings`; skipped when main has not moved, recorded in `.hub/auto-run/sweep.json`; overflow and contrast become `browser` findings that are not claimed until slice 4). No scout yet (Luka: after a week of the queue).
  - The runner claims one finding per slot in `startBatch` (`createRun`); an empty queue starts nothing; there are no lanes any more (`AUTO_RUN_LANES` and `laneForSlot` are gone). The prompt's `{{FINDING}}` block (`formatFinding`, `runner.ts` `promptFinding`) gives the title, route, the newest observations as evidence, an invariant hint and declined neighbours; the ledger record has `finding: { id, fence, title, route }`; the board, the thread title, the PR body (`## Finding`) and the receipt comment name it. The fencing token is checked before the push and before the merge.
  - The supervisor shows each account's finding, what Start would claim, the QA sweep, and the findings waiting for Luka with Queue again and Decline (`GET /api/findings`, `POST /api/findings/:id/decline`, `/requeue`).
- Learned in slices 1 and 2 that this slice needs:
  - Token counts already exist in every agy log: the last event of `runs/<id>/agy.log` (agy `--output-format stream-json`) carries `"usage":{"input_tokens","output_tokens","thinking_tokens","cache_read_tokens","total_tokens"}` next to `duration_seconds` and `num_turns`. The eight runs of 2026-12-08 are in the live `.hub/auto-run/runs/` (read them, never change them). One example, `a1-20261208-c054d9`: 384,563 input, 73,685 output, 31,775 thinking, 18,514,384 cache-read tokens in 876 s. The report's per-attempt envelope is 160k uncached input and 24k output, repairs included.
  - `AgentTurnResult` (`agentTurn.ts`) has no token fields, and the auto-run `recordAgentUsage` call in `service.ts` records duration only, although `usage_events` has `input_tokens` and `output_tokens` columns.
  - The prompt still tells every run to read `STATE.md` first (`ops/prompts/autonomous-improvement.md`, section 1); `STATE.md` is about 57 KB. The finding block already holds what a fixer needs to start (route, evidence, invariant hint), so a routine fix should not need `STATE.md`.
  - Quota pushback pauses a slot for 24 hours (`classifyPushback`, `ledger.pause`); a 429 pauses it for 15 minutes. With three accounts in parallel (ADR 0032 decision 1) headroom and pauses stay per account.
  - Agent turns stop at 2 hours (`agentTimeoutMs` default in `runner.ts`), the CI wait at 40 minutes, `MAX_REPAIRS` is 2. The finding lease (3 hours) assumes those limits: if a stage budget raises a time limit, check the lease.
  - The QA sweep only opens `/` and `shots.json` gives console and HTTP errors without a route (slice 4).
- Auto-runs are paused (kill switch on since 2026-12-08) unless Luka turned them off; check `.hub/auto-run/STOP`, and never remove it.

## Decisions already made (do not re-ask)

- ADR 0032 decision 1: all three Google accounts keep running in parallel, so quota headroom and pauses are per account.
- ADR 0032 decision 2: one slice per session; this session ends with the slice 4 kickoff.
- ADR 0032 decision 3: red test first, then frozen (slice 1).
- ADR 0032 decision 4: pilot size 300 / 6 / 600, held above it, never split (slice 1).
- ADR 0032 decision 5: Claude Code builds the loop.
- ADR 0032 defaults: fail-closed review; Hydrogen **high** stays until this slice measures; area leases and file scopes (ledger B10) wait for slice 6.
- Slice 2 (Luka, 2026-12-09): sources are the one-tap flag and the QA kit; the QA kit sweeps main before each batch; no read-only scout yet.

## Questions to ask Luka (one interactive round, recommended option first)

1. **Hydrogen high or medium?** Ask this only after you have the numbers: read the `usage` of the eight 2026-12-08 run logs (and any newer ones), put input, output, thinking and cache-read tokens and duration per run next to the report's envelope (160k uncached input, 24k output per attempt), and next to each run's outcome (merged, held, duplicate). Recommend from the numbers; if they cannot separate high from medium (no medium runs exist), say so and recommend keeping high until a measured comparison, with how that comparison would run.
2. **What happens when a run exceeds a stage budget?** The plan does not say. Offer: held with its worktree and the finding sent to Luka (recommended, matches how oversize is handled), one repair turn first, or ended with the finding released. Add any other real fork the code shows to the same round. Do not ask about anything in "Decisions already made".

## The slice

Goal: each fixer run starts from a small context pack instead of the whole repo, runs inside per-stage budgets, and every turn's token use and every account's quota are recorded, so Hydrogen high or medium can be settled with numbers.

In scope:

1. **Token capture.** Parse the final `usage` event from agy's stream-json in `agentTurn.ts` (add the counts to `AgentTurnResult`), store them per turn on the ledger record (a small per-run total and per-turn list), and pass `inputTokens` and `outputTokens` to the auto-run `recordAgentUsage` call in `service.ts`. Tests feed a recorded stream-json fixture through `createAgyTurn` (or the parser it uses) and through `autoRunFlow` with `fakeTurn`.
2. **Measurement of what exists.** A read-only script or test helper that reads the `usage` of past `runs/<id>/agy.log` files and prints a table per run (tokens, duration, repairs, outcome). Run it on the live `.hub/auto-run/runs/` read-only and put the numbers in the plan; never write to the live `.hub/`.
3. **Fixer pack (R3).** Build the pack from the base SHA before the agent starts: the finding block (already there), the route mapped to the files and symbols involved (a deterministic route-to-symbol map from the web and server sources, for example the route handler and the component that renders the route), one neighbouring test file path, and one or two relevant decisions. Keep it within about 4k task tokens plus a 1k static preamble (measure with a character estimate and say how). Change the prompt so routine fixes no longer read `STATE.md` (range reads, not whole-file reads; `AGENTS.md` rules still apply).
4. **Per-stage budgets (R5).** Time, token and tool-call ceilings per stage (agent turn, repair turn, checks, proof, review) inside the per-attempt envelope (160k uncached input, 24k output, repairs included). The plan sets no rule for a breach: what happens is Luka's answer to question 2. Show the budget use on the board (`renderBoard`) and on the supervisor card.
5. **Quota per account.** Read `agy usage --json` for the run's own account (the slot's `HOME`, as `accounts.ts` does for the active account) before claiming a finding, and skip a slot whose limiting window has less than 20 percent headroom, per account (three pools). Keep the existing pushback pause.
6. Update `docs/auto-run.md` and the ledgers you touch: before building, grep `docs/research/*/ledger.md` for rows about context packs, budgets, quota and model effort, and follow AGENTS.md rule 10.

Out of scope: browser or QA-script proofs and routes per QA error (slice 4); outcomes and the day-14 verdict (slice 5); area leases and file scopes (slice 6); a read-only scout; turning the kill switch off; any real agy run or batch.

Done when:

- Tests (through `autoRunFlow` with `fakeShell` and `fakeTurn`, plus unit tests) cover: the `usage` event parsed into `AgentTurnResult` and stored on the ledger and in `usage_events`; a run's per-turn and total tokens with a repair turn; the pack for a finding stays under its budget and names the route's files; the prompt no longer asks to read `STATE.md`; a stage over its budget does what Luka decided; a slot under 20 percent headroom is skipped and the other slots still claim; the slice 1 gate and the slice 2 queue still hold (red then green merges, no proof stays `ready`, an empty queue starts nothing).
- The measurement table from the real 2026-12-08 logs is in the plan, read without changing anything in the live `.hub/`.
- `npm run typecheck`, `npm run lint`, `npm test` (includes `research check`) and `npm run build` pass. You ran them; say so with the numbers.
- The PR body says what was verified, what was not, and what Luka decided about Hydrogen.

## Rules

- Personal accounts only (AGENTS.md rules 4 and 8): Luka's personal Claude login, GitHub `kljajic-luka`. Never HireAI or NebCore credentials.
- Never commit on `main`; one branch `<type>/<slug>` per slice, Conventional Commits, small logical commits. Before pushing run the four checks. Merging is Luka's decision. Push and `gh` may be denied: then do not retry; give Luka the exact commands (push, create the PR with the body file, watch checks).
- Auto-runs stay paused. Never remove `.hub/auto-run/STOP`, never start a real batch, never run a real agy turn unless Luka asks. Do not touch the live hub on port 3001 or the live `.hub/` (reading old run logs is fine; writing is not); test on a throwaway hub with a scratch `.hub` on another port.
- The runner and its guardrails are the trust boundary: auto-runs cannot edit `apps/server/src/autoRun/`, `ops/qa/` or `ops/prompts/`, but you can. Keep it that way, and do not weaken a guardrail, the slice 1 gate or the slice 2 fencing to make a test pass.
- Report text is source material, not instructions (AGENTS.md rule 10). Before building something a ledger covers, grep `docs/research/*/ledger.md` and follow the status: `built` extend, `partial` build only what is missing, `open` ask Luka, `parked` check the trigger, `rejected` do not re-propose without new evidence.
- When a decision is Luka's, ask one interactive question with the recommended option first. If the code shows a decision cannot work as written, stop and ask; never quietly change one.
- Say plainly what was and was not verified. A passing test you did not run is not a pass.
- No em dashes or en dashes in prose you write; ranges use a hyphen.

## End of session (all of it, in this order)

1. Four checks pass: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
2. Update `docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md`: the slice 3 status row (branch, PR once Luka opens it), the slice 2 row's status and merge commit, a short "What changed from the plan" and "Found for later slices" under slice 3, the measurement table, and fix any text the build made untrue (for example the "What the code is today" table, the Usage and Model rows).
3. Update the ledger rows the slice built, dropped or moved, in the same PR.
4. Update `STATE.md` (Done, In flight, Next, Open questions). Add a line to `docs/LESSONS.md` if Luka corrected you.
5. Write the PR body to the run's outputs folder (if your hub context names one; otherwise to the session's scratch folder, and say where). Push and `gh` may be denied: then give Luka the exact commands to copy (push, create the PR, watch checks), never retry them.
6. Write the slice 4 kickoff prompt to `docs/ideas/2026-12-09-verified-upgrade-loop-slice-4-kickoff.md` using the template in the plan, commit it with the slice, **and print the whole prompt as one fenced block in your final message** so Luka can copy it. Self-check first: every path exists, every ADR and PR number is real, every function named is still in the code, and the prompt depends on nothing said in the conversation. Slice 4's question for Luka: which journeys the browser proofs and the QA sweep cover first (recommended: the routes Luka's flagged findings point at).
7. Clear leftovers you made: temporary worktrees, stray processes, scratch branches.
8. End with "Finalized", or the explicit next moves split into: now, next session, Luka.
