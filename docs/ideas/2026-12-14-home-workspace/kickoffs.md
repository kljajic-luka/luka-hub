# Claude Code kickoffs · Workspace B

Codex · 2026-12-14. Use [the order and model instructions](sessions/README.md). Each block is independently pasteable at the repository root. Use one block per fresh context. If a prerequisite has no evidence, do not skip it.

### Readiness · optional now

Opus 5.5, high effort. This is useful while another session owns the thread work.

```text
From the current Luka Hub checkout, read AGENTS.md, CLAUDE.md, STATE.md, docs/LESSONS.md and docs/ideas/2026-12-14-home-workspace/sessions/README.md. Do a read-only readiness check against the latest merged main, active worktrees and open PRs. Identify the first unfinished Calm slice, its owner, review gate and next eligible kickoff. Check the Workspace B handoff with its verifier. Do not implement, merge, duplicate another session or change accounts. Return the exact next prompt and any concrete blocker.
```

### 10a · Unified Home state

Opus 5.5, high effort · [Reference pairs](gallery.md#clean) · Requires 09 merged

```text
Execute only Calm 10a (Unified Home state) in Luka Hub. Opus 5.5, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 09 is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: clean running needs failed morning usage inbox.
Trace CompanyHub props, App.tsx statusQueue and inboxThreads, resumableThreads, needsYou, auto-run supervision, worktrees, proposals, usage and health. Add a pure typed projection and minimal adapters behind the flag. Make freshness and source ownership explicit. Preserve independent actions even when a thread has multiple reasons. Keep visible UI unchanged.
Prove urgency, Reviews next, equal timestamps, racing revisions, late hydration, missing provider, archived and duplicate rows, stale-to-current, reconnect and mixed busy states. Stop if an unresolved fact disappears, appears twice or stale data renders all clear.
Cover P01 P04 P14 P18 plus affected regressions. Trace CU16. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 10b · Draft routing and first dispatch

Opus 5.5, high effort · [Reference pairs](gallery.md#draft) · Requires 10a merged

```text
Execute only Calm 10b (Draft routing and first dispatch) in Luka Hub. Opus 5.5, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 10a is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: draft actions picker projects.
Map draftKey, attachmentStripKey, active refs, selectedAgentByThread, composerDrafts, attachmentDraftSync, createThread and the chat dispatch boundary. Distinguish browse, new, explicit move and submit. Implement scoped draft and send ownership with rollback-safe migration. Keep existing attachment work compatible and coordinate with any active PR.
Exercise text, files, conflicts, duplicate submits, edits while awaiting ACK, new-thread reservation, refresh and same ID with changed payload. Stop if a destination can drift, a retry can duplicate work or an older client loses input.
Cover P03 P08 P09 P18 plus affected regressions. Trace CU16, ADR 0064. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 10c · Safe answers and retries

Opus 5.5, high effort · [Reference pairs](gallery.md#needs) · Requires 10b merged

```text
Execute only Calm 10c (Safe answers and retries) in Luka Hub. Opus 5.5, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 10b is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: needs answered failed running.
Trace menu answers, chat, message metadata, questionDrafts and waitingTimeline. Build typed eligibility and command handling, including host validation, idempotent acceptance, reversible replacement boundary and inspect fallback. Restrict retry to a verified safe attempt. Feed real results into the projection. Keep pending work reachable.
Race two clients on one wait and one failed attempt. Prove a real supported positive case, stale rejection and no side effects for unsafe cases. Stop if a plan, approval or unknown action can slip through, or only a mock supports the promised reversal.
Cover P03 P05 P06 P09 P18 plus affected regressions. Trace CU16, ADR 0065. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 10d · Morning delivery and verdicts

Opus 5.5, high effort · [Reference pairs](gallery.md#morning) · Requires 10c merged

```text
Execute only Calm 10d (Morning delivery and verdicts) in Luka Hub. Opus 5.5, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 10c is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: morning brief inbox.
Follow watch/routes.ts, watch/service.ts, store and MorningBriefCard. Separate eligibility, once-per-local-date foreground presentation, Later and authoritative verdicts. Reuse the current scheduler and Inbox history. Integrate claim/recovery only where missing. Provide two real action lines to Home.
Use deterministic clocks, competing devices, offline return, app restart, DST and a late push. Keep rejection reasons and edits. Stop if the same morning can interrupt twice, a missing claim loses a brief or dismissal can write a verdict.
Cover P04 P07 P13 P18 plus affected regressions. Trace CU16. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 10e · Mac Home composer and Flow

Fable 5.2, high effort · [Reference pairs](gallery.md#clean) · Requires 10d merged

```text
Execute only Calm 10e (Mac Home composer and Flow) in Luka Hub. Fable 5.2, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 10d is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: clean running needs answered failed morning draft actions picker recording original flow tidied changes.
Build the centred five-control Mac surface from the merged 05 composer, current governor and 10a through 10d contracts. Add scoped local Inter, iris, Fuller Soot and apricot with still and plain equivalents. Reuse TidyRow, TidyStreamField and the approved voice pipeline. Keep the current feature routes accessible through a temporary existing shell if necessary until 10f. Do not expose an incomplete calm Home.
Compare every state with B at true size and the phone counterpart. Record Flow interruptions, restore, guard and keyboard paths. Stop if focus jumps, typing loses text, voice transfers automatically, content moves with status or a command vanishes.
Cover P01 P03 P05 P06 P07 P08 P10 P11 P16 P18 plus affected regressions. Trace CU16, TU08. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 10e2 · Fuller Soot and apricot eyes

Fable 5.2, high effort · [Reference pairs](gallery.md#needs) · Requires 10e merged. Split from 10e on 2026-12-15: the rest of 10e is built.

```text
Execute only Calm 10e2 (Fuller Soot and apricot eyes) in Luka Hub. Fable 5.2, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 10e is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the Soot and motion section of design.md and the slice 10 part of the rollout. Open these Mac frame pairs: clean needs failed running. Compare fuller(frame), drawSoot32 and the 16-grid painter in workspace.html with design/mascot/v2/soot.mjs.
Give Home B's Soot the Fuller body (radii 14 and 12.5 on the same 32 grid, distinct seated, dim and raised-hand cases, hand and eye pixels kept) through design/mascot/v2/build-rig.mjs and the generated rig, and apricot eyes (#ffae85 and #c87b5b) only for Needs you on Home. The thread keeps the original body and amber. Keep idle life, the shared scheduler and caps, Quiet and Off, Reduce Motion and the 8 fps sprite frames. No fractional scaling or smoothing; snap to the device pixel grid.
Rebuild every pose from parts in the tests, as mascotRig and idleLife do now, for both bodies. Stop if a thread pose changes, a pixel is smoothed, or a second timer appears.
Cover P16 plus affected regressions. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 10f · Mac Inbox and project parity

Fable 5.2, high effort · [Reference pairs](gallery.md#inbox) · Requires 10e merged

```text
Execute only Calm 10f (Mac Inbox and project parity) in Luka Hub. Fable 5.2, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 10e is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: inbox projects file-map review health usage brief actions search.
Complete Mac launch, New and Inbox routing. Replace temporary access only when all CompanyHub capabilities have real destinations. Wire list and preview with four filters, position memory, keyboard use, empty setup, project chooser, file maps, proposals, registration, sync, updates, review, auto-runs, CI and degraded states. Preserve all confirmation paths.
Record R01 through R27 with the existing callbacks and real data sources. Test snapshots changing under focus and cross-project recovery. Stop if an action is inert, triage misses urgent work, or any control needs a hidden shortcut. Mark 10 complete only after all six parts pass.
Cover P01 P04 P07 P08 P12 P13 P14 P20 plus affected regressions. Trace CU16. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 11 · Sidebar and mini Soot

Fable 5.2, high effort · [Reference pairs](gallery.md#clean) · Requires 10f merged

```text
Execute only Calm 11 (Sidebar and mini Soot) in Luka Hub. Fable 5.2, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 10f is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: clean needs running failed projects.
Implement original slice 11 completely. Extend WorkspaceSidebar, SidebarThreadList and StateGlyph. Set default width 266 with resize persistence, 28 px thread rows, iris folder destination, relative idle times, 16-grid active poses and accessible failure labels. Preserve pinned items, filter, context actions, theme override and degraded state.
Extend sidebar-row-height. Prove nine idle sidebar targets, arrow navigation, focus actions, collapse and urgent deduplication. Stop if failure is only a pose, a project command requires a mouse or an ID appears twice.
Cover P04 P12 P14 P16 P18 plus affected regressions. Trace CU17, D06. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 12a · iPhone root and sheets

Fable 5.2, high effort · [Reference pairs](gallery.md#clean) · Requires 11 merged

```text
Execute only Calm 12a (iPhone root and sheets) in Luka Hub. Fable 5.2, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 11 is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: clean projects inbox brief review file-map health search usage.
Build phone launch, Back, title menu, Inspector, top Projects and Inbox, drawer and web fallback. Trace AppBridge.swift, HubWebView.swift, Sheets/SheetModel.swift, nativeSheet and ProjectThreadsSheet. Route shared selectors and handlers into native sheets. Keep the existing composer functional until 12b. Preserve Board 2 Thread C.
Test cold and warm launch, notification priority, 9:59 and 10:00, keyboard focus, modal stack, interrupted swipes, VoiceOver, older bridge and safe-area changes. Stop on double navigation, duplicate targets, missing access or trapped focus.
Cover P02 P04 P07 P12 P13 P15 P18 P20 plus affected regressions. Trace CU18. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 12b · Native composer and voice parity

Fable 5.2, high effort · [Reference pairs](gallery.md#clean) · Requires 12a merged

```text
Execute only Calm 12b (Native composer and voice parity) in Luka Hub. This is session 09 of docs/ideas/2026-12-16-iphone-and-mac-build-order.md. Check the earlier sessions first. Fable 5.2, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 12a is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: clean running needs failed morning recording original flow tidied changes picker actions.
Include M04 from docs/ideas/2026-12-16-iphone-motion-slices.md and ADR 0073. Cover F06, F08 and F12, including the phone Home send moved from 16. Update D07. Apply ADR 0074 F15 and F19 to F21 over the original phone frame. Verify NavA and fallback compatibility.
Finish original slice 12. Trace ComposerBar, ComposerModel, ComposerTextView, VoiceBridge, VoiceRecorder, NativeComposerDock and nativeComposer. Implement four-control B, waiting work, native editor ownership, draft revision and capability negotiation. Reuse 10e state and Tidy semantics. Preserve Thread C and its two reply actions.
Inspect 390 pt captures, larger type, hardware keyboard, IME, selection, dictation interruption, background, recovery, Reduce Transparency, touch and physical VoiceOver evidence. Stop if layers disagree, controls obscure text, 44 pt targets overlap or a callback overwrites newer input.
Cover P02 P03 P05 P06 P08 P09 P10 P11 P15 P16 P18 plus affected regressions. Trace CU18, TU08. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 13 · Palette and native menus

Fable 5.2, high effort · [Reference pairs](gallery.md#search) · Requires 12b merged

```text
Execute only Calm 13 (Palette and native menus) in Luka Hub. This is session 10 of docs/ideas/2026-12-16-iphone-and-mac-build-order.md. Use the shared action names and local message search from 07. Fable 5.2, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 12b is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: search actions projects inbox.
Implement slice 13 including command, project and slash prefixes, fuzzy highlights, recency, stable groups and shortcut hints. Trace CommandPalette.tsx and apps/mac/Sources/NativeMenus.swift. Audit collisions and preserve selected text. Keep Search, New and Mac Inbox accessible without a memorized shortcut. Use View all and More tools on iPhone.
Extend keyboard-motion and focus-ring. Find Tidy up, Hand off and Transcript density. Verify every moved action with keyboard and Escape return. Stop on a collision, ordering drift, lost selection or a missing command.
Cover P01 P08 P12 P13 P15 P16 plus affected regressions. Trace CU19. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 16 · Send travel and attachment motion

Fable 5.2, high effort · [Reference pairs](gallery.md#draft) · Requires 15 merged

```text
Execute only Calm 16 (Send travel and attachment motion) in Luka Hub. Fable 5.2, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 15 is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: draft send-65 send-130 send-260 thread.
After 14 and 15, implement original slice 16. Match B for Mac Home at 260 ms, verify the 12b phone path without a second animation and match Board 2 Motion A and B elsewhere. Keep ordinary thread send 300 ms, attachment 250 ms, catch two frames at most three times per ten seconds. Use real destination bounds and compensate for parent travel. Dispatch first. No delay on keyboard or reduced motion.
Extend composer and keyboard-motion. Compare 50 sends per arm, inspect all transition frames, interrupt with another send and resize. Stop on slower p95, floating controls, duplicate bubbles, moving existing text, orphan layers or changed focus. Drop an effect that adds latency.
Cover P09 P15 P16 P17 P18 plus affected regressions. Trace D07. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 20 · Release audit and rollout

> 2026-12-15: the default and its window moved to 20a (built early, [ADR 0071](../../adr/0071-calm-default-on-the-mac.md)). Skip "enable the default" below. 20b is the old legacy-layout removal, in the plan as slice 21.

Opus 5.5, high effort · [Reference pairs](gallery.md#clean) · Requires 19 merged

```text
Execute only Calm 20 (Release audit and rollout) in Luka Hub. Opus 5.5, high effort.
Read docs/ideas/2026-12-14-home-workspace/sessions/README.md and follow its execution protocol including the original slice checks. Verify 19 is merged, earlier gates passed and this work is unclaimed. Stop on a failed prerequisite.
Read the matching sections of design.md, contracts.md, routes.md and proof.md in that package. Open these Mac and phone frame pairs: clean needs failed usage inbox flow send-130.
Only after 17 through 19. Apply all original slice 20 gates. Run full R01 through R27 and P01 through P20 against both layers. Enforce calibrated limits and negative fixtures. Keep D16 off. Review aggregate counters, missed warnings, tucked actions and annoyance above one per 50 fires. Cut or halve noisy effects. Enable the default only after release evidence is green, respecting explicit choices.
Prove rollback across restart, positive and negative gates, no missing device proof, no cap hiding a critical signal. Record full-use start, owner and reset conditions. Stop for missing evidence. Leave legacy removal and its 14 clean days to separate slice 21.
Cover P01–P20 plus affected regressions. Trace CU21. Apply all shared checks, evidence, rollback and PR rules. Return the PR, proof, remaining gaps and exact next eligible kickoff. Stop after this slice.
```

### 20b · Remove the Mac legacy layout

Opus 5.5, high effort · Plan slice 21 · Not before 2026-12-18, and only after Luka says he has used the Mac default for three days

```text
Session title: Calm UI 20b · Remove Mac legacy
Section: Calm UI

Execute only Calm 20b (remove the Mac legacy layout) in Luka Hub. Opus 5.5, high effort. This is plan slice 21, shortened by ADR 0071.
Read AGENTS.md, docs/LESSONS.md, ADR 0066 decisions 17 and 18, ADR 0071, the plan's slices 20 and 21 and docs/ideas/2026-12-14-home-workspace/sessions/README.md. Start from fresh origin/main in a worktree.
Gate first. Do not start before 2026-12-18. Luka must have said in chat that he used the Mac Calm default for three days. Check the local counters for rollbacks, palette zero-result rate (below 2%), unwarned quota hits and access loss. A rollback in those days restarts the three days. Stop with the evidence if any gate fails, and say which.
Then, in one reviewable PR: remove the Mac legacy layout and the branches it alone used. Keep the `calmUi` switch and its storage key working for the iPhone and narrow windows, which stay legacy until 12b and 13 are merged. A stored `calmUi` of 0 on a wide window must still resolve to the layout it names or, if the legacy layout is gone, be migrated once to Calm without losing the draft, queue or selection. Test the upgrade with an old stored value and a retained draft.
Retire the `--legacy` QA flag for the Mac path only. Keep permanent checks. Update ledger rows CU11 and CU21, the plan and the sessions README. Propose any AGENTS.md change in the PR description, never apply it.
Run `node ops/qa/checks.mjs` in full. Say what was not verified (the iPhone app, VoiceOver). Return the PR, proof, remaining gaps and the next kickoff. Stop after this slice.
```
