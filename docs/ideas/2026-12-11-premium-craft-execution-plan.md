# Premium craft redesign: execution plan and phase kickoffs

- Date: 2026-12-11
- Agent: Claude Code
- Decisions: [ADR 0048](../adr/0048-premium-craft-redesign.md)
- Report: [docs/research/2026-12-11-ux-premium-craft/](../research/2026-12-11-ux-premium-craft/ledger.md). Full text in `text.md`; slice N of its section 7 is ledger row `U` + N.
- Status: Phase A built (PRs #120, #121, #122, #124, #125, #126, #127 and the A7 PR). Phase B ready to start; its kickoff is at the end.

## How every phase session works

1. Read `AGENTS.md`, `docs/LESSONS.md`, ADR 0048, this plan, and the report sections the phase names (`docs/research/2026-12-11-ux-premium-craft/text.md`). Read any point-and-note findings first (once Phase A has built them).
2. One branch and one PR per slice, `<type>/craft-<slug>`, auto-merge as `AGENTS.md` rule 7 says. Small PRs; the app works after each.
3. Every PR: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and from slice A1 on `npm run craft`. The PR body carries before/after screenshots at Mac 1440 px and iPhone 390 px (dark first, light checked) from the QA kit (`ops/qa/shots.mjs`), plus a short recording when the slice changes motion.
4. Update the slice's ledger row (`U..`) to `partial` or `built` with a `path#text` reference, and update `docs/ui-spec.md` where the slice changes it.
5. Extract the surface you touch out of `apps/web/src/App.tsx` (about 5,200 lines) rather than growing it.
6. Treat the report's [I] values as starting points. Where a value looks wrong on the real device, change it and say so in the PR.
7. End of phase: post a short gallery in a hub thread (screenshots of every slice), write the next phase's kickoff into this file (replace its "Kickoff: not written yet" line), update `STATE.md`, and say Finalized or list exact next moves.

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

Kickoff: not written yet.

### Phase D: inspector

| # | Slice |
|---|---|
| D1 | Inspector shell [16] |
| D2 | Session overview cards: Changes · Files · Context · Health [17] |
| D3 | Changes drill-in part 1 [18] |
| D4 | Changes drill-in part 2 [19] |
| D5 | Files and Context drill-ins [20] |

Kickoff: not written yet.

### Phase E: feel, accessibility, identity

| # | Slice |
|---|---|
| E1 | Motion tokens v2 with `motion`, keyboard-instant rule, palette instant [21] |
| E2 | Accessibility bridge and focus ring [22] |
| E3 | Haptic map v2 [23] |
| E4 ✚ | Sound design: sent, needs you, done; off by default; same events and rate limit as haptics |
| E5 | Companion v2, On by default, event-only [24] |
| E6 | App icon: 3 SVG layer variants, mock Dock render at 16/32/1024 in six appearances; Luka picks and drags layers into Icon Composer [25] |

Kickoff: not written yet.

### Phase F: native

| # | Slice |
|---|---|
| F1 | Native menus and context menus [26] |
| F2 | Window chrome and drag region [27] |
| F3 | Native sidebar container with vibrancy (2–3 PRs) [28] |
| F4 | Native iPhone composer (2–3 PRs) [29] |
| F5 | Native iPhone sheets and Home root (2–3 PRs) [30] |
| F6 ✚ | iPhone Live Activity: current step, elapsed time, Needs-you state with tap to open. Local updates while the app runs; remote updates wait for APNs. |

Kickoff: not written yet.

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
