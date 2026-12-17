# 0048. Premium craft redesign: legible agent status, calm visuals, native frame

- Date: 2026-12-11
- Status: Accepted, nothing built yet
- Deciders: Luka (12 interactive answers across three brainstorm rounds), Claude Code
- Builds on: `docs/ui-spec.md` ("Quiet Studio"), ADR 0023 (motion tokens, haptics, companion lane), ADR 0029 (native craft), ADR 0043 (thread UX and artifact viewer)
- Research: [Premium craft report](../research/2026-12-11-ux-premium-craft/ledger.md) (ledger rows `U01`–`U30`)
- Execution plan and Phase A kickoff: [docs/ideas/2026-12-11-premium-craft-execution-plan.md](../ideas/2026-12-11-premium-craft-execution-plan.md)

## Context

Luka finds the Mac and iPhone apps not premium yet: a weak app icon, a sidebar with a decorative icon per project, a thread whose output, feedback and colours feel unpolished, an inspector (Brain / Outputs / Changes / Status) without clear structure, and screens a first-time user can't read. The Deep Research report (2026-12-11) found that admired agent apps win on **legibility of delegated work** (what is working, what needs me, what changed) and on **native conventions in the frame**, more than on decoration. It proposes OKLCH tokens, a five-state thread status, a fixed turn anatomy, an inspector of summary cards, motion and haptic maps, a native-feel checklist, an icon built from the companion, and a ranked backlog of 30 one-day slices with acceptance checks.

## Decisions

### How the work runs

1. **One session per phase.** The report's six phases (A foundations, B clarity, C thread and waiting, D inspector, E feel/accessibility/identity, F native) each get a kickoff prompt. The session ships one small PR per slice and ends by writing the next phase's kickoff into the execution plan.
2. **Report order.** Phases ship A → F. Tokens and the status model come first because every later screen uses them.
3. **Proof: a craft gate plus a gallery.** The report's acceptance checks become `npm run craft`, run in CI: contrast matrix for every text token × surface, no running animations after keyboard actions, 0 px shift of the first visible line while streaming, sidebar row height, a token lint against ad-hoc colours and radii. Every slice PR also carries before/after screenshots (and a short recording for motion) at Mac 1440 px and iPhone 390 px, dark first, light checked.
4. **Feedback while building: Craft Lab and point-and-note.** Craft Lab is a hidden panel in the app (Mac and iPhone) with live controls for colour tokens, springs, press scale and haptic types; Save turns the values into a token-file PR. Point-and-note: hold a key (long-press on iPhone) and click any element to leave a note; it captures a screenshot plus the component name and becomes a finding that the next phase session reads first.

### Design decisions (the report's open questions)

5. **Inspector:** a Session overview of four summary cards, **Changes · Files · Context · Health**, each opening a detail view; Changes opens in the inspector at its standard width (amended 2026-12-17: it first opened a wide diff pane, half the window; Luka asked for one standard width). It starts closed.
6. **Minimum OS:** macOS 26.2 and iOS 26.2 (`field-sizing`, invoker commands, `scrollend`, Navigation API).
7. **Companion:** on by default, narrating real events only (started, phase change, needs you, failed, done), about one pill per 20–30 s, sitting still on long runs, with On / Quiet / Off in Settings. It becomes the icon motif.
8. **iPhone navigation:** a Home list (Needs you, Running, Projects) is the root; the drawer stays as a secondary edge swipe; a native `NavigationStack` comes in Phase F.
9. **Accepted as a set:** no per-project icons (an optional 6 px colour dot instead); "Working" is a neutral grey spinner and amber is reserved for "Needs you"; cool iris-tinted greys (hue 285, chroma ≤ 0.01); Normal transcript density by default (thinking and exploration folded, prose and edits visible, prose never folded); the unit of work stays "Threads"; a Scratch project holds projectless threads; the Mac sidebar becomes a native split-view container hosting web content.
10. **App icon:** the session draws three SVG layer variants of the companion head on an iris field with an amber eye, renders them at 16, 32 and 1024 px in all six appearances on a mock Dock beside Claude, Codex and Cursor; Luka picks one and drags the layers into Icon Composer (one short manual step).
11. **Native scope (Phase F) as the report says:** Mac native menus and context menus, window chrome and drag region, sidebar container with vibrancy; iPhone native composer, native sheets with detents, Home root. Thread, inspector content and diffs stay web.
12. **Beyond the report:**
    - **Menu bar "Needs you":** the existing Mac menu bar item shows the Needs-you count and a dropdown of waiting threads with Open and one-click answers for simple approvals (Phase B, after the status model).
    - **iPhone Live Activity:** a long run shows its current step and elapsed time on the Lock Screen and Dynamic Island, and a Needs-you state with tap to open (Phase F). Remote updates need APNs; until the app has them, it updates while the app runs and for about 30 s after it leaves the screen. Luka, 2026-12-12: the Lock Screen may show the thread title, project, step and time, never prompt text, code or the question itself.
    - **Sound design:** three tiny optional sounds (sent, needs you, done), off by default, on the same events as haptics (Phase E).

