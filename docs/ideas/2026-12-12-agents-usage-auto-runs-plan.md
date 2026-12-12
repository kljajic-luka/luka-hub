# Agents, usage and auto runs: the agreed plan

- Date: 2026-12-12
- Author: Claude Code, with Luka (9 interactive answers)
- Status: **Approved by Luka on 2026-12-12 (9 answers, then the plan itself). Nothing is built yet; slice a is next.**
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
- **AU04 (pre-warmed processes):** measure switch-to-first-token in slice b first. A shared `codex app-server` (the installed 0.175.0 ships `daemon` and `proxy`) is built only if spawning costs more than 300 ms of the switch. `agy acp` stays parked (H09).
- **AU14 and AU15:** already built; no change. A question during an auto run still ends as `needs-luka`.
- **Tool-output masking, deferred MCP loading and side questions on the main cache:** not adopted. The engines own their context, the hub attaches no MCP servers, and side questions already run on a small fresh Haiku call.
- **The window kickoff (PR #192) stays its own slice.** Slice c builds the reset clock and the guard it needs, so nothing is built twice.

These become ADR 0055, and the ledger rows move from `open`, in the same pull request as slice a.

## Architecture

Nothing new is introduced as a framework. Each part extends a module that exists.

### 1. Decision brief (`apps/server/src/handoff/capture.ts`, `render.ts`)

- A fresh switch gets a budget of 6,000 estimated tokens instead of 1,500. Starting split: goal in full up to 1,500; answered cards; the last assistant reply in full up to 4,000; Git truth, verification and pointers as today.
- A last reply over its cap keeps its first 1,000 and last 2,500 tokens with a pointer to the full turn file.
- Answered cards from the last three card-carrying replies are always verbatim. Older ones fill the remaining room newest first; the rest collapse into one pointer line with a count. (One real thread carries 40 answered cards.)
- Critique mode keeps its rule: no prose from the outgoing engine.
- Codex gets the thread's handoff folder as a readable root. The slice first checks whether absolute pointer paths already open under its read-only sandbox.
- The numbers are starting values, tuned with `npm run eval:handoff`.

### 2. Session bindings (`handoff/router.ts`, `handoff/service.ts`, `server.ts`)

- Switching away no longer deletes the outgoing or the incoming engine's session id.
- `chooseHandoffSyncMode` gets a warm window per engine: Claude 3,300 s (270 s on credits), Codex 1,500 s, Antigravity none. The 40k-token cap is removed.
- The other gates stay: same branch, previous HEAD still an ancestor, session not compacted, at most 6 intervening turns. The delta cap rises from 2,000 to 3,000 tokens so it can carry the other engine's last reply.
- The cross-agent capacity switch uses the same seam path instead of compacting both sessions.

### 3. Send menu and timeline line (`InteractiveQuestionCard.tsx`, `MessageList.tsx`, iPhone sheet)

- Send becomes a split control. The menu lists the engines with their remaining usage. The choice sends the answers, sets the thread's engine and runs the turn in one request.
- The stored `handoff.seam.prepared` metadata is drawn as one quiet line (for example "Claude to Codex · View brief"). View brief opens the exact payload that was sent.
- Craft bar: the menu opens with no network wait, uses a native menu on iPhone and Mac, and adds no motion beyond the existing tokens.

### 4. Out-of-usage card (`usageParser.ts`, `server.ts`, web)

- Shown inline at the failed turn, not only above the composer. It states the engine, the reset time (marked "unconfirmed" when the reading is stale) and the best target by remaining capacity.
- **Continue on X:** switches through the seam and re-runs the interrupted request. The brief lists what the failed turn already changed, from Git.
- **Wait for reset:** stores the request as a job on the reset clock and sends it one minute after the window reopens, with a push.
- The limit pattern gains "session limit". Slice d verifies what Claude Code 2.1.340 prints at the limit in `-p` mode and whether it waits (see Facts that expire).

### 5. Measuring, meter and clock (adapters, `db.ts`, `accounts.ts`, new `quotaClock.ts`)

- **First request per turn:** each adapter records the first API call's input, cache-read and cache-write tokens, the idle time before it and the model. `usage_events` gains those columns and a `kind` (thread, side question, narrator, summary, naming, retro, tidy, persona, probe, auto run; later kickoff and keep-warm).
- **Cache-break detector:** a resumed turn whose first request reads under half its context from cache is logged with a cause: idle past the window, model change, compaction, or prefix change. For a prefix change it stores what differed from the previous turn's fingerprint (flags, settings JSON, system-prompt file hash, denied tools, CLI version).
- **Warm or cold:** derived from the last request's start plus the engine's window. Shown as quiet text in the context ring's popover and as a small state on the thread. No animated ring.
- **Background spend meter:** Usage shows the hub's own calls today, by engine and kind.
- **Reset clock:** one table of quota windows (provider, account, pool, window, reset time, confidence) and one table of one-shot jobs (resume a request, restart an auto run; later kickoff and keep-warm). Timers are re-armed on startup and wake, a job is claimed before it runs, and a missed job is never replayed. It fixes the Codex parser that labels any window up to a day as "5h".
- **Guard for hub-started turns:** one function checks pause state, sign-in and weekly headroom, and records the turn's kind. Every hub-started turn goes through it.

### 6. Guards (web composer and picker)

- **Cold thread:** before sending to a cold thread whose reread would exceed 100k tokens, the composer offers "Fresh with brief" or "Send anyway". Correction to the question card: the hub's compaction is deterministic and equals a fresh start with the brief, so there are two choices, not three.
- **Model change:** inside a warm thread over 50k tokens, the picker shows the reread size next to other models and lists Effort first, because an effort change keeps the cache.

### 7. Auto-run front (`autoRun/routes.ts`, `service.ts`, `AutoRunSupervisor.tsx`, `AutoRunControls.tsx`)

- The start response's `skipped` reasons are shown. Each reason has one fix action where one exists (sign in, unpause, raise the cap).
- A click writes a preflight state at once and streams a checklist over the existing supervisor stream: kill switch, GitHub identity, sign-in, quota per engine, queue claim, worktree. The first step shows within 300 ms.
- The QA sweep moves off the click to its own trigger (after `main` changes). Start never waits for it.
- The sheet becomes queue-first: each queued item has Run and shows which engine would take it. Engines appear as seats with status.
- Intake: "Queue as auto run" on a thread message, beside the existing "This got in my way" button.
- The kill switch stays Luka's. No slice turns auto runs on or starts a real batch.

### 8. Engine chain and failover (`autoRun/lanes.ts`, `runner.ts`, `quota.ts`)

- Lanes become seats in one ordered list stored with the ledger settings. A Codex seat exists only while its switch is on.
- Dispatch: the first free seat in order that passes its quota gate. The reserves for Luka's own threads stay (Claude 40% of the 5-hour window and 20% weekly; Google 20%).
- At a quota wall: commit work in progress on the run's branch (not pushed), pause that seat until its reset, and continue on the next seat with room in the same worktree. The new engine gets the run's prompt, the board, the diff summary and the last check or proof output. At most one failover per run.
- The budget envelope and the frozen red test carry across the failover. The reviewer is a model that wrote none of the change; if none is available the pull request waits as `ready`, as today.
- With no seat free the run waits on the reset clock and restarts one minute after the earliest reset, inside the daily cap and only while the kill switch is off.
- The company builder is unchanged.

### 9. Keep-warm, only where justified (slice f)

- **Smoke tests on the installed CLIs first.** Claude: a ping through `--resume <id> --fork-session --no-session-persistence` on the same model reads over 90% from cache, leaves the parent transcript untouched and the next real turn is still warm. Codex: a minimal-effort turn followed by `thread/rollback` leaves the next real turn's cached input intact. Antigravity: never pinged.
- **Gate to enable, per engine:** the smoke test passes, 14 days of slice c data show idle-expiry rereads at 3% or more of that engine's input-side spend, and the plan terms have been reread.
- **Rules if enabled:** only threads over 100k tokens that are waiting on Luka; at most 2 pings per pause; stop at the first ping that reads under half from cache; a switch per engine in Usage; every ping counted in the meter and sent through the guard.

## Phases

One slice per session and pull request. Each ends with the kickoff prompt for the next.

| Slice | Scope | Done when | Stop here if |
|---|---|---|---|
| a. Start tells the truth | Section 7 | Every Start click shows a run or a reason within a second; an empty queue, a paused seat and a low quota each show their own message | The checklist needs changes inside the proof or merge code |
| b. Switch like one agent | Sections 1, 2, 3 | A Claude plan plus answered cards reaches Codex in full; a return within the window resumes with a delta; the timeline line opens the exact brief | `eval:handoff` shows the larger brief makes continuation worse |
| c. Measure and clock | Section 5 | A cold first request is visible per engine; the meter shows the hub's own calls; a fake-clock job fires once across a restart | First-request usage cannot be read reliably for an engine (then that engine shows "not measured") |
| d. Guards | Sections 4, 6 | A quota wall offers Continue and Wait for reset and both work; the cold and model-change hints appear only above their thresholds | Re-running an interrupted request repeats a step with side effects in rehearsal |
| e. Engine chain and failover | Section 8 | A rehearsed quota wall moves a run to the next seat in the same worktree and the gate still holds; an all-out queue restarts after the reset | Failover weakens any part of the proof, review or fencing |
| f. Keep-warm, if justified | Section 9 | The smoke tests are recorded; keep-warm is enabled or parked per engine with the numbers behind it | A smoke test fails or the 3% gate is not met (then park with a reopen trigger) |

## Tests

- **Unit (Vitest):** brief budgeting and the last-reply rule; warm gates per engine at their exact boundaries; the `skipped` reasons mapping; the seat picker and the reviewer rule; cache-break classification; reset-clock jobs with a fake clock (fires once, survives a restart, never replays).
- **Handoff evals:** new golden scenarios in `ops/eval-handoff.mjs` for "plan and cards, then build on another engine" and for going back while warm.
- **Real rehearsals** (LESSONS, 2026-12-11): each slice that drives a real engine is run once for real against a scratch hub, with only the outward service faked: a real Claude to Codex switch (b), a forced quota wall in a thread (d) and in an auto run with `--no-merge` (e).
- **UI:** the craft gate for every web change; the Send menu and the out-of-usage card checked on iPhone and Mac with a real click on each control.
- **Checks before each push:** `node ops/qa/checks.mjs`.

## Open risks

- A larger brief can carry noise from the last reply. The cap, the head-and-tail rule and the eval guard it.
- A resumed engine can act on stale memory. The re-read list and the Git ancestry gate stay.
- Re-running an interrupted request can repeat a step. The brief lists what already changed, and slice d rehearses it.
- A second engine can misread half-done auto-run work. The frozen red test and the fail-closed review still decide the merge.
- The cache numbers cover Claude only, for 12 days, and include desktop sessions. Codex's shorter window may change decision 5; slice c is what tells.
- `runner.ts` is large. Slices a and e change it in small steps behind tests.

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| The ChatGPT trial ends; the Codex seat and the Send-to-Codex path depend on a plan | 2026-12-12 | 2026-12-25 |
| Google's Antigravity terms and the reported suspensions of 3 to 10 December for ACP use (no statement from Google) | 2026-12-12 | 2026-12-14 |
| Antigravity's implicit cache gets a 5-minute minimum lifetime and a write fee | 2026-12-12 | 2027-01-12 |
| The report's Claude Code setting names (`promptCacheTtl`, `idleCompaction`, `autoContinueAtUsageLimit`) and status-line cache fields are unverified here; `--fork-session`, `--no-session-persistence`, `agy acp` and `codex app-server daemon` exist in the installed versions (2.1.340, 1.5.30, 0.175.0) | 2026-12-12 | before slice d and slice f |
| The ledger's own expiring facts (auto-continue at the limit, effort keeps the cache, headless permission mode) | 2026-12-12 | 2027-03-12 |

## Not in this plan

- Turning auto runs back on. That stays Luka's switch.
- Native question tools, an MCP history tool, attachments in chat, a Tauri shell, paid API keys.
- The window kickoff feature itself (PR #192), beyond the shared clock and guard.

## Kickoff for slice a

```text
Run slice a of docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md ("Start tells the truth").

Scope: section 7 of the plan only. Show the start response's skipped reasons with one fix action each; write a preflight state on click and stream the checklist over the supervisor stream; move the QA sweep off the click; make the sheet queue-first with Run on each queued item; add "Queue as auto run" on a thread message.

Also in this pull request: record the plan's nine decisions as ADR 0055 and update ledger rows AU01 to AU22 in docs/research/2026-12-12-agents-usage-auto-runs/ledger.md (run the whole npm test after the ledger edit).

Rules: do not touch proof, review, merge or fencing code. Do not turn the kill switch off and do not start a real batch. Stop and ask if the checklist needs changes inside the proof or merge code.

Done when: every Start click shows a run or a reason within a second, and an empty queue, a paused seat and a low quota each show their own message. End with the kickoff prompt for slice b.
```
