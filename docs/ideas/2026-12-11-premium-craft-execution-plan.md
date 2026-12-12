# Premium craft redesign: execution plan and phase kickoffs

- Date: 2026-12-11
- Agent: Claude Code
- Decisions: [ADR 0048](../adr/0048-premium-craft-redesign.md)
- Report: [docs/research/2026-12-11-ux-premium-craft/](../research/2026-12-11-ux-premium-craft/ledger.md). Full text in `text.md`; slice N of its section 7 is ledger row `U` + N.
- Status: every phase is built. Phase F: F1 (#162), F2 (#168), F3 (#172), F4 (#175), F5 (#176 and `feat/craft-iphone-home`) and F6 (#174). What is left is in "After the redesign" at the end.

## How every phase session works

1. Read `AGENTS.md`, `docs/LESSONS.md`, ADR 0048, this plan, and the report sections the phase names (`docs/research/2026-12-11-ux-premium-craft/text.md`). Read any point-and-note findings first (once Phase A has built them).
2. One branch and one PR per slice, `<type>/craft-<slug>`, auto-merge as `AGENTS.md` rule 7 says. Small PRs; the app works after each.
3. Every PR: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and from slice A1 on `npm run craft`. The PR body carries before/after screenshots at Mac 1440 px and iPhone 390 px (dark first, light checked) from the QA kit (`ops/qa/shots.mjs`), plus a short recording when the slice changes motion.
4. Update the slice's ledger row (`U..`) to `partial` or `built` with a `path#text` reference, and update `docs/ui-spec.md` where the slice changes it.
5. Extract the surface you touch out of `apps/web/src/App.tsx` (about 5,200 lines) rather than growing it.
6. Treat the report's [I] values as starting points. Where a value looks wrong on the real device, change it and say so in the PR.
7. End of phase: post a short gallery in a hub thread (screenshots of every slice), write the next phase's kickoff into this file (replace its "Kickoff: not written yet" line), update `STATE.md`, and say Finalized or list exact next moves.

## Focused sessions (decided 2026-12-11)

Luka wants the pieces that shape how the app feels every day built in their own sessions on **Fable 5.2**, not inside a long phase session. Phases still run one at a time. A phase session **skips** the slices below; the focused session owns them, in the same one-PR-per-slice way with galleries and the craft gate.

| Focused session | Owns | Starts |
|---|---|---|
| **Icon + mascot identity** | E6 (app icon) and E5 (companion v2): the companion's look, palette, expressions, movement, and the icon built from it. Event-only narration (E5's behaviour part) waits until C4's waiting timeline is merged. | Now, alongside Phase C. It stays out of the composer and thread files until Phase C is merged. |
| **Motion, haptics & sound ("feel")** | E1 (motion tokens), E3 (haptic map), E4 (sounds): one owner for every spring, press, slide, haptic and sound. | After Phase C is merged. Phase E then holds only E2 (accessibility bridge). |
| **iPhone typing & sheets** | F4 (native iPhone composer) and F5 (native sheets and Home root). | After Phases C and D are merged. |

## Phases and slices

Report slice numbers are in brackets. Added slices (not in the report) are marked ✚.

### Phase A: foundations and the proof tools

| # | Slice | Notes |
|---|---|---|
| A0 ✚ | **Craft gate + gallery harness.** `npm run craft` (contrast matrix for every text token × surface pair, token lint against raw hex/`rounded-[…]`, no running animations after ⌘K/↑↓/⌥⌘I, sidebar row height, 0 px first-line shift during a fixture stream) and `npm run craft:gallery` (before/after shots at 1440 and 390, dark and light, into a PR-ready folder). Add to CI. | Checks for surfaces not built yet start as skipped and switch on in their phase. Reuse `ops/qa/cdp.mjs` (start browsers only through `launchChrome`). |
| A1 | Colour tokens v2 [1] | Report 4.1. Tailwind v4 `@theme` in OKLCH; split accent fill/text; amber `attention`. |
| A2 | Type, spacing, radius tokens [2] | Report 4.2, 4.3. |
| A3 | Mac conventions in CSS [3] | Report 6 checklist items 1–4. |
| A4 | Launch without a flash [4] | Mac `apps/mac/Sources/main.swift` and iOS `apps/ios/LukaHub/HubWebView.swift`: reveal on a `firstPaint` bridge message. |
| A5 | Thread status model [5] | Five states derived from agent events, persisted server-side, exposed to web and pushes. Plan-approval or question wait is always Needs you. |
| A6 ✚ | **Craft Lab.** Hidden panel (⌥⌘⇧L on Mac, a long-press on the title on iPhone) with live controls for colour tokens, spring duration/bounce, press scale, haptic type per event; values apply live via CSS variables; Save writes the token file and opens a PR through the hub. | Only for Luka; never in a shared build path that changes behaviour without Save. |
| A7 ✚ | **Point-and-note.** Hold ⌥ and click (long-press with two fingers on iPhone) any element: capture a screenshot of the element's area, its component name (a `data-craft` attribute on major surfaces) and a typed note; store it as a finding tagged `craft` that the next phase session reads first. | Reuse the existing friction/finding path (`FrictionButton.tsx`) rather than a new store if it fits. |

Kickoff: below.

### Phase B: clarity

| # | Slice |
|---|---|
| B1 | Sidebar rows v2, no per-project icons, optional 6 px colour dot [6] |
| B2 | Needs you / Running rows, bubbling, ⌘⌥A, Dock badge [7] |
| B3 ✚ | Menu bar "Needs you": count on the existing `NSStatusItem`, dropdown of waiting threads with Open and one-click answers for simple approvals |
| B4 | Sidebar behaviours: pinned, aging, archive, filter, width, auto-hide; Scratch project [8] |
| B5 | First-run and empty states, "A thread is one task for an agent" [9] |

Kickoff: below, after the Phase A kickoff.

### Phase C: thread and waiting

