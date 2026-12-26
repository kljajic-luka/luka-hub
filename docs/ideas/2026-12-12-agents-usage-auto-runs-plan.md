# Agents, usage and auto runs: the agreed plan

- Date: 2026-12-12
- Author: Claude Code, with Luka (9 interactive answers)
- Status: **Approved by Luka on 2026-12-12 (9 answers, then the plan itself; ADR 0057). Slices a, b, b2, c, d and e are built (b2, Codex starts ahead, was added by Luka's answer on 2026-12-12); slice f's smoke tests are recorded (2026-12-13, section 9); its gate and terms were checked on 2026-12-26 (section 9): no engine meets the 3% gate; the enable-or-park cards wait for Luka.** The slice protocol and the slice a build spec were added the same day, so each slice can run on its own.
- Report: [docs/research/2026-12-12-agents-usage-auto-runs](../research/2026-12-12-agents-usage-auto-runs/ledger.md) (rows AU01 to AU22)
- Builds on: ADR 0036 (handoff), ADR 0012 (capacity switcher), ADR 0008 (usage bars), ADR 0031 to 0035 and 0053 (auto runs)
- Shares parts with: [the window kickoff idea](2026-12-12-subscription-window-kickoff.md) (PR #192)

## The three problems, in Luka's words

1. Switching agents inside one thread must feel like the same agent continuing: right context, right instructions, no lag. The same when one agent's usage runs out mid-thread.
2. A paused heavy session goes cold and the next message rereads the whole chat. Cache hooks for every agent, plus other ways to cut usage.
3. Auto runs are tied to Antigravity, Start does nothing, and a job cannot move to Claude when Antigravity is out. Rethink the feature.

## What the check against the code found

The report was written with nothing attached. Much of what it recommends exists; the real gaps are narrower.

| Area | Already built | Real gap |
|---|---|---|
| Switch brief (AU01) | Deterministic ledger, no model call, verbatim answered cards, Git truth, file pointers (`apps/server/src/handoff/`) | The brief is capped at 1,500 tokens and each recent reply is cut to its last 260 characters, so the receiving engine does not see the plan. The Codex adapter ignores `addDirs`, so Codex is never given the pointer folder. |
| Going back (AU03) | `agent_session_cursors` with Git ancestry checks | Warm return is Claude only and capped at 40k tokens of context. All 5 real switches were cold. Codex and Antigravity always restart. |
| Questions (AU02) | One `hub-questions` block for every engine; the turn ends, so nothing is parked | No "answer and continue on another engine" action. No line in the timeline at a switch (the seam event is stored and never drawn). |
| Out of usage (AU20) | Banner with a one-click switch (ADR 0012) | The interrupted request is not carried on. The cross-agent capacity switch wipes both engines' sessions. "session limit" is missing from the limit pattern. |
| Cache (AU06 to AU08) | Static prompt prefix first; cache-read tokens parsed for all engines | No keep-alive for any engine. Only a turn's last step is stored, so a cold start is invisible. No warm or cold state in the UI. |
| Auto-run loop (AU11, AU14, AU15) | Finding queue with leases and fencing, red-test proof, fail-closed cross-model review, merge train, budgets, worktrees with APFS clones | None in the loop itself. |
| Auto-run front (AU12) | Supervisor sheet, lanes A1, A3 and Claude (ADR 0053) | Start returns its reasons in `skipped` and the web app drops them. Start waits for a QA sweep that can take minutes. Start sits on lanes, not on the queued item. |
| Auto-run quota (AU13) | Pre-start gates per lane | At a mid-run quota wall the lane pauses and the run fails. Nothing fails over and nothing restarts after a reset. Codex is absent. |

## Evidence from Luka's own data (read-only, 2026-12-12)

- **Claude session logs since 2026-12-01:** every cache write used the 1-hour lifetime. Of 74 calls made after a pause of 5 to 60 minutes, 1 was cold. Cold rereads (over half the context rewritten), by cause:

| Cause | Events | Tokens rewritten |
|---|---|---|
| After compaction (expected) | 18 | 1.40M |
| Model change inside a session | 8 | 1.18M |
| Idle over 60 minutes | 5 | 0.64M |
| No pause and no model change | 4 | 0.67M |

  Idle expiry is about 1% of Claude input-side spend at list-price weights. Model changes cost about twice that. Codex and Antigravity could not be measured.
- **Handoffs:** 5 recorded switches, 0 warm (`antigravity_requires_fresh` twice, `cache_ttl_expired`, `context_budget_exceeded`, `git_branch_changed_or_reset`).
- **Auto runs:** the last run (2026-12-11, A2) started, hit Google's quota wall after 5 minutes, and three "continue" steers each got a 429. Two findings are queued.
- **Pause state:** `STATE.md` says auto runs are paused, but there was no `.hub/auto-run/STOP` file in the checkout that was inspected. This plan does not change the kill switch either way.

## Decisions

| # | Topic | Decision (Luka's answer) | Ledger rows |
|---|---|---|---|
| 1 | What a switch carries | **Decision brief.** Keep the deterministic brief. Carry the last reply in full (cap about 6k tokens for the whole brief), every answered card and the full goal. Older history stays behind file pointers, and Codex gets access to them. | AU01 |
| 2 | Going back to an engine | **Resume while warm.** Every engine keeps its own session. A return inside the engine's cache window resumes it with a delta and the files to re-read. Past the window it starts fresh with the decision brief. The 40k cap goes. Antigravity stays always fresh. | AU03 |
| 3 | Answer and switch | **Engine menu on Send.** The question card's Send gets a menu: Send, or Send and continue on another engine. The timeline shows one quiet line with View brief. The hub keeps its own question cards; native question tools stay unused. | AU02, AU05 |
| 4 | Out of usage in a thread | **One tap, then it carries on.** A card at the failed turn names the engine that is out, the reset time and the best engine with room. One tap switches and re-runs the interrupted request. "Wait for reset" queues it. Nothing switches without a tap. | AU20 |
| 5 | Cold cache | **Measure, show, guard; ping later.** Record the first request of every turn for all engines. Show warm or cold on the thread and offer a cheaper path before a big cold send. Smoke-test pings, and enable a capped keep-warm per engine only where the test passes and the numbers show a real loss. | AU06, AU07, AU08, AU21 |
| 6 | Other usage savers | **Model-change guard, cache-break detector, background spend meter.** The narrator stays on Gemini Flash until the meter shows what it spends. | AU09 |
| 7 | Auto-run depth | **Keep the loop, rebuild the front.** Proof, review and merge gate stay untouched. The front becomes queue-first with a live checklist and exact reasons. | AU11, AU12, AU22 |
| 8 | Auto-run routing | **Ordered engine chain, Codex opt-in.** Default order: Claude Sonnet, Antigravity A1, A3. At a quota wall the run moves to the next engine in the same worktree, once per run. With no engine free it waits and restarts after the earliest reset. Codex joins only behind a switch that is off by default. Antigravity stays on `agy -p` with no API key. | AU11, AU13, AU19, AU20 |
| 9 | Build order | **a, b, c, d, e, f** (see Phases). One slice per session and pull request. | AU22 |

### Defaults taken without a question (Luka can override any)

- **AU16 (Tauri or Electron rewrite): rejected.** The native Mac and iPhone apps exist (ADR 0019, 0022, 0048).
- **AU10 (no output compressors such as RTK): adopted** as the report advises. Nothing to build.
- **AU17 and AU18 (zero-latency engineering, keyboard-first design):** left to the thread-experience report and the craft work. This plan only adds the surfaces named below.
- **AU04 (pre-warmed processes):** measure switch-to-first-token in slice b first. A shared `codex app-server` (the installed 0.175.0 ships `daemon` and `proxy`) is built only if spawning costs more than 300 ms of the switch. `agy acp` stays parked (H09). *Measured in slice b:* starting Codex costs 1.5 s of a 4.8 s switch, on every Codex turn. Luka chose to build it next as slice b2 (section 3b).
- **AU14 and AU15:** already built; no change. A question during an auto run still ends as `needs-luka`.
- **Tool-output masking, deferred MCP loading and side questions on the main cache:** not adopted. The engines own their context, the hub attaches no MCP servers, and side questions already run on a small fresh Haiku call.
- **The window kickoff (PR #192) stays its own slice.** Slice c builds the reset clock and the guard it needs, so nothing is built twice. *Overtaken on 2026-12-12:* ADR 0055 built the kickoff with a reset scheduler, and ADR 0056 put a hard $0 cap on prompts the hub sends on its own. Slice c reuses that scheduler. Keep-warm pings (slice f) fall under ADR 0056 and stay off unless Luka reopens it. Slices d and e check their reset-time sends against it (see ADR 0057).

These are ADR 0057 (0055 and 0056 went to the usage work that merged the same day), and the ledger rows moved from `open`, in the same pull request as slice a.

## Architecture

Nothing new is introduced as a framework. Each part extends a module that exists.

### 1. Decision brief (`apps/server/src/handoff/capture.ts`, `render.ts`)

- A fresh switch gets a budget of 6,000 estimated tokens instead of 1,500. Starting split: goal in full up to 1,500; answered cards; the last assistant reply in full up to 4,000; Git truth, verification and pointers as today.
- A last reply over its cap keeps its first 1,000 and last 2,500 tokens with a pointer to the full turn file.
- Answered cards from the last three card-carrying replies are always verbatim. Older ones fill the remaining room newest first; the rest collapse into one pointer line with a count. (One real thread carries 40 answered cards.)
- Critique mode keeps its rule: no prose from the outgoing engine.
- Codex needs no readable root: its read-only sandbox already opens the absolute pointer paths (checked in slice b), so nothing was added.
- As built: the brief is put together block by block in `composeBrief`. It is filled by priority and written in reading order. What does not fit is left out, older cards collapse into one line with a count, and the last line then says where the full evidence is.
- The numbers are starting values, tuned with `npm run eval:handoff`.

### 2. Session bindings (`handoff/router.ts`, `handoff/service.ts`, `server.ts`)

- Switching away no longer deletes the outgoing or the incoming engine's session id.
- `chooseHandoffSyncMode` gets a warm window per engine: Claude 3,300 s (270 s on credits), Codex 1,500 s, Antigravity none. The 40k-token cap is removed.
- The other gates stay: same branch, previous HEAD still an ancestor, session not compacted, at most 6 intervening turns. The delta cap rises from 2,000 to 3,000 tokens so it can carry the other engine's last reply.
- The cross-agent capacity switch uses the same seam path instead of compacting both sessions.
- As built: an engine that starts fresh still drops its own stale session id, so only a warm return reuses one. A delta carries no goal: only what the other engine did, its last reply (up to 2,000 tokens) and the cards the returning engine has not seen. An engine whose session does not reopen reports `resumedFresh`; the hub then sends the full brief and marks the turn `fellBack`. A thread whose branch the hub renamed keeps its cursors.

### 3. Send menu and timeline line (`InteractiveQuestionCard.tsx`, `MessageList.tsx`, iPhone sheet)

- Send becomes a split control. The menu lists the engines with their remaining usage. The choice sends the answers, sets the thread's engine and runs the turn in one request.
- The stored `handoff.seam.prepared` metadata is drawn as one quiet line (for example "Claude to Codex · View brief"). View brief opens the exact payload that was sent.
- Craft bar: the menu opens with no network wait, uses a native menu on iPhone and Mac, and adds no motion beyond the existing tokens.
- As built: `GET /api/threads/:id/handoffs/:turnSeq` returns the stored payload, and the message keeps `metadata.handoff`. The chevron sits only beside a button that sends, never beside Next or Review. A resumed turn's line reads "Codex to Claude · resumed". The iPhone app gained a page-menu bridge (`PageMenu.swift`): a control in the page opens a real menu that drops from it. Measured: the menu opens in 7 to 10 ms with no request.

### 3b. Codex starts ahead (`packages/core/src/adapters/codexAdapter.ts`), slice b2

Added on 2026-12-12 from slice b's numbers and Luka's answer (ledger AU04).

- Today every Codex turn starts its own `codex app-server` child: spawn and initialize (28 to 434 ms), the `account/read` sign-in check (1.0 to 1.3 s) and `thread/start` (62 to 164 ms). From the request to the engine's start is about 1.5 s.
- The hub starts the next turn's child ahead of time: when a thread on Codex opens, when the Send menu lists Codex, and after a Codex turn ends. The child runs initialize and the sign-in check and waits. The turn takes it over.
- The guard does not change (ADR 0051, 0052): every turn has its own child, its own guarded environment and its own sign-in check. A child serves one turn of one thread and is never shared.
- Limits: one waiting child per thread, two in total. A waiting child is killed after 5 minutes, when the inputs to its environment change, when the account changes and when the hub stops. It sends no prompt, so it needs no opt-in (ADR 0059, which superseded ADR 0056).
- Without a waiting child a turn starts as it does today.
- As built: `packages/core/src/adapters/codexAhead.ts` keeps the waiting children, `apps/server/src/codexAhead.ts` says which threads get one. The turn compares the binary, the folder and the whole guarded environment with the child's, and runs its own `account/read` again in it (about 2 ms in a running child). The Send menu opens with no request, so the hub starts the child when the card arrives, not when the menu opens. A thread's first Edit turn creates its worktree and therefore starts as before.
- A running child answers `account/read` from memory and does not notice a sign-out made in a terminal; the 5-minute limit and the hub's usage reads bound that. It reads `AGENTS.md` and `config.toml` again at every `thread/start`, so a waiting child never uses an old brain.
- Measured on 2026-12-12 (real, request to engine start): 1,377 ms without a waiting child, 79 ms for a Codex turn after a Codex turn, 121 ms for "Send and continue on Codex" with the brief.

### 4. Out-of-usage card (`usageParser.ts`, `server.ts`, web)

- Shown inline at the failed turn, not only above the composer. It states the engine, the reset time (marked "unconfirmed" when the reading is stale) and the best target by remaining capacity.
- **Continue on X:** switches through the seam and re-runs the interrupted request. The brief lists what the failed turn already changed, from Git.
- Seen in slice b: the low-quota banner says "No other pool or account has room right now" while Codex has room, because it only looks at the same engine's pools. This card replaces that sentence.
- **Wait for reset:** stores the request as a job on the reset clock and sends it one minute after the window reopens, with a push.
- The limit pattern gains "session limit". Slice d verifies what Claude Code 2.1.340 prints at the limit in `-p` mode and whether it waits (see Facts that expire).
- **As built (slice d, 2026-12-12):**
  - *Verified first.* At the limit Claude Code 2.1.340 in `-p` mode prints "You've hit your session limit · resets 3:45pm" (also weekly and per-model variants), exits with an error and does not wait; `autoContinueAtUsageLimit` only waits in the interactive app. The pattern now reads those words and "resets 3pm" (`packages/core/src/adapters/usageParser.ts`).
  - *A bug the rehearsal found.* A CLI that printed its own error and then exited with a code was stored as "claude exited with code 1", so a limit never reached the card. The engine's own error now wins (`spawnUtils.ts`).
  - *The request that is sent again* is composed by the hub (`apps/server/src/usage/quotaWall.ts`): what happened, "do not repeat a finished step", the files the stopped turn left changed and the commands it ran (kept on the failed reply as `interruptedWork`), then the request whole. It is the visible user message, so a fresh engine, a resumed session and Luka all read the same text. It goes through the seam (`switchAgent`), with the brief as before.
  - *The card* (`QuotaWallCard.tsx`, states in `apps/web/src/utils/quotaWall.ts`) sits in the failed turn's own frame, beside ADR 0060's reconnect row. At most two actions and Details. The target is the engine with the most room on its tighter window; a tap on Codex counts as a pick by hand. Antigravity's pool and account moves stay in the strip above the composer, which now names the engine that has room and leaves the other engines to the card after a turn that stopped on a limit.
  - *Wait for reset* is offered only when the clock holds a reset the provider reported. The click stores the request as it will be sent; the runner sends it on the same engine one minute after the reset, through `guardHubTurn`, once. Any new turn in the thread cancels it. Every end has its own sentence: sent, thread busy or moved on, missed (hub or Mac off), unknown (hub stopped mid-send). None is replayed. The push uses the existing "quota" event. Checked against ADR 0056 and 0059: it sends Luka's own stored request, never a prompt the hub made up.
  - *After the reset* the card offers "Try again on X" first. A limit failure also keeps the session id the engine reported, so the same engine resumes what it had read.
  - *Rehearsed* with `ops/qa/rehearsals/guards.mjs`: a forced limit inside one real Claude turn, after a command that counts its own runs. The stop gate was not met in any run. The rehearsal also showed that an open thread did not show the hub's own send until a reload; the card now tells the page the moment it learns of the send, so the reply streams in.
  - A request that meets a second limit is unwrapped first, so the hub's lines are never nested inside themselves.

### 5. Measuring, meter and clock (adapters, `db.ts`, `accounts.ts`, new `quotaClock.ts`)

- **First request per turn:** each adapter records the first API call's input, cache-read and cache-write tokens, the idle time before it and the model. `usage_events` gains those columns and a `kind` (thread, side question, narrator, summary, naming, retro, tidy, persona, probe, auto run; later kickoff and keep-warm).
- **Cache-break detector:** a resumed turn whose first request reads under half its context from cache is logged with a cause: idle past the window, model change, compaction, or prefix change. For a prefix change it stores what differed from the previous turn's fingerprint (flags, settings JSON, system-prompt file hash, denied tools, CLI version).
- **Warm or cold:** derived from the last request's start plus the engine's window. Shown as quiet text in the context ring's popover and as a small state on the thread. No animated ring.
- **Background spend meter:** Usage shows the hub's own calls today, by engine and kind.
- **Reset clock:** one table of quota windows (provider, account, pool, window, reset time, confidence) and one table of one-shot jobs (resume a request, restart an auto run; later kickoff and keep-warm). Timers are re-armed on startup and wake, a job is claimed before it runs, and a missed job is never replayed. (The Codex parser already took only the 5-hour and weekly windows, so its label needed no fix.)
- **Guard for hub-started turns:** one function checks pause state, sign-in and whether the limit is used up, and every recorder names the turn's kind. Every turn the hub starts by itself goes through it.
- **As built (slice c, 2026-12-12):** ADR 0059 dropped percentage reserves, so headroom means "not used up"; only Gemini keeps its last 5% from extras. Calls Luka starts (side questions, Tidy up, distill, capture, personas) are counted but never gated, and auto runs keep their own gates. Antigravity has no known window, so it shows "No known window" and its real cached share instead of warm or cold. A fifth cause, "unknown", says that the hub sees no change. The meter's tokens leave out cache reads. The clock and the kickoffs share one timer class; the kickoffs keep their own opt-in table. No job kind has a runner until slices d to f.

### 6. Guards (web composer and picker)

- **Cold thread:** before sending to a cold thread whose reread would exceed 100k tokens, the composer offers "Fresh with brief" or "Send anyway". Correction to the question card: the hub's compaction is deterministic and equals a fresh start with the brief, so there are two choices, not three.
- **Model change:** inside a warm thread over 50k tokens, the picker shows the reread size next to other models and lists Effort first, because an effort change keeps the cache.
- **As built (slice d, 2026-12-12):** both are hints from what the page already holds (`apps/web/src/utils/sendHints.ts`), and neither blocks Send. The cold row says what a send rereads and offers "Fresh with brief" (the existing deterministic compaction); "Send anyway" is the Send button itself, so the row adds one choice, not two. It shows over 100,000 tokens, only when the cache window is known and has run out, and hides while the context nudge offers the same action. The model picker lists Thinking first and marks every other model "rereads 62k" over 50,000 tokens while the cache is warm; the phone's compact picker reorders the same way. Antigravity and unmeasured threads get neither hint, because the hub does not know their cache.

### 7. Auto-run front (`autoRun/routes.ts`, `service.ts`, `AutoRunSupervisor.tsx`, `AutoRunControls.tsx`)

- The start response's `skipped` reasons are shown. Each reason has one fix action where one exists (sign in, unpause, raise the cap).
- A click writes a preflight state at once and streams a checklist over the existing supervisor stream: kill switch, GitHub identity, seats, quota and cap, latest main, claim. The first step shows within 300 ms. (As built: the worktree is made in the run's own "preparing" phase, which the live run card shows.)
- The QA sweep moves off the click to its own trigger (after `main` changes). Start never waits for it.
- The sheet becomes queue-first: each queued item has Run and shows which engine would take it. Engines appear as seats with status.
- Intake: "Queue as auto run" on a thread message, beside the existing "This got in my way" button.
- The kill switch stays Luka's. No slice turns auto runs on or starts a real batch.

### 8. Engine chain and failover (`autoRun/lanes.ts`, `runner.ts`, `quota.ts`)

- Lanes become seats in one ordered list stored with the ledger settings. A Codex seat exists only while its switch is on.
- Dispatch: the first free seat in order that passes its quota gate. The reserves for Luka's own threads stay (Claude 40% of the 5-hour window and 20% weekly; Google 20%). *Overtaken on 2026-12-12:* ADR 0059 dropped percentage reserves, so a seat's gate is "not used up" (see section 5, as built); slice e follows the ADR.
- At a quota wall: commit work in progress on the run's branch (not pushed), pause that seat until its reset, and continue on the next seat with room in the same worktree. The new engine gets the run's prompt, the board, the diff summary and the last check or proof output. At most one failover per run.
- The budget envelope and the frozen red test carry across the failover. The reviewer is a model that wrote none of the change; if none is available the pull request waits as `ready`, as today.
- With no seat free the run waits on the reset clock and restarts one minute after the earliest reset, inside the daily cap and only while the kill switch is off.
- The company builder is unchanged.
- **As built (slice e, 2026-12-13):**
  - *Seats.* `seatOrder` in `lanes.ts` reads the stored order (`settings.seatOrder` in the ledger file) and falls back to Claude, A1, A3, Codex. The seat list numbers the seats in that order. The order is set with `PUT /api/auto-runs/seats`; the sheet has no control to reorder yet (one line in `docs/ideas/2026-12-13-auto-run-seat-order-control.md`).
  - *The Codex seat* is seat 8, `settings.codexSeat`, off by default. The switch sits under the seat list and says what turning it on does. It can be turned on only where Codex is installed and enabled on the hub. A Codex turn runs through the hub's own adapter, so the ChatGPT sign-in is checked on every turn and an API-key sign-in is refused; the agent gets no pull-request workflow.
  - *The wall.* A limit is read from the engine's own verdict (`turnPushback` in `runner.ts`): Claude's and Codex's error event, and for Antigravity its log, only while the turn left no result file. A short rate limit (429) is not a wall: the run fails and the seat rests 15 minutes, as before.
  - *The move* (`atWall`). The seat is paused until its reset. The next seat is the first in order that passes the same gate as a start. The run keeps its id, worktree, claim, fencing token and budget; only its seat changes. The brief (`buildFailoverPrompt` in `failover.ts`) lists the commits, the diff summary, the files the stopped turn changed and the commands it ran, the last check or proof output, and then the run's own prompt. It is saved as `failover.md` in the run folder.
  - *Spec line narrowed: the work-in-progress commit.* The proof needs the first commit on the branch to be the red test alone. So the runner commits work in progress only on top of the agent's own first commit (`wipPlan`). Before that commit exists the work stays in the worktree, uncommitted, and the brief tells the next engine to commit the red test first. Nothing is pushed in either case.
  - *The reviewer.* Both engines count as authors (`reviewPlan`). The reviewer stays a Claude model: Opus when Claude Sonnet wrote a part, else Sonnet. No reviewer code changed.
  - *Not done at a wall:* a turn that already wrote its result file and has no seat to move to is judged by the normal gate, as before.
  - *The restart.* Only a run that stopped at a wall with no seat to move to leaves a job (`restart_auto_run`). It waits for the seat whose used-up windows reset first (`restartWindow`), and only for a reset the provider reported. One minute after it the hub does one ordinary Start of one run, so the kill switch, the sign-in, the seat gates and the daily cap apply; the finding the stopped run gave back is the likely pick. A Start click that finds every seat out still only shows its reasons. A missed or unknown restart is never tried again; the stopped run's row says so. There is no cancel control: the kill switch stops a waiting restart from starting anything.
  - *A Google seat's pause* now ends at the reset its own `agy usage` reading names (24 hours when it names none), so a restart one minute after that reset finds the seat free. Its readings also go to the reset clock.
  - *Tokens.* A run that ends on Codex counts its tokens apart from Google's and Claude's in the cohort view (`codexTokens`). A run that moved is counted for the seat it ended on.
  - *The queue's own rule still counts.* A run that stops at a wall is one of its finding's three runs without a verdict (`MAX_FINDING_ATTEMPTS`, unchanged). A finding that meets three walls goes to Luka instead of back to the queue.
  - *Rehearsed for real* (`ops/qa/rehearsals/auto-run-failover.mjs`, scratch hub, `--no-merge`, the limit forced, GitHub a local origin and a stub `gh`): Claude to Codex in one worktree with the gate passing on Claude's red test, and four restarts (kill switch on, cap used up, missed, started one second after its time). The first rehearsal found that the brief listed no commands for a Claude turn; fixed and rehearsed again. Not exercised for real: a provider's own limit, a Google seat on either side of a move, the review of a moved run, the unknown end of a restart.

### 9. Keep-warm, only where justified (slice f)

- **Smoke tests on the installed CLIs first.** Claude: a ping through `--resume <id> --fork-session --no-session-persistence` on the same model reads over 90% from cache, leaves the parent transcript untouched and the next real turn is still warm. Codex: a lowest-effort turn in an ephemeral `thread/fork` leaves the parent untouched and the next real turn's cached input intact (the plan first said a turn plus `thread/rollback`; Codex 0.175.0 no longer has that method). Antigravity: never pinged.
- **Smoke tests, recorded on 2026-12-13** (`ops/qa/rehearsals/keep-warm-smoke.mjs`, made-up conversations of 40,000 to 56,000 tokens on the personal sign-ins; Luka chose to run them before the 26th, because the ChatGPT trial may end on the 25th):

| Question | Claude Code 2.1.340 (Haiku and Sonnet) | Codex 0.175.0 (`gpt-6.2-sol`, ping at `low`, its lowest effort) |
|---|---|---|
| Share of the ping read from cache | 99.9% and 100.0% | 99.7% (ephemeral fork) |
| Parent conversation untouched | yes, the transcript file is byte-identical | yes, same turns |
| Next real turn warm | 100.0% (both) | 99.7% |
| Does a ping extend the cache? | yes: with a 5-minute lifetime, after 8 minutes a conversation pinged at minute 4 read 83%, one that was not pinged 25% | not needed at 40 minutes: pinged at minute 20 and not pinged both read 99.7% |

  Two other Codex ways passed as well: a fork in `experimentalPredictionMode` (99.6%) and a turn on the thread followed by `thread/revert` (99.5%). The ephemeral fork is the one to build on: it never writes to the thread.

  What these runs do not show: Claude was timed with the 5-minute lifetime, not the 1-hour one the hub's threads use. The Codex pause is one clean run of each kind; a run before it was thrown out, because `~/.codex/config.toml` and the bundled skills changed during the pause and the prompt grew with them. How long Codex really stays warm is unknown, but this thread outlived the hub's 25-minute window (`WARM_WINDOW_SEC` in `handoff/router.ts`), which may be too short. Slice c's numbers can settle it for free: look at resumed Codex turns after more than 25 idle minutes.
- **Gate to enable, per engine:** the smoke test passes, 14 days of slice c data show idle-expiry rereads at 3% or more of that engine's input-side spend, and the plan terms have been reread.
- **The gate, measured on 2026-12-26** (live meter read-only, `usage_events` from 2026-12-12 21:17 to 2026-12-26 05:38 UTC, `kind = 'thread'`):

| Engine | Chat turns (resumed) | Longest idle before a resumed turn | Resumed turns read under half from cache | Idle-expiry rereads, share of input-side tokens | Smoke test | Gate |
|---|---|---|---|---|---|---|
| Claude | 40 (26) | 46 minutes (98% from cache) | 1, cause `model` (a switch to Sonnet), none from idle | 0 of 235.2M (0%) | passed again on 2.1.358: ping 99.9% from cache, parent untouched, next turn 99.9% | not met |
| Codex | 33 (26), all but two on one evening (2026-12-20) | 4.5 minutes | none | 0 of 45.9M (0%) | 0.175.0 unchanged, not rerun | not met: no resumed turn after 25 idle minutes, so the open question above has no sample |
| Antigravity | 3 (1) | 1.1 minutes | none | not measured as a window | never pinged | never pinged (rule) |

  The terms, reread on 2026-12-26 (a reading, not legal advice): Anthropic's consumer terms (effective 2025-10-08, section 3) bar use "through automated or non-human means" outside an API key or explicit permission, and the Claude Code legal page bases plan limits on ordinary individual use; a ping the hub sends with nobody typing sits close to that line. OpenAI's terms (2026-01-01) have no automation ban, only rate-limit circumvention and credential sharing. Antigravity's additional terms (no date on the page) allow the unmodified harness through ACP, headless and as a subagent, ban its tokens in other software, say nothing about keep-alive, and a violation costs Antigravity access, not the Google account.
- **Rules if enabled:** only threads over 100k tokens that are waiting on Luka; at most 2 pings per pause; stop at the first ping that reads under half from cache; a switch per engine in Usage; every ping counted in the meter and sent through the guard.

## Phases

One slice per session and pull request. Each ends with the kickoff prompt for the next.

| Slice | Scope | Done when | Stop here if |
|---|---|---|---|
| a. Start tells the truth | Section 7 and its build spec | Every Start click shows its first check within 300 ms and ends in a run or a reason; an empty queue, a paused seat and a low quota each show their own line and action; Run on a chosen finding starts that finding | The checklist needs changes inside the proof or merge code |
| b. Switch like one agent | Sections 1, 2, 3 | A Claude plan plus answered cards reaches Codex in full; a return within the window resumes with a delta; the timeline line opens the exact brief | `eval:handoff` shows the larger brief makes continuation worse |
| b2. Codex starts ahead | Section 3b | With a waiting child, a rehearsed Codex turn reaches its engine start within 300 ms of the request; without one it starts as today; the sign-in check still runs for every turn | A turn's guarded environment cannot be known before the turn, so the guard itself would have to change |
| c. Measure and clock | Section 5 | A cold first request is visible per engine; the meter shows the hub's own calls; a fake-clock job fires once across a restart | First-request usage cannot be read reliably for an engine (then that engine shows "not measured") |
| d. Guards | Sections 4, 6 | A quota wall offers Continue and Wait for reset and both work; the cold and model-change hints appear only above their thresholds | Re-running an interrupted request repeats a step with side effects in rehearsal |
| e. Engine chain and failover | Section 8 | A rehearsed quota wall moves a run to the next seat in the same worktree and the gate still holds; an all-out queue restarts after the reset | Failover weakens any part of the proof, review or fencing |
| f. Keep-warm, if justified | Section 9 | The smoke tests are recorded; keep-warm is enabled or parked per engine with the numbers behind it | A smoke test fails or the 3% gate is not met (then park with a reopen trigger) |

### Model and effort per slice

Luka chose these on 2026-12-12 (six answers). A session cannot change its own model, so Luka sets both before he pastes a kickoff, and every kickoff names them on its first line.

| Slice | Model | Effort | Why |
|---|---|---|---|
| a. Start tells the truth | Fable 5.2 | high | Mostly interface, plus careful edits in the large runner file. The spec is file-level, so high is enough. |
| b. Switch like one agent | Fable 5.2 | xhigh | The core of the first problem: budgets, warm gates, evals and a native menu. |
| b2. Codex starts ahead | Opus 5.5 | high | Small server work in one adapter, with a clear number to hit. Added on 2026-12-12 (Luka's answer). |
| c. Measure and clock | Opus 5.5 | high | Well-specified server work with clear tests. Saves the heavier model for the interface slices. |
| d. Guards | Fable 5.2 | high | Hints that must stay calm, and a re-run that must not repeat a step. |
| e. Engine chain and failover | Fable 5.2 | xhigh | The riskiest slice: it works beside proof, review and fencing. |
| f. Keep-warm, if justified | Opus 5.5 | high | Measuring, a small capped feature and one decision card. |

A session that finds itself on another model or effort says so in its first reply and goes on; it does not stop for it. If a slice proves harder than its row assumed, the session asks Luka before the next slice whether to raise that slice's row.

### Progress

Each slice ticks its own line in its pull request.

- [x] a. Start tells the truth
- [x] b. Switch like one agent
- [x] b2. Codex starts ahead
- [x] c. Measure and clock
- [x] d. Guards
- [x] e. Engine chain and failover
- [ ] f. Keep-warm, if justified (smoke tests done on 2026-12-13, Claude again on 2026-12-26; gate and terms checked on 2026-12-26; the cards wait for Luka)

## How every slice runs

Every slice session follows this, so a kickoff prompt can stay short. Added on 2026-12-12 at Luka's request: a slice runs on its own, asks only what matters, and hands over to the next one.

**Start**

1. Fetch `origin` and work in a new worktree cut from `origin/main`. Never pull or build in the main checkout; the live hub runs from it.
2. Read this plan (the slice's row, its architecture section and its spec below), the lessons for its area (`grep -i <area> docs/LESSONS.md`) and the ledger rows the slice touches.
3. Check the spec against the code as it is that day. Code moves between slices. Where a file, a function or a number differs, follow the code and say so in the pull request.
4. Check "Facts that expire" for rows due on or before that day.

**Decide alone**

Anything inside the slice's scope that can be undone: names, file layout, exact copy, numbers the plan calls starting values, test design, how to split commits.

**Ask Luka** (an interactive card, the recommended option first, and say so when the recommendation clashes with an ADR, a ledger row or this plan)

- A row of the Decisions table would change.
- A "Stop here if" condition is met.
- An item on the slice's "Ask Luka if" list comes up.
- A hard rule is near: accounts, spend, the kill switch, `main`, private notes, removing a feature.
- An idea that Luka would see as a new control or a new concept.

Ask early, with every open question in one round where possible, and keep building what does not depend on the answer. Never end a reply on a plain-text question.

**Build bar**

- **Interface:** every state is designed (loading, empty, error, long text, offline). Anything that takes over 300 ms shows what it is doing; anything faster shows no spinner. At most three choices in one place. Existing components and tokens first (`ActionButton`, the sheet, native menus). No new motion. 44-point touch targets. Checked at 390 px and on desktop, light and dark, with a real click on every new control. Screenshots go in the pull request.
- **Server:** decisions live in pure functions with unit tests. A guard is code with a test, never a sentence in a prompt. Every refusal carries a reason code and a plain sentence. No new dependency. No new table where a column or an existing store fits. Nothing on a click path waits on the network without a streamed state.
- **Size:** build what the spec names. An idea outside it becomes one line in `docs/ideas/`, not code. No abstraction before its second use inside the slice. A slice may ship as two pull requests when that keeps each one easy to review; it never merges an interface that half works.

**Finish**

1. `node ops/qa/checks.mjs` passes. The real rehearsal named in Tests is done on a scratch hub (its own data folder, never the live `.hub`). The live hub's kill switch is not touched.
2. Pull request from the template, auto-merge on, watched until it shows as merged. A red check or a conflict is fixed on the branch.
3. In the same pull request: the ledger rows, `docs/state/next/agents.md`, the Progress line above and any spec line the code proved wrong.
4. Leftovers cleared: worktree, local branch, scratch hub, stray processes.
5. The last reply says what was and was not verified, then ends with exactly one of these:
   - Slices a to e and b2: "Slice x is finished. Status: Finalized." and the kickoff for the next slice in one fenced block, from the template under Kickoffs, with every fact the next slice needs.
   - Slice f: "All six slices are finished. Status: Finalized." with no kickoff. It also sets this plan's status to complete.
   - A stop gate or an open question: "Status: Not finalized", what is merged, what waits, and the question as a card.

## Slice a: build spec

Checked against the code on 2026-12-12 (`origin/main` at 44cc9e2).

**Why Start looks dead today**

- `startBatch` (`apps/server/src/autoRun/runner.ts`) collects its refusals as plain strings in `skipped` and returns `{ runs: [], skipped }` with status 200.
- `useActions` (`apps/web/src/components/AutoRunControls.tsx`) reads only `res.state`, so the strings never reach the screen.
- The click also waits for `git fetch` and the QA sweep (`sweepMain`, up to 10 minutes) before it claims anything, and the sheet shows nothing while it waits.

**Server**

| Change | Where | Contract |
|---|---|---|
| Reasons with codes | `runner.ts`, `startBatch` | Each refusal is `{ slot, code, text, until? }`. Codes: `not_signed_in`, `paused_by_luka`, `paused_for_quota`, `working`, `low_quota`, `cap`, `empty_queue`. `skipped: string[]` stays for the command line, derived from `text`. |
| Start state | `service.ts`, `startRuns` and `AutoRunState` | New field `start`: `{ at, status, findingId?, steps, reasons, runIds }` or null, with `status` either `checking` or `done`. Steps in order: kill switch, identity (Git identity, `gh` login, `origin`), seats, quota, latest main, claim. Each is `pending`, `ok` or `failed` with one line of detail. The first state goes out before the first `await`. A preflight failure lands here as a failed step, not only as a 409. The cap is checked in the quota step. Memory only; the next Start replaces it. |
| Run one finding | `routes.ts`, `POST /api/auto-runs/start`; `findings.ts`, `claim` | The request takes `findingId` (run that finding) or `max: 1` (Run next); both walk the seat order and start one run. `claim` gets an optional id that narrows its `SELECT`. Its `UPDATE`, the fence and the lease stay as they are. An id that can no longer be claimed gives `empty_queue` with "That finding was already taken." |
| Next seat | `service.ts`, a pure function | The first seat in the order Claude Sonnet, A1, A3 that is signed in, not paused, not working and not under its minimum on the last reading. The state carries `nextSeat`, or the reason none is free. Slice e turns this into the stored chain. |
| Sweep off the click | `runner.ts`, `service.ts` | `startBatch` no longer awaits `sweepMain`. The service starts a sweep when no run is live and `origin/main` moved since the last one: after a batch settles, and when Start finds the queue empty. Confirmed in code, not by luck: `depsLock` in `runner.ts` makes the sweep and a preparing run take turns on the clone or install. A failed sweep of the same `main` is retried only from an empty-queue Start. |
| Queue from a thread | `routes.ts`, `POST /api/findings/friction`; `findings.ts`, `frictionFinding` | Optional `threadId` and `messageId` add one evidence line. Dedup and scoring stay. |

**Web** (`AutoRunSupervisor.tsx` is 982 lines; new parts go in their own files)

- **Sheet order:** header, kill-switch banner, start checklist, live runs, Queue, Seats, cap, outcomes, history, kill switch.
- **Start checklist:** appears on the click. Steps tick as the stream reports them. When it ends with a run it gives way to the live run. When it ends without one it stays as the reasons, each with at most one action:

| Code | Line (example) | Action |
|---|---|---|
| `empty_queue` | "The queue is empty. Checking main for new findings." | Add a finding (opens the flag dialog) |
| `paused_by_luka` | "A1 is paused until 19:18." | Resume |
| `paused_for_quota` | "A1 hit its limit. It resets at 19:18." | Resume anyway |
| `low_quota` | "Claude has 12% left of its 5-hour window and a run needs 40%. It resets at 19:18." | None |
| `cap` | "Today's cap of 3 is used up." | Raise the cap to 4 |
| `not_signed_in` | "A3 is not signed in." | Open Usage (Google seats only) |
| `working` | "A1 is already working." | None |

- **Queue:** one line says where the next run goes ("Runs on Claude Sonnet", or why no seat is free). "Run next" is the primary button. Each queued finding has Run and Decline. "Needs you" keeps Queue again and Decline.
- **Seats:** an idle seat is one row (badge, name, state, quota line) with Pause or Resume. A working seat keeps today's card. "Start all" stays as the secondary button beside the cap. (As built: the per-seat Start button is gone; Run next and Run pick the seat.)
- **Thread message menu** (`MessageList.tsx`, `messageMenuEntries`): "Queue as Auto Run" opens the flag dialog from `FrictionButton.tsx`, filled with the selected text or the first 280 characters, editable, one tap to send.
- The native iPhone app has no auto-run screen and is not touched. The sheet is checked at 390 px.

**Tests**

- Server: every reason code from its guard; step order, and the first state before any `await`; Start never calls the sweep; the sweep starts after a batch settles and on an empty queue, never while a run is live; `claim` with an id takes that finding with a new fence and returns nothing for one that is taken; friction with a thread origin.
- Web: reason to line and action; the next-seat line; queue copy for none, one and many.
- Rehearsal (`node ops/qa/rehearsals/auto-run-start.mjs`): a scratch hub (`HUB_DIR` gives it its own data folder) where every Start is a dry run. The runner has a `dryRun` option, and the web's Start does not send it, so the slice adds one server setting that forces it (`AUTO_RUN_FORCE_DRY_RUN=on`) and uses it only there. Click Run next, Run on one finding and each action above. Screenshots at 390 px and desktop, light and dark.

**Ask Luka if**

- Running one chosen finding needs a change to the claim's `UPDATE`, the fence or the lease.
- The sweep cannot move off the click without a change to proof or merge code.

**Not in slice a:** the stored engine chain, failover, a Codex seat, the reset clock, and any change to proof, review, merge or budgets.

## Slices b to f: first check and questions

The architecture sections above are the spec. Each session starts with the check named here, writes its file-level notes in the pull request, and asks only the listed questions. The slice before it adds what it learned to the kickoff.

| Slice | First, before building | Ask Luka if | Interface to get right |
|---|---|---|---|
| b | Run `npm run eval:handoff` for a baseline. Time a real switch to the first token and note what spawning costs. Check that Codex can open the pointer paths under its read-only sandbox. | The evals get worse with the larger brief. Codex needs more than the thread's handoff folder as a readable root. The ChatGPT plan has ended (check by 2026-12-25), so the Codex rehearsal cannot run. | The Send menu opens with no wait and is a native menu on Mac and iPhone. One timeline line. View brief shows the exact text that was sent. |
| b2 | Read `codexAdapter.ts` and ADR 0051 and 0052. Time each start step again on the installed CLI. List what a turn's environment depends on and whether all of it is known before the turn. | The sign-in check would be skipped or reused across turns. A child would have to outlive its turn or serve two. | No new control. A Codex turn only starts sooner; nothing shows a waiting child. |
| c | Print one real turn's raw usage per engine and confirm which fields give the first request. Read the window kickoff idea again so the clock fits it. | Old usage rows would have to be rewritten. (An engine with no first-request numbers needs no question: it shows "not measured".) | Warm or cold is quiet text, never an animation. The meter is one table: engine, kind, today. |
| d | Verify what Claude Code prints at the limit in `-p` mode and whether it waits. Rehearse a re-run after a failed turn that had already changed files. | The re-run repeats a step with side effects. "Wait for reset" needs a push path that does not exist yet. | The card sits at the failed turn with two actions. Hints appear only above their thresholds and never block Send. |
| e | Read the proof, review and fencing code first and list what failover may not touch. Rehearse on a scratch hub with `--no-merge`. | Failover needs any change to proof, review or fencing. (No free reviewer needs no question: the pull request waits as `ready`.) | The seat list shows order and state. A failover is one line on the run, with the reason. The Codex switch is off and says what it does. |
| f | Run the smoke tests. Pull 14 days of slice c numbers. Reread the plan terms. | Always: enable or park, per engine, as one card with the numbers and the recommended answer first. | One switch per engine in Usage. Every ping shows in the meter. |

## Tests

- **Unit (Vitest):** brief budgeting and the last-reply rule; warm gates per engine at their exact boundaries; the `skipped` reasons mapping; the seat picker and the reviewer rule; cache-break classification; reset-clock jobs with a fake clock (fires once, survives a restart, never replays).
- **Handoff evals:** new golden scenarios in `ops/eval-handoff.mjs` for "plan and cards, then build on another engine" and for going back while warm.
- **Real rehearsals** (LESSONS, 2026-12-11): each slice that drives a real engine is run once for real against a scratch hub, with only the outward service faked: a real Claude to Codex switch (b), a forced quota wall in a thread (d) and in an auto run with `--no-merge` (e).
- **UI:** the craft gate for every web change; the Send menu and the out-of-usage card checked on iPhone and Mac with a real click on each control.
- **Checks before each push:** `node ops/qa/checks.mjs`.

## Open risks

- A larger brief can carry noise from the last reply. The cap, the head-and-tail rule and the eval guard it.
- A resumed engine can act on stale memory. The re-read list and the Git ancestry gate stay.
- Re-running an interrupted request can repeat a step. The request that is sent again lists the files the stopped turn changed and the commands it ran, and slice d rehearsed it on real engines without a repeat. It is still an instruction to a model, not a lock: a command with a side effect outside the repo can run twice if an engine ignores it.
- A second engine can misread half-done auto-run work. The frozen red test and the fail-closed review still decide the merge. Slice e's brief tells the next engine what is committed and what already ran; like slice d's note it is an instruction to a model, not a lock.
- A restart after a reset starts real work with nobody clicking. It is one ordinary Start of one run, inside the cap and behind the kill switch, and it happens only after a run stopped at a wall; it is still the first place where the hub starts an auto run by itself.
- The cache numbers cover Claude only, for 12 days, and include desktop sessions. Codex's shorter window may change decision 5; slice c is what tells.
- `runner.ts` is large. Slices a and e change it in small steps behind tests.

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| The ChatGPT trial ends; the Codex seat and the Send-to-Codex path depend on a plan. Slice b checked on 2026-12-12: signed in with ChatGPT, plan type `team`, personal workspace. Slice e's rehearsal ran a real Codex turn on that sign-in on 2026-12-13. On 2026-12-26 `codex login status` still says signed in with ChatGPT; the plan type was not read again | 2026-12-26 | 2027-01-26 |
| Google's Antigravity terms and the reported suspensions of 3 to 10 December for ACP use. Slice e searched once on 2026-12-13 (news reports, not the terms page itself): Google is reported to have rewritten the terms in late November so that the unmodified harness may run through supported interfaces (ACP, as a subagent, headless), a violation costs access to the tool and not the Google account, and using its sign-in tokens inside other software stays banned. Nothing was found on the December reports. The hub runs the unmodified `agy` with each account's own sign-in and reads no token. Read at the terms page itself on 2026-12-26 (antigravity.google/terms, no date shown): the same three points hold, and keep-alive is not mentioned | 2026-12-26 | 2027-03-26 |
| Antigravity's implicit cache gets a 5-minute minimum lifetime and a write fee | 2026-12-12 | 2027-01-12 |
| Claude Code setting names, checked by slice d against the docs and the 2.1.340 binary: `autoContinueAtUsageLimit` (waits only in the interactive app, never in `-p`), `promptCacheTtl` ("5m" or "1h", env `CLAUDE_CODE_PROMPT_CACHE_TTL`) and `idleCompaction` exist. The status line gives `rate_limits.five_hour` and `seven_day`; its cache fields are still unverified. `--fork-session`, `--no-session-persistence`, `agy acp` and `codex app-server daemon` exist in the installed versions (2.1.340, 1.5.30, 0.175.0) | 2026-12-12 | before slice f |
| What Claude Code prints at the limit in `-p` mode ("You've hit your session limit · resets 3:45pm", then a non-zero exit, no wait). Read from the docs and the 2.1.340 binary; Luka's own logs hold no real limit failure yet, so the first real one should be compared with `HARD_LIMIT` in `usageParser.ts` | 2026-12-12 | at the first real Claude limit, or 2027-03-12 |
| The ledger's own expiring facts (auto-continue at the limit, effort keeps the cache, headless permission mode) | 2026-12-12 | 2027-03-12 |

## Not in this plan

- Turning auto runs back on. That stays Luka's switch.
- Native question tools, an MCP history tool, attachments in chat, a Tauri shell, paid API keys.
- The window kickoff feature itself (PR #192), beyond the shared clock and guard.

## Kickoffs

Every kickoff has this shape. The session that finishes one slice fills it for the next.

```text
Model and effort for this session: <the slice's row under "Model and effort per slice">. Set both before sending this.

Run slice <letter> of docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md ("<name>").

Follow "How every slice runs" in that plan from start to finish. Work on your own. Ask me only what that section says to ask, as a card with the recommended option first.

Scope: <the slice's row, its architecture sections and its row under "Slices b to f">.
Carried over from the last slice: <facts, names and numbers this slice needs, or "nothing">.
Rules: <the slice's limits>.
Done when: <the row's "Done when">.

End with "Slice <letter> is finished. Status: Finalized." and the kickoff for slice <next>.
```

Slice f ends with "All six slices are finished. Status: Finalized." and no kickoff.

### Slice a

```text
Model and effort for this session: Fable 5.2, high. Set both before sending this.

Run slice a of docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md ("Start tells the truth").

Follow "How every slice runs" in that plan from start to finish. Work on your own. Ask me only what that section says to ask, as a card with the recommended option first.

Scope: section 7 and "Slice a: build spec". Reasons with codes and one fix action each. A start checklist streamed over the supervisor stream, with its first step out before any wait. The QA sweep off the click. A queue-first sheet with Run next and Run on each finding. "Queue as Auto Run" in the thread message menu.

Also in this pull request: record the plan's nine decisions and its defaults as the next ADR (0055 today), and update ledger rows AU01 to AU22 in docs/research/2026-12-12-agents-usage-auto-runs/ledger.md (run the whole npm test after the ledger edit).

Rules: do not change proof, review, merge or budget code. The only change near fencing is the optional finding id in the claim's SELECT. Do not turn the kill switch off, do not start a real batch, and rehearse only on a scratch hub in dry-run mode.

Done when: every Start click shows its first check within 300 ms and ends in a run or a reason; an empty queue, a paused seat and a low quota each show their own line and action; Run on a chosen finding starts that finding.

End with "Slice a is finished. Status: Finalized." and the kickoff for slice b.
```

### Slice b

Written by the slice a session on 2026-12-12.

```text
Model and effort for this session: Fable 5.2, xhigh. Set both before sending this.

Run slice b of docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md ("Switch like one agent").

Follow "How every slice runs" in that plan from start to finish. Work on your own. Ask me only what that section says to ask, as a card with the recommended option first.

Scope: sections 1, 2 and 3 (the decision brief, session bindings, the Send menu and the timeline line) and the slice b row under "Slices b to f". Before building: run npm run eval:handoff for a baseline, time a real switch to its first token and note what spawning costs, and check that Codex can open the pointer paths under its read-only sandbox.
Carried over from the last slice: The plan's decisions are ADR 0057. ADR 0055 and 0056 (usage work that merged the same day) built a reset scheduler and forbid prompts the hub sends on its own; slices c, d, e and f read them first, and ADR 0057 says how they meet this plan. Ledger rows AU01, AU02 and AU03 are partial and name slice b under "Missing:"; AU04 and AU05 are parked on what this slice measures; update all five. Two facts in "Facts that expire" are due: the Antigravity terms (2026-12-14) and the ChatGPT trial (2026-12-25), so check that Codex is still signed in on a plan before the Codex rehearsal. In apps/web/src/api.ts, ApiError now carries the parsed error body. ops/qa/rehearsals/auto-run-start.mjs shows how to boot a scratch hub and press controls with real mouse events through ops/qa/cdp.mjs: open a fresh tab for every page load (a reused tab stalls on its event stream), and keep CLAUDE_CONFIG_DIR different from $HOME/.claude. A dialog or sheet that closes hands focus back to its opener, which closes a menu or popover opened by the same click: point the focus at the new surface first. Run ls docs/adr on origin/main right before numbering an ADR. The craft "press" check can fail under load; run it alone before believing it.
Rules: no model call in the brief. The warm gates stay (same branch, previous HEAD an ancestor, not compacted, at most 6 turns between). Antigravity always starts fresh. Native question tools stay unused. Codex runs only on the personal ChatGPT sign-in; never read ~/.codex/auth.json or any token. Do not change auto-run code or touch the kill switch.
Done when: a Claude plan plus answered cards reaches Codex in full; a return within the window resumes with a delta; the timeline line opens the exact brief.

End with "Slice b is finished. Status: Finalized." and the kickoff for slice c.
```

### Slice b2

Written by the slice b session on 2026-12-12, after Luka chose to build AU04 next.

```text
Model and effort for this session: Opus 5.5, high. Set both before sending this.

Run slice b2 of docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md ("Codex starts ahead").

Follow "How every slice runs" in that plan from start to finish. Work on your own. Ask me only what that section says to ask, as a card with the recommended option first.

Scope: section 3b, the slice b2 row under Phases and its row under "Slices b to f". Before building: read packages/core/src/adapters/codexAdapter.ts and ADR 0051 and 0052, time each start step again on the installed CLI, and list what a turn's environment depends on and whether all of it is known before the turn.
Carried over from the last slice: Slice b measured a real switch on Codex CLI 0.175.0: 4.8 s from the click to the first token; the brief 0.07 s, starting Codex 1.5 s (spawn and initialize 28 to 434 ms, account/read 1.0 to 1.3 s, thread/start 62 to 164 ms), the model 3.2 s. Ledger row AU04 is parked on this slice; update it. ops/qa/rehearsals/switch-like-one-agent.mjs boots a scratch hub on the real sign-ins and times request, brief, engine start and first model event from the page; reuse it. It needs the real HOME plus USER and LOGNAME (the Claude CLI finds its login by them), CLAUDE_CONFIG_DIR=~/.claude-personal and HUB_BRAIN_REFRESH=off, so the scratch hub never rewrites the brain copies in the home folder. One full run moved the Codex 5-hour window by several points, so run it once at the end, after merging origin/main. Main moves fast: fetch and merge before the last checks, not after. Facts that expire: the Antigravity terms row is due 2026-12-14 and the ChatGPT plan row 2026-12-25. For the slice c kickoff, pass on: ADR 0055 and 0056 (reset scheduler, no prompts the hub sends on its own), message metadata.handoff, GET /api/threads/:id/handoffs/:turnSeq, the switchAgent flag on /api/chat/stream, the warm windows in apps/server/src/handoff/router.ts (WARM_WINDOW_SEC) and the low-quota banner note in section 4.
Rules: every turn keeps its own Codex child, its own guarded environment and its own sign-in check. A child serves one turn of one thread. A waiting child sends no prompt. Codex runs only on the personal ChatGPT sign-in; never read ~/.codex/auth.json or any token, never pass an API key. Do not change auto-run code or touch the kill switch.
Done when: with a waiting child, a rehearsed Codex turn reaches its engine start within 300 ms of the request; without one it starts as today; the sign-in check still runs for every turn.

End with "Slice b2 is finished. Status: Finalized." and the kickoff for slice c.
```

### Slice c

Written by the slice b2 session on 2026-12-12.

```text
Model and effort for this session: Opus 5.5, high. Set both before sending this.

Run slice c of docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md ("Measure and clock").

Follow "How every slice runs" in that plan from start to finish. Work on your own. Ask me only what that section says to ask, as a card with the recommended option first.

Scope: section 5 (first request per turn, cache-break detector, warm or cold, background spend meter, reset clock, the guard for hub-started turns) and the slice c row under "Slices b to f". Before building: print one real turn's raw usage per engine and confirm which fields give the first request, and read the window kickoff idea again so the clock fits it.
Carried over from the last slices: ADR 0059 superseded ADR 0056 on 2026-12-12: the only prompts the hub sends on its own are the opt-in kickoffs ("Reply only OK"); read 0055, 0056 and 0059 before the clock, and reuse the reset scheduler in apps/server/src/quotaKickoff.ts instead of adding a second one. parseCodexRateLimits in codexAdapter.ts already accepts only 300 and 10080 minute windows, so check whether the "5h" label fix in section 5 is still needed. A Codex turn that resumes first sends an empty delta with a token count (thread/tokenUsage/updated), before the model answers: do not count it as the first request without checking. A Codex child may be started ahead of the turn (packages/core/src/adapters/codexAhead.ts); it sends no prompt, so it has no usage row. Each message keeps metadata.handoff; GET /api/threads/:id/handoffs/:turnSeq returns the stored brief; switchAgent on /api/chat/stream moves the thread with the turn; the warm windows are WARM_WINDOW_SEC in apps/server/src/handoff/router.ts (Claude 3,300 s, 270 s on credits, Codex 1,500 s, Antigravity never), so derive warm or cold from them. For slice d, not now: the low-quota banner says no other pool has room while Codex has room (section 4). ops/qa/rehearsals/codex-starts-ahead.mjs boots a scratch hub on the real sign-ins and times turns over the API; --fake-codex runs it for free on a scripted app-server. Real runs need the real HOME, USER and LOGNAME, CLAUDE_CONFIG_DIR=~/.claude-personal and HUB_BRAIN_REFRESH=off; run a real one once, at the end, after merging origin/main. Facts that expire: the Antigravity terms row is due 2026-12-14 and the ChatGPT plan row 2026-12-25.
Rules: no prompt to any engine only to measure. Old usage rows are not rewritten. An engine whose first request cannot be read shows "not measured". A missed job is never replayed. Codex runs only on the personal ChatGPT sign-in; never read ~/.codex/auth.json or any token. Do not change auto-run code or touch the kill switch.
Done when: a cold first request is visible per engine; the meter shows the hub's own calls; a fake-clock job fires once across a restart.

End with "Slice c is finished. Status: Finalized." and the kickoff for slice d.
```

### Slice d

Written by the slice c session on 2026-12-12.

```text
Model and effort for this session: Fable 5.2, high. Set both before sending this.

Run slice d of docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md ("Guards").

Follow "How every slice runs" in that plan from start to finish. Work on your own. Ask me only what that section says to ask, as a card with the recommended option first.

Scope: sections 4 and 6 (the out-of-usage card with Continue on X and Wait for reset, the cold-thread choice, the model-change hint) and the slice d row under "Slices b to f". Before building: verify what Claude Code prints at the limit in -p mode and whether it waits, and rehearse a re-run after a failed turn that had already changed files.
Carried over from the last slices: The reset clock is apps/server/src/quotaClock.ts. accounts.quotaClock.schedule("resume_request", { provider, account, pool, window }, payload) waits for a reported reset and runs one minute after it, or refuses with a code and a sentence (no_reset_known, reset_passed, already_waiting, no_runner). It has no runner yet: pass one as the third argument of accounts.startResetChecks. The account in the key is a hash made by the private clockAccount in apps/server/src/accounts.ts, so add a small method there that returns the key for a thread's engine. A job runs at most once; if the hub or the Mac is off for more than a minute past its time it ends as "missed", and a stop in the middle ends as "unknown". Neither is replayed, so the card needs a state for both. Warm or cold is thread.agentContextUsage[agent].cache (lastRequestAt, windowSec, first, cacheBreak); apps/web/src/utils/cacheState.ts turns it into warm, cold, open (Antigravity: no known window, so no cold hint) or unmeasured. The reread size is the context reading's usedTokens. An effort change keeps the cache on Claude and Codex, a model change does not. The gate for turns the hub starts itself is accounts.guardHubTurn(agent, kind); headroom means "not used up", because ADR 0059 dropped percentage reserves. Every new recorder passes a kind from apps/server/src/usage/kinds.ts. Section 4: the low-quota banner says no other pool has room while Codex has room; the card replaces that sentence. The limit pattern still lacks "session limit". ADR 0060 (Claude reconnect, PR #214) already shows an interrupted Claude turn inline in RunErrorCard.tsx and runErrors.ts and never replays a draft by itself; put the quota card beside it, not over it. Sample threads for warm, cold and not measured are in ops/qa/fixtures.mjs, opened by ops/qa/scripts/cache-and-spend.mjs. ops/qa/rehearsals/measure-and-clock.mjs boots a scratch hub on the real sign-ins, sends turns from the page and takes --engines, so test on one engine first; Antigravity needs --agy-home with a signed-in account folder. Real runs need the real HOME, USER and LOGNAME, CLAUDE_CONFIG_DIR=~/.claude-personal and HUB_BRAIN_REFRESH=off; run the full one once, at the end, after merging origin/main. Facts that expire: the Claude Code setting names (autoContinueAtUsageLimit and others) are due before this slice, the Antigravity terms row on 2026-12-14 and the ChatGPT plan row on 2026-12-25.
Rules: hints never block Send and appear only above their thresholds (100k tokens cold, 50k tokens for a model change). A missed job is never replayed. A waiting request is sent only because I clicked Wait for reset. No silent account switch. Codex runs only on the personal ChatGPT sign-in; never read ~/.codex/auth.json or any token. Do not change auto-run code or touch the kill switch.
Done when: a quota wall offers Continue and Wait for reset and both work; the cold and model-change hints appear only above their thresholds.

End with "Slice d is finished. Status: Finalized." and the kickoff for slice e.
```

### Slice e

Written by the slice d session on 2026-12-12.

```text
Model and effort for this session: Fable 5.2, xhigh. Set both before sending this.

Run slice e of docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md ("Engine chain and failover").

Follow "How every slice runs" in that plan from start to finish. Work on your own. Ask me only what that section says to ask, as a card with the recommended option first.

Scope: section 8 (seats in one stored ordered list, dispatch to the first free seat that passes its gate, failover at a quota wall in the same worktree, restart after the earliest reset, the Codex seat behind a switch that is off) and the slice e row under "Slices b to f". Before building: read the proof, review and fencing code and list what failover may not touch, and rehearse on a scratch hub with --no-merge.
Carried over from the last slices: Section 8 still names percentage reserves; ADR 0059 dropped them, so a seat's gate is "not used up" (section 5, as built). The seat order is SEAT_ORDER in apps/server/src/autoRun/lanes.ts, the gates are claudeRoom and quotaRoom in autoRun/quota.ts, and nextSeat in autoRun/service.ts picks the seat. The reset clock is apps/server/src/quotaClock.ts: accounts.quotaClock.schedule("restart_auto_run", { provider, account, pool, window }, payload) waits for a reported reset and runs one minute after it, or refuses with a code and a sentence. Slice d wired the first runner: runners are the third argument of accounts.startResetChecks in apps/server/src/index.ts ({ resume_request: resumeAfterReset }); add restart_auto_run beside it. A runner that throws ends the job as failed with that sentence; missed (hub or Mac off) and unknown (hub stopped mid-run) are never replayed, so the run card needs a line for each. accounts.wallRows(agent) returns the clock key and rows for the account a turn runs on; wallReading in apps/server/src/usage/quotaWall.ts picks the window that stopped a turn and says whether the reset is confirmed; quotaClock.waiting(kind) lists waiting jobs and cancel(id) drops one. Hub-started turns go through accounts.guardHubTurn(agent, kind). A limit is recognised by HARD_LIMIT in packages/core/src/adapters/usageParser.ts ("You've hit your session limit · resets 3:45pm" and the weekly and per-model variants; Claude Code in -p mode exits with an error and does not wait). Slice d found that a CLI's own error was replaced by "exited with code 1" in streamChildProcessNdjson (spawnUtils.ts) and fixed it there; check that the auto-run runner reads a limit the same way before trusting its failover trigger. interruptedWork and resumePrompt in apps/server/src/usage/quotaWall.ts list the files a stopped turn changed and the commands it ran and tell the next engine not to repeat them; the failover brief should carry the same evidence next to the run's prompt, the board, the diff summary and the last proof output. In slice d's rehearsals neither Codex nor Claude repeated a finished command with that text, but it is an instruction, not a lock. ops/qa/rehearsals/claude-wall.mjs forces a limit inside one real Claude turn (use it as CLAUDE_BIN; CLAUDE_WALL_FILE holds { after, resetInSec }) and prints a rate_limit_event so the clock gets a reported reset. A fresh scratch hub refuses Claude turns until ADR 0060's personal check is confirmed; ops/qa/rehearsals/personal-claude.mjs does that on a scratch hub only, after a code check of the account (Luka approved this on 2026-12-12; never on the live hub). ops/qa/rehearsals/auto-run-start.mjs shows how to boot a scratch hub for auto runs. The push for a reset-time send is notifyResetWait in apps/server/src/notifications.ts (event "quota"). Real runs need the real HOME, USER and LOGNAME, CLAUDE_CONFIG_DIR=~/.claude-personal and HUB_BRAIN_REFRESH=off; assert on outcomes, not on an engine's exact words, and never read a rehearsal's exit code through a pipe; run the full one once, at the end, after merging origin/main. Facts that expire: the Antigravity terms row was due 2026-12-14, the ChatGPT plan row is due 2026-12-25, and the Claude limit wording should be compared with the first real limit failure in the logs.
Rules: the proof, the review and the fencing are not changed; ask me if failover needs any change there. At most one failover per run. Work in progress is committed on the run's branch and not pushed. The reviewer is a model that wrote none of the change; with none free the pull request waits as ready. The Codex seat exists only while its switch is on, and the switch is off by default. Codex runs only on the personal ChatGPT sign-in; never read ~/.codex/auth.json or any token. A missed or unknown restart is never replayed. A restart after a reset happens only inside the daily cap and while the kill switch is off. The kill switch stays mine: do not turn auto runs on, do not start a real batch, rehearse with --no-merge on a scratch hub. No paid API key.
Done when: a rehearsed quota wall moves a run to the next seat in the same worktree and the gate still holds; an all-out queue restarts after the reset.

End with "Slice e is finished. Status: Finalized." and the kickoff for slice f.
```

### Slice f

Written by the slice e session on 2026-12-13. Not before 2026-12-26: the gate needs 14 days of slice c's numbers, and the meter began on 2026-12-12.

```text
Model and effort for this session: Opus 5.5, high. Set both before sending this.

Run the rest of slice f of docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md ("Keep-warm, if justified"). Its smoke tests are done.

Follow "How every slice runs" in that plan from start to finish. Work on your own. Ask me only what that section says to ask, as a card with the recommended option first.

Scope: section 9 (the smoke tests recorded there on 2026-12-13, the gate to enable per engine, the rules if enabled) and the slice f row under "Slices b to f". Before building anything: compare `claude --version` and `codex --version` with the recorded ones and repeat the quick tests only for a CLI that changed (node ops/qa/rehearsals/keep-warm-smoke.mjs --engines claude,codex, about a minute), pull 14 days of slice c's numbers, and reread the plan terms. Ledger rows AU06, AU07, AU08 and AU21.
Carried over from the last slices: Do not start before 2026-12-26; the meter (usage_events with kind and first-request columns, slice c) began on 2026-12-12 and the gate needs 14 days. A keep-warm ping is a prompt the hub sends on its own: ADR 0059 allows only opt-in kickoffs, and ADR 0057 says a ping stays off unless I reopen that rule with the evidence, so the card is always asked, per engine, with the numbers and the recommended answer first. The reset clock (apps/server/src/quotaClock.ts) has two runners since slices d and e, registered as the third argument of accounts.startResetChecks in apps/server/src/index.ts: resume_request and restart_auto_run. A keep-warm job would be a third kind there, would go through accounts.guardHubTurn(agent, kind) and would be counted in the meter under its own kind. Slice e built the seat chain and failover (section 8, "As built"): a restart after a reset is real work the hub starts by itself, so a ping must never go to an auto-run seat's run or worktree, and Antigravity is never pinged. Slice e's pattern for "a switch that is off and says what it does" is CodexSeatRow in apps/web/src/components/AutoRunQueue.tsx with codexSeatCopy in apps/web/src/utils/autoRunStart.ts (text plus an ActionButton; the web app has no toggle component); the per-engine switch in Usage can follow it. Rehearsal helpers: ops/qa/rehearsals/personal-claude.mjs confirms the personal Claude account on a scratch hub only (I approved that on 2026-12-12; never on the live hub); ops/qa/rehearsals/measure-and-clock.mjs reads real first-request numbers per engine; ops/qa/rehearsals/auto-run-failover.mjs shows a scratch hub with a local origin and a stub gh. Real runs need the real HOME, USER and LOGNAME, CLAUDE_CONFIG_DIR=~/.claude-personal and HUB_BRAIN_REFRESH=off. Do not rebuild while a scratch hub runs from the checkout's dist; start a long rehearsal detached and wait for its exit line; assert on outcomes, not on an engine's exact words; merge origin/main before the last checks and before any rehearsal that spends quota. The stopped turn's commands are joined from two events for Claude (the command when a tool starts, the exit code when it ends, under one tool id) and come in one event for Codex; a test fake that copies only one engine's shape hides that. Facts that expire: the Claude Code setting names row is due before this slice, the ChatGPT plan row is due 2026-12-25 (if the plan has ended, the Codex smoke test cannot run: ask me), and the Antigravity terms row should be read at the terms page itself. From the smoke tests (2026-12-13): a Codex ping is a lowest-effort turn in an ephemeral thread/fork, because thread/rollback no longer exists in 0.175.0; a resumed Codex thread first sends the last turn's token count again, so read only counts under the new turn's own id; a change to ~/.codex/config.toml or its bundled skills during a pause (seen once, most likely from opening the Codex app) came with a longer prompt and a cold cache, which no ping can prevent; on 2026-12-13 the live meter held no chat turn yet, so check first how many chat turns per engine the 14 days really hold, and treat an engine with too few as a gate that is not met. A Codex thread was still fully warm after 40 minutes with no ping, so check in the meter whether resumed Codex turns after more than 25 idle minutes (first_idle_ms) read from cache: if they do, Codex has no idle loss to prevent, and the 25-minute window (WARM_WINDOW_SEC, ADR 0057 decision 2) is too short, which is a change to ask me about.
Rules: Antigravity is never pinged. No paid API key and no new spend. Keep-warm stays off for every engine until I answer its card. If enabled: only threads over 100k tokens that are waiting on me, at most 2 pings per pause, stop at the first ping that reads under half from cache, one switch per engine in Usage, every ping counted in the meter and sent through the guard. A smoke test that fails or a gate that is not met means park with a reopen trigger, not build. Auto runs, their seats, the kill switch, proof, review and fencing are not touched. Rehearse only on a scratch hub with its own data folder.
Done when: the smoke tests are recorded; keep-warm is enabled or parked per engine with the numbers behind it.

End with "All six slices are finished. Status: Finalized." and no kickoff. Set the plan's status to complete.
```
