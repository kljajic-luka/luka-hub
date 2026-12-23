# Luka AI Hub — Phase 4 UX/UI Blueprint (`docs/ui-spec.md`)

Planned calm Home follows [Workspace B](ideas/2026-12-14-home-workspace/README.md) and [ADR 0067](adr/0067-home-workspace.md), including the scoped Inter and apricot decisions. The shared defaults below continue elsewhere.

Date: 2026-12-06
References: `ADR-0003`, `ADR-0004`, `ADR-0005`

This specification defines the single unified PWA frontend (`apps/web`) served over Tailscale HTTPS across Laptop/Desktop, iPad, and iPhone.

---

## 1. Design System: "Quiet Studio" (revised 2026-12-06)

Supersedes the original "Monochrome Studio" tokens and the per-agent accent colours. The aim is a calm, premium tool: monochrome surfaces, one accent, almost no borders, readable type. Tokens live in `apps/web/src/styles.css`; the palette below is v2 (ADR 0048).

### Proof: the craft gate (ADR 0048)
`npm run craft` checks the design system on every PR (CI step "Craft gate"): the contrast matrix of every text token on every surface it is used on (text ≥ 4.5:1, dots and rings ≥ 3:1, dark and light), a token lint against raw colours and ad-hoc radii in `apps/web/src` (`ops/qa/craft/baseline.json` holds old violations and only shrinks), saturated colour at rest, webfont requests, running animations after keyboard actions, the press scale, the 300 ms motion ceiling, sidebar row height and first-line shift while streaming. Which checks fail the gate is in `ops/qa/craft/config.mjs`; a check for a surface not built yet stays `skip` or `report` until its slice. `npm run craft:gallery -- --slice <name> --publish` takes before/after shots (1440 and 390 px, dark and light) and writes a PR-ready table whose images live on the never-merged `chore/craft-gallery` branch. With `--record`, a script's `record(...)` call adds an animated PNG of the after build for slices that change motion (`ops/qa/apng.mjs` joins CDP frames, no ffmpeg needed); `--agy-replay FILE` lets the Antigravity agent stream a fixture.

### Palette v2: OKLCH, cool iris-tinted greys (ADR 0048 A1, report 4.1)
Tokens are Tailwind v4 `@theme static` variables in `apps/web/src/styles.css`, dark in `@theme`, light overrides in `[data-theme="light"]`. Components use the utilities (`bg-surface-canvas`, `text-fg-2`, `border-hairline`, `bg-accent`, `text-attention`), never raw values; the default Tailwind palette is switched off (`--color-*: initial`), so `text-red-500` does not exist.

| Token (`--color-…`) | Role | Dark | Light |
|---|---|---|---|
| `surface-sidebar` | Sidebar, below the canvas | `oklch(16% .006 285)` #0d0d10 | `oklch(96.2% .003 285)` #f2f2f4 |
| `surface-canvas` | Thread and main background | `oklch(19% .006 285)` #131316 | `oklch(99% .002 285)` #fbfcfd |
| `surface-raised` | Cards, composer, user message, chips | `oklch(22.5% .007 285)` | `#fff` + hairline |
| `surface-hover` / `surface-selected` | Row hover / neutral selection | `25.5%` / `28.5%` | `94%` / `91.5%` |
| `surface-overlay` | Menus, palette, popovers | `oklch(26% .008 285)` | `#fff` |
| `hairline` / `hairline-strong` | 1 px rings where equal surfaces touch | white 7% / 14% | black 8% / 15% |
| `fg` / `fg-2` / `fg-3` | Text: body, meta, timestamps and hints | `94%` / `77.5%` / `68%` | `22%` / `44%` / `50%` |
| `fg-disabled` | Disabled only | `52%` | `68%` |
| `accent` / `accent-hover` | Filled primary button (white `on-accent` label) | `oklch(55.5% .15 282)` / `51%` | `52% .17 282` / `48%` |
| `accent-fg` | Links, accent text, **focus ring** | `oklch(79% .105 285)` | `oklch(48% .17 282)` |
| `accent-tint` | Edit mode, queued chips | accent 16% | accent 16% |
| `attention` / `attention-tint` | **"Needs you" only**: dot, badge, text, pill | `oklch(84% .15 80)` #fdbe45 | `oklch(50% .11 65)` |
| `danger` / `danger-fg` / `danger-strong` | Error dot / error text / filled destructive button | `64% .19 25` / `78% .12 22` / `52% .19 25` | `58%` / `52%` / `52%` |
| `success` / `success-fg` | Tests green, merged | `65% .14 155` / `80% .15 155` | `57%` / `48% .105` |
| `info` | Optional running dot | `66% .15 245` | `55% .15 245` |
| `diff-add-bg/fg`, `diff-del-bg/fg` | Diff lines | success / danger 12% | same |

