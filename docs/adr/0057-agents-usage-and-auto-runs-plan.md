# 0057. Agents, usage and auto runs: nine decisions and the defaults

- Date: 2026-12-12
- Status: Accepted. Slices a, b, b2, c, d and e are implemented; slice f follows once 14 days of usage numbers exist.
- Deciders: Luka (nine interactive answers, then the plan itself), Claude Code (the defaults below, which Luka can override)
- Plan: [docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md](../ideas/2026-12-12-agents-usage-auto-runs-plan.md)
- Report: [docs/research/2026-12-12-agents-usage-auto-runs](../research/2026-12-12-agents-usage-auto-runs/ledger.md) (rows AU01 to AU22)
- Builds on: ADR 0036 (handoff), ADR 0012 (capacity switcher), ADR 0008 (usage bars), ADR 0031 to 0035 and 0053 (auto runs)

## Context

Luka named three problems.

1. Switching agents inside one thread must feel like the same agent continuing. The same when an agent's usage runs out mid-thread.
2. A paused heavy session goes cold and the next message rereads the whole chat.
3. Auto runs are tied to Antigravity, Start does nothing, and a job cannot move to Claude when Antigravity is out.

A Gemini Deep Research report proposed 22 changes. It was written with nothing attached. The check against the code found that much of it exists and that the real gaps are narrower: the switch brief is too small to carry a plan, every recorded switch was cold, Start hides its reasons and waits on a QA sweep, and a quota wall fails a run. Luka's own Claude logs show idle cache expiry at about 1% of input-side spend, and model changes at about twice that.

**Acceptance test.** Today a switch to Codex loses the plan, a cold send gives no warning, and a Start click that cannot run looks dead. After the seven slices (a to f, with b2), a switch carries the plan and the answered cards, the thread says when it is cold and what a cheaper path is, and every Start click ends in a run or a reason with its fix.

## Decision

| # | Topic | Decision | Rows |
|---|---|---|---|
| 1 | What a switch carries | **Decision brief.** The brief stays deterministic, with no model call. It carries the last reply in full (about 6,000 tokens for the whole brief), every answered card and the full goal. Older history stays behind file pointers, and Codex is given access to them. | AU01 |
| 2 | Going back to an engine | **Resume while warm.** Every engine keeps its own session. A return inside the engine's cache window resumes it with a delta and the files to read again. Past the window it starts fresh with the decision brief. The 40,000-token cap goes. Antigravity always starts fresh. | AU03 |
| 3 | Answer and switch | **Engine menu on Send.** The question card's Send gets a menu: Send, or Send and continue on another engine. The timeline shows one quiet line with View brief. The hub keeps its own question cards. Native question tools stay unused. | AU02, AU05 |
| 4 | Out of usage in a thread | **One tap, then it carries on.** A card at the failed turn names the engine that is out, the reset time and the best engine with room. One tap switches and runs the interrupted request again. "Wait for reset" queues it. Nothing switches without a tap. | AU20 |
| 5 | Cold cache | **Measure, show, guard; ping later.** Record the first request of every turn for all engines. Show warm or cold on the thread and offer a cheaper path before a big cold send. Smoke-test pings, and enable a capped keep-warm per engine only where the test passes and the numbers show a real loss. | AU06, AU07, AU08, AU21 |
| 6 | Other usage savers | **Model-change guard, cache-break detector, background spend meter.** The narrator stays on Gemini Flash until the meter shows what it spends. | AU09 |
| 7 | Auto-run depth | **Keep the loop, rebuild the front.** Proof, review and the merge gate stay untouched. The front becomes queue-first with a live checklist and exact reasons. | AU11, AU12, AU22 |
| 8 | Auto-run routing | **Ordered engine chain, Codex opt-in.** Default order: Claude Sonnet, Antigravity A1, A3. At a quota wall the run moves to the next engine in the same worktree, once per run. With no engine free it waits and restarts after the earliest reset. Codex joins only behind a switch that is off by default. Antigravity stays on `agy -p` with no API key. | AU11, AU13, AU19, AU20 |
| 9 | Build order | **a, b, c, d, e, f.** One slice per session and pull request, each with a stop gate: a. Start tells the truth; b. Switch like one agent; c. Measure and clock; d. Guards; e. Engine chain and failover; f. Keep-warm, if justified. | AU22 |