| # | Slice |
|---|---|
| C1 | Turn anatomy and density toggle, Normal by default, prose never folded [10] |
| C2 | Streaming pipeline: Streamdown, per-frame word buffer, memoized turns [11] |
| C3 | Scroll pinning, Jump to latest, `content-visibility` [12] |
| C4 | Waiting timeline and completion notifications when away [13] |
| C5 | Question, approval, file and summary cards [14] |
| C6 | Queue, steer, stop [15] |

Kickoff: below, after the Phase B kickoff.

### Phase D: inspector

| # | Slice |
|---|---|
| D1 | Inspector shell [16] |
| D2 | Session overview cards: Changes · Files · Context · Health [17] |
| D3 | Changes drill-in part 1 [18] |
| D4 | Changes drill-in part 2 [19] |
| D5 | Files and Context drill-ins [20] |

Kickoff: below, after the Phase C kickoff.

### Phase E: feel, accessibility, identity

| # | Slice |
|---|---|
| E1 → feel session | Motion tokens v2 with `motion`, keyboard-instant rule, palette instant [21] |
| E2 | Accessibility bridge and focus ring [22] |
| E3 → feel session | Haptic map v2 [23] |
| E4 ✚ → feel session | Sound design: sent, needs you, done; off by default; same events and rate limit as haptics |
| E5 → identity session | Companion v2, On by default, event-only [24] |
| E6 → identity session | App icon: 3 SVG layer variants, mock Dock render at 16/32/1024 in six appearances; Luka picks and drags layers into Icon Composer [25] |

Kickoff: below, after the Phase D kickoff. Phase E proper is E2 only; E1, E3 and E4 belong to the feel session, E5 and E6 to the identity session.

### Phase F: native

| # | Slice |
|---|---|
| F1 | Native menus and context menus [26] |
| F2 | Window chrome and drag region [27] |
| F3 | Native sidebar container with vibrancy (2–3 PRs) [28] |
| F4 → iPhone session | Native iPhone composer (2–3 PRs) [29] |
| F5 → iPhone session | Native iPhone sheets and Home root (2–3 PRs) [30] |
| F6 ✚ | iPhone Live Activity: current step, elapsed time, Needs-you state with tap to open. Local updates while the app runs; remote updates wait for APNs. |

Kickoff: at the end of this file, after the Phase E kickoff. Phase F proper is F1, F2, F3 and F6; F4 and F5 belong to the iPhone session.

## Phase A kickoff (copy everything below the line into a new Claude Code session in this repo)

---

You're starting Phase A of the premium craft redesign of Luka Hub (the React web app in `apps/web`, wrapped by the Mac app in `apps/mac` and the iPhone app in `apps/ios`).

Read first, in this order: `AGENTS.md`, `docs/LESSONS.md`, `docs/adr/0048-premium-craft-redesign.md`, `docs/ideas/2026-12-11-premium-craft-execution-plan.md` (the "How every phase session works" rules and the Phase A table), and from `docs/research/2026-12-11-ux-premium-craft/text.md` sections 2 (principles), 4.1–4.3 (colour, type, spacing tokens), 5.2 (status states), 6 (native-feel checklist and the first-paint handshake) and 7 Phase A (acceptance checks). Then look at the current tokens in `apps/web/src/styles.css`, `docs/ui-spec.md`, the QA kit in `ops/qa/`, `apps/web/src/components/WorkspaceSidebar.tsx` and how threads get their running/waiting state on the server.

Goal: lay the foundations every later phase uses, and the tools that prove and tune the craft. Ship slices A0 to A7 as separate PRs in this order: A0 (craft gate + gallery harness), A1 (OKLCH colour tokens), A2 (type, spacing, radius tokens), A3 (Mac conventions in CSS), A4 (launch without a flash, Mac and iPhone), A5 (five-state thread status model), A6 (Craft Lab), A7 (point-and-note).

Done means:
- `npm run craft` runs in CI and passes; its contrast matrix shows every text token ≥ 4.5:1 and dots/rings ≥ 3:1 on every surface they're used on, in dark and light.
- The app at rest in dark mode shows no saturated colour except the focus ring (and amber only where something needs Luka).
- No raw hex colours or ad-hoc radii remain in components (token lint passes).
- 10 cold launches of the Mac app show no white or unstyled frame.
- The status model passes at least 12 transition tests, including "waiting for an answer or plan approval → Needs you, never Done", and survives a restart.
- Craft Lab changes tokens and springs live on the Mac and the iPhone and Save opens a token PR; point-and-note saves a screenshot, component name and note as a `craft` finding.
- Every PR has before/after shots at 1440 and 390 px, dark and light. Ledger rows U01–U05 are updated; `docs/ui-spec.md` reflects the new tokens.

Then write the Phase B kickoff into the execution plan (same shape as this one, with what you learned), update `STATE.md`, and finish with "Finalized" or the exact next moves.

Ask Luka (interactive questions, recommended option first) only if a decision isn't covered by ADR 0048 or the report. Where a report value looks wrong on the real screen, adjust it and say why in the PR.

## Phase B kickoff (copy everything below the line into a new Claude Code session in this repo)

---

You're starting Phase B (clarity) of the premium craft redesign of Luka Hub: the React web app in `apps/web`, wrapped by the Mac app in `apps/mac` and the iPhone app in `apps/ios`. Phase A is built. Use what it gives you rather than rebuilding it.

**Read first, in this order:**
1. `AGENTS.md`, `docs/LESSONS.md` and `docs/adr/0048-premium-craft-redesign.md`.
2. In `docs/ideas/2026-12-11-premium-craft-execution-plan.md`: the "How every phase session works" rules and the Phase B table.
3. In `docs/research/2026-12-11-ux-premium-craft/text.md`: sections 5.2 (sidebar, the status table and row anatomy), 5.6 (iPhone Home list), 6 (native-feel checklist, Mac menu bar and Dock badge), and 7 Phase B, the acceptance checks for slices 6–9.
4. `docs/ui-spec.md`, especially "Thread status: five states", "Craft Lab" and "Point-and-note".
5. **Luka's craft notes, before anything else you change.** With the hub running, open `GET /api/findings?invariant=craft`. Each note has a PNG under `.hub/craft-notes/`, the component name and his words. Act on the ones about the sidebar, and say in the PR which notes a slice settles.