13. **Focused sessions (added 2026-12-11):** the icon and mascot (E5, E6), motion/haptics/sound (E1, E3, E4) and iPhone typing and sheets (F4, F5) are built in their own sessions on Fable 5.2, not inside the phase sessions. Phases still run one at a time. See "Focused sessions" in the execution plan.

14. **Phase C decisions (Luka, 2026-12-11):**
    - **Density (⌃O) is per thread.** Each thread remembers Summary, Normal or Verbose; new threads start Normal.
    - **iPhone and Mac notifications:** Needs you and failed always notify. Done notifies only for runs over 60 s. Nothing notifies while Luka is looking at that thread.
    - **⌘⏎ while an agent runs** stops it, then sends the message at once (⏎ alone queues it).

15. **Phase D decisions (Luka, 2026-12-11):**
    - **Amended by [ADR 0058](0058-changes-review.md).** Changes opens on This thread, with Uncommitted beside it and Last turn and Branch under More. The earlier Last turn default is gone (slice 3, 2026-12-12).
    - **Per-hunk Revert doesn't ask first.** It reverts at once and offers Undo for about 8 s, which re-applies the hunk.
    - **The Context bar measures what it can, estimates the rest, and always adds up.** The hub measures instructions and memory from the files it injects. Tools and files read are marked estimates (≈). Conversation is what remains, so the categories always sum to the meter's %.
    - **"Learned this session" is a server journal of every hub memory write**, with each file's previous content. That covers panel edits, STATE.md, ideas, ADRs, decisions, lessons, captures and approved review items. Undo restores the previous content and refuses when the file changed since.
16. **Phase E (E2) choices (Claude Code, 2026-12-11; recorded as defaults for Luka to confirm):**
    - **A flag is on when either source says so:** the media query or the native setting. The web build also reads `prefers-reduced-transparency` where a browser supports it; Safari doesn't, so the shells send it.
    - **Increase Contrast keeps the focus ring at 2 px.** It already measures ≥ 5.38:1 next to every control; the setting strengthens rings and dividers instead.
    - **Reduce Motion keeps colour and opacity fades** (160 ms) and snaps size, position and scale, as report 4.7 says; a press shows `surface-selected` instead of shrinking.
    - **Focus is never fully hidden:** a small script scrolls a keyboard-focused element out from under sticky UI, rather than padding every scroller.

17. **Phase F (F1, F2) choices (Claude Code, 2026-12-11; recorded as defaults for Luka to confirm):**
    - **Menu bar:** File, Edit, View, Go, Agent, Window, Help. The menus own every ⌘ shortcut; the page keeps ⌃O, which macOS text editing would otherwise take in a field.
    - **Title bar:** real traffic lights and two native glass buttons (sidebar, inspector); the page draws the rest of the 52 pt. The toolbar itself holds nothing: any item in it, a flexible space included, catches presses meant for the page.
    - **Native toggle buttons animate, menu items and shortcuts are instant** (P3, P7).
    - **Native sidebar (F3): one page, two windows.** The report planned a second web view kept in sync with the first. Instead the page opens the sidebar as a child window that the shell places inside the native sidebar item; React renders into it as a portal. Same process, same state, nothing to sync: 1 to 11 MB more memory and at most 6 ms apart, against limits of 150 MB and 50 ms. The page's own web view stays as wide as the window, under the sidebar, so its layout rules still read the window's width.
    - **Material:** the standard `.sidebar` material behind the window, with 70 % of `surface-sidebar` over it, so grey text keeps 4.5:1 on light and dark wallpapers; solid under Reduce Transparency.
    - **On by default** (Luka, 2026-12-12: yes if every check passes, and keep a way back): View → Use Native Sidebar. Collapsed, it is gone rather than a 56 px icon rail.

