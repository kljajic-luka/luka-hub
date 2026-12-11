# Premium craft: what makes an AI agent workspace feel premium and clear in 2026

- Report date: 2026-12-11
- Decisions: [ADR 0048](../../adr/0048-premium-craft-redesign.md)
- Checked against code: 2026-12-11
- Note: rows follow the report's ranked backlog (section 7), slice N = `U` + N.

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| U01 | Colour tokens v2: OKLCH dark/light scale hued to the iris accent, fill and text accent tones (slice 1) | built | `apps/web/src/styles.css#--color-surface-canvas`, `ops/qa/craft/tokens.mjs#export function contrastMatrix`. OKLCH `@theme static` tokens, components moved to token utilities, accent split into fill and text, amber reserved for Needs you; the craft gate enforces the contrast matrix and no colour at rest (ADR 0048 A1). |
| U02 | Type, spacing and radius tokens: system-ui on Apple's 13/16 scale, tabular numbers, concentric radii (slice 2) | built | `apps/web/src/styles.css#--text-caption`, `apps/web/src/styles.css#--radius-xs`, `ops/qa/craft/lint.mjs#weight-shift`. System font, Mac and iPhone type scales, tabular UI figures, 68ch reading measure, radius scale; the craft gate rejects arbitrary sizes, radii and weight shifts and counts webfont requests (ADR 0048 A2). |
| U03 | Mac conventions in CSS: default cursor, non-selectable chrome, hover gating, no keydown beep (slice 3) | built | `apps/web/src/utils/macKeys.ts#export function wouldBeep`, `apps/web/src/styles.css#cursor: default`, `ops/qa/craft/browser.mjs#export function selectAllTextInPage`. Arrow cursor, selectable message content only, hover only on ghost controls and fine pointers, stray keys swallowed; the craft gate checks all three (ADR 0048 A3). |
| U04 | Launch without a flash: inline background, transparent web view, reveal on firstPaint (slice 4) | built | `apps/web/src/utils/firstPaint.ts#export function postFirstPaint`, `apps/mac/Sources/main.swift#windowOcclusionDetectionEnabled`, `ops/qa/launch-probe.mjs#launch-probe`. Inline canvas background, window and web view hidden until the page paints; 10 cold Mac launches with 0 light frames, median 300 ms (ADR 0048 A4). iPhone not yet checked on a device. |
| U05 | Five-state thread status model (Working, Needs you, Done-unreviewed, Error, Idle) (slice 5) | built | `apps/server/src/threadStatus.ts#export function nextThreadStatus`, `apps/server/src/threadStatusStore.ts#CREATE TABLE IF NOT EXISTS thread_status`, `apps/web/src/utils/seenFor.ts#export function watchSeenFor`. Derived from run start/end and the saved reply, persisted, restart turns Working into Error, served with active runs; plan or question waits are always Needs you; Done–unreviewed clears after the footer is visible 1 s (ADR 0048 A5). The status slot glyphs are built in B1 (U06); project bubbling in B2 (U07). |
| U06 | Sidebar rows v2: no per-project icons, type hierarchy, status slot, trailing meta (slice 6) | built | `apps/web/src/components/SidebarThreadList.tsx#export function StateGlyph`, `apps/web/src/utils/sidebarGroups.ts#export function threadStateOf`, `ops/qa/craft/config.mjs#"sidebar-row-height": { mode: "enforce"`. 28 px rows (44 px on touch) with a 12 px status slot: grey ring spinner, amber dot, white dot, red `!`, none; title 600 for Needs you and Done–unreviewed; elapsed or relative time, ⋯ on hover, full title and detail in the native tooltip; status only from `threadStatuses`; project letter tiles removed, optional 6 px colour dot (`PATCH /api/workspaces/:id {color}`); the craft gate enforces 28 px (ADR 0048 B1). |
| U07 | Needs you and Running rows, state bubbling, next-needing-you shortcut, Dock badge (slice 7) | built | `apps/web/src/utils/needsYou.ts#export function statusQueues`, `apps/server/src/needsYou.ts#export function listNeedsYou`, `apps/web/src/components/HomeStatusLists.tsx#export function HomeStatusLists`. Needs you and Running rows on top of the sidebar and Home, state bubbling to closed projects, ⌘⌥A, Dock and iPhone badges from `threadStatuses` (ADR 0048 B2). The menu bar shows the count and a Needs-you dropdown that opens a thread in one click and answers plan approvals and short single-choice questions without opening the app (`apps/server/src/needsYou.ts#export function quickChoices`, B3). |
| U08 | Sidebar behaviours: pinned, aging, archive, filter, resizable width, auto-hide (slice 8) | open | Adopted in ADR 0048 (Phase B), not built. |
| U09 | First-run and empty states with a learning cue and one primary action (slice 9) | open | Adopted in ADR 0048 (Phase B), not built. |
| U10 | Turn anatomy: Thought for Ns, folded activity group, edit chips, run footer, density toggle; prose never folded (slice 10) | partial | `apps/web/src/components/ThinkingActivityPanel.tsx#export function ThinkingActivityPanel`, `apps/web/src/utils/finishedStamp.ts#export function finishedLine`. A collapsible thinking/tool panel and a finished-time line exist. Missing: the fixed anatomy, Explored/Ran summary, edit chips, Worked-for footer, Summary/Normal/Verbose toggle (ADR 0048, Phase C). |
| U11 | Streaming pipeline: Streamdown, word buffer flushed per frame, memoized finished turns (slice 11) | open | Adopted in ADR 0048 (Phase C), not built. |
| U12 | Scroll pinning with Jump to latest and content-visibility on old turns (slice 12) | partial | `apps/web/src/hooks/useThreadScrollLock.ts#export function useThreadScrollLock`. The thread already keeps its scroll position. Missing: stick-to-bottom that stops on any upward scroll, Jump to latest pill, content-visibility on finished turns (ADR 0048, Phase C). |
| U13 | Waiting timeline (1 s status line, 10 s timer, 60 s stall notice) and completion notifications when away (slice 13) | open | Adopted in ADR 0048 (Phase C), not built. |
| U14 | Question, approval, file and summary cards with keyboard answers and reserved heights (slice 14) | open | Adopted in ADR 0048 (Phase C), not built. |
| U15 | Queue, steer, stop in the composer with fixed control positions (slice 15) | open | Adopted in ADR 0048 (Phase C), not built. |
| U16 | Inspector shell: resizable, per-project persistence, Show Inspector shortcut (slice 16) | open | Adopted in ADR 0048 (Phase D), not built. |
| U17 | Session overview cards: Changes, Files, Context, Health (slice 17) | open | Adopted in ADR 0048 (Phase D; replaces the Brain/Outputs/Changes/Status tabs), not built. |
| U18 | Changes drill-in part 1: Last turn / All / Branch scopes, per-file collapse, viewed count (slice 18) | partial | `apps/web/src/components/DiffDrawer.tsx#export function DiffDrawer`. A diff drawer exists. Missing: scopes, viewed count, wide pane, split view on wide panes (ADR 0048, Phase D). |
| U19 | Changes drill-in part 2: stage or revert per hunk, batched line comments sent with Cmd-Enter (slice 19) | open | Adopted in ADR 0048 (Phase D), not built. |
| U20 | Files and Context drill-ins: files by run, context meter by category, editable loaded memory (slice 20) | open | Adopted in ADR 0048 (Phase D), not built. |
| U21 | Motion tokens v2 with springs from duration and bounce; keyboard actions never animate (slice 21) | open | Adopted in ADR 0048 (Phase E; replaces the ADR 0023 tokens), not built. |
| U22 | Accessibility bridge: Reduce Motion, Reduce Transparency, Increase Contrast flags; focus ring (slice 22) | partial | `apps/web/src/styles.css#@media (prefers-reduced-motion: reduce)`. Reduce Motion cross-fades exist. Missing: native Reduce Transparency and Increase Contrast flags over the bridge, focus ring spec (ADR 0048, Phase E). |
| U23 | Haptic map v2: documented meanings, prepare at touch-down, rate limit (slice 23) | partial | `apps/web/src/utils/haptics.ts#export function hapticFor`, `apps/web/src/craft/haptics.json#run-done`. Haptics go to the iPhone app over the bridge; named events map to kinds in `craft/haptics.json`, tunable in the Craft Lab (ADR 0048 A6). Missing: documented meanings, prepare at touch-down, rate limit, Mac alignment haptic (Phase E). |
| U24 | Companion v2: event-only pills, rate limit, sits on long runs, On / Quiet / Off (slice 24) | partial | `apps/web/src/components/LivingBuddy.tsx#export function LivingBuddy`. The companion lane exists (ADR 0023). Missing: event-only narration, rate limit, idle sit, On/Quiet/Off (ADR 0048, Phase E). |
| U25 | App icon in Icon Composer: companion head on an iris field with an amber eye (slice 25) | open | Adopted in ADR 0048 (Phase E; agent draws 3 variants, Luka picks), not built. |
| U26 | Native menus and context menus for every command (slice 26) | open | Adopted in ADR 0048 (Phase F), not built. |
| U27 | Window chrome: unified toolbar, drag region, traffic-light inset (slice 27) | open | Adopted in ADR 0048 (Phase F), not built. |
| U28 | Native sidebar container with vibrancy hosting web content (slice 28) | open | Adopted in ADR 0048 (Phase F), not built. |
| U29 | Native iPhone composer (slice 29) | open | Adopted in ADR 0048 (Phase F), not built. |
| U30 | Native iPhone sheets with detents and Home root (slice 30) | partial | `apps/web/src/utils/sheetDrag.ts#export function shouldDismissSheet`. Web bottom sheets with swipe-to-close exist. Missing: native sheets with detents and the Home list root (ADR 0048, Phase F). |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Safari has no `prefers-reduced-transparency`; `corner-shape` and `interpolate-size` are Technology Preview only | 2026-12-11 | 2027-06-30 |
| WKWebView `requestAnimationFrame` may be capped at 60 Hz (WebKit bug 173434 open) | 2026-12-11 | 2027-06-30 |