**What Phase A left you:**
- **Thread status:** `threadStatuses` comes from `GET /api/runs/active` (`apps/server/src/threadStatus.ts`, stored in `thread_status`).
  - The five states are working, needs-you (reason `question` or `plan`), done-unreviewed, error and idle.
  - Use it for every glyph, count and badge in Phase B. Don't derive status in the client again.
  - `apps/web/src/utils/sidebarGroups.ts` already reads it first, and keeps older client signals as a fallback for threads with no stored status.
  - "Reviewed" fires when the last reply's footer has been visible for 1 s (`apps/web/src/utils/seenFor.ts`).
- **Craft gate:** `npm run craft`, configured in `ops/qa/craft/config.mjs`. **Turn `sidebar-row-height` to `enforce` in B1.** It measures `[data-craft="sidebar-row"]`, so put that attribute on every thread and project row. The token lint baseline is empty; keep it that way.
- **Gallery:** `npm run craft:gallery -- --slice b1-sidebar-rows --publish` makes the before/after table for the PR body.
  - Images live on the `chore/craft-gallery` branch, which is never merged.
  - Use `--script FILE` to open a state first, for example a hover, or the Craft Lab with `page.press("Alt+Meta+Shift+l")`.
  - The QA sample hub has no thread in the new states (error, plan wait, done-unreviewed). Seed them in the QA kit's sample data in B1, so the gallery and the craft gate can see every glyph.
- **Craft Lab** (⌥⌘⇧L): tune colours, press scale, springs and haptics live. Save opens a token PR. Luka will tune Phase B there, so keep every new colour, size and duration on a token.
- **Haptics:** call `hapticFor(event)` with named events in `apps/web/src/craft/haptics.json`. Add new events there; don't call `haptic(kind)` directly.
- **Launch probe:** `node ops/qa/launch-probe.mjs --runs 10` cold-launches the Mac app against a throwaway hub. Run it after any change to `apps/mac`.