## Defaults taken without a question

Luka can override any of these.

- **AU16, a Tauri or Electron rewrite: rejected.** The native Mac and iPhone apps exist (ADR 0019, 0022, 0048).
- **AU10: adopted as the report advises. No output compressors** such as RTK. Nothing to build.
- **AU17 and AU18, zero-latency engineering and keyboard-first design:** left to the thread-experience report and the craft work. The plan adds only the surfaces it names.
- **AU04, pre-warmed processes:** slice b first measures a switch to its first token. A shared `codex app-server` is built only if spawning costs more than 300 ms of the switch. `agy acp` stays parked.
- **AU14 and AU15:** already built, no change. A question during an auto run still ends as `needs-luka`.
- **Tool-output masking, deferred MCP loading and side questions on the main cache: not adopted.** The engines own their context, the hub attaches no MCP servers, and side questions already run on a small fresh Haiku call.
- **The window kickoff stays its own slice.** Slice c builds the reset clock and the guard it needs, so nothing is built twice. (Overtaken the same day, see below.)
- **Keep-warm gate (slice f), per engine:** the smoke test passes, 14 days of slice c data show idle-expiry rereads at 3% or more of that engine's input-side spend, and the plan terms have been read again.
- **The kill switch stays Luka's.** No slice turns auto runs on or starts a real batch.

## ADR 0055 and 0056, which merged while slice a was built

- ADR 0055 built the window kickoff with a reset scheduler (one row per provider, account and pool, one timer). ADR 0056 then put a hard $0 cap on prompts the hub sends on its own: the scheduler stays, read-only.
- Slice c reuses that scheduler for its reset clock instead of adding a second one.
- A keep-warm ping (slice f) is a prompt the hub sends on its own. Under ADR 0056 it stays off unless Luka reopens that rule with the evidence it asks for. Slice f's card says so.
- "Wait for reset" (slice d) and an auto-run restart after a reset (slice e) send Luka's own queued work, not a quota prompt. Each slice still checks its wording against ADR 0056 before building.

## What slice a built

- **Reasons with codes.** A Start that cannot run returns `{ slot, code, text, until?, quota? }` per seat. The codes are `not_signed_in`, `paused_by_luka`, `paused_for_quota`, `working`, `low_quota`, `cap` and `empty_queue`. Each has one line on the sheet and at most one action.
- **A start checklist on the supervisor stream.** Kill switch, GitHub identity, seats, quota and cap, latest main, claim. The first step is written before anything is awaited, and the sheet draws it on the click itself.
- **The QA sweep is off the click.** It runs after a batch settles and when Start finds the queue empty, never while a run is live or the kill switch is on.
- **A queue-first sheet.** One line says where the next run goes. Run next is the primary button. Each finding has Run, which starts that finding.
- **"Queue as Auto Run"** in the thread message menu, filled from the selection or the message's first 280 characters.
- **`AUTO_RUN_FORCE_DRY_RUN=on`** makes every Start on that hub a dry run. It exists for rehearsals on a scratch hub.

## What slice b built

- **Decision brief.** 6,000 estimated tokens, no model call: the goal, answered cards verbatim, the last reply in full up to 4,000 tokens, Git truth and pointers. Codex needs no extra readable root. On 28 real threads the last reply is carried in full in all 28 (2 before).
- **Warm return per engine.** A switch keeps both sessions. Inside the window (Claude 3,300 s, 270 s on credits; Codex 1,500 s; Antigravity never) and the unchanged gates, a return resumes with a delta of up to 3,000 tokens. The 40,000-token cap is gone. A session that does not reopen gets the full brief (`resumedFresh`, shown as `fellBack`).
- **Send and continue on.** The card's Send is a split control; one request (`switchAgent`) saves the answers, moves the thread and runs the turn. The menu is a real menu in the Mac and iPhone apps; the iPhone app gained a page-menu bridge for it.
- **One timeline line.** A turn that changed engine shows "Claude to Codex · View brief". View brief opens the stored payload, character for character (`GET /api/threads/:id/handoffs/:turnSeq`).
- **`HUB_BRAIN_REFRESH=off`** stops a hub from rewriting the brain copies installed in the home folder. It exists for rehearsals on a scratch hub that uses the real sign-ins.
- **Measured.** A real Claude to Codex switch takes 4.8 s to the first token: the brief 0.07 s, starting Codex 1.5 s, the model 3.2 s. A return to Claude answers in 1.7 s.
- **Luka's answer on the pre-started process (AU04), 2026-12-12:** build it next as its own small slice, b2, before slice c. The next turn's Codex child is started ahead; every turn keeps its own child, guarded environment and sign-in check.

