# Thread experience: how to design agent statuses, smooth streaming, interactive questions, and mobile message actions

- Report date: 2026-12-12
- Run: by hand in the Gemini app (Deep Research), [chat](https://gemini.google.com/u/3/app/6a882e2205198240).
- Drafted by hand from the report's recommended approaches and its six decision forks (the report has no claims table). Every row starts as open until Luka decides.
- Related: [2026-12-11-ux-premium-craft](../2026-12-11-ux-premium-craft/ledger.md).

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| TX01 | Replace the "N steps" counter with 3-tier semantic phase folding: read-only discovery and thinking fold into one shimmering present-tense line that settles into a past-tense summary; edits, commands and subagent runs stay as one-line rows with counts and duration that expand to diff or output; failures and watchlist paths are pinned and auto-expanded. All through one trace-row primitive. | built | `apps/web/src/components/MessageList.tsx#toggleHistory`, `apps/web/src/components/thread/TurnActivity.tsx#WarningRows`. One disclosure with edits and compact warnings. No automatic expansion or watchlist. |
| TX02 | Show an upfront plan checklist header only when the agent plans more than about three steps or touches risky systems. | built | `apps/web/src/utils/waitingTimeline.ts#waitingLine`, `apps/web/src/utils/planChecklist.ts#summarizePlanTodos`. Explicit plans only, independent of size or risk. |
| TX03 | "User choice wins": never auto-collapse a phase the user expanded (a per-node `userToggled` flag). | built | `apps/web/src/components/thread/TurnActivity.tsx#choices`. User overrides follow inspection IDs, nested scroll follows only from its tail. |
| TX04 | Classify shell commands by command prefix or harness safety annotations into read-only discovery (`git status`, `rg`, `ls`) versus durable footprints (`npm test`, `git commit`, `rm`). | built | `packages/core/src/activity.ts#classifyStep`, `apps/server/src/narrator.ts#extractRunChecks`. Conservative display classification and exact retry scope. No permission logic. |
| TX05 | Streaming stage 1: publish the first chunk immediately, then flush deltas at most once per animation frame with low-priority updates in `startTransition`, and flush synchronously on completion or error. | built | First text and terminal events publish immediately. Coalesce later deltas by frame in `apps/web/src/App.tsx#scheduleFlush`. No deferred transition or word buffer. |
| TX06 | Streaming stage 2: split the live message into Markdown blocks, memoize finished blocks, repair unclosed syntax while streaming, and keep code highlighting stable (Streamdown). | built | Kept stable Streamdown blocks in `apps/web/src/components/Markdown.tsx#<Streamdown` and `apps/web/src/utils/streamReducer.ts#maskStreamingHubQuestions`. |
| TX07 | Streaming stage 3: a per-word blur-in reveal of 200–300 ms, falling back to a 150 ms fade on touch and honouring reduced motion; the CSS shimmer only on single-line status labels. | built | Approved 150 ms opacity on both platforms via static text ranges in `apps/web/src/hooks/useProseReveal.ts#proseRanges`. No blur, stagger or motion for Reduce Motion. |
| TX08 | Streaming stage 4: anchor a sent prompt near the top of the viewport and follow the reply with a scroll that yields as soon as the user scrolls. | built | `apps/web/src/hooks/useThreadScrollLock.ts#replySpace`, `apps/web/src/App.tsx#placePrompt`. Direct sends reserve space outside observed content. Kept per-thread anchors, immediate release and short replies in place. |
| TX09 | Keep all motion durations and easings in one motion-tokens file with a rule against ad-hoc timings, and choose between the blur-in reading feel and a zero-fade developer-precision mode. | built | Use existing tokens `apps/web/src/styles.css#--dur-prose` and system Reduce Motion. No extra setting. |
| TX10 | Model each question batch with explicit states (pending, minimized, answered, superseded, skipped, cancelled); sending a chat message supersedes the pending batch and folds it into a muted, expandable receipt. | built | `apps/server/src/db.ts#addChatMessage`, `apps/web/src/components/QuestionReceipt.tsx#QuestionReceipt`, `apps/web/src/App.tsx#pendingBatch`. One pending batch. Local minimize and drafts, saved answer or supersession. Skip and Cancel excluded by approval. |
| TX11 | On supersede, inject a synthetic `tool_result` before the user's text (or call the wrapped CLI's cancel or permission hook) so the thread never hits the HTTP 400 for unanswered tool calls. | rejected | These are completed replies. No synthetic tool response or cancellation. `apps/server/src/db.ts#assertPending` checks the observed batch inside the transaction for chat and explicit answers. |
| TX12 | Render the question card inline under the trade-off analysis, one question at a time for batches of up to four, with 1–4 / Space / Enter / Tab-note keys, a built-in custom-text row and an "Accept recommended" action. | open | Report section 3, making question cards easy to decide. Not checked against the code yet. |
| TX13 | Keep structured answer recommendations on the main agent; use a small fast model only for one narrow ambient job in v1 (extracting prose questions into quick-reply pills, ghost-text next prompts with an accept-rate kill switch, preference pre-selection, or voice-answer cleanup). | open | Report section 3, fast-model assist, and decision fork 5. Not checked against the code yet. |
| TX14 | On iPhone, put message actions in normal flow below each bubble inside the safe padding (trailing for sent, leading for replies) with 44×44 pt hit targets. | built | `apps/web/src/styles.css#.sent-actions`, `apps/ios/LukaHubUITests/ComposerUITests.swift#test07_sentMessageActions`. Separate 44 pt touch controls with an 8 pt gap. |
| TX15 | Always show a quiet action footer under assistant replies; reveal actions on tap for sent messages, with the latest one showing them by default, without hijacking iOS long-press text selection. | built | `apps/web/src/components/MessageList.tsx#sent-actions`. Keep all sent actions visible on touch to avoid a reveal tap and layout shift. Fine pointers use hover or keyboard focus. |
| TX16 | Move secondary and destructive message actions into a thumb-zone bottom sheet (Vaul on the web, a native sheet in the app). | rejected | The approved fix preserves existing menus. No new sheet or destructive action. |
| TX17 | Make edit semantics explicit: a queued message is taken back to the composer; editing a sent message says whether it forks the conversation or rewinds a git checkpoint. | built | `apps/web/src/components/MessageList.tsx#Edit and resend`, `apps/web/src/components/composer/QueueChips.tsx`. Edit loads the composer. Queued items are taken back. Neither forks nor rewinds. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Claude Haiku 5.5 released 2026-10-07, about 75% cheaper on average than Haiku 4.5 per Anthropic | 2026-12-12 | 2027-03-12 |
| Cursor 3.1 changelog: about 87% fewer dropped frames during large streaming edits | 2026-12-12 | 2027-03-12 |
| The Claude Agent SDK question tool allows at most 4 questions per call | 2026-12-12 | 2027-03-12 |
| shadcn/ui AI Elements unified Trace primitives (October 2026) | 2026-12-12 | 2027-03-12 |