**Lessons from Phase A:**
- WebKit doesn't run `requestAnimationFrame` in a window it thinks nobody can see, including a window at alpha 0. The Mac shell turns occlusion detection off until reveal. Anything native that waits on the page must be measured, not assumed.
- Sessions run on the Mac mini, which has Xcode 27.2 (selected with `xcode-select`), the iOS 27.2 simulator and `xcodegen`, so the iPhone app builds and runs in a simulator here. Phase A wrongly assumed there was no Xcode and never compiled the iPhone changes from A4 and A7. Phase B built them: both compiled, and the build exposed a real bug where the iPhone app stayed light in dark mode (fixed in #131).
- File-rewriting code needs a test against the real file. The Craft Lab writer passed on a toy stylesheet and failed on `:root,\n[data-theme="dark"] {`. Run one real end-to-end before calling a slice done.
- The gallery's sample hub shows the "Done" group only after its async worktree poll. If before and after differ there, it's timing, not your change.
- Locally, `apps/server/test/researchSlice2.test.ts` sometimes times out under load. It passes on its own and in CI.

**Goal:** make "what needs me, what's running, what changed" readable at a glance on the Mac and the iPhone. Ship slices B1 to B5 as separate PRs, in this order:
- **B1: sidebar rows v2.** 28 px rows with a 12 px status slot showing the glyphs from report 5.2: ring spinner, amber dot, white dot, `!`, none. Title weight 600 for Needs you and Done–unreviewed. No per-project icons. An optional 6 px colour dot per project.
- **B2: Needs you and Running rows.** Pinned at the top. Status bubbles up to collapsed projects. ⌘⌥A jumps to the next thread that needs you. The Mac Dock badge shows the Needs-you count from `threadStatuses`.
- **B3: menu bar "Needs you".** The count on the existing `NSStatusItem`, and a dropdown of waiting threads with Open and one-click answers for simple approvals.
- **B4: sidebar behaviours.** Pinned, aging, archive, filter, width, auto-hide, and a Scratch project.
- **B5: first-run and empty states.** "A thread is one task for an agent."

**Done means:**
- `sidebar-row-height` is enforced and passes.
- Every row's status comes from `threadStatuses`, and a plan wait shows Needs you everywhere: sidebar, Dock badge and menu bar.
- At rest in dark mode, amber is the only saturated colour, and only where something needs Luka. The `idle-chroma` check passes with the seeded states.
- ⌘⌥A cycles through Needs-you threads. The menu bar list opens a thread in one click and answers a yes/no approval without opening the app.
- The iPhone app builds, and Home on the iPhone shows Needs you and Running at the top.
- Every PR has before/after shots at 1440 and 390 px, dark and light. Ledger rows U06–U09 are updated, `docs/ui-spec.md` reflects the new rows, and the craft notes a slice settles are marked resolved.

Then post the phase gallery in a hub thread, write the Phase C kickoff into the execution plan in this shape, update `STATE.md`, and finish with "Finalized" or the exact next moves.

Ask Luka (interactive questions, recommended option first) only when a decision isn't covered by ADR 0048 or the report: for example, which approvals count as "simple" for one-click answers in B3.

## Phase C kickoff (copy everything below the line into a new Claude Code session in this repo)

---

You're starting Phase C (thread and waiting) of the premium craft redesign of Luka Hub: the React web app in `apps/web`, wrapped by the Mac app in `apps/mac` and the iPhone app in `apps/ios`. Phases A and B are built. Use what they give you rather than rebuilding it.

**Read first, in this order:**
1. `AGENTS.md`, `docs/LESSONS.md` and `docs/adr/0048-premium-craft-redesign.md`.
2. In `docs/ideas/2026-12-11-premium-craft-execution-plan.md`: the "How every phase session works" rules and the Phase C table.
3. In `docs/research/2026-12-11-ux-premium-craft/text.md`: section 5.3 (thread: turn anatomy, thread states, density toggle, streaming mechanics), 5.5 (the waiting timeline table), and 7 Phase C, the acceptance checks for slices 10–15.
4. `docs/ui-spec.md`, especially "Thread status: five states", "Needs you and Running", "Menu bar Needs you" and "First-run and empty states".
5. **Luka's craft notes, before anything else you change.** With the hub running, open `GET /api/findings?invariant=craft`. Each note has a PNG under `.hub/craft-notes/`, the component name and his words. Act on the ones about the thread, the composer and the cards, and say in the PR which notes a slice settles. (At the end of Phase B there were none.)

**What Phases A and B left you:**
- **Thread status:** `threadStatuses` in `GET /api/runs/active` (`apps/server/src/threadStatus.ts`) is the only source of status. The sidebar, Home, ⌘⌥A, the Dock badge and the menu bar all read it, the last two through `GET /api/needs-you`. C4 and C5 change waits and cards, so keep a plan or question wait mapped to Needs you everywhere.
- **One-click answers:** `POST /api/needs-you/:threadId/answer` (`apps/server/src/needsYou.ts`) answers a single 2–3-option question or approves a plan by sending the same turn the app sends. If C5 changes the question card's reply text or the Start building prompt, change `menuAnswerTurn` and `kickoffBuildPrompt` with it. A test pins the prompt to `apps/web/src/utils/dayOne.ts`.
- **Craft gate:** `npm run craft` (`ops/qa/craft/config.mjs`). **Turn `stream-shift` on in C3** (it measures 0 px shift of the first visible line while a fixture streams). `sidebar-row-height` and `idle-chroma` are enforced; keep them green.
- **Gallery:** `npm run craft:gallery -- --slice c1-turn-anatomy --route /thread --script FILE --publish`. Scripts in `ops/qa/scripts/` show the pattern: `sidebar-working.mjs` fakes a live run in the browser's fetch, and `sidebar-behaviours.mjs` drags, presses keys and resizes the viewport (`page.drag`, `page.press`, `page.setViewport`). The QA hub seeds a plan wait with `kickoffPlan`, a two-option question, an error, a done-unreviewed thread, a pinned and an archived thread (`ops/qa/fixtures.mjs`).
- **Thread surfaces today:** `MessageList.tsx` (with the B5 empty state), `ThinkingActivityPanel.tsx`, `RunSummaryCard.tsx`, `InteractiveQuestionCard.tsx`, `KickoffPlanCard.tsx` and `TurnCardChip.tsx`. Markdown is `react-markdown`. `App.tsx` is about 5,500 lines: extract the thread view rather than growing it.
- **Craft Lab** (⌥⌘⇧L) and **haptics** (`hapticFor(event)`, `apps/web/src/craft/haptics.json`): keep every new colour, size, duration and haptic on a token or a named event.
- **Launch probe:** `node ops/qa/launch-probe.mjs --runs 10` after any change to `apps/mac`.

**Lessons from Phase B:**
- The iPhone app builds here (Mac mini, Xcode 27.2). Build it after any `apps/ios` change: `cd apps/ios && xcodegen generate && xcodebuild -project LukaHub.xcodeproj -scheme LukaHub -destination 'platform=iOS Simulator,name=iPhone 18 Pro' build`. The simulator panel needs Luka to allow device access; without it, drive it headless with `xcrun simctl` (`install`, `launch`, `io booted screenshot`, `ui booted appearance dark`).
- Stacked PRs and squash merges: when the lower PR merges, rebase the upper branch with `git rebase --onto origin/main <old-lower-branch> <upper-branch>`, or the upper PR conflicts. Auto-merge can't be turned on while a PR's base is another feature branch; turn it on after GitHub retargets it to `main`.
- Never switch branches or rebase in the worktree while a background gallery or probe builds from it. Wait for it to finish.
- A ledger row marked `partial` needs a "Missing: …" sentence, or `researchLibrary.test.ts` fails in CI. Run the whole `npm test` after any ledger edit.
- A menu bar or Dock change can't be seen headless: opening an `NSStatusItem` menu needs full-screen control of Luka's Mac. Verify the endpoint it calls on a throwaway hub, and say in the PR that the native UI was not seen.
- SQLite can't change a CHECK constraint in place. `widenWorkspaceKinds` in `apps/server/src/db.ts` shows the safe rebuild with a test on a real downgraded database.

**Goal:** make a thread calm to read while an agent works, and make waiting, answering and steering feel instant on the Mac and the iPhone. Ship slices C1 to C6 as separate PRs, in this order:
- **C1: turn anatomy and density.** "Thought for Ns", one activity group with a summary, edit chips, the run footer, the error breakout, and Summary / Normal / Verbose (⌃O), Normal by default. Prose between tool calls is never folded.
- **C2: streaming pipeline.** Streamdown, a word buffer flushed once per animation frame with catch-up, memoized finished turns.
- **C3: scroll pinning.** `use-stick-to-bottom`, a "Jump to latest" pill, `content-visibility: auto` on finished turns. Turn `stream-shift` on.
- **C4: waiting timeline and notifications.** The 5.5 timing table, and native completion notifications only when the thread isn't visible and the run took over 60 s.
- **C5: cards.** Question, approval, file and summary cards: keys 1–9, ⏎ and Esc; answered cards collapse to a record; reserved heights.
- **C6: queue, steer, stop.** Enter queues an editable chip, ⌘Enter steers, Esc stops; `field-sizing: content`; controls never move.

**Done means:**
- A 40-tool-call fixture renders at most 3 collapsed rows above the reply, and no assistant paragraph is hidden in any density.
- A 2-minute fixture stream has no main-thread task over 50 ms and no re-render of finished turns.
- While scrolled up, the first visible line moves 0 px for 60 s of streaming, and `stream-shift` is enforced and passes.
- The waiting fixtures (0.5, 2, 15 and 70 s) match the 5.5 table within ±100 ms.
- The answer flow works keyboard-only, and a card's height doesn't change from first paint until it is answered.
- Esc stops the agent within 300 ms, and every composer control keeps its x-position across idle, running and voice.
- The menu bar's one-click answers still work against the new cards.
- Every PR has before/after shots at 1440 and 390 px, dark and light, and a short recording where motion changes.
- Ledger rows U10–U15 are updated, `docs/ui-spec.md` reflects the thread, and the craft notes a slice settles are marked resolved.

Then post the phase gallery in a hub thread, write the Phase D kickoff into the execution plan in this shape, update `STATE.md`, and finish with "Finalized" or the exact next moves.

Ask Luka (interactive questions, recommended option first) only when a decision isn't covered by ADR 0048 or the report. For example: whether ⌃O density is per thread or global, or which completion notifications the iPhone should get.

## Phase D kickoff (copy everything below the line into a new Claude Code session in this repo)

---

You're starting Phase D (inspector) of the premium craft redesign of Luka Hub: the React web app in `apps/web`, wrapped by the Mac app in `apps/mac` and the iPhone app in `apps/ios`. Phases A, B and C are built. Use what they give you rather than rebuilding it.

**Read first, in this order:**
1. `AGENTS.md`, `docs/LESSONS.md` and `docs/adr/0048-premium-craft-redesign.md` (decision 14 holds Luka's Phase C choices).
2. In `docs/ideas/2026-12-11-premium-craft-execution-plan.md`: the "How every phase session works" rules and the Phase D table.
3. In `docs/research/2026-12-11-ux-premium-craft/text.md`: section 5.4 (inspector: a session overview of four cards, then drill in) and 7 Phase D, the acceptance checks for slices 16–20.
4. `docs/ui-spec.md`, especially the Phase C thread sections: turn anatomy, streaming, scroll pinning, waiting timeline, cards and composer.
5. **Luka's craft notes, before anything else you change.** With the hub running, open `GET /api/findings?invariant=craft`. Each note has a PNG under `.hub/craft-notes/`, the component name and his words. Act on the ones about the inspector, Changes and Files, and say in the PR which notes a slice settles. (At the end of Phase C there were none.)

**What Phases A to C left you:**
- **Inspector today:** `InspectorPanel.tsx` (340 px aside at ≥ 1024 px, a sheet below), `DiffDrawer.tsx` (the worktree diff), `ContextRing.tsx` (context budget in the composer) and `MarkdownFileSheet.tsx`. `App.tsx` is still about 5,500 lines: extract the inspector rather than growing it. C1–C6 moved thread parts out to `components/thread/` and `components/composer/`; follow that.
- **Per-turn data:** every finished turn carries `changedFiles` and `durationMs`. Live turns build file chips from `activity` plus the worktree's git status (`buildLiveFileChips`). "Last turn" scope can start from the latest turn's `changedFiles`.
- **Edit chips and the run footer** (C1) already link to a file's diff (`onOpenFileDiff`). The Changes drill-in should be where they land.
- **Craft gate:** `npm run craft` (`ops/qa/craft/config.mjs`). `stream-perf`, `stream-shift` and `composer` are enforced; keep them green. `thread-open` is now enforced (see After the redesign). Add a check for "⌥⌘I runs no animation" (`keyboard-motion` is a report until E1).
- **QA kit:** `ops/qa/shots.mjs --script` scripts get `{ page, width, theme, route, base, assert, control, record, agyReplay }`. `--record` (and `craft:gallery --record`) makes an APNG recording. `page.addInitScript(source)` stubs a fetch before the page loads. `ops/qa/scripts/*.mjs` from Phase C show how to drive a real replayed run (`agy-replay` with `{"replay":{"everyTurn":true}}` and `{"replay":{"sleep":ms}}`).
- **Notifications:** web `Notification` → native on the Mac and the iPhone (`notify` in `AppBridge.swift`), tag `thread:<id>` opens the thread.

**Lessons from Phase C:**
- The gallery's "before" build runs main's QA kit, which may not pass the arguments a new script expects. Write any fixture file before the gallery starts (each Phase C script has `node ops/qa/scripts/NAME.mjs FILE`).
- CI's runner is 3–4× slower than the Mac mini for page work: read a new timing check's number from the PR's `verify` log before enforcing it.
- React can reuse a card's root element for its answered state: a ResizeObserver on "the card" keeps measuring the record unless it checks the card is still pending.
- Moving focus inside a keydown doesn't carry the typed letter under CDP: insert it (`document.execCommand("insertText")`), which also keeps undo.
- The shots contrast check skips text whose computed colour is `oklch(…)` (it only parses rgb and `color(srgb …)`); background-clipped text is judged by its gradient now. Fixing the parser may surface new contrast notes.
- Start long checks with the tool's background option, not a bare `&`.

**Goal:** make the right-hand inspector a calm session overview that answers "what changed, what's loaded, is anything wrong" at a glance, and let Luka review and steer changes without leaving the thread. Ship slices D1 to D5 as separate PRs, in this order:
- **D1: inspector shell.** 340 px default, 260–480 px with a drag handle (double-click resets), width and open state per project, push at ≥ 1100 px and overlay below, ⌥⌘I, ⌥⌘1–4, Esc back, a "Show Inspector" menu item on the Mac.
- **D2: session overview cards.** Changes, Files, Context and Health, each with a live headline.
- **D3: Changes drill-in, part 1.** Scope selector (Last turn / All / Branch), unified diff with per-file collapse, "N of M viewed".
- **D4: Changes drill-in, part 2.** Revert or stage per hunk through the backend, and hover-+ comments batched and sent with ⌘↩.
- **D5: Files and Context drill-ins.** Files grouped by run with a wide preview. Context meter with a category bar, loaded memory files (editable, with undo) and "learned this session".

**Done means:**
- Width and open state persist per project, ⌥⌘I runs no animation, and the toolbar toggle animates with the 0.3 s spring.
- Changes counts equal `git diff --numstat` on a fixture repo, Health is one line when everything is OK, and all four cards fit in 600 px of height.
- "Last turn" shows only files touched in the latest turn, and split view appears only at a pane width of 900 px or more.
- A hunk revert matches `git checkout -p` on the fixture, no comment is sent before ⌘↩, and the agent receives the comments as one message.
- Context category segments sum to the meter's % (±1), memory edits can be undone, and "Send feedback on this" pre-fills the composer.
- Every PR has before/after shots at 1440 and 390 px, dark and light, and a recording where motion changes.
- Ledger rows U16–U20 are updated, `docs/ui-spec.md` reflects the inspector, and the craft notes a slice settles are marked resolved.

Then post the phase gallery in a hub thread, write the Phase E kickoff into the execution plan in this shape (E1, E3–E6 run as focused sessions; Phase E proper is E2), update `STATE.md`, and finish with "Finalized" or the exact next moves.

Ask Luka (interactive questions, recommended option first) only when a decision isn't covered by ADR 0048 or the report. For example: which scope Changes opens on, or whether per-hunk revert asks for confirmation.

## Phase E kickoff: E2 accessibility bridge (copy everything below the line into a new Claude Code session in this repo)

---

You're building Phase E of the premium craft redesign of Luka Hub. Phase E proper is one slice, **E2: the accessibility bridge and the focus ring** (report slice 22, ledger U22). Other sessions own the rest of Phase E: the feel session has E1 (motion tokens), E3 (haptics) and E4 (sounds), and the identity session has E5 and E6, both already built. Phases A to D are built. Use what they left you rather than rebuilding it.

**Read first, in this order:**
1. `AGENTS.md`, `docs/LESSONS.md`, and `docs/adr/0048-premium-craft-redesign.md`. Decision 15 holds Luka's Phase D choices.
2. In `docs/ideas/2026-12-11-premium-craft-execution-plan.md`: the "How every phase session works" rules, the focused-sessions table and the Phase E table.
3. In `docs/research/2026-12-11-ux-premium-craft/text.md`: section 4.7 (Reduce Motion and other accessibility modes), the 4.1 colour tables (`accent-text` is the focus ring), and slice 22 in section 7 Phase E.
4. `docs/ui-spec.md`, especially the inspector sections Phase D added: shell, overview, Changes review, Files and Context.
5. **Luka's craft notes, before anything else you change.** With the hub running, open `GET /api/findings?invariant=craft`. Act on the ones about focus, contrast or accessibility, and say in the PR which notes the slice settles. At the end of Phase D there were none.

**What exists today:**
- **Reduce Motion:** CSS only. `@media (prefers-reduced-motion: reduce)` in `apps/web/src/styles.css` turns the transitions into cross-fades, and the inspector's spring stops (`.inspector-shell` under reduced motion). No native flag comes over the bridge.
- **Increase Contrast:** a single `@media (prefers-contrast: more)` block in `styles.css`. No native flag.
- **Reduce Transparency:** nothing yet. The CSS query doesn't work in Safari or WKWebView, so the Mac and iPhone shells have to send it. The Mac shell is `apps/mac/Sources/main.swift` (WKWebView; the page talks to it through `lukaMac`, which D1's inspector menu item uses). The iPhone shell is `apps/ios/LukaHub`, with the bridge in `AppBridge.swift`.
- **Focus ring:** `:focus-visible` in `styles.css` draws 2 px `--color-accent` at a 2 px offset. The spec wants `accent-text` (`--color-accent-fg`), 9.4:1 on canvas. `.buddy-button` and `.buddy-menu-item` have their own focus styles: leave them to the identity session's owner unless they fail the check.
- **Sticky UI that can hide focus (SC 2.4.11):** the composer, the 52 px inspector header, the Changes batch bar (`data-craft="comment-batch"`) and the toolbar.
- **Craft gate:** `npm run craft` (`ops/qa/craft/config.mjs`). `inspector`, `inspector-overview`, `changes-review`, `review-comments` and `files-context` are enforced; keep them green. `keyboard-motion` is a report until E1.

**Lessons from Phase D:**
- A worktree's `node_modules` can go stale against `main`. Run `npm ci` and re-link `@luka-ai-hub/*` before trusting a typecheck error from a package you didn't touch.
- Craft checks share one browser profile. Clear the `luka_hub_*` localStorage keys a check depends on at its start and at its end.
- The QA hub's Claude CLI is unavailable, so Health reports it. Stub `/api/telemetry` with `page.addInitScript` when a check needs every agent available.
- A click dispatched from page script has `detail: 0`, which looks like the keyboard. Send a `MouseEvent` with `detail: 1` when a check needs a pointer click.

**Goal:** the app follows the system's accessibility settings on the Mac, the iPhone and the web, and keyboard focus is always visible. One PR, or two if the native half grows big:
- **Flags:** `data-reduce-motion`, `data-reduce-transparency`, `data-increase-contrast` and (iPhone) `data-cross-fade` on `<html>`.
  - On the web they come from the media queries.
  - In the shells they come from the native settings: `NSWorkspace.accessibilityDisplayShould…` with its change notification on the Mac, `UIAccessibility` with its notifications on the iPhone.
  - Each change reaches the page within 1 s, without a reload.
- **Reduce Transparency:** no computed `backdrop-filter` anywhere, the sidebar on solid `surface-sidebar`, and native glass off.
- **Increase Contrast:** rings switch to `text-tertiary` (≥ 3:1), dividers become visible, companion pills get a 1 px solid outline.
- **Focus ring:** 2 px `accent-text` at a 2 px offset, ≥ 3:1 against every colour next to it, in dark and light. No focused element is ever fully hidden by sticky UI.
- **Reduce Motion:** go beyond the CSS. Translate and scale go to 0, press shows a background change instead, and haptics stay. Spring curves belong to the feel session: if E1 hasn't merged, use the existing tokens and don't tune springs.

**Done means:**
- Attributes update within 1 s of a settings change on the Mac and the iPhone. Record it, or show the native setting flipping in a short recording.
- With Reduce Transparency on, no element has a computed `backdrop-filter`. Make this a craft check that sets the attribute.
- The focus ring measures 9.4:1 on canvas and ≥ 3:1 against adjacent colours in both themes. Add a craft check that tabs through the main surfaces and checks the ring is visible and not covered (SC 2.4.11).
- Before/after shots at 1440 and 390 px, dark and light, with each flag on (`npm run craft:gallery`).
- Ledger U22 is set to `built`, `docs/ui-spec.md` has an accessibility section, and the craft notes the slice settles are marked resolved.

Then post the phase gallery in a hub thread, write the Phase F kickoff into this plan (F4 and F5 belong to the iPhone session; F1–F3 and F6 are Phase F proper), update `STATE.md`, and finish with "Finalized" or the exact next moves.

Ask Luka (interactive questions, recommended option first) only about decisions ADR 0048 and the report don't cover. For example: whether Increase Contrast also thickens the focus ring, or whether the web build reads `prefers-reduced-transparency` where a browser supports it.

## Phase F kickoff: native Mac chrome and the Live Activity (copy everything below the line into a new Claude Code session in this repo)

---

You're starting Phase F (native) of the premium craft redesign of Luka Hub: the React web app in `apps/web`, wrapped by the Mac app in `apps/mac` and the iPhone app in `apps/ios`. Phases A to E are built. Phase F proper is **F1, F2, F3 and F6** (report slices 26, 27, 28 and the added Live Activity). The iPhone session owns F4 (native composer) and F5 (native sheets and Home root): stay out of the iPhone composer and sheet code. Use what earlier phases left you rather than rebuilding it.

**Read first, in this order:**
1. `AGENTS.md`, `docs/LESSONS.md`, and `docs/adr/0048-premium-craft-redesign.md` (decision 16 holds the Phase E choices).
2. In `docs/ideas/2026-12-11-premium-craft-execution-plan.md`: the "How every phase session works" rules, the focused-sessions table and the Phase F table.
3. In `docs/research/2026-12-11-ux-premium-craft/text.md`: section 6 (the Mac checklist, items 5–9 on menus, toolbar, drag region and materials), section 4.4 (materials and glass), and slices 26–28 in section 7 Phase F with their acceptance checks.
4. `docs/ui-spec.md`, especially "Accessibility modes and the focus ring": F3's vibrancy has to switch off under Reduce Transparency.
5. **Luka's craft notes, before anything else you change.** With the hub running, open `GET /api/findings?invariant=craft`. Act on the ones about menus, the window, the sidebar or the iPhone lock screen, and say in the PR which notes a slice settles.

**What exists today:**
- **Mac shell:** one file, `apps/mac/Sources/main.swift` (about 1,400 lines). The page talks to it through `window.webkit.messageHandlers.lukaMac` (`theme`, `firstPaint`, `notify`, `craftSnapshot`, …) and the shell calls back with `evaluateJavaScript` (`__lukaDeepLink`, `__lukaNewThread`, `__lukaToggleInspector`, `__lukaToggleSidebar`). The main menu is built in `setupMainMenu`; D1 added View → Show Inspector, B5 File → New Thread. The window is titled with `titlebarAppearsTransparent` and no separator; there is no `NSToolbar` and no native drag strip.
- **Commands:** the web command palette (`CommandPalette.tsx`, ⌘K) is the list F1 mirrors into `NSMenu`. Keep one source of truth: send the palette's command list over the bridge, don't hand-copy it into Swift.
- **Accessibility flags:** `NativeA11y` in `main.swift` reads Reduce Motion, Reduce Transparency and Increase Contrast and pushes them to the page (`window.__lukaSetNativeA11y`). F3's `NSVisualEffectView`/`NSGlassEffectView` must read the same `accessibilityDisplayShouldReduceTransparency` and go solid `surface-sidebar` when it is on. The web side already makes every surface solid under `data-reduce-transparency`.
- **iPhone shell:** `apps/ios/LukaHub` (`HubWebView.swift`, `AppBridge.swift` with `lukaApp` commands `haptic`, `theme`, `needsYou`, `notify`, …). Run status per thread comes from `threadStatuses` in `GET /api/runs/active` and `GET /api/needs-you` (A5, B2), which F6's Live Activity should read. The app has no widget extension yet; F6 adds one (ActivityKit) to `apps/ios/project.yml`.
- **Craft gate:** `npm run craft` (`ops/qa/craft/config.mjs`; `--only a,b` runs a subset). `a11y-modes` and `focus-ring` are enforced and every Phase D check stays enforced. Native menus and the Live Activity can't be seen headless; prove them with unit tests on the logic plus a short recording, and say what was not seen.
- **Launch probe:** `node ops/qa/launch-probe.mjs --runs 10` after any change to `apps/mac` (0 flash frames, median reveal about 290 ms at the end of Phase E).

**Lessons from Phase E:**
- The iPhone app can't load a plain-http QA hub: App Transport Security blocks it. To check a web change inside the simulator, add `NSAllowsLocalNetworking` to the **scratch build's** `Info.plist`, re-sign it with `codesign -f -s -`, install it, and point it at the QA hub with `xcrun simctl spawn booted defaults write com.kljajicluka.lukahub hubURL http://127.0.0.1:PORT`. Never commit that key.
- `xcrun simctl ui booted increase_contrast enabled` flips a real accessibility setting in the simulator; screenshots before and after show the page react live. The Mac's settings can only be flipped by Luka in System Settings.
- Headless Chrome fires a `change` event when the emulated `prefers-contrast` flips but not for `prefers-reduced-motion`: test Reduce Motion by loading the page with it on.
- A Tailwind `w-0.5` measured 1.625 px in the QA browser. Size a ring or line that a check measures with the token (`w-[var(--focus-ring-width)]`), not the spacing scale.
- A Bash line that loops over `${(k)parameters[(I)GIT_CONFIG_*]}` to unset variables is refused by the safety check. Check with `env | grep` and use `env -u NAME` instead.

**Goal:** make the Mac app behave like a native Mac app in its menus, window and sidebar, and put a running task on the iPhone lock screen. One PR per slice, in this order:
- **F1: native menus and context menus.** Every palette command gets an `NSMenu` item with its shortcut, from a command list the page sends over the bridge (so the two never drift); right-click lists use `NSMenu` through the bridge; Help-menu search finds commands; no command fires twice (the web key handler stands down when the menu handled it).
- **F2: window chrome and drag region.** A `.unified` toolbar or a native drag strip, so dragging any empty pixel in the top 52 px moves the window and double-click follows System Settings; a traffic-light inset CSS variable so nothing overlaps the traffic lights at any width; native sidebar and inspector toggles.
- **F3: native sidebar container with vibrancy (2–3 PRs).** An `NSSplitViewController` sidebar item hosting a transparent web view, native collapse animation and material, state sync between the web views under 50 ms, added memory ≤ 150 MB. Solid under Reduce Transparency. Start with a spike PR that measures memory and sync before committing to the design; ask Luka if the numbers miss.
- **F6: iPhone Live Activity.** The current step, elapsed time and the Needs-you state, with a tap that opens the thread. Local updates while the app runs; remote updates wait for APNs (say so in the PR).

**Done means:**
- 100 % of palette commands have a menu item with the right shortcut, a test proves the menu list equals the palette list, and no command fires twice.
- Dragging the top 52 px moves the window, double-click zooms or minimises as System Settings says, and nothing overlaps the traffic lights from 420 px to full width (shots at 420, 1024 and 1440 px).
- The native sidebar collapses with the system animation, sync stays under 50 ms, memory grows ≤ 150 MB, and the sidebar goes solid with Reduce Transparency on (recorded).
- A run on the iPhone shows a Live Activity that updates its step and elapsed time, turns amber on Needs you, and opens the thread on tap (recorded in the simulator).
- `node ops/qa/launch-probe.mjs --runs 10` shows 0 flash frames after every Mac PR.
- Every PR has before/after shots at 1440 and 390 px, dark and light (`npm run craft:gallery`), and a recording where motion changes.
- Ledger rows U26–U28 (and the Live Activity's row, added if missing) are updated, `docs/ui-spec.md` reflects the native chrome, and the craft notes a slice settles are marked resolved.

Then post the phase gallery in a hub thread, write a short "after the redesign" note into this plan (what is left, which checks are still reports), update `STATE.md`, and finish with "Finalized" or the exact next moves.

Ask Luka (interactive questions, recommended option first) only about decisions ADR 0048 and the report don't cover. For example: whether F2 uses a real `NSToolbar` or a drag strip under the web toolbar, or whether the Live Activity shows the agent's name.

## Companion behaviour kickoff (done 2026-12-11 in #149; kept for the record)

---

Build the behaviour half of slice E5 of the premium craft redesign (ADR 0048 decision 7, ADR 0049, ledger row U24, report section 5.5). Phase C's C4 (waiting timeline) must be merged first; check with `gh pr list --state merged --search "C4"` and stop if it is not.

What exists (by Claude Code, 2026-12-11):

- The look: Soot v2 in the pixel rig with a `sitting` state that nothing sets yet (`apps/web/src/mascot/rig/`, `docs/ui-spec.md` "Companion v2").
- The rules as pure, tested functions in `apps/web/src/utils/companionPolicy.ts` (`offerCompanionEvent`, `flushCompanion`, `nextCompanionWake`, `companionShouldSit`, `parseCompanionMode`, key `hub.companion.mode`). Nothing imports it yet.

Build, in one PR on `feat/craft-companion-behaviour`:

1. In `apps/web/src/components/LivingBuddy.tsx`, replace the current narration with the policy: turn run events (started, phase change, needs you, failed, done) into `CompanionEvent`s with pill text built from the event, feed keystrokes from the composer as `lastKeystrokeAt`, and set one timer for `nextCompanionWake`.
2. Show the `sitting` state when `companionShouldSit` is true and the run is not waiting on Luka.
3. Settings → Companion: On / Quiet / Off, stored under `hub.companion.mode`; Off hides the companion. A context menu item "Hide for this session".
4. VoiceOver hears only pills with `announce: true` (a polite live region); the sprite itself stays hidden from it.
5. Tests: a recorded five-minute busy run shows at most 12 pills, none while typing; Quiet shows only Needs you, Done and Failed.
6. Measure web-process CPU with the window in the background (target ≤ 1%) and say how it was measured.
7. Set ledger row U24 to `built`, update `docs/ui-spec.md`, add before/after shots with `npm run craft:gallery`, run `node ops/qa/checks.mjs`.

Ask Luka (interactive questions, recommended first) before changing the 30 s rate limit or the 12 s sit time.

## After the redesign (2026-12-12)

What is still open now that F4 and F5 are merged:

- **Home on the iPhone is still web.** A native `NavigationStack` with a native list (back-swipe, large titles) is the report's phase 2 and is not built (ADR 0048 decision 20).
- **More sheets can go native with one hook call each** (`useNativeSheet`): the auto-run supervisor, the review sheet, the diff drawer, quick actions.
- **The iPhone simulator tests run by hand:** `node ops/qa/iphone-sim.mjs` needs Xcode and a simulator, so CI does not run them. Run it after any change in `apps/ios` or to the composer and sheet bridges.

- **Live Activity from the hub (U31).** It stands still about 30 s after the app leaves the screen. To keep it moving, the hub has to send updates through APNs: a push key from Luka's Apple Developer account, `pushType: .token` in `RunActivityController`, and a sender in the hub that reuses the Lock Screen rules of `runActivity.ts`.
- **File cards (U14):** generating, done and missing in the thread and Files list. `ops/qa/scripts/file-cards.mjs` checks the swap for all four kinds, Reduce Motion and a missing file after a content request.
- **Long threads (U12):** newest viewport first, older rows in batches. `thread-open` enforces the 500 ms budget (88, 79 and 71 ms on CI), full mount, long tasks, reader shift and immediate rail and keyboard jumps.
- **The native probes run by hand.** `native-probe`, `sidebar-probe` and `launch-probe` need a Mac with a window server, so CI does not run them. Run all three after any change in `apps/mac`.
- **The native sidebar is a second document.** Find in page, Craft Lab and point-and-note see the page only, not the sidebar.
- **Only Luka can check:** dragging the sidebar's divider, the material over his own desktop in light mode, Reduce Transparency from System Settings, and everything a real iPhone adds (haptics, sounds, the Live Activity on his Lock Screen).
