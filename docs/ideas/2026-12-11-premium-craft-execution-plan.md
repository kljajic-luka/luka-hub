# Premium craft redesign: execution plan and phase kickoffs

- Date: 2026-12-11
- Agent: Claude Code
- Decisions: [ADR 0048](../adr/0048-premium-craft-redesign.md)
- Report: [docs/research/2026-12-11-ux-premium-craft/](../research/2026-12-11-ux-premium-craft/ledger.md). Full text in `text.md`; slice N of its section 7 is ledger row `U` + N.
- Status: Phase A ready to start. Nothing built.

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

Kickoff: not written yet (Phase A writes it).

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