## What slice b2 built

- **Codex starts ahead.** The hub starts a thread's next `codex app-server` child before the turn: when a thread on Codex opens, when the last reply holds an open card whose Send menu lists Codex, and after each turn of such a thread. The child runs `initialize` and the sign-in check, then waits. It sends no prompt, so it spends no quota and needs no opt-in under ADR 0059.
- **The guard is the same.** The turn builds its environment as before and takes the waiting child over only when the binary, the working folder and the whole guarded environment are equal. Any difference kills the child and the turn starts its own. The turn runs its own `account/read` in the child it uses, so the sign-in check still runs for every turn. A child belongs to one thread and serves one turn.
- **Limits.** One waiting child per thread, two in all (the oldest goes), five minutes. It is also killed when the hub's usage read sees another sign-in and when the hub stops; it exits by itself if the hub dies.
- **What is known before a turn.** Everything the environment depends on: the hub's own environment, the guard settings, the personal git identity and the folder. The one exception is a thread's first Edit turn, which creates the worktree it runs in: that turn starts as before.
- **A limit of the sign-in check.** A running child answers `account/read` from memory, so it does not notice a sign-out or a new sign-in made in a terminal. The turn still runs on the ChatGPT sign-in that was checked, at most five minutes earlier.
- **`HUB_CODEX_AHEAD=off`** turns it off.
- **Measured** (real Codex CLI 0.175.0 on a scratch hub, request to engine start): 1,377 ms without a waiting child, 79 ms for a Codex turn after a Codex turn, 121 ms for "Send and continue on Codex" including the brief.

## What slice c built

- **The first request of every turn.** Each adapter reads it from its own stream: prompt, cached and written tokens, the model that answered and when it started. `usage_events` gained these columns, a kind and the idle time. Old rows are not rewritten and stay out of the meter.
- **Why a cache was lost.** A resumed turn whose first request reads under half of what the turn before left is logged as compaction, idle, model, prefix (with the parts that changed) or unknown.
- **Warm or cold as text.** The context popover says "Warm until 21:45" or "Cold since 21:45", the first request's cached share and the cause. The ring's button carries the one word. Antigravity has no known window, so it shows neither.
- **One meter.** Usage lists the hub's own calls today by engine and kind. It names the model that answered, not the one that was asked.
- **The reset clock** (`quota_windows`, `quota_jobs`). A job is claimed before it runs, runs at most once, and one that is over a minute late is marked missed. Accounts are hashed. It shares one timer with the kickoffs of ADR 0059, which keep their own opt-in and behaviour.
- **One gate for turns the hub starts** (`apps/server/src/usage/guard.ts`): paused, not signed in, out of quota, or Gemini's last 5% for extras. Each refusal has a code and a sentence.
- **Measured for real** (scratch hub, 2026-12-12; Claude Code 2.1.340, Codex 0.175.0, agy 1.5.30), first request of a thread's second turn: Claude 27,105 tokens with 66% from cache, Codex 21,775 with 98%, Antigravity 11,937 with 78%. A change from Haiku to Sonnet on Claude read 43% and was logged as a model change.

## What slice e built