18. **iPhone composer (F4) choices (Luka's four, then Claude Code's defaults for him to confirm, 2026-12-12):**
    - *Luka:* one row with ＋, field, mic and send; model, mode and the rest in the ＋ menu; Return sends, with a clear way to add a line; send becomes stop or queue while a run works.
    - **The bar is a remote control, not a second composer.** Queue, steer, stop, drafts, Tidy and voice stay in the page; the app draws the row and the keyboard. One behaviour on every platform, and an old app or an old hub falls back to the web composer by itself.
    - **Stop on an empty field, Queue once there is text.** "Stop the run" and "Stop and send now" are also in the ＋ menu, so stopping never needs the text deleted.
    - **No Attach item:** the hub has no attachments to attach yet.
    - **The keyboard never rises by itself,** except after Edit on a queued chip and edit-and-resend.
    - **Pocket mode stays in the palette,** not in the ＋ menu.
    - **The field is a UIKit text view inside the SwiftUI row:** SwiftUI's field can't tell an input method's Return from a real one.
    - **The page's form is hidden, not extracted from `App.tsx`;** only the new logic lives in its own files.
    - **No native haptic prepare at touch-down for the bar's send;** the page's haptic map still fires on send, stop and queue.

19. **iPhone sheets (F5) choices (Claude Code, 2026-12-12; defaults for Luka to confirm):**
    - **One page, two web views,** as for the Mac sidebar (decision 17). The report planned a second copy of the app at a route. Instead the page opens a child window that the app shows in the sheet, and React renders into it as a portal: same process, same state, nothing to sync, and the content is painted in 130–150 ms (limit 200 ms).
    - **Inspector at half height, file previews at full height.** Half height leaves the thread usable; a preview needs the room.
    - **A swipe closes everything in the sheet,** not only the top layer: one gesture, one result.
    - **Solid sheet surface** (`surface-sidebar`), not Liquid Glass behind the content: grey text keeps its contrast over any thread.
    - **Other sheets stay web for now** (auto-run supervisor, review sheet, diff drawer, quick actions): each can move with one hook call when wanted.
    - **A dialog in the page hides the sheet until it closes,** rather than showing behind it.

20. **iPhone Home root (F5) choices (Luka's, then Claude Code's defaults for him to confirm, 2026-12-12):**
    - *Luka:* back in the last thread if he left under about ten minutes ago, otherwise Home with Needs you at the top; a notification always opens its thread; Home is the root and the drawer stays as the secondary way.
    - **Home stays web.** A native `NavigationStack` and `List` (the report's phase 2) is not built: the web Home already has the lists, and the native parts that mattered (composer, sheets) are done.
    - **"Left" is when the app goes to the background.** The rule is the same warm or after a kill. An app killed while in front (a crash) reopens the last thread.
    - **The rule is the iPhone app's only;** browsers and the Mac app keep opening the last thread.
    - **The project picker is a sheet from Home's project rows,** half height, Needs-you threads first. The header's title button still opens the palette.
    - **Search on Home is a field that opens the palette,** below Needs you and Running, phone widths only.
    - **The drawer keeps its button; no new edge-swipe gesture was added,** so it cannot fight the system's back swipe or the sheet.

## Consequences

- Every phase is reviewable on its own and the app keeps working between PRs; no big-bang branch.
- `npm run craft` becomes part of the pre-push checks (`AGENTS.md` rule 7) once Phase A lands it.
- The ledger rows `U01`–`U30` move from `open` to `partial`/`built` as slices ship; each slice PR updates its row.
- New dependencies are expected and allowed for this work: `motion` (springs with `visualDuration`/`bounce`), `streamdown` (incremental Markdown, replacing `react-markdown` in the thread), `use-stick-to-bottom`.
- `docs/ui-spec.md` is superseded section by section as tokens and surfaces change; each phase updates it.
- Risks: App.tsx is ~5,200 lines, so phases should extract the surfaces they touch rather than grow it; WKWebView may cap JS animation at 60 Hz, so motion stays on `transform`/`opacity`; Live Activity remote updates depend on APNs, which the app doesn't have yet.
