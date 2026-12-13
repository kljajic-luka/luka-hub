# A quieter thread that stays readable while the agent works

**Approved by Luka for all six slices · 12 December 2026**

**Delivered: all six slices were merged on 12 December 2026.** The text below is the plan as approved. What the app does now is in the [UI spec](../ui-spec.md), and what changed per recommendation is in the [TX ledger](../research/2026-12-12-ux-thread-experience/ledger.md).

| Slice | Pull request |
| --- | --- |
| 1. iPhone clipping | [PR 200](https://github.com/kljajic-luka/luka-hub/pull/200) |
| 2. Question lifecycle | [PR 202](https://github.com/kljajic-luka/luka-hub/pull/202) |
| 3. Activity | [PR 203](https://github.com/kljajic-luka/luka-hub/pull/203) |
| 4. Streaming | [PR 204](https://github.com/kljajic-luka/luka-hub/pull/204) |
| 5. Prompt placement | [PR 205](https://github.com/kljajic-luka/luka-hub/pull/205) |
| 6. Card layout and guidance | [PR 206](https://github.com/kljajic-luka/luka-hub/pull/206) |

**Not done:** the test of a 120 ms maximum delay under "Rapid activity" (section 2). No result was recorded, and the code has no such delay: the live line shows each new action as soon as it arrives (checked 13 December 2026).

Codex with Luka, eight interactive decisions. Autonomous implementation and verification authorized.

| While working | When the turn finishes |
| --- | --- |
| One line names the current action. A real plan adds completed progress. Changed files remain visible. | The answer stays in place. Tap the run footer for history or a filename for its diff. |
| New prose fades into focus over 150 ms. The prompt starts near the top. | No catch-up animation, jump or replay. Reading position wins. |
| A question sits beside its rationale. Pick one answer at a time. | Confirm once, or send a message to set the batch aside. Either leaves a read-only record. |

The choices above and the interaction rules below reflect Luka’s answers. Numeric defaults beyond the 150 ms reveal, implementation details and slice order are implementation defaults.

## Evidence and limits

Reviewed `405324a` against the [report](../research/2026-12-12-ux-thread-experience/report.md), [TX ledger](../research/2026-12-12-ux-thread-experience/ledger.md), [source list](../research/2026-12-12-ux-thread-experience/sources.md), [craft ledger](../research/2026-12-11-ux-premium-craft/ledger.md) and [ADR 0048](../adr/0048-premium-craft-redesign.md). The report had no repository attachment. The session inputs available here were Luka’s four points and the matching [research prompt](../research/2026-12-12-ux-thread-experience/prompt.md).

- **Activity.** Of 108 local assistant messages with non-plan tools, 27 recorded at least 44 calls. No structured todos were saved in the 132 assistant messages sampled. Claude and Codex adapters support them. The web activity window holds 200 items, so counts describe retained events. They cannot measure work remaining.
- **Questions.** Of 49 batches, seven lacked saved answers despite a later user message. Six batches exceeded four questions. The largest held 40. Of 184 individual questions, 141 carried a recommendation. One batch accounted for 40 of the 43 missing recommendations. All options had reasons. These are read-only metadata counts, with no judgment about answer quality.
- **Visual baseline.** Existing `turn-anatomy` and `question-card` QA scripts passed on the current build in dark Chrome at 1440 and 390 px. At 390 the sent actions were visibly clipped despite zero reported overflow. Two questions filled nearly all the reading space. These checks establish the baseline. Native WebKit behavior and frame timing still need device tests.
- **Time-sensitive claims.** Recheck by **12 March 2027**, or before relying on them, whichever comes first. The ledger cites Haiku 5.5 release and pricing, Cursor 3.1’s dropped-frame reduction, the Claude SDK’s four-question limit and shadcn’s unified Trace release. All four remain externally unverified here. None sets a Hub dependency, performance target or batch limit.

## 1. What the agent is doing

**Decisions 1 to 3 · TX01, TX02, TX03, TX04**

A step is an explicit goal in the agent’s plan. A tool call is evidence of activity. Reserve counts for completed goals, changed files and actual outcomes.

```text
While running, with a plan
  [ci.yml +12 −3]  [cache.ts +40 −8]
  Running npm test                            2 of 4 · 0:42  ›

If the check fails
  ! npm test failed · View output                            ›

After a confirmed passing retry
  [ci.yml +12 −3]  [cache.ts +40 −8]
  The cache key now uses the lockfile. …
  Worked for 4m 12s · Tests passed  ›          Review changes
```

- **TX01.** In Normal, use the existing live line at the growing end of the reply. Remove the parallel Thought and aggregate activity rows from the collapsed view. Keep edit chips near the answer and unresolved warnings visible. Let the line become the footer control in place. One tap opens the saved activity, including grouped inspections, commands, available output previews and timing. Give a clear indication if earlier events rolled off. Keep Summary focused on results and warnings, Verbose open by default, and density per thread. Preserve the companion’s existing event role without repeating the same live label.
- **TX02.** Show the actual action first, with completed/total only for an explicit current plan. Tap to see the goal and checklist. Never invent a checklist from risk, elapsed time or call volume. On narrow screens preserve the verb and object first, dropping optional time before truncating the action. Expose the full accessible label.
- **TX03.** Store manual expansion by stable turn and group identity across live updates and the local-to-saved ID transition. Completion, errors and regrouping respect open and closed choices. Keep the reader’s place inside the expanded list. Follow its tail only if already there.
- **TX04.** Share one display classifier between grouping and labeling. Prefer typed events. Fold known reads and narrowly recognized inspection commands. Treat unknown flags, compound commands, redirects, incomplete details and ambiguous MCP operations as actions. Today even `git branch new-name` can look like inspection. Show a short sanitized label, never raw arguments as the fallback. This classification has no role in permission decisions.
- **Failures.** Show a compact warning with details on tap, never an automatic expansion. A known empty search is routine. A denial or unreadable file deserves an explanation. Keep the failed check until the same check and scope explicitly finish successfully. An in-progress retry, another test suite, truncation or a successful overall turn cannot clear it. Retain previous attempts in history. Stop and error take precedence over success.

**Component changes.** In `apps/web/src`, coordinate `components/MessageList.tsx`, `components/thread/{WaitingLine,TurnActivity,RunFooter,DensityToggle}.tsx`, `components/PlanChecklist.tsx` and `utils/{waitingTimeline,turnAnatomy,streamReducer}.ts`. Reuse `LiveFileChips.tsx` and the Changes drill-in. Restrict live chips to attributable paths. Today the helper starts with every supplied Git file. Use Git counts only for matching scope, otherwise show the name alone. Leave snapshot design to the [Changes ledger](../research/2026-12-12-ux-changes-view/ledger.md).

In `apps/server/src/narrator.ts`, remove raw step totals from fallback prose too. Fix `extractRunChecks` treating every non-error as passed and matching mere mentions of “test”. Preserve internal telemetry. Carry unresolved results outside the rolling preview if needed. Keep the status entirely event-driven, with no new model call.

## 2. New text and reading position

**Decisions 4 and 5 · TX05, TX06, TX07, TX08, TX09**

- **TX05.** `App.tsx` already batches deltas by frame. `hooks/useSmoothText.ts` runs a second loop, waits for whitespace and uses a 250 ms catch-up parameter. Measure first event to paint and backlog on the same replay before changing it. Use one scheduler. Publish the first displayable text immediately, coalesce subsequent text once per visible frame, and flush remaining content on completion, stop, error or hide without waiting for a frame. Keep storage and control events synchronous. Try lower-priority rendering only if typing measurements justify it.
- **TX06.** Keep `components/Markdown.tsx`, Streamdown’s stable block tree, marked, tail-only remend repair, table-header holdback and the question-fence mask. Mask before display, preserve the original source, and keep Run unavailable on unfinished code. The current renderer has no asynchronous syntax highlighter to replace. Profile full-source lexing on long replies before adding parser complexity.
- **TX07 and TX09.** Animate only the newly appended prose, including a burst that wraps onto another line. Use the installed Streamdown animation option only if it satisfies the timing and selection tests below. No scheduled word stagger, blur, translation or artificial queue. Keep code, paths, tables, diffs and controls sharp. No reanimation on repair, completion, reconnect, history mount, theme change or background resume.
- **TX08.** Extend `hooks/useThreadScrollLock.ts` and the send path. Place a newly sent prompt about 16 px below the visible header. For a tall prompt keep its final lines and the start of the reply visible. Use temporary space below short turns that shrinks as content arrives. Hold the prompt still until the answer fills the usable viewport, then follow the bottom. Leave a short answer where it landed. Retire spare space without a jump on the next send or navigation. No reposition on queueing, opening history or reconnecting.
- Preserve existing upward wheel, touch, keyboard and scrollbar release, Jump to latest, deliberate return near the bottom, per-thread restoration and detached anchoring. Account for keyboard, native composer, safe areas, expanding receipts and history prepends. A card arriving while detached can update Needs you without moving the page or focus.

### Motion and feedback contract

| Moment | Proposed specification |
| --- | --- |
| Prose | **150 ms on Mac and touch**, opacity 0.60 to 1, existing `--ease-out` curve `cubic-bezier(0.23, 1, 0.32, 1)`. Raise starting opacity if contrast requires it. No intentional delay. |
| Live line | Keep the first quiet second and 500 ms minimum for a displayed Starting label. Show a real action as soon as available. After 10 s show elapsed time. After 60 s without model progress say “No update for 1m 02s”, retaining a known running command. Ignore heartbeats and narration. |
| Rapid activity | Coalesce repeated reads under one stable verb. Test a 120 ms maximum delay for changing only the object during a burst. Failures, decisions, stop and completion bypass it. Keep the existing 1.6 s linear shimmer only on Starting. Announce transitions, never clock ticks. |
| Cards and history | Tap to fold over 180 ms ease-out with the visible line anchored. Change question content in place with no slide. Keyboard transitions are immediate. Preserve focus and avoid layout movement on selection. |
| Accessibility | Use existing `styles.css` tokens, `motion/tokens.ts`, keyboard governor and native plus web accessibility flags. Reduce Motion gives instant prose, folds and scrolling, with no shimmer. Maintain contrast, visible focus and readable selection in both themes. |

## 3. Questions that respect a change of direction

**Decisions 6 to 8 · TX10, TX11, TX12, TX13**

### One rule for what is still open

Hub extracts `hub-questions` from an assistant’s finished reply in `apps/server/src/distill.ts`. The card belongs to that message. The current thread renders any unanswered batch, sidebar queries look at the latest assistant, and the status store also considers a later user message. Reconcile all three.

| Event | Visible result | Saved meaning |
| --- | --- | --- |
| Question arrives | One inline card under its rationale | Pending, keyed by thread and message ID |
| Collapse, type, queue, navigate or reload | Reopen from the compact line with picks and text intact | Still pending. Collapse is local. No timeout. |
| Confirm card | “You chose Local midnight · 11:40” with details | Answered only once accepted, using the existing answer contract |
| Send ordinary chat in this thread | Immediately fold to “2 questions set aside · View” | On user-message save, supersede the whole pending batch. No inferred answers. |
| Rejected send before save | Restore the card, selections, text and position | Still pending. On uncertain delivery reconcile with the server before retrying. |
| Run fails after save | Keep the receipt and show the run error | Already superseded. No revival or duplicate send. |

- **TX10.** Keep original options and unsent draft text accessible read-only, with a local copy action. Use existing `utils/questionDrafts.ts` session storage for drafts, scoped to this tab and session. Never send draft text implicitly. Old history with a later persisted user turn and no answers follows the same receipt rule on read. Preserve explicit historical answers. A newer batch cannot overwrite a draft. Keep one actionable batch and make older displaced cards read-only. No new Skip state or user-facing Cancel control in v1.
- **TX11.** In `apps/server/src/db.ts` persist the superseded status and successor message ID atomically with the accepted user turn. Keep `questionAnswers` absent. Validate the active batch again inside the write transaction. A stale device submitting answers gets a conflict and refresh, with its draft recoverable. A message sent without seeing a newly arrived batch must not silently dismiss it. Carry the observed pending message ID on ordinary sends. Explicit answers still use `addQuestionReply`. No synthetic model messages, provider cancellation or SDK limit.
- Apply the rule to stream, non-stream and persona sends in `server.ts`, the legacy answers route, menu-bar quick answers, thread previews, `threadStatusStore.ts`, `needsYou.ts`, `unseenUpdates.ts`, web `App.tsx`, `MessageList.tsx`, companion, queue and jump targets. Reconcile on reload and resume. A pre-existing queued prompt stays held while a decision waits. Supersession must never approve a kickoff, dismiss a permission gate, trigger a build, or convert a draft into a handoff decision, memory entry or research vote. Keep Tidy’s separate card flow intact.

### One decision on screen

```text
  Decision                                      1 of 3 ▾   ⌃
  When should a streak reset?

  ① Local midnight                              Recommended
    Matches your day. Travel shifts the cutoff.
  ② Midnight UTC
    Consistent across trips. Can split an evening.
  ＋ Write my own answer

  Fill recommended                                  Next →

  Review                                            3 of 3
  Day boundary          Local midnight                Edit
  Home                  Current streak                Edit
  Reminder              Off                           Edit
                                               Send answers
```

- **TX12.** Adapt `InteractiveQuestionCard.tsx` in thread mode. One single-choice tap advances in a batch. Multi-select and custom text use Next. Last choice opens review. The jump list shows short titles, selection state and missing answers, including for 40 questions. Review allows edits and returns to review. Require all questions answered for a structured send. A standalone choice stays selected until Send answer. Keep Fill recommended for batches only. Fill blanks, preserve custom drafts, and review before sending. No double-tap or held key can cross from a choice into Send.
- Keep 1 through 9 shortcuts scoped to the focused question, Space to toggle, Tab for normal focus travel, Enter to advance or explicitly send on review, Esc to return to the composer. Respect text fields and composition. No forced keyboard on touch, focus theft from a draft or surprise scroll. Announce position and selection. Preserve `utils/questionCard.ts` formatting and the existing single final request. Reserve the send area for the [approved engine menu](2026-12-12-agents-usage-auto-runs-plan.md) without implementing it twice.
- **TX13.** Update the main agent’s existing question hint. Prefer two or three short choices, recommendation first, concrete benefit and cost for each, explicit conflict with a relevant ADR or ledger when present. Never preselect. Render unmarked legacy options neutrally. No second model, delayed reranking, paid API, ghost prompt or automatic preference inference. Existing menu-bar quick answers remain a separate explicit action.

## 4. iPhone actions

**Requested layout fix · TX14, TX15, TX16, TX17**

The transcript is web content in the iPhone shell. `MessageList.tsx` places the sent action pill 14 px below its container. Settled rows use `content-visibility: auto`. That combination is a likely clipping cause. Confirm by measuring the actual painted and tappable area in WebKit.

- **TX14 and TX15.** Put Copy and Edit and resend in normal flow below the sent bubble on touch, aligned to the trailing edge inside safe padding. Use two separate 44 × 44 pt hit areas with 8 pt between them, retaining the small glyphs. Preserve touch visibility on older messages, native text selection, assistant footers, keyboard reachability and fine-pointer hover. Keep desktop controls inside the paint boundary. Avoid broad changes to containment or virtualization.
- **TX16 and TX17.** Leave secondary actions and sheets alone. Sent Edit and resend still loads the composer for a new message. Queued edit still takes the item back. No rewind, fork, swipe, long-press override or new dependency.

## Delivery and proof

Each slice is independently reviewable. On delivery update the affected TX and overlapping craft rows with real references and record any deliberate departures. Keep the existing [AU17 and AU18](../research/2026-12-12-agents-usage-auto-runs/ledger.md) work aligned.

| Slice | Scope | Evidence required before moving on |
| --- | --- | --- |
| 1 | iPhone clipping, TX14 to TX17 | Reproduce with short, long, settled and offscreen-then-restored prompts. At 320, 375, 390 and 430 px check the entire painted bounds and hit-test center and inset corners of both controls. Verify clipboard text, edit focus, selection, keyboard open, large type, landscape and no overlapping targets. Confirm in iPhone WebKit and desktop hover. |
| 2 | Question lifecycle, TX10 and TX11 | Exercise accepted, rejected and ambiguous sends, reload, two-device races, stale menu actions, persona, queued follow-up, another thread, kickoff and Tidy. Check receipts, drafts, Needs you and handoff output agree. No duplicate turn or fabricated decision. |
| 3 | Activity, TX01 to TX04 | Replay 0, 1, 44 and over 200 events, parallel tools, plan revision, unknown command, empty search, failure, retry, stop and reconnect. Check all densities, preserved expansion and nested scroll. No raw total in user-facing status or fallback. Verify an unrelated dirty file never appears as this turn’s edit. |
| 4 | Streaming, TX05 to TX07 and TX09 | Compare identical slow, bursty and long fixture recordings before and after. Measure first readable paint, input responsiveness, frame gaps and final flush. Check unbroken words, emoji, Serbian text, open fences, links, tables, hidden question JSON, file chips, selection and copy. No stale wrappers, duplicate reveal or final text loss. |
| 5 | Prompt placement, TX08 | Replay short and tall prompts, short and multi-screen replies, detached reading, keyboard resize, card collapse, history restore and resume. Confirm no jump on finish, no blank gap carried into the next turn and no involuntary return to the bottom. |
| 6 | Card layout and guidance, TX12 and TX13 | Exercise 1, 2, 4, 5 and 40 questions, missing recommendations, a custom draft plus Fill, multi-select, edit from review, screen reader, touch, keyboard, send error and engine-menu coexistence. Confirm zero model calls for assistance and one submission only. |

Extend `ops/qa/scripts/{turn-anatomy,waiting-timeline,streaming,scroll-pinning,question-card}.mjs` and corresponding web and server tests. Replace old assertions that require removed rows or stacked questions. Retain zero movement of the detached reader’s first line, release within 100 ms of a 1 px upward gesture, no streaming task over 50 ms and no rerender of settled turns during streaming. Test 500-turn opening against the existing 500 ms gate. Compare visible-frame delays at the display’s actual refresh rate. If the reveal adds a queue or breaks selection, stop and fix that before adding scroll changes.

Run `node ops/qa/checks.mjs` for typecheck, lint, tests, build and craft before each implementation PR. Capture dark and light at 1440 and 390 px, plus motion recordings for moving surfaces. Exercise Reduce Motion, increased contrast and the native shells. Use the full iPhone UI suite for native changes. Browser screenshots alone cannot close the clipping or motion work.

### Execution

Implement all six slices in order, one verified PR each. Continue through an integrated review and record the evidence and limitations. The eight decisions above take precedence over research alternatives.