- **One stored chain of seats.** Claude, A1, A3 and, while its switch is on, Codex, in an order kept with the ledger settings (`seatOrder` in `apps/server/src/autoRun/lanes.ts`). A start takes the first seat in that order that is signed in, free, not paused and not used up. The seat list numbers the seats in that order. The order is set with `PUT /api/auto-runs/seats`; the sheet has no control to reorder yet.
- **The Codex seat sits behind a switch that is off.** The switch is under the seat list and says what turning it on does. With it on, Codex is the last seat, on the personal ChatGPT sign-in through the unmodified CLI and the hub's own adapter, so the sign-in check runs on every turn and the agent gets no pull-request workflow. With it off, no run starts on Codex and none moves to it.
- **Failover at a quota wall.** When a turn ends on its engine's own limit, the runner pauses that seat until its reset and takes the next seat in order that passes the same gate as a start. Work in progress becomes its own commit on the run's branch, not pushed. The run goes on in the same worktree with a brief: the commits, the diff summary, the files the stopped turn changed and the commands it ran, the last check or proof output, then the run's own prompt. A run moves at most once. It keeps its id, its claim and fencing token, what is left of its budget and its frozen red test. A short rate limit (429) is not a wall and ends the run as before.
- **Proof, review and fencing are unchanged** (`proof.ts`, `review.ts`, the claim code in `findings.ts`). The proof needs the first commit on a branch to be the red test alone, so the runner commits work in progress only on top of the agent's own first commit; before that the work stays in the worktree, uncommitted. Both engines count as authors, so the reviewer is a Claude model that wrote none of the change (Opus when Claude Sonnet wrote a part, else Sonnet); with none the pull request waits as `ready`, as before.
- **Restart after the reset.** A run that stops at a wall with no seat to move to leaves one job on the reset clock, for the seat whose used-up windows reset first, and only when the provider reported that reset. One minute after it the hub does one ordinary Start of one run, so the kill switch, the sign-in, the seat gates and the daily cap all apply. This sends Luka's own queued work, not a quota prompt (ADR 0059). The stopped run's row says when the restart is due, what it started, or why it started nothing. A missed or unknown restart is never tried again. A Google seat is now paused until the reset its own reading names (24 hours when it names none).
- **Rehearsed for real** on a scratch hub with `--no-merge` (`ops/qa/rehearsals/auto-run-failover.mjs`; Claude Code 2.1.340, Codex 0.175.0; the limit forced, GitHub a local origin and a stub `gh`). A forced Claude limit moved a real run to Codex in the same worktree, with the work in progress as its own commit, not pushed. Codex finished the fix. The guardrails, the four checks and the frozen proof then passed on the red test Claude had committed, and only after that was the branch pushed. With Claude as the only seat, four runs stopped at the limit: the restart started nothing with the kill switch on, started nothing with the cap used up, was missed while the hub was down and not tried again, and in the last cycle started the next run one second after its time with nobody clicking. Not exercised for real: a provider's own limit, a Google seat on either side of a move, the review of a moved run (merging was off) and the unknown end of a restart.

## What slice f has so far

- **Smoke tests only (2026-12-13).** Luka chose to run them before the 14 days were over, because the ChatGPT trial may end on 2026-12-25. The gate, the terms check and the enable-or-park cards keep their date, 2026-12-26. No keep-warm code exists and nothing is enabled.
- **A ping can work on both engines** without touching the thread. On Codex it is an ephemeral `thread/fork`: the `thread/rollback` the plan named is gone from Codex 0.175.0. The numbers are in the plan's section 9.
- **Codex may not need one.** A thread that was not pinged was still 99.7% warm after 40 minutes, past the 25-minute window of decision 2. One clean run; the 14 days of numbers decide, and the window stays as it is until then.

## What ADR 0065 keeps from slice e

Auto uses Claude, A1, then A3. An automatic job can move once at a quota wall with the same worktree, claim, budget and proof. A picked Gemini job can continue on the other eligible Google account. A picked Claude or Codex job waits for its engine. Codex is chosen per job. The stored seat order and Codex switch are retired.

The dispatcher owns usage waits for self-starting jobs. It wakes at reset and rechecks Pause, sign-in, quota and the daily limit. A saved reset for a self-starting job only wakes the dispatcher. The legacy reset path for other jobs can retry its original queued finding through the same gates. The STOP file still blocks starts.

## Consequences

- The auto-run loop is not rewritten. The report's separate jobs and attempts tables, a Tauri shell, native question tools and an MCP history tool are not built.
- A larger brief can carry noise from the last reply. Its cap, the head-and-tail rule and `npm run eval:handoff` guard that, and slice b stops if the evals get worse.
- Keep-warm may never ship. That is an accepted outcome when the numbers do not justify it.