Rules
- **Colour means state, never decoration (P1).** At rest the only saturated things are the focus ring and amber where something needs Luka; the craft gate's idle check fails anything else (identity art opts out with `data-craft-allow-color`). Done is neutral, a healthy connection is a grey dot, agent marks are monochrome.
- Use `accent` only as a fill; text and rings on any surface use `accent-fg` (the fill is 2.9:1 on `surface-selected`).
- No amber text on a selected row in light mode (4.2:1).
- Every text token passes 4.5:1 and every dot and ring 3:1 on every surface it is used on, in both themes (`npm run craft -- --matrix` prints the table).
- Changed from the report: `accent-hover` darkens to 51% (the report's 60.5% gave a 4.0:1 white label) and light `attention` is 50% (53% gave 4.4:1 on its own tint).
- **Honest health dots (ADR-0005) still apply**: Ready → neutral, Pending/Cooldown → attention only when Luka must act, Rate-limited/Error → danger, Unavailable → `fg-3`. Never show invented quota percentages.

### Type scale (ADR 0048 A2, report 4.2)
The system font (`--font-sans`: `system-ui, -apple-system`), so SF Pro with Apple's optical sizing and tracking and **0 webfont requests**; mono is `ui-monospace` (SF Mono). Sizes are tokens, used as `text-caption`, `text-meta`, … (`text-[13px]` fails the craft gate). iPhone values apply below 768 px.

| Token | Mac | iPhone | Use |
|---|---|---|---|
| `caption` | 11 | 12 | Section headers (sentence case, `fg-3`), badges |
| `meta` | 12 | 13 | Timestamps, counts, "Worked for…" |
| `ui` | 13 | 15 | Body default: rows, buttons, menus, inspector rows |
| `title` | 15 | 17 | Thread, card and sheet titles |
| `reading` | 15 / 24 | 17 / 26 | Agent replies and user messages (`.md`), max **68ch** per paragraph |
| `code` | 13 / 20 | 14 / 20 | Code blocks and inline code |
| `input` | 16 | 16 | Phone inputs (stops iOS focus zoom) |
| `heading` / `display` | 22 / 28 | 28 / 28 | Home and empty-state headlines / the greeting |

- Weights 400, 500 and 600 only, and a weight never changes on hover, focus or selection (the lint rejects `hover:font-…`, `data-[…]:font-…`).
- The UI uses tabular figures (`body { font-variant-numeric: tabular-nums }`), so ticking timers keep their width; prose in `.md` keeps proportional figures. Paragraphs use `text-wrap: pretty`.
- Line heights: `--leading-caption` … `--leading-heading` tokens; text tokens carry size only.

### Spacing, radii, elevation (ADR 0048 A2, report 4.3)
- 4 px grid, 8 px rhythm: 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48 (Tailwind's `--spacing` is 4 px).
- Layout tokens: `--sidebar-w` 260 (220–360), `--inspector-w` 340 (260–480), `--row-h` 28, `--turn-gap` 32, `--block-gap` 12, `--reading-max` 68ch, `--code-max` 90ch, `--tap-min` 44.
- Radii, concentric (outer = inner + padding): `rounded-xs` 4 (badges, inline code), `-sm` 6 (selection, chips, small buttons), `-md` 8 (buttons, inputs, menu items), `-lg` 12 (cards, popovers), `-xl` 16 (composer, user message, palette), `-2xl` 20 (phone sheets), `rounded-full` for pills and the send button. Arbitrary `rounded-[…]` fails the gate. No `corner-shape: squircle` (not in stable Safari).
- Two shadows: `--shadow-soft` (composer, cards on hover) and `--shadow-elevated` (popovers, dialogs, sheets); `--shadow-chip` and `--shadow-pill` for small raised controls.

### Mac conventions in the web layer (ADR 0048 A3, report 6 items 1–4)
- **Cursor:** the arrow everywhere; the pointing hand only for links that open a browser (`a[href^="http"]`, `target="_blank"`). `cursor-pointer` fails the craft lint.
- **Selection:** chrome text cannot be selected (`html { user-select: none }`); message content (`[data-message-id]`, `.md`), code, diff lines, inputs and anything marked `data-selectable` can. ⌘A in a thread selects only message text. iPhone: no long-press callout on chrome.
- **Hover:** filled buttons (`.btn`, `.btn-primary`, `.btn-danger-solid`) have no hover state, only a press; ghost and icon buttons, menu items and rows highlight. Every CSS hover sits in `@media (hover: hover)` (Tailwind's `hover:` already does), so touch never sticks.
- **No beep:** `apps/web/src/utils/macKeys.ts` swallows printable keys and Backspace pressed outside an editable field (AppKit beeps for unhandled keys). Tab, Enter, Space, arrows, Escape and modifier shortcuts keep their default.
- **Scroll:** `overscroll-behavior: none` on the page, `contain` on nested scrollers (`.thin-scroll`); one scroll container per pane.

### Commands and native menus (ADR 0048 F1, report 6 item 5, slice 26)

- **One list:** `apps/web/src/commands/appCommands.ts` holds every command once: palette text, shortcut, menu and section. The ⌘K palette, the keyboard and the Mac menu bar all read it. Add a command there and nowhere else.
- **Mac menu bar:** the page sends the list over the bridge (`{cmd: "commands"}`) and `apps/mac/Sources/NativeMenus.swift` builds the items: **File** (New Thread, capture, sync), **View** (search, sidebar, inspector and its views, appearance), **Go** (Home, next thread that needs you, projects), **Agent** (switch, ask, review chains). **Help** has the macOS command search. An open menu never changes under the pointer; updates wait until it closes.
- **Who owns the keys:** the Mac shell sets `__lukaMacMenus` before the page loads. Then the menu bar owns every ⌘ shortcut and the page leaves those keys alone, so a command runs once. ⌃O stays with the page: in a field macOS text editing takes a ⌃ key before the menu sees it. In a browser the page handles them all.
- **Shortcuts:** ⌘N new thread · ⌘K search · ⌃⌘S or ⌘B sidebar · ⌥⌘I inspector · ⇧⌘D or ⌥⌘1 changes · ⌥⌘2 files · ⌥⌘3 context · ⌥⌘4 health · ⌃O transcript detail · ⌥⌘A next thread that needs you. The palette shows them on the right. Composer keys (⏎, ⌘⏎, ⇧⌘U, ⇧⌘Space) stay with the composer.
- **Right-click:** thread rows, project rows, replies and the companion open an `NSMenu` (`showNativeMenu` in `commands/nativeMenus.ts`); the ⋯ and Hand off buttons open the same one. On text, links, images and fields WebKit's own menu stays (Copy, Look Up). In a browser, thread and project rows open the web menu instead.
- **Proof:** `apps/web/test/appCommands.test.ts` (menus equal palette, no shared shortcut) and `node ops/qa/native-probe.mjs`, which presses every shortcut in the real app and counts the runs.

### Mac window frame (ADR 0048 F2, report slice 27)

- **One title bar, 52 pt.** The traffic lights, a glass sidebar button beside them and a glass inspector button at the right edge are native (`apps/mac/Sources/WindowChrome.swift`). Everything between is the page, right up to the window's edge. In a browser and on the iPhone nothing changes: the page shows its own two toggles.
- **Insets:** the shell sets `data-mac-chrome` on `<html>` with `--mac-titlebar-h`, `--mac-inset-left` and `--mac-inset-right` in CSS px, before the first paint and again on resize, zoom and full screen. Anything that can reach a top corner of the window uses them.
- **The thread header** measures its distance from both sides (`useTitlebarRow`) and pads only what is missing, so it also clears the native buttons while a panel springs or is dragged.
- **Narrow windows:** when the space between the native controls is under 540 px, sound and transcript detail leave the header (both are in the View menu); under 300 px the note flag leaves too.
- **Dragging:** a press on any empty pixel of the title bar moves the window; a double-click follows System Settings → Desktop & Dock. Buttons, fields and message text keep their own clicks (`isDragSpot` in `utils/windowDrag.ts`; `data-no-drag` opts an element out). An inactive window moves too.
- **Never put an item in the `NSToolbar`.** It covers the bar and the page's buttons under it stop working. Add a title bar accessory instead.
- **Proof:** `node ops/qa/native-probe.mjs` (overlaps at 420–1440 px, every frame of a panel's motion, a real click on every page button in the bar, the double-click). `node ops/qa/mac-app.mjs` opens a throwaway copy of the app to look at.

### Native sidebar (ADR 0048 F3, report slice 28)

- **On by default on the Mac.** View → Use Native Sidebar turns it off (from the next launch); the page then draws its own sidebar, rail included. A browser and the iPhone always use that one.
- **What is native:** the container (`NSSplitViewController` sidebar item in `apps/mac/Sources/NativeSidebar.swift`), its material, divider and collapse motion. The list inside stays web.
- **How the list gets there:** the page opens a child window (`utils/nativeSidebar.ts`), the shell puts that web view in the sidebar, and `WorkspaceSidebar` renders into it with `createPortal`. It is one React app in one process; never load a second copy of the app there.
- **The child's document** has `data-surface="sidebar"` and copies every attribute of the page's `<html>` (theme, accessibility flags, title bar insets). It is narrow, so width rules take it for a phone: the `data-surface` block in `styles.css` sets the pointer sizes back.
- **The page owns the state.** It posts `{cmd: "sidebar", collapsed, width, animated}`; the shell calls `__lukaNativeSidebarChanged` only when the divider was dragged. Below 900 px the native sidebar is closed and the web drawer is used.
- **It lies over the page.** `--content-left` on `<html>` is the width it covers: centred dialogs move by half of it, full-width sheets and toasts by all of it. While the page shows a dialog the sidebar dims and takes no clicks (`data-page-modal`).
- **Collapsed means gone,** as in other Mac apps; there is no icon rail. A click on a row gives the keyboard back to the page.
- **Colour:** 70 % of `surface-sidebar` over the system's `.sidebar` material; hover and selection tint it (6 % and 12 % of `fg`). Solid `surface-sidebar` under Reduce Transparency.
- **Proof:** `node ops/qa/sidebar-probe.mjs` (memory, sync, collapse, dialogs, Reduce Transparency, keyboard); `node ops/qa/mac-app.mjs` to look at it, `--web-sidebar` for the other one.

### Launch without a flash (ADR 0048 A4, report 6 item 7)
- **Background first:** `index.html` paints the canvas colour (#131316 dark, #fbfcfd light) in an inline style before any CSS loads; the Mac window, the iPhone `HubBackground` colour and the splash use the same values.
- **Reveal on paint:** the page posts `{cmd: "firstPaint"}` two animation frames after the first render (`apps/web/src/utils/firstPaint.ts`) to `lukaMac` or `lukaApp`. The Mac window waits on screen at alpha 0 with WebKit's occlusion detection off (otherwise WebKit pauses rendering and the message never comes), then appears; a 1.5 s timeout is the fallback. The iPhone web view stays at opacity 0 until the same message, with an 800 ms fallback after load; the "Connecting" view appears only if that takes over 1 s.
- **Proof:** `node ops/qa/launch-probe.mjs --runs 10` compiles the Mac app, cold-launches it 10 times against a throwaway hub and samples every frame for 2.5 s after the window appears. On 2026-12-11: 10/10 launches, 0 light frames, median 300 ms to window.
- Mac and iPhone apps need OS 26.2 or later.

### Thread status: five states (ADR 0048 A5, report 5.2)
Every thread is in exactly one state, decided by the hub (`apps/server/src/threadStatus.ts`), stored in `thread_status` so it survives a restart, and served with `GET /api/runs/active` as `threadStatuses` (idle threads are left out).

| State | Enters when | Leaves when | Sidebar group, glyph, title, trailing |
|---|---|---|---|
| Working | a run starts | the run ends | Running · 10 px grey ring spinner (1 turn / 1.2 s, still under Reduce Motion) · 400 · elapsed `1m 42s` |
| Needs you | the run's last reply asks a question or proposes a kickoff plan | Luka replies or answers, or a new run starts | Needs you · 8 px amber dot, one pulse on entry · 600 · none |
| Done–unreviewed | the run ends cleanly | the run footer is on screen for 1 s (`POST /api/threads/:id/status {event:"reviewed"}`) | Done · 6 px `fg` dot · 600 · relative time |
| Error | the run fails, or the hub restarts during it | the error is on screen for 1 s, or a new run starts | Needs you · red `!` · 400 · relative time |
| Idle | Luka stopped the run, or any of the above settled | a run starts | Earlier · no glyph · 400 · relative time |

### Sidebar rows v2 (ADR 0048 B1, report 5.2)
- **Anatomy:** every thread and project row is `--row-h` (28 px) on the Mac and `--tap-min` (44 px) on touch, marked `data-craft="sidebar-row"`: [12 px status slot] [title, one line, truncated] [trailing meta]. On hover the meta gives way to one **⋯** button (Rename, Delete). Selection is `surface-selected` and never changes the weight.
- **Status comes only from the hub** (`threadStatuses`, plus a live run from the same endpoint). The client derives nothing: the question, live step, plan progress, agent, worktree changes and proposals are detail in the row's native tooltip and its screen-reader text.
- **Projects:** names in 600, no icon tiles. An optional 6 px colour dot sits in the status slot when Luka picks one (⋯ on the project row; iris, blue, teal, green, rose, slate; never amber). The trailing glyph shows the project's most urgent thread state. Uncommitted changes, branches to merge, proposals and pending Grok replies are in the tooltip, never in colour.
- **Colour at rest:** amber marks Needs you; the red `!` and project dots are allowed colour (`data-craft-allow-color`), everything else is grey. The craft gate checks 28 px rows and no other colour at rest against a sample hub that has every state.

### Needs you and Running (ADR 0048 B2, report 5.2)
- **Top of the sidebar:** a **Needs you** row (amber dot, amber count) and a **Running** row (spinner, grey count) sit above the project tree, each with its threads under it, oldest first. Both hide when empty. Errors are not counted as Needs you; they stay in their project with the red `!`.
- **Project tree:** a chevron opens or closes a project (remembered). The active project and any project with a non-idle thread start open. A closed project shows its most urgent thread state in the trailing slot, so status bubbles up. An open project lists up to 8 threads, then "Show N older…".
- **⌘⌥A** opens the next thread that needs you, oldest first, and wraps around. With none it says "Nothing needs you right now".
- **Dock and iPhone badge:** the number of threads that need you. The Mac shell polls `GET /api/needs-you` every 15 s, so the badge stays right with the window closed; the web app also posts the count over the bridge (`needsYou`). The iPhone app sets the app icon badge when badges are allowed.
- **Home:** the same Needs you and Running lists open Home, above the inbox (whose chip is now **Follow up**).
- **`GET /api/needs-you`** returns `{count, items}`; each item has the thread, project, wait (`question` or `plan`), a one-line detail and since when it has waited.

### Menu bar Needs you (ADR 0048 B3)
- **Count:** the Mac menu bar icon shows the Needs-you count next to it, the same number as the Dock badge. The old `?`/`!` title marks are gone.
- **Dropdown:** **Needs you** first, oldest first. Each thread row shows its title (amber dot), with the project and one line as the subtitle. One click opens the thread in the app.
- **One-click answers** sit indented under their thread. Luka's rule: a plan approval (**Approve plan**, repo projects only, as "Start building" in the app) or **one single-choice question with two or three options** (the recommended option is marked). Anything else only opens.
- **How it answers:** `POST /api/needs-you/:threadId/answer {messageId, choice}` sends the same turn the app sends (the question card's reply, or the Start building prompt with Edit mode and a worktree), so the app never needs to open. A stale message gets 409, and a choice that isn't offered gets 400. If an answer fails, the Mac posts a notification and opens the thread.

### Sidebar behaviours (ADR 0048 B4, report slice 8)
- **Order:** Home, Needs you, Running, **Pinned**, then **Projects** (Scratch last).
- **Thread ⋯ menu:** Pin or Unpin, Rename (F2), Move to project…, Archive or Restore, Delete (confirmed in place).
- **Pinned** threads leave their project's list and stay in pin order. Pinning, archiving and moving never reorder threads by recency.
- **Archive** takes a thread out of every list (sidebar, Needs you, Running, Home, the Dock and menu bar counts). The filter still finds it, marked "Archived" in its tooltip.
- **Filter:** the funnel next to Projects opens a field that matches every word of the title (case and accents ignored), live threads first. Escape clears it.
- **Aging:** an open project shows its 8 newest threads, then "Show N older…".
- **Width:** drag the right edge between 220 and 360 px. The width is remembered, and a double-click resets it to 264. Arrow keys nudge 8 px.
- **Show and hide:** **⌃⌘S** (also in the Mac View menu as Toggle Sidebar) or ⌘B folds the sidebar to its rail. Below 900 px window width the sidebar hides and the menu button opens it as a drawer.
- **Scratch:** a built-in project for brainstorming without a project. It is backed by the hub's own `.hub/scratch` folder, is always Ask, and never touches the Global Brain or a repo. A thread moves out of it with Move to project; a thread with its own worktree can't move.

### First-run and empty states (ADR 0048 B5, report slice 9)
Each empty surface follows NN/g: say what the thing is, then offer one primary action. The words live in `apps/web/src/utils/firstRun.ts`.
- **Empty project** (open in the sidebar): "Threads are tasks you give an agent. Start one with ⌘N." Below it are **Start a thread** and a **Try a sample task** link. The sample opens a thread with a safe, read-only task in the message box, unsent. Each kind has its own sample: a repo tour, a Scratch brainstorm, or a Global Brain summary.
- **Empty thread:** "What should the agent do?", one line saying a thread is one task for the agent, and three example prompts for this kind of project. A click puts the prompt in the message box.
- **Home:** with nothing waiting or running, one line reads "No agents running. Start a thread from a project."
- **Inspector:** empty Ideas says what an idea is and where to save one; empty Outputs already says what lands there.
- **⌘N** starts a thread in the open project, or in the first repo when on Home. On the Mac it is File → New Thread.
- Needs you and Running stay hidden until they have something in them.

A wait is never Done: a reply that asks or proposes a plan is Needs you even if the run reported an error. Push notifications follow the same outcomes; a plan wait says "A plan is waiting for your approval."

### Thread: turn anatomy and density (ADR 0048 C1, report 5.3)
One agent turn always has the same shape (`apps/web/src/components/thread/`):
- **One line for the work.** While the turn runs, the live line at the end of the reply names the current action (`WaitingLine`, see "Waiting timeline"). When it ends, the run footer takes that place. Thinking has no row of its own and no step total is shown. A click on either opens the saved activity under the reply (`TurnActivity`): the plan checklist, thinking, commands with their output and time, and inspections grouped as "Inspected 4 files" or "Searches and inspections". What the reader opened or closed stays that way while the turn streams and after it is saved. If older steps rolled off, the list says "Earlier activity omitted".
- **Recoverable commands and searches** stay in Activity. Unresolved checks appear in the outcome. Other warnings remain visible under the prose in every density, including "Could not edit auth.ts" (`WarningRows`). A click shows the step and its output. A failed check leaves only when the same check passes, and a search without matches is not a failure. The two newest show; "Show all 4 failures" opens the rest.
- **Edit chips:** "✎ ci.yml +12 −3" per changed file above the prose (r-lg, 44 px on touch); a click opens Changes on that file. While the turn runs a chip has no counts, because the folder can hold earlier edits to the same file.
- **Prose** is never folded, in any density. The agent's text arrives as deltas and only ever renders as prose.
- **Run footer:** "Worked for 4m 12s · 11:42 · 2 files +52 −11 · Proven" (12/15, tabular) with **Review changes**, and on the last reply **Save what we learned** until the thread is distilled. Stopped and failed runs read "Stopped after…" / "Failed after…". The run's duration is saved with the reply (`durationMs`), so it survives a reload. The last part is the hub's own check of this code (ADR 0081): one quiet word, Proven, Failed, Unchecked, Needs recheck or Checking…, on the last reply of a thread with its own folder. A click opens its sheet. What an engine says about its tests is never shown there.
- **Density** (header **▤ Normal ▾**, **⌃O** cycles): **Summary** and **Normal** (default) keep the activity folded behind the live line or the footer and look the same today, **Verbose** opens it and adds the session summary card and the full changed-files list. Remembered per thread (Luka, 2026-12-11); new threads start Normal.
- Turns are `--turn-gap` (32 px) apart, with no dividers.

### Craft Lab (ADR 0048 A6)
A hidden tuning panel for Luka: **⌥⌘⇧L** on the Mac, a **long press on the title** on iPhone (`apps/web/src/components/CraftLabPanel.tsx`).
- **Colours:** any surface, text, accent or status token, as OKLCH L/C/H sliders for the current theme, with live contrast for the key pairs.
- **Motion:** press scale (`--press-scale`) and every spring (release, select, appear, slide, header, hop) as a duration and a bounce. A slider writes the spring's three tokens (`--dur-x`, `--bounce-x`, `--spring-x`) into the live stylesheet, so CSS and script springs change on the next interaction; Save writes the same three. UI springs stop at 300 ms.
- **Haptics:** the kind for each named event (`apps/web/src/craft/haptics.json`; call sites use `hapticFor(event)`). Changing one plays it.
- **Live only:** edits go into one injected stylesheet and an in-memory haptic map. Closing the Lab removes both.
- **Save:** `POST /api/craft/save`. The hub writes the values into `styles.css` and `haptics.json` in a throwaway worktree from `origin/main`, commits on `style/craft-lab-<time>` and opens a PR on Luka's personal GitHub. The craft gate checks contrast in CI. The live checkout never changes.

### Point-and-note (ADR 0048 A7)
Hold **⌥** and click any element (on iPhone: a **two-finger long press**). Holding ⌥ outlines the element under the pointer in the accent colour.
- **What it captures:** a PNG of the element's area, its component name and Luka's note. The Mac and iPhone shells take the PNG with WebKit's `takeSnapshot` (`craftSnapshot` bridge command); a browser draws the element through an SVG `foreignObject`.
- **Component names:** the name comes from the nearest `data-craft` surface plus what was clicked, for example `composer > button "Send"`. Named surfaces: `sidebar`, `thread-header`, `message-list`, `composer`, `inspector`, `home`, `run-summary`, `question-card`, `kickoff-plan`, `craft-lab`. New major surfaces get a `data-craft` name.
- **Where it goes:** `POST /api/findings/craft-note` keeps the PNG in `.hub/craft-notes/` and files a finding with invariant `craft`. Craft notes are taste calls, so they wait for Luka (`needs-luka`) and never enter the auto-run queue.
- **Reading them:** a design session reads `GET /api/findings?invariant=craft` first.

### Companion v2 "Soot" (ADR 0049, ADR 0048 E5, report 5.5)
- **Character:** Soot, a round soot ball with two tufts, two big eyes and mitten hands, drawn on a 32 grid. Ink body (three UI greys) on both themes; eyes in `accent-text` lilac. No sparkles and no props, except in the work scenes below.
- **Amber means Needs you:** the eyes turn `attention` amber only in the `waiting` state. Failed eyes are flat and dim (`text-tertiary`).
- **Expressions:** idle; working (eyes on the work: up for thinking, down for editing with tapping mittens, aside for the terminal, scanning for search); long run (`sitting`: one slow breath every six seconds, slow blinks); needs you (amber eyes, looks up, raised hand); done (happy eyes, hands up, one hop); failed (slumped, dim eyes).
- **Rendering:** 32 pt on the composer edge, whole multiples of 32 px only, `image-rendering: pixelated`. The rig redraws only when a pose changes and not at all while hidden, off-screen or in a window that is not focused; with Calm UI on it runs on one shared clock (see Soot's clock). Reduce Motion: one still pose per state.
- **Source:** `design/mascot/v2/soot.mjs` is the art; `node design/mascot/v2/build-rig.mjs` writes the rig's `atlas.png` and `parts.ts`. The motion spec is `apps/web/src/mascot/rig/motion.ts`. Try every state in the Mascot Lab (`⌘K → Open Mascot Lab`).
- **What it says:** only five run events make a pill, each in plain words built from the event (`apps/web/src/utils/companionEvents.ts`): started ("On it"), a change of step ("Reading auth.ts", "Running npm test"), needs you ("Needs you · 2 questions"), failed ("Bash failed · npm test") and done ("Done · 2 files changed"). No word lists, no exclamation marks. A thread that comes into view mid-run says nothing; one that waits says "Needs you".
- **How often:** one started or step pill per 30 s, and a burst becomes one pill with the latest step. Needs you, Done and Failed show at once. Nothing shows within 1.5 s of a keystroke in the composer; what was held back shows after (`apps/web/src/utils/companionPolicy.ts`).
- **Needs you is the amber pill:** `attention-tint` with a 1 px `attention` ring; every other pill is neutral with a status dot. Increase Contrast gives pills a 1 px outline.
- **Long runs:** after 12 s of a run the companion stops walking and sits (`sitting`) until the run ends; progress lives in the waiting line. With Calm UI on he sits after 60 s, and before that looks at Luka once, 10 s into a wait for the first words (see "Waiting timeline").
- **On / Quiet / Off:** Settings → Preferences → Companion, and a right-click on the companion (which also has **Hide for this session**). Quiet speaks only for Needs you, Done and Failed. Off removes it from the composer edge. Stored on the device as `hub.companion.mode`; On is the default.
- **VoiceOver** hears only Needs you, Done and Failed. Hovering the companion shows the last status and "Companion · On · Change in Settings".
- **Check:** `ops/qa/scripts/companion-behaviour.mjs` replays a 44 s run in headless Chrome and checks all of the above, plus main-thread CPU with the window in the background.
- **A finish with Calm UI on (ADR 0066 slice 09):** a run of 20 s or more ends with a 12-frame hop, a shorter one with a nod, then Soot stands pleased; no loop, no sparkle. Coming back to the Mac thread, everything that ended meanwhile is one line, the worst outcome first ("1 needs you · 1 failed · 2 done", "3 done while you were away"), and a click opens the most urgent. Only when all of it succeeded, and within two hours, Soot wakes, hops and holds a small card for one second. The thread's own question or failure keeps its words in front, and a live step keeps its place. Told once, across reloads and windows (`apps/web/src/utils/returnResult.ts`, `useReturnResult.ts`).
- **Not built:** the one-time greeting for a first-time user, and the optional flavour line with its "Plain status" switch (the companion is always plain).

### App icon (ADR 0048 E6, report 5.1)
- **Motif:** the head of Soot, the companion, sitting on the bottom edge of an iris field with amber eyes (the "Peek" variant; Luka picked it from three on 2026-12-11). The amber is `attention`, the same colour as Needs you. No text, no outline ring, no sparkle.
- **Source:** `node design/icon/build.mjs` draws the icon from the companion's own pixels (`design/mascot/v2/soot.mjs`) and writes `design/icon/AppIcon.icon`, an Icon Composer document with an iris gradient fill, a head layer (eyes cut out) and an amber-eye layer. In Dark the system draws its own dark field, so the head turns iris; in the tinted looks the head is white and the eyes drop out.
- **Where it goes:** the iPhone target compiles `AppIcon.icon` directly (`apps/ios/project.yml`). `ops/build-mac-app.mjs` compiles it with Xcode's `actool` (layered `Assets.car` plus `AppIcon.icns`), and on a Mac without Xcode falls back to an `.icns` from `design/icon/AppIcon-mac-512.png`. The web icon, favicon and home-screen PNGs in `apps/web/public` are the same layers, flat.
- **Review sheets:** `node design/icon/review.mjs` renders every appearance at 1024, 32 and 16 px and a Dock mock with Apple's `ictool`. To adjust the glass by hand, open `design/icon/AppIcon.icon` in Icon Composer; a later `build.mjs` run overwrites it.

### Motion
Motion tokens v2 (ADR 0048 E1, report 4.6; replaces the ADR 0023 tokens). The tokens live in `:root` in `apps/web/src/styles.css`.

- **A spring is a duration and a bounce**, never stiffness and damping. Each spring has three tokens: `--dur-x`, `--bounce-x` and `--spring-x`, the same spring as a CSS `linear()` easing (`apps/web/src/craft/spring.ts#springEasing`; a test keeps the three in step). Script springs read the pair through `apps/web/src/motion/tokens.ts#springToken` and hand Motion (`motion` package) `{ type: "spring", visualDuration, bounce }`.

| Token | Value | Used for |
|---|---|---|
| `--press-scale`, `--dur-press` | 0.97, 100 ms ease-out | Press in (`.btn`, `.btn-icon`, `.press`, the companion's buttons). Rows and menu items highlight instead |
| `release` | 0.2 s, bounce 0 | The press springing back |
| `select` | 0.2 s, bounce 0 | Pointer selection, toggles, a phone sheet springing back after a drag |
| `appear` | 0.3 s, bounce 0.1 | Dialogs, cards and messages arriving: from scale 0.97, opacity 0, 6 px lower. Wide inline cards rise without the scale |
| `--dur-exit` | 180 ms ease-out | Every exit. Shorter than the entry, never ease-in, no bounce |
| `slide` | 0.3 s, bounce 0 | Sidebar and inspector width from a toolbar click |
| `header` | 0.25 s, bounce 0 | The thread title when a click switches threads (View Transition; nothing else is captured) |
| `--dur-menu-in`, `--dur-menu-out`, `--menu-scale` | 160 ms, 120 ms, 0.96 | Popovers and menus, growing from the control that opened them (Radix transform origin) |
| `--dur-list`, `--stagger-list` | 220 ms, 40 ms | A row growing in or collapsing out (`motion/MotionList.tsx`: sidebar threads, queue chips); only the first five rows that arrive together are staggered |
| `--dur-hover`, `--dur-status`, `--dur-meter` | 120, 200, 300 ms | Hover and colour, status changes, meter fills |
| `--dur-sheet`, `--dur-sheet-out`, `--dur-toast` | 500, 350, 400 ms | Phone sheets and the toast: the only UI motion above 300 ms |
| `--moment-pulse` | 600 ms, once | The amber Needs-you dot, 1 → 1.3 → 1 |
| `--moment-hop`, `--bounce-hop` | 0.4 s, bounce 0.3 | Soot's hop when a run of over 60 s finishes, with Calm UI off (with it on the hop is drawn by the rig) |
| `--loop-spin` | 1.2 s | The Working ring |

- **Ceiling:** no token and no literal duration is above 300 ms except sheets, toasts, the two moments and endless loops. The craft check `motion-ceiling` enforces it; the Craft Lab and its Save refuse more.
- **Nothing animates when a key press caused it** (principle P7). `apps/web/src/motion/governor.ts` stamps every command key (a shortcut, an arrow, ⏎, Esc; not typing in a field) and for 300 ms finishes any CSS animation or transition as it starts; script springs jump to their target; `<html data-input="keyboard">` drops the press scale for Space and ⏎. The Mac's menu commands count as key presses. The command palette never animates on the Mac (on a phone it is a sheet). Motion that no key caused opts out with `data-motion="ambient"` (the toast, the companion, the Needs-you pulse).
- **Interruptible and velocity-keeping** (principle P8): script springs are Motion values (`motion/spring.ts`), so a second click turns a sliding panel around from where it is, at the speed it has. A phone sheet can be caught while it is still sliding in; on release it springs from the finger's speed, back into place or off the screen (25 % of its height or a flick dismisses it).
- Radix `data-state` drives enter and exit: `anim-pop` (popovers), `anim-dialog` (bottom on phone, centred from `sm`), `anim-sheet` (bottom on phone, right slide from `md`), `anim-drawer-left`, `anim-overlay`, `anim-rise` (inline cards and new messages), `anim-toast`, `anim-palette`.
- **Reduce Motion** (`data-reduce-motion`, see Accessibility modes): springs lose their bounce and script springs arrive at once, slides and list rows become 160 ms cross-fades, a press changes fill instead of size, the hop is skipped. Haptics stay.
- **Proof:** craft checks `keyboard-motion` (no running animation or script spring after ⌘K, ↑/↓, ⏎ and ⌥⌘I), `press` (0.97 on mouse down with a release spring, nothing from Space), `motion-ceiling` and `inspector` (toolbar click springs, ⌥⌘I is instant), all enforced; `apps/web/test/motion.test.ts`.

### Flourish limits (ADR 0066 slice 02, Calm UI only)
- **What asks:** every effect nobody would miss: Soot's hop, nod, return card, wave and walk, the done tap, the sent and done sounds. One table lists them (`FLOURISHES` in `apps/web/src/utils/companionPolicy.ts`); a new optional effect is a new row there and an `askFlourish` call (`apps/web/src/motion/governor.ts`) right before it plays.
- **What never asks:** the status line, Soot's pose, VoiceOver, notifications, and feedback to a finger (send, copy, stop). Needs you asks only so one question can't ring twice; a failure is never held.
- **Order:** show the status, then ask, then play. The answer is immediate; a held effect is dropped, never queued.
- **Limits:** at most 6 big moments in 24 hours and one per 30 minutes, one celebration per batch of finishes, never the same variant twice in a row. Decoration keeps still while Luka types (and 1.5 s after), 3 s after a scroll by hand, while text is selected, and when the window is hidden, unfocused or on low power.
- **The mark:** "That effect was annoying" (⌘K, File menu, ⌥⌘X) counts the last effect once, on this device. It changes nothing else.
- **Proof:** `apps/web/test/flourish.test.ts` (eight synthetic eight-hour days) and the craft check `keyboard-motion`.

### Soot at work (ADR 0078, Calm UI with the companion On)
- **Slot:** one scene 74 px high under the live prose: a canvas of 152 to 184 px, then the action in words and one quiet note. The whole row opens Activity. It is a plain 24 px line before the first action, in Quiet and Off.
- **Motion:** up to 60 fps, at most 5 s, once per event (`apps/web/src/mascot/scenes/player.ts`). Nothing is drawn at rest. The Soot on the message bar stands still meanwhile.
- **Honesty:** words and picture come from the same evidence (`apps/web/src/utils/sootScene.ts`). CI names only checks GitHub reported, with no total, percentage or estimate.

### Soot's clock (ADR 0066 slices 03 and 07, Calm UI only)
- **One clock:** every Soot on the page shares one alarm on a grid of 125 ms, 8 frames a second (`apps/web/src/mascot/rig/scheduler.ts`). Each one names the tick where its pose changes next; with nothing to change there is no timer. A pose is drawn only when it differs from the last one.
- **After news:** once a question, a finish or a failure has played for one burst of 5 s at most, no breathing and no loop: one blink every 7 to 12 s, two draws each, so never more than 0.3 draws a second. Loops run on only while an agent works.
- **Life at rest (slice 07):** with nothing to say, the full-size Soot lives as Board 1 Idle C: a blink every 3 to 7 s (half, shut, half over 375 ms), a breath every 6 s (one pixel taller for 750 ms), a glance left for 1.5 s every 20 to 40 s, and one of eight fidgets of 1.25 s every 2 to 4 minutes, picked by the flourish limits and never the same twice. His eyes follow a mouse within 120 px, read at most every 250 ms. After 10 idle minutes, or 3 from 23:00 to 06:00, he sleeps and a Z rises for 3 s of every 10; any key, click, tap or scroll wakes him. Poses and numbers are in `apps/web/src/mascot/rig/idleSpec.ts`, the schedule in `rig/idle.ts`.
- **Its limit:** 2.05 draws a second in any minute awake (about 1.2 on average) and 1.4 asleep. Luka set it on 2026-12-14 for the mock's blink, breath and Zs.
- **Its stops:** every hold below. He settles to his rest pose, or stays asleep without the Z, and draws nothing until it ends. Reduce Motion, Quiet, Off, hidden for the session and the small sizes have no life at rest.
- **One decision:** `watchDecorationHold` (`apps/web/src/motion/governor.ts`) tells Soot's clock and his walk to stop, on the same rules as the flourish limits: hidden, unfocused, Low Power Mode, heat from "serious" up, typing, reading, selecting. Nothing polls.
- **Held but visible:** he stops where he stands, never with his eyes shut. News (a question, the end of a run, a new one) is still drawn once, as its still pose; a change from one kind of work to another waits. **Hidden or scrolled away:** nothing is drawn until he can be seen.
- **The native side:** the Mac and iPhone apps set `window.__lukaNativePower` and call `window.__lukaSetNativePower` on every change (`apps/web/src/utils/powerState.ts`). A browser can't tell, so there it never counts.
- **New clips:** keys snap to the grid and each keeps at least one tick (`snapKeys` in `rig/motion.ts`).
- **Proof:** `apps/web/test/rigScheduler.test.ts`, `apps/web/test/idleLife.test.ts` (the mock's own script, compared pixel for pixel) and the craft checks `keyboard-motion` and `a11y-modes`.

### Haptics
Haptic map v2 (ADR 0048 E3, report 4.8). iPhone app only, through the `lukaApp` bridge; the Haptics switch in the app's Settings turns all of it off. The Mac gets none: clicks and sends have no trackpad haptic, and there is no drag-reorder yet for the one documented Mac case (`.alignment` on a snap).

Each system pattern is used for its documented meaning and nothing else. Events map to kinds in `apps/web/src/craft/haptics.json`; call sites use `hapticFor(event)` (`apps/web/src/utils/haptics.ts`).

| Moment | Event | Haptic |
|---|---|---|
| Send a message | `send` | Impact light at 0.7, on commit. `prepareHaptic("send")` runs at touch-down on the send button so it lands on time |
| A long press opens something (the companion's card, the Craft Lab) | `long-press` | Impact medium, at the moment it opens |
| A run you were waiting for finishes | `run-done` | Success, only when the app is in front and the run took over 5 s; once per run |
| A run or action fails | `run-error`, `copy-failed` | Error |
| A state you can recover from (rate limit, quota, full context, overload, a pause) | `run-warning` | Warning |
| Moving through a question card's options; picking a menu item, option or tab | `question-option`, `select` | Selection |
| Sending a question card's answers | `question-submit` | Impact light |
| A dragged sheet crosses the distance that dismisses it (either way); pull-to-refresh arms | `sheet-detent` | Impact light, once per crossing |
| Stop a run | `stop` | Impact rigid |
| Confirm something destructive (delete a thread, discard changes) | `destructive` | Impact medium, never success |
| A commit, merge or PR goes through | `commit` | Success |
| Copy, prompt tidy applied | `copy`, `tidy` | Impact light |
| Streaming, typing, scrolling, hover, anything in the background | — | None |

- **Rate limit:** at most one non-selection haptic per 100 ms (`allowHaptic`), so one action never buzzes twice. Selection ticks are not limited and do not block an impact.
- **Kinds the bridge plays:** light, medium, rigid, soft, selection, success, warning, error, with an optional `intensity` for impacts; `hapticPrepare` wakes the Taptic Engine (`apps/ios/LukaHub/AppBridge.swift`). `soft` is reserved for a drag-reorder snap.
- **Reduce Motion** does not turn haptics off.
- **Proof:** `apps/web/test/haptics.test.ts`.

### Sounds
Three optional sounds (ADR 0048 E4), **off by default**. They replace the old companion tones, which were on by default.

| Sound | Plays when |
|---|---|
| `sent` | A message is sent (with the send haptic) |
| `needs-you` | The run in the open thread ends with a question for Luka, while the app is in front |
| `done` | The run in the open thread finishes, while the app is in front and only if it took over 5 s |

- **Same rules as the haptics:** the same moments, nothing in the background (the notification speaks there), no sound for a failure, at most one sound per 100 ms (`apps/web/src/utils/sounds.ts`).
- **The switch:** the speaker button in the header and "Turn sounds on" in the command palette on the web; the same command in the Mac's View menu; Settings → Sounds in the iPhone app, which is the setting that counts there (`window.__lukaNativeSounds`, `__lukaSetNativeSounds`). Turning it on plays `sent` once.
- **The files:** `apps/web/public/sounds/{sent,needs-you,done}.wav`, 176 KB together, 16-bit mono. `design/sounds/build.mjs` synthesizes them (set B "Felt", a soft mallet; Luka picked it from three on 2026-12-11). Nothing is fetched while Sounds is off; with it on, the files decode at the first touch or key press. They play at half volume through Web Audio.
- **Proof:** `apps/web/test/sounds.test.ts`.

### Iconography
- lucide-react only, 16px (`h-4 w-4`) in chrome and 14px in dense rows, stroke default, colour `--text-muted` until hover.
- Icon-only buttons always have `aria-label` and are 32–36px hit targets (40px+ on touch for primary actions).

### Progressive disclosure
- **Composer**: one agent chip (dot + name, plus "· N waiting" for Grok) and an `Ask | Edit` segmented control. Per-agent status, `unavailableReason`, handoff, Grok personas, context gauge and host tools live in the chip's popover.
- **Messages**: Copy, Hand off and `⋯` (Save as idea, Draft ADR, Update STATE.md, Copy for Grok). Revealed on hover on desktop; always visible on touch and on the latest assistant message.
- **Inspector** is collapsed by default on desktop (state persisted). It opens as a bottom sheet on phone and a right sheet on iPad.
- **Company Hub**: discovered repos are a collapsed disclosure; brain push needs a second confirm.
- **Access token** (HUB_TOKEN) sits in a `<details>` under Inspector → Status.

### Markdown
Thread replies render through **Streamdown** (ADR 0048 C2); STATE.md and other documents still use `react-markdown`. Both use `remark-gfm`, never render raw HTML, and share the same `.md` typography: Streamdown's own styled renderers are replaced by the plain tags. Code blocks get a language label and a copy button, links open in a new tab, `file://` links become file chips, and tables scroll horizontally.

### Streaming (ADR 0048 C2, report 5.3)
- **Blocks:** the reply is split into top-level blocks (`splitMarkdownBlocks`); finished blocks are memoized and only the open tail is healed (`remend`) and re-parsed. A table's header row is held back until its `|---|` row arrives, so no raw `| Run |` line flashes.
- **No buffer:** the first stream update publishes at once, and later text at most once per animation frame (`scheduleFlush` in `App.tsx`). Steps, errors and the end of the run are drawn at once. A hidden window does not wait for a frame. F04 holds only the unfinished tail for stable wrapping. A tool boundary or terminal event releases the last fragment. There is no animation queue.
- **Soft arrival.** New prose eases from 25% ink with a 1.8 px shadow over 230 ms (`--dur-prose`). Word starts span at most 115 ms per burst (`hooks/useProseReveal.ts`). Code, tables, links, file chips and everything already on screen stay still. Under Reduce Motion, or where the browser has no text highlights, the text is just there.
- **Finished turns don't re-render** while the next one streams: rows get stable callbacks, and live data (git status, account state) only reaches the turn that uses it.
- **Proof:** the craft gate's `stream-perf` check streams a fixture turn through the agy replay and fails on any main-thread task over 50 ms or any render of a finished turn (20 s in CI; `npm run craft -- --stream-seconds 120` for the full two minutes). `ops/qa/scripts/streaming.mjs` shoots a Markdown answer mid-stream for the gallery.

### Waiting timeline and run notifications (ADR 0048 C4, report 5.5 and P6)
Before prose arrives, the legacy layout has **one live status line**, at its end (`WaitingLine`, logic in `utils/waitingTimeline.ts`). Its box is there from the send (32 px, 44 px on touch), so the line appearing never moves the reply. A click on it opens the saved activity. Time counts from the send. Only the model's own events count (thinking, a step, reply text). The hub's run, route and narration events don't, so a stalled model is named even while the hub is busy.

| Since send | The line says |
|---|---|
| 0–1 s | nothing (your message and the empty turn are the feedback), unless a step is already running |
| 1 s, no model event yet | "Starting Claude Code…" (shimmer on the text); once shown it stays at least 0.5 s |
| 1–10 s | the running step in plain words ("Reading package.json", "Running npm test"), then the plan's progress if the agent gave a plan ("2 of 4"); else the plan's current item, "Thinking" or "Writing reply"; nothing while reply text arrives with no step to name |
| over 10 s | `Running npm test · 2 of 4 · 0:42`, or `Working · 0:42` with no step to name (the clock only goes up and is hidden on a phone; no ETA, no %, no step count) |
| 60 s without a model event | "Running npm test · No update for 1m 02s" |

- It re-renders only itself, exactly when the text changes, so thresholds land within a frame. Screen readers hear the starting line and a stall, not the clock.
- The saved activity is the record, not the status. There is no row of step counts, no phase track and no "last event" heartbeat.
- **Notifications** (Luka's choice, 2026-12-11): **Needs you** and **failed** always notify, **done** only for runs over 60 s, and never while Luka is looking at that thread (window in front and focused, thread open). Inside the Mac and iPhone apps they are on unless switched off in Inspector Preferences. The Mac turns them into native notifications and the iPhone app now does too (`notify`). Tapping one opens the thread (`thread:<id>`). The iPhone only notifies while its page is alive; push for a closed app needs APNs (not built).
- **After prose starts** the confirmed action follows it in reading order. The bar carries state, elapsed time and the Activity control. The action moves into view on the bar when scrolled away. Writing expires after 600 ms without text. After 60 s without a model event, show "Last update 1m ago · Started tests" for a running test command.
- **Calm UI before prose (ADR 0066 decision 5):** the line is in the status slot on the message bar's edge and follows its own start. Nothing new for 400 ms, a running step included. From 400 ms the slot always names the step: "Starting Claude Code…" without the shimmer before the first model event, "Writing reply" while words arrive with no step, "Working" between steps. The clock joins at 10 s ("· 12s") and the stall at 60 s as above. The reply has one line of prose reserved from the send. If no reply text has come by 3 s, a faint ribbed line shows there (`ReplyPlaceholder`): its ribs run backwards for four 1.2 s cycles, then rest, and they rest at once when Luka types, reads, selects or looks away, and under Reduce Motion. The first words take the line's place and nothing moves. Soot stays as he was for 400 ms, looks at Luka once at 10 s while no word has come, and sits at 60 s.
- **Proof:** `ops/qa/scripts/waiting-timeline.mjs` replays fixtures that stay silent for 0.5, 2, 15 and 70 s and checks the line against the table within ±100 ms, then four responses with Calm UI on (short, early, streaming, stalled), frame by frame. Unit tests cover both tables, and the craft gate's `stream-shift` and `stream-perf` hold the calm wait on every PR.

### Run Live Activity on the iPhone (ADR 0048 F6)
A run shows on the Lock Screen and in the Dynamic Island: status mark, thread title, time, step, project. One activity at a time (`utils/runActivity.ts` picks the thread, `RunActivityController.swift` starts and ends it, `RunLiveActivity.swift` draws it).

- **Which thread:** one that just stopped to ask beats a working one; otherwise the one on show stays until it is over. A question from before the app opened does not start one.
- **Nothing private.** Never prompt text, code or the question. The step is the plan's current item when it is plain words, else the kind of work ("Reading files", "Searching", "Editing files", "Running a command", "Thinking", "Working"); the agent's own sentences stay off it. A thread without a name yet (its title is the start of the prompt) reads "New thread". A question reads "Waiting for you".
- **Colour:** grey while it works, `attention` only on Needs you, `danger` on the mark of a failed run. The marks differ in shape too. Always the dark `surface-canvas`.
- **Time** counts by itself from the run's start, or from the question. A finished run shows how long it took and leaves after 5 minutes.
- **Tap** opens the thread (`lukahub://thread/<id>`).
- **When it updates:** while the app is on screen, and for about 30 s after it leaves (the time iOS lends an app). Then it stands still until the app is opened again; it is marked out of date 90 s after the last update, and the step reads "Last seen: …" from iOS's next redraw (seen between 2:27 and 2:33 in a test where 2:10 was due). Updates from the hub itself need Apple's push service (APNs), which the hub does not have yet.

### Cards that wait for Luka (ADR 0048 C5, report 5.3 cards)
Amber (`attention`) marks a card that needs an answer, the colour Needs you uses in the sidebar: the mark on a question card, the ring and header strip on a plan approval.

- **Question card** (`InteractiveQuestionCard`): one decision at a time, under the reply it belongs to. The options are full-width rows with a number (1–9), then a row for typing your own answer. The typed-answer row is always there, so choosing it never grows the card. Nothing is picked in advance; a recommended option says "Recommended".
- **Several questions:** "1 of 3 ▾" in the header opens the list of all questions with their answers. A single-choice pick moves on by itself; a multi-select or a typed answer uses **Next**. The last one leads to **Review**, where every answer can be edited and only **Send answers** sends. A single question stays picked until **Send answer**. **Fill recommended** fills the blanks, keeps typed answers and goes to the review. The card's height follows the question on screen.
- **Set aside:** the chevron folds the card to "Decision needed · Resume" with picks and text kept. A normal message in the thread sets the whole batch aside instead: the card becomes "2 questions set aside · View", and no answer is inferred (`QuestionReceipt`).
- **Another engine:** where the thread can continue elsewhere, a chevron beside Send opens "Send and continue on".
- **Keyboard:** the card takes focus when it appears, if nothing is being typed (pointer devices only; a phone keeps its focus). Number keys pick in the current question. ⏎ in a typed answer or a multi-select moves on, and ⏎ on the review sends. A held key or a fast second tap never sends. Esc goes to the composer, and any other letter starts a typed reply there ("type to steer"). On touch the numbers are hidden, and every row is at least 44 pt.
- **Answered:** the card becomes one line, "You chose: Device time zone · Widget · 7:07 PM". A click opens every question with its answer.
- **Plan approval** (`KickoffPlanCard`): while waiting it has an amber 1 px ring and an `attention-tint` header strip and reads "First plan · Waiting for your approval". ⏎ starts building and Esc goes to the composer. It's the target of a Needs-you jump once its questions are answered.
- The reply text is built in one place (`utils/questionCard.ts#formatAnswerReply`). The menu bar's one-click answer (`menuAnswerTurn`) is pinned to it by a test.
- **Run outputs** follow ADR 0076 until [Files in the thread](ideas/2026-12-22-files-in-the-thread/README.md) (ADR 0082) is built. Show one Files detected row per run with safe paths on demand. Replace it with indexed results, grouping visual checks, large and uncertain sets. Open the full list in a focused panel or phone sheet. Back preserves reading position.
- **The open file (ADR 0082 slice 06, behind `HUB_FILES_IN_REPLY`):** from 1100 px it takes the inspector's slot, at 58% of the thread area, and the thread keeps at least 380 px. The clicked picture or name keeps its height on the screen. Under 1100 px it lies over the thread, between the title bar and the message box. Left and right go through the files of the run, Escape goes back one step, Close goes back to the thread. The focus and the selection in the message box stay as they are.
- **Pick and point (ADR 0082 slice 08, same switch):** `Point` and `Pick` stand in the head of an open picture, and only `Pick` on a design. A point is a 24 px numbered dot in the accent colour that keeps its size when the picture is zoomed. Its note is a field beside it, and on a touch screen a strip at the edge of the file, without the keyboard until it is tapped. The chips are one row over the message box that scrolls sideways, each with a small picture, its words and a way to take it off. Under a sent message they wrap.
- **Unavailable files** show a muted, struck-through title and “File unavailable” for missing or protected files. A 403 or 404 updates both lists. Pending paths and missing cards have no preview, copy or feedback action. Deleting through the hub removes the card altogether.
- **Not built yet:** number keys on the approval card.
- **Proof:** `ops/qa/scripts/question-card.mjs` answers a two-question card with the keyboard alone and checks the separate review and send, that the first line stays in place, the record line, Esc and type-to-steer, and the 44 pt rows at 390.

### Composer: queue, steer, stop (ADR 0048 C6, report 5.5)
- **While an agent runs:** ⏎ queues the message as a chip above the composer. ⌘⏎ (Ctrl+⏎) stops the run and sends the message at once (Luka's choice). Esc stops the run, from the composer or anywhere in the thread unless a field, card, menu or dialog takes the key. The placeholder says all three. Idle: ⏎ and ⌘⏎ send, ⇧⏎ is a new line, and ↑ in an empty composer brings back the last prompt. `utils/composerKeys.ts` holds the mapping.
- **Queued chips** (`components/composer/QueueChips.tsx`) sit above the composer, accent-tinted, with Stop & send, ✎ and ✕. ✎ moves the text back into the composer. They go out in order when the run ends.
- **Controls stay put:** one primary slot (Send, Stop or Sending) and no extra Queue button. The mic keeps its 32 px slot while dictating, with the timer and transcription progress floating above it. Recent recordings sit at the start of the right-hand group, so appearing there moves nothing.
- The field grows with `field-sizing: content` up to 200 px; there's no JS autosize.
- **Proof:** the craft gate's `composer` check (enforced) records every control's x position while idle, running and dictating (Chrome's fake microphone), and requires them to be equal. It also checks that ⏎ queues an editable chip, that ⌘⏎ steers, and that Esc stops the agent within 300 ms of the keypress (72 ms locally).

### iPhone composer: one native row (ADR 0048 F4, report 4.8 and slice 29)
- **One calm row** in the iPhone app, drawn by SwiftUI over the page (`apps/ios/LukaHub/Composer/`): ＋, the text field, mic and send, each at least 44 pt. The field grows to about six lines, then scrolls. Glass on iOS 26, a solid surface under Reduce Transparency.
- **The page still decides everything.** The bar is a remote control: queue, steer, stop, drafts, Tidy and voice notes stay in the web composer's code. When the app says it has the bar (`window.__lukaNativeComposer`), the page hides its own form, renders `components/composer/NativeComposerDock.tsx` and reports state with `{cmd: "composer"}`; the bar answers through `window.__lukaComposer(...)`. Browsers, the Mac app and an older iPhone app keep the web composer unchanged; a newer app on an older hub keeps the bar hidden.
- **Return sends.** A new line is the first item of the ＋ menu, and ⇧⏎ or ⌥⏎ on a hardware keyboard. Return never sends while an input method is composing, during dictation, or on an empty field (`ComposerLogic.onReturn`).
- **The ＋ menu** (built by `utils/nativeComposer.ts#buildComposerMenu`, shown as a native menu): New line; Model, Thinking, Agent, Mode; Tidy up this prompt, Copy message, Recent recordings, Compact session; Actions and commands. While a run works it starts with Stop and send now and Stop the run.
- **While a run works** the send slot is Stop on an empty field and Queue once there is text, the same slot in the same place. Queued chips stay in the page, above the bar.
- **`--composer-h`** is the distance from the bar's top edge to the bottom of the screen, set by the app on `<html>`. The page reserves exactly that much, so the thread ends on the bar with the keyboard up or down.
- **Keyboard:** it rises only when Luka taps the field (or Edit on a queued chip, or edit-and-resend). Dragging the thread down carries it away with the finger; a short thread that can't scroll, and the bar itself, take a plain downward swipe.
- **Drafts** are also written to the phone on every keystroke (`ComposerDrafts`, per thread), so a draft survives the app being killed before the page saved it. On the first sync after a launch the phone's copy wins.
- **Overlays:** when a web sheet, the drawer or a dialog covers the composer's place, the bar hides and the keyboard goes.
- **Proof:** `node ops/qa/iphone-sim.mjs` runs XCUITest on a simulator against a throwaway hub: 20 keyboard show/hide cycles (10 by swiping the bar, 10 by dragging the thread) give a worst gap of 0.0 px between the page's reserved space and the bar, with exactly two heights (58 pt keyboard up, 92 pt down); Return sends and New line doesn't; Stop, Queue and the chip; a draft typed and the app killed straight after comes back. `--unit` runs the Return and draft rules without a simulator UI. Not provable in the simulator: real microphone audio and real haptics.

### iPhone sheets: native, with the page's content (ADR 0048 F5, report 5.6 and slice 30)
- **What is native:** the sheet itself (`apps/ios/LukaHub/Sheets/SheetModel.swift`): half and full height (`.medium`, `.large`), the drag indicator, the swipe to close and its motion. What is in it stays web.
- **How the content gets there:** the page opens one child window at launch (`utils/nativeSheet.ts`); the app keeps that web view behind the page, laid out and painting, and moves it into the sheet when asked. Sheets render into it with a React portal (`hooks/useNativeSheet.ts`): one React app, one process, the page's own state. Never load a second copy of the app there.
- **Which sheets:** the inspector (Session overview and its drill-ins) opens at half height; file previews (`OutputPreviewModal`, `MarkdownFileSheet`) open at full height, over the inspector, and closing one brings the inspector back.
- **Half height is not modal:** the thread behind is not dimmed and takes touches (scroll it, open the drawer, switch thread). Full height dims it, as iOS does.
- **Closing:** swipe down (the app tells the page, which closes everything in the sheet), or the content's own close button (the page tells the app). The top 26 pt of the sheet belong to the app, so the sheet can always be dragged by its top; the content starts below.
- **A dialog in the page** (a confirm, the palette) is modal for the whole screen: the sheet steps aside while it is up and comes back after.
- **Fallback:** browsers, the Mac app, an older iPhone app and screens ≥ 768 px keep the web sheets with `SheetGrabber`. Way back on the phone: `defaults write com.kljajicluka.lukahub webSheets -bool YES`.
- **Proof:** `node ops/qa/iphone-sim.mjs --only SheetUITests`: the inspector's content is painted 130–150 ms after the request (limit 200 ms) at half height; the thread behind switches with the sheet up; swipe-down and the close button both close it and the page knows; dragging up reaches full height; a file preview takes the sheet at full height in about 30 ms.

### iPhone: Home is the root (ADR 0048 F5, report 5.6)
- **Home lists what needs Luka first:** Needs you, Running, then (phone widths) a search field that opens "Search or jump to", then Projects. The drawer stays, behind its button and as the secondary way around.
- **A project opens a sheet** in the iPhone app (`components/ProjectThreadsSheet.tsx`): its threads at half height, the ones that need Luka first, then running, then newest; New thread in the header. Elsewhere a project opens its latest thread, as before.
- **Where the app opens** (`utils/reopenRule.ts`, Luka's rule): back in the last thread when he left under ten minutes ago, otherwise Home. The same after the app was killed. A notification, or any link to a thread, always opens that thread. Browsers and the Mac app still open the last thread.
- **Proof:** `node ops/qa/iphone-sim.mjs --only HomeUITests` with the limit shortened to 6 s: back after 1.5 s stays in the thread, back after 8 s shows Home; killed and relaunched at once reopens the thread, relaunched after 7 s opens Home; Needs you sits above search and Projects; the project sheet paints in under 200 ms and opens the tapped thread.

### Scroll pinning (ADR 0048 C3, report 5.3 and P11)
- **Following:** the thread follows a stream only while pinned to the bottom. Any upward intent stops it: a wheel or touch move of 1 px, ↑ / PageUp / Home, or dragging the scrollbar up (`useThreadScrollLock`). Scrolling back within 28 px of the bottom, End, or **Jump to latest** pins it again.
- **Jump to latest:** a pill above the composer while not pinned ("Streaming…" during a run), committed within 100 ms of leaving the bottom.
- **Anchoring of our own:** the thread scroller sets `overflow-anchor: none` and keeps the line at the top of the viewport still itself. WKWebView only gains native scroll anchoring in Safari 27, and one implementation everywhere is what the craft gate can prove. The anchor is the small element under the top edge, kept as its offset from the content's top. Any layout change that moves it (edit chips or the thought row appearing, the live header folding when the turn finishes, a fold row opening, an off-screen turn rendering) is taken out of `scrollTop` in a ResizeObserver, before the frame paints. This is the same approach as `use-stick-to-bottom`, without the dependency.
- **Stable rows:** a finished turn keeps its DOM. Streamdown stays in its block renderer after the stream ends, and a stopped turn's reloaded row keeps its local key, so the anchor survives the finish.
- **Long threads:** above 40 messages the newest viewport (at least three turns) paints first. Older messages mount in interruptible batches and stay mounted. Browser and Mac find see only mounted text until the fill finishes (1.6–2.2 seconds from click for 500 turns on CI). The prompt rail and ⌥↑/↓ address prompts by ID and mount the destination immediately. Select All, question jumps and restoring a detached position can request the full history. The saved message and its offset keep the reader in place across a partial load.
- **Old turns:** finished turns use `content-visibility: auto; contain-intrinsic-size: auto 500px`. The thread uses no native `<details>` (Safari 18 breaks it under `content-visibility`).
- **Proof:** the craft gate's `stream-shift` check scrolls up 400 px during a fixture stream that keeps adding rows above the reader's line and fails on any move over half a pixel, including when the run is stopped. It also checks that a 1 px wheel stops following and that the pill comes within 100 ms. `thread-open` times a 500-turn thread from click to its newest turn painted (budget 500 ms).

### Inspector shell (ADR 0048 D1, report 5.4)
- **Frame:** a right-edge panel, 340 px by default, 260–480 px with a 6 px drag handle on its leading edge (arrow keys nudge 8 px, double-click resets to 340). It pushes the thread when the window is at least 1100 px wide and overlays it (with the elevated shadow) from 1024 to 1099 px. Below 1024 px it stays a sheet (iPhone bottom sheet, iPad right sheet). While a file is open in the slot the inspector stays loaded out of sight and comes back when it closes; asking for the inspector closes the file. Session and every detail view have a Close inspector button in the header that keeps the thread in place.
- **Per project:** `{open, width, view}` is saved per project in `localStorage` under `luka_hub_inspector:<projectId>` (`utils/inspectorPrefs.ts`); the WKWebView keeps it across launches. It starts closed.
- **Keys:** ⌥⌘I shows or hides it, instantly. ⌥⌘1–4 open Changes, Files, Context and Health. On the Mac the View menu has the same commands.
- **Motion:** only a pointer click on the toolbar toggle or the inspector’s close button animates the width, on the `slide` spring (0.3 s, bounce 0, `motion/useSpringSize.ts`); a second click mid-flight turns it around. Keys, drags and Reduce Motion are instant.
- **Proof:** the craft gate's `inspector` check (enforced): ⌥⌘I opens at 340 px with no running animation, the handle's arrow keys widen it, a reload keeps open and width for the project, ⌥⌘I closes with no animation, and a toolbar click runs the spring.

### Session overview (ADR 0048 D2, report 5.4)
- **Default view:** the inspector opens on **Session**, four cards with a live headline each, in ⌥⌘1–4 order (`components/inspector/SessionOverview.tsx`, headlines in `utils/inspectorOverview.ts`):
  - **Changes:** `+120 −34` and "6 files · 2 in last turn" (· "3 commits to merge" on a worktree branch). The counts are the git status's per-file numbers, which the server reads from `git diff --numstat` (staged and unstaged) plus untracked files by line. "Last turn" is the newest finished assistant turn's `changedFiles`.
  - **Files:** the count, plus the three newest outputs as an icon or thumbnail and a name.
  - **Context:** the same % and ring as the composer's context meter, plus "84K of 200K · 3 memory files".
  - **Health:** one dot and one line. "All OK · 2 agents running", or the worst problem in plain words: a failed last run or a blocked `gh` (red), or this thread's agent being unavailable, an active rate limit, or context ≥ 80% (bright grey; amber stays reserved for Needs you). Agents the thread doesn't use don't count.
- **Drill-in:** a card opens its detail with "‹ Session" and the title in the header. Esc (focus in the inspector, not in a field) goes back and doesn't reach the thread's Esc-to-stop. Health's detail lists the problems first, then the running agents with Stop.
- **States:** while loading, the cards keep their height and only the Changes number shimmers. With nothing at all: "Nothing yet. Changes, files and context from this thread appear here."
- **Proof:** the craft gate's `inspector-overview` check (enforced) compares the Changes card with `git diff HEAD --numstat` on the fixture repo, wants Health to be one line reading "All OK" when every agent is available, and the four cards to fit in 600 px (276 px at 1440).

### Changes review (ADR 0048 D3, report 5.4)
- **Where:** the Changes drill-in (`components/inspector/ChangesReview.tsx`). Edit chips, the run footer's files, the header's changes pill, the composer's worktree button, ⌘K's Review changes and **⌘⇧D** all land here, scrolled to the file they name. The old diff drawer stays behind **Commit…** for commit, merge and PR.
- **Width:** Changes opens in the inspector at its usual width (340 px by default, 260–480 px by the drag handle), like Session, Files, Context and Health. It no longer widens to half the window (Luka, 2026-12-17). On the phone it is the sheet.
- **Scopes:** Last turn · All · Branch. Last turn is the newest finished turn's `changedFiles` that are still changed. It opens on Last turn, or on All when that would be empty (Luka, ADR 0048 decision 15). All is the staged diff (each file marked **Staged**) plus the working-tree diff, untracked files included. Branch is `git diff <default>...<branch>` (`GET /api/git/diff?scope=branch`).
- **Files:** each file has a header (path, `+a −d`, a **Viewed** checkbox) and folds. The header row reads "N of M viewed". Viewed is kept per thread with a fingerprint of the file's diff, so it lapses when the file changes again. Ticking Viewed folds the file.
- **Diff:** unified only, with old and new line numbers. There is no side-by-side view: the inspector never gets wide enough for one (Luka, 2026-12-18). The parser is `utils/diffParse.ts`.
- **Per hunk (D4):** each hunk header has **Stage** and **Revert**, or **Unstage** on a staged file. None of these appear on Branch, on binary files or on untracked files. The server finds the hunk itself, by index and header, in the file's current diff (`POST /api/git/hunk`). If the diff changed since it was shown, that's a 409 and the view reloads. Revert applies the hunk in reverse, exactly as `git checkout -p` does. It never asks first (Luka, ADR 0048 decision 15): "Reverted a hunk in …" offers **Undo** for 8 s, which re-applies the patch (`POST /api/git/hunk/undo`, which accepts only a patch for that file). Like Discard, Revert only works in the thread's own worktree and never while a run is going.
- **Comments (D4):** hovering a diff line shows a + at its edge. A comment is anchored to the new-side line, or to the old side for a removed line, and is kept per thread as a draft (`utils/reviewComments.ts`). A bar reads "N comments · Send to agent ⌘↩". Nothing is sent until ⌘↩, from anywhere in the review. Then every comment goes to the agent as **one** message, in file and line order, each with its quoted line. The message goes through the composer's queue, so it waits behind a running turn.
- **Proof:** the craft gate's `changes-review` check (enforced). ⌘⇧D opens on Last turn showing only the last turn's file, All shows both fixture files, one Viewed reads "1 of 2 viewed", and the inspector stays at its standard 340 px at 1440 and 2200 px. `review-comments` (enforced) drafts two comments and sees no chat turn start, then one turn carrying both after ⌘↩. `apps/server/test/gitHunk.test.ts` checks a hunk revert against real `git checkout -p` (answering y, n).

### Files and Context drill-ins (ADR 0048 D5, report 5.4)
- **Files** (⌥⌘2): outputs grouped by run, newest run first. Each group's header is the prompt that started the run, its time and its agent (`groupOutputsByRun` in `utils/contextBreakdown.ts`). The filter chips stay. A card opens the wide preview. **Send feedback on this** puts "Feedback on <title> (<path>): " in the composer after any draft and focuses it. On the phone it also closes the sheet.
- **Context** (⌥⌘3) starts with three sections (`components/inspector/ContextDetail.tsx`):
  - **Context window:** the composer meter's % and tokens over a bar of five categories, each with a legend row of tokens and %.
    - **Instructions** and **Memory** are measured: the size of what the hub injects (rules, profile and personas, then state, ideas, ADRs, decisions and lessons), at 4 characters a token.
    - **Tools** and **Files read** are estimates, marked ≈. Tools is a fixed size per agent for its own system prompt and tool definitions. Files read is 1.5K tokens for each distinct file a Read step opened, or more if the step shows more.
    - **Conversation** is the rest.
    - Categories fill in that order and never past what the agent reports. The whole-number %s use largest-remainder rounding, so they always add up to the meter (Luka, ADR 0048 decision 15).
  - **Loaded now:** the files the hub put in the prompt, largest first, each with a badge (global, project, or auto for the hub's recent turns) and its size. A single Markdown file has **Edit**, an inline editor with Save (⌘↩) and Cancel (Esc). Saving offers **Undo** for 8 s.
  - **Learned this session:** every memory write the hub made since the thread started, each with **Undo**: panel edits, STATE.md updates, ideas, ADRs, decisions, lessons, captures and approved review items.
    - The server keeps a journal with each file's previous content (`apps/server/src/memoryJournal.ts`, `.hub/memory-journal.jsonl`): `GET /api/context/journal`, `POST /api/context/journal/:id/undo`, and `GET`/`PUT /api/context/memory-file`.
    - Undo refuses (409) when the file changed after that write, so it never throws away later work. An undone write stays listed, struck through.
  - Below these come the project-memory sections from before: Distill, STATE.md, Ideas, Decisions, Lessons and Global Brain sync.
- **Proof:**
  - The craft gate's `files-context` check (enforced) opens Context with ⌥⌘3 and wants the segments to add up to the meter's % (±1). It edits a loaded memory file, reads it back through the API, undoes it and reads the original back. On Files it wants the run titled by its prompt, holding both of its files, and Send feedback to pre-fill the composer.
  - `apps/web/test/contextBreakdown.test.ts` and `apps/server/test/memoryJournal.test.ts` cover the maths and the journal.

### Accessibility modes and the focus ring (ADR 0048 E2, report 4.7, slice 22)
- **Flags on `<html>`** (`apps/web/src/utils/a11yFlags.ts`, installed in `main.tsx` before the first render). Each one is present (`="true"`) only while its setting is on:
  - `data-reduce-motion`: `prefers-reduced-motion` or the native Reduce Motion setting.
  - `data-reduce-transparency`: the native setting (Safari has no CSS query for it); `prefers-reduced-transparency` where a browser has it.
  - `data-increase-contrast`: `prefers-contrast: more` or the native Increase Contrast setting.
  - `data-cross-fade`: iPhone "Prefer Cross-Fade Transitions", and always while Reduce Motion is on.
  - Script reads them with `reduceMotion()` / `a11yFlags()` and `onA11yChange(fn)` (a `luka:a11y` window event). The feel session's motion, haptics and sound code reads `data-reduce-motion` from here.
- **Native bridge.** The Mac app (`NativeA11y` in `apps/mac/Sources/main.swift`) reads `NSWorkspace.accessibilityDisplayShould…`; the iPhone app (`AppBridge.accessibilityFlags()`) reads `UIAccessibility`. Both inject `window.__lukaNativeA11y` at document start and call `window.__lukaSetNativeA11y(flags)` on the system's change notification, so a change in Settings reaches the open page without a reload. A flag is on when either source says so.
- **Reduce Motion:** animations run 1 ms, except sheets, dialogs, drawers and popovers, which cross-fade in 160 ms. Transitions keep only colour, opacity and shadow (160 ms); size, position and scale snap. A press shows `surface-selected` instead of shrinking. The companion holds one pose. Haptics stay.
- **Reduce Transparency:** no element has a computed `backdrop-filter`; anything that used `backdrop-blur` gets the solid `surface-raised`; the sidebar is solid `surface-sidebar`; the scrim is denser (72 % dark, 50 % light). On the iPhone the signing banner swaps `.ultraThinMaterial` for a solid card. The Mac app has no native glass yet (F3 adds it and must gate it on this flag).
- **Increase Contrast:** `hairline-strong` (rings, control borders) becomes `text-tertiary` (≥ 3:1) and `hairline` (dividers) 70 % of it; companion pills get a 1 px `text-tertiary` outline.
- **Focus ring:** `:focus-visible` draws `--focus-ring-width` (2 px) of `accent-text` (`--color-accent-fg`) at `--focus-ring-offset` (2 px), so the ring sits on the surface around the control: 9.37:1 on the dark canvas, 6.77:1 on the light one, and at least 5.38:1 next to any control the gate reaches. Resize handles (`data-focus-indicator="line"`) show a 2 px `accent-text` line instead. Text fields show the caret.
- **Focus not obscured (SC 2.4.11):** after each keyboard focus, `utils/focusUnobscured.ts` checks the element's centre and corners; when sticky or fixed UI (toolbar, composer, inspector header, batch bar) covers all of them, it scrolls the element's scroller just past it.
- **Proof:** the craft gate's `a11y-modes` check (enforced) flips the native and media sources and wants the attributes without a reload, no `backdrop-filter` with Reduce Transparency, no transform animation under Reduce Motion, and text-tertiary rings with Increase Contrast. `focus-ring` (enforced) tabs through Home, a thread and its Changes review in both themes (about 100 stops each) and wants a 2 px ring ≥ 3:1 against its surroundings at every stop, with none hidden. `apps/web/test/a11yFlags.test.ts` covers the flag logic and the scroll maths.

### Frontend stack
- React 19 + Vite 6 + TypeScript + Tailwind 4 + Radix (`Popover`, `Dialog`); vendor chunks split into `react` and `markdown` (react-markdown, Streamdown, marked, remend).
- iOS PWA: `100dvh`, safe-area insets applied once (top bar, composer, sheets), `apple-touch-icon` PNG, a pre-paint theme script (no flash), and a system-aware default theme.

---

## 2. Responsive Adaptive 3-Zone Shell (Single Frontend)

### Breakpoints & Layout
- **Laptop / Desktop (`>= 1024px`)**:
  - **Left Rail (`248px`)**: Home ("Company Hub") button, Workspace switcher (`Global Brain` + registered repos), `+ New Thread`, thread list, theme toggle, Tailscale identity/connection pill (`/api/me`).
  - **Center Canvas (`flex-1`, `max-w-3xl` stream)**: Active thread header (`workspace · branch/mode`) + unified multi-agent timeline + floating composer with Agent Status Bar.
  - **Collapsible Right Inspector (`340px`, see "Inspector shell" above)**: Changes, Files, Context and Health (formerly):
    1. **Brain** (`STATE.md`, Ideas, ADRs, manual `Sync Brain` button)
    2. **Diff / Worktree** (changed files, unified hunks, `Discard`, `Local Commit`, `Merge worktree → main`)
    3. **Usage & Tools** (honest agent status, turn counts, context bundle sources, host tools `gh` & Cloudflare)
- **iPad (`768px–1023px`)**:
  - Full-width centered conversation canvas with slide-over Left Drawer (Workspaces + Threads) and slide-over Right Sheet (Brain / Diff / Usage).
- **iPhone (`< 768px`) — iOS-Native Thumb Ergonomics**:
  - **Slim Top Bar (`52px` + safe-area-top)**: Sidebar icon · title button (Home or `workspace / thread`, opens the command palette) · New thread · Inspector icon. Changes badge only when there are changes.
  - **Full-Height Thread Stream**: Smooth touch scrolling, no permanent sidebars or cramped 4-tab bottom bar.
  - **Floating Bottom Composer (`safe-area-bottom`)**: A single card: auto-growing input on top; `+` (quick actions), agent chip, `Ask | Edit` and a round Send/Stop button underneath. In the iPhone app this is the native row (see "iPhone composer").
  - **Native-Feeling Bottom Sheets**: Workspaces, Decision Popover, Brain, Diff/Worktree, and Quick Actions. In the iPhone app the inspector and file previews are native sheets (see "iPhone sheets").

### Launch Behavior
- Open directly into the **last active thread** (saved locally + synced from `/api/threads`), with a **1-tap Home icon** to open the **Company Hub** board.
- **iPhone app:** the last thread only when Luka left under ten minutes ago, otherwise Home (see "iPhone: Home is the root").

---

## 3. Core Views & Signature Interactions

### A. Visual "Company Hub" Home
- **Global Brain Hero Card (`~/luka-brain`)**:
  - Displays Global Brain summary, total ideas/ADRs, and an explicit user-triggered **`Sync Brain (Pull / Push)`** action (Markdown only; never SQLite or `.env`).
- **Personal Repo Cards (`GET /api/workspaces?discover=1` + per-workspace context summaries)**:
  - Each registered personal repo card shows: repo name, `stateHeadline`, `ideasCount`, `openQuestionsCount`, uncommitted diff / active worktree count, pending Grok reply badge, and 1-tap jump into its latest thread.
  - Discovered `.git` folders under `~/projects` appear cleanly with a 1-tap **`+ Register`** action.

### B. Honest Agent Status Chip & Decision Popover
- *Revised 2026-12-06*: the three always-on pills are now **one agent chip** inside the composer (health dot + `Claude` / `Antigravity` / `Grok · PM`, plus `· N waiting` when Grok replies are pending). Tapping it opens the decision popover with all three agents, their status, `unavailableReason`, turn counts, Grok persona pills and per-agent Hand off.
- Right side of bar:
  - **Real Context Gauge**: `usedChars / maxChars` from `/api/context/bundle` (e.g. `4.2k / 16k`).
  - **`Ask/Plan` vs `Edit` Toggle**: Shows the isolated worktree branch pill (e.g. `hub/thread-slug`) when `Edit` mode is active.
- **Decision Popover** (on tap/hover):
  - Per-agent honest status (`Ready`, `Pending`, `Rate-limited`, `Cooldown until HH:MM`), local session turn counts, recommended role fit, and personal host tool health (`gh` as `kljajic-luka`, Cloudflare `wrangler`/MCP).
  - **1-tap Cross-Agent Handoff** button when an agent is rate-limited or cooling down.

### C. 1-Tap In-Thread Message Actions
- Subtle inline action strip on assistant messages (tap/hover):
  - `Hand off →` (choose target agent or Grok persona)
  - `Save Idea` (calls `POST /api/context/capture` or `/api/context/ideas` with inline toast)
  - `Draft ADR` (captures architectural decision directly to active workspace or Global Brain)
  - `Update STATE` (refreshes `STATE.md` for the workspace)
  - `Copy for Grok` (copies context-packed persona prompt for the iOS Grok app)
- **Inline Grok Pending Card**: Displays `Copy Context-Packed Prompt` + compact `Paste / Log Reply` box returning answers directly into the thread.

### D. 2-Step Review Chains
- Triggered from `⌘K` or composer `+` menu with starter presets:
  - `Claude UX → Antigravity Code`
  - `Grok Critic → Claude Architecture`
  - `Antigravity Plan → Antigravity Edit`
- Shows a slim 2-step progress strip above the composer and **always pauses between Step 1 and Step 2** for 1-tap `Approve & Continue`, `Edit Prompt`, or `Cancel`.

### E. Global `⌘K` Command Palette & Mobile Quick-Action Sheet
- Instant keyboard palette (`⌘K` on laptop) / 1-tap `+` Quick Action Sheet (iPhone/iPad) for:
  - Switch Workspace / Open Company Hub
  - New Thread
  - Switch Agent / Grok Persona (`@grok-pm`, `@grok-critic`, `@grok-ops`)
  - Start 2-Step Chain
  - Capture Idea / Draft ADR / Update STATE
  - Open Diff / Worktree Drawer
  - `Sync Brain` / Toggle Dark-Light Theme

### F. Inline File-Change Pills → Slide-Over Diff & Worktree Drawer
- Coding turns render compact file-change pills (e.g. `M apps/server/src/server.ts +14 -3`).
- Tapping any pill opens the **Diff & Worktree Drawer**:
  - Active branch / isolated `.hub/worktrees/<thread-id>` indicator
  - Unified file hunks in monospace
  - `Discard`, `Local Commit` (with commit message input), and `Merge worktree → main`
  - **Safety**: Never auto-push from the UI; remote pushes require explicit confirmation outside the automatic loop.

---

### G. Auto-runs card and job page (ADR 0065)

The header pill opens a 372 px popover on Mac and a bottom sheet on iPhone. Its label shows the highest-priority state: Needs you, building, paused, or fixed today. The card shows one full active job with Build, Check and Merge, then compact rows for other jobs. Two Needs you rows are visible before the count. Day summaries expand in place. At rest the card fits 60 words and eight controls, with 44 pt touch targets on iPhone.

The header flag and **Queue as Auto Run** focus the same input. Return adds the job. The Auto picker sets a model and effort for one job. Pause lets active work finish.

A row opens the job page in its thread. The ending comes first, followed by the actual agent and elapsed time, any before and after images, and the action. Details reveal the conversation, proof and PR. Answer and Add detail focus the message box. Undo and Close confirm in the same button.

## 4. API Wiring Map (Phases 1–3)

### Existing Endpoints (Phases 1 & 2)
- Auth & Health: `GET /api/health`, `GET /api/me`
- Agents & Chat: `GET /api/agents`, `POST /api/route`, `POST /api/chat`, `POST /api/chat/stream` (SSE: `route`, `start`, `delta`, `message`, `tool`, `pending`, `done`, `error`)
- Orchestration & Grok: `POST /api/handoff`, `POST /api/plan`, `POST /api/agents/grok/reply`
- Workspaces & Threads: `GET /api/workspaces?discover=1`, `POST /api/workspaces`, `DELETE /api/workspaces/:id`, `GET /api/threads`, `POST /api/threads`, `GET /api/threads/:id`, `PATCH /api/threads/:id`, `DELETE /api/threads/:id`
- Context & Usage: `GET /api/context?workspaceId=...`, `GET /api/context/bundle?workspaceId=...`, `POST /api/context/state`, `POST /api/context/ideas`, `POST /api/context/adr`, `POST /api/context/capture`, `GET /api/usage?workspaceId=...`

### Phase 3 Endpoints (Consume with Graceful Fallback if Unconfigured)
- Git / Worktree operations: thread worktree status, unified diff, discard, local commit, and merge-to-main endpoints.
- Multi-persona Grok prompt-pack & persona listing (`BRAIN_DIR/personas/`).
- Honest agent cooldown/status + host tool telemetry (`gh`, Cloudflare `wrangler`/MCP).
- Manual `POST /api/brain/sync` (pull/push Markdown only for `~/luka-brain`).

---

## 5. Phase 4 Acceptance Checklist

1. `export PATH="$HOME/.local/bin:$PATH" && npm run typecheck && npm run lint && npm test && npm run build` all pass cleanly.
2. Verified visually and functionally at:
   - iPhone (`390×844`, safe-area padding, thumb composer, bottom sheets)
   - iPad (`820×1180`, slide-over drawers)
   - Laptop (`1440×900`, 3-zone shell + `⌘K` palette)
   in both **Dark Graphite** and **Light Mode**.
3. No `localStorage` bearer-token prompt required when authenticated via Tailscale Serve (`GET /api/me` succeeds cleanly; optional `HUB_TOKEN` setting stays tucked in Settings for non-Tailscale dev).
4. Zero fake quota percentage bars, zero work-account references, zero auto-push behavior.
