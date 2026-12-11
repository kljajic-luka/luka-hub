# Calm, legible status makes agent workspaces premium

In December 2026 the agent apps people admire share a skeleton: a quiet left list of sessions grouped by project, a centre conversation with the composer at the bottom, and a right-hand area that shows results as summary cards you can open into full panes. What sets the best ones apart is legibility rather than decoration: at a glance you can see which agent is working, which one needs you, and what changed. Claude Code desktop, the Codex app, Antigravity and Cursor 3 all rebuilt around parallel sessions, run summaries and diff review between February and April 2026 ([S4](https://www.macrumors.com/2026/04/15/anthropic-rebuilds-claude-code-desktop-app/), [S11](https://every.to/p/codex-vibe-check), [S23](https://dev.to/gabrielanhaia/cursor-3-glass-replaced-composer-with-an-agents-window-1pcg)). Craft apps add restraint. Linear's 2026 refresh dimmed the sidebar, shrank icons and removed coloured icon backgrounds under the rule "Don't compete for attention you haven't earned" ([S68](https://linear.app/now/behind-the-latest-design-refresh)). Raycast 2.0 shows that a React UI inside `WKWebView` can feel native when the shell handles windows, menus, popovers and materials ([S36](https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast.md)). Your app already has the right bones (a dark monochrome base, one accent, an AppKit host rather than Catalyst), so most of the gap closes in small slices. The biggest wins are these: a four-state thread status with a "Needs you" entry, no per-project icons, an inspector rebuilt as summary cards, run output folded the way Claude and Cursor fold it (but never hiding the agent's own words), honest waiting feedback, a pass on Mac conventions, a native composer and sheets on iPhone, and an icon built from the companion. The rest of this report turns that into tokens, layouts, a ranked one-day backlog and the decisions only you can make.

**How to read the marks.** Every claim with a link is sourced; the number matches the source list in section 10. **[I]** marks the researchers' or this writer's inference. **[U]** marks something believed true but not verified against a source in this research. **[C]** marks values computed here (OKLCH to sRGB, WCAG 2 contrast, APCA Lc, spring constants). Where the notes contradict each other or correct a common belief, a **Correction** or **Conflict** note says so.

**Corrections the notes flag that change decisions.** (1) WCAG 2.2 **SC 2.4.11 is Focus Not Obscured (Minimum), Level AA**, and **SC 2.4.13 Focus Appearance is Level AAA** ([S116](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html)). The 2.4.11 level is [U] in the notes. For AA, the rules that bind focus styling are 2.4.7 (focus visible) and 1.4.11 (3:1 non-text contrast). This report meets 2.4.13 anyway because it costs nothing. (2) **The spring damping formula on the WWDC23 slide is wrong.** The corrected form, damping = (1 − bounce)·4π/duration, reproduces Apple's own `Spring(duration: 0.5, bounce: 0.3)` = (stiffness 157.9, damping 17.6) exactly; the slide's form would give negative damping ([S92](https://developer.apple.com/videos/play/wwdc2023/10158/), [S93](https://developer.apple.com/forums/thread/739811), [S94](https://developer.apple.com/documentation/swiftui/spring)). Every spring in section 4 uses the corrected form. (3) **No source confirms 120 Hz in WKWebView.** WebKit bug 173434 is still open, a "near 60fps" preference is on by default, and a developer reports WKWebView `requestAnimationFrame` capped at 60 Hz on 120 Hz iPads ([S59](https://bugs.webkit.org/show_bug.cgi?id=173434), [S60](https://developer.apple.com/forums/thread/773222)). Budget for 60 fps in the web layer. (4) **Safari has no `prefers-reduced-transparency`** in any version through 27.3 ([S55](https://caniuse.com/mdn-css_at-rules_media_prefers-reduced-transparency)). That setting has to come over the native bridge.

---

## 1. Executive summary: the ten changes that matter most

The ranking weighs perceived quality and first-time clarity equally, then effort. Items 1–4 are mostly about clarity, 5–8 about feel, and 9–10 about native fit and identity.

| # | Change | Why (one line) |
|---|---|---|
| 1 | **Give every thread one of five states (Working, Needs you, Done–unreviewed, Error, Idle), shown in a fixed status slot on its sidebar row. Bubble the state up to collapsed projects and to a pinned "Needs you" row at the top of the sidebar.** | Users of Cursor and Codex keep asking for glanceable, cross-project "what needs me" signals, and a status that lies (a plan approval shown as "completed") was a reported Cursor bug ([S26](https://forum.cursor.com/t/agent-window-statuses-broken/157310), [S27](https://forum.cursor.com/t/dedicated-agent-progress-board-in-the-agents-sidebar-like-claude-desktop-orca/174813), [S19](https://community.openai.com/t/add-a-global-view-for-active-and-unread-side-chats/1398535.md)). |
| 2 | **Remove per-project icons. Show hierarchy with type weight (project 600, thread 400), dim the sidebar below the content, and use amber for "Needs you" as the only saturated colour.** | Icons for user-created items add no recognition that the name doesn't already give, and Linear removed coloured icon backgrounds in 2026 for calm ([S73](https://www.nngroup.com/articles/icon-usability/), [S68](https://linear.app/now/behind-the-latest-design-refresh)). |
| 3 | **Replace the four equal inspector tabs with a "Session" overview of four summary cards (Changes, Files, Context, Health). Each card opens a detail view or a wider pane, and diffs get room to breathe.** | Claude Code desktop's session panel uses exactly this pattern (cards such as "+12 −1" that open the diff), and it is easier to scan than tabs that hide content ([S2](https://code.claude.com/docs/en/desktop-changelog.md), [S1](https://code.claude.com/docs/en/desktop)). |
| 4 | **Fold each agent turn into a fixed anatomy: "Thought for 12s", then "Explored 8 files · Ran 3 commands", then file-edit chips, then the reply in full, then a footer "Worked for 4m 12s · 11:42". Errors are never folded, and neither is anything the agent wrote.** | Folding is the 2026 norm, and the loudest complaints arise when folding hides the agent's prose or widgets ([S28](https://forum.cursor.com/t/new-version-hides-agent-tool-call-details-in-defiance-of-setting/165292), [S124](https://claudeissues.com/issue/90425-desktop-app-collapses-assistant-text-written-between-tool-calls-substantive-answ)). |
| 5 | **Follow Nielsen's waiting timeline: send feels instant (<100 ms), a calm status line appears after about 1 s, an elapsed timer after 10 s, an honest "still waiting" after 60 s without events, and a native notification when you are away. The companion narrates only real events, at most about one pill per 20–30 s.** | Nielsen's Aug 2026 guidance for agents: no fake percentages, show live steps and elapsed time, and assume the user has left after a minute. Claude Code's random spinner words drew sustained complaints ([S107](https://www.uxtigers.com/post/progress-indicators), [S87](https://github.com/anthropics/claude-code/issues?q=is%3Aissue+spinner+in%3Atitle)). |
| 6 | **Make streaming smooth: Streamdown for incremental Markdown, a word buffer flushed once per animation frame, `use-stick-to-bottom` with a "Jump to latest" pill, memoized finished turns, and `content-visibility: auto` on old turns.** | These libraries exist for exactly this job (unterminated Markdown, no re-render of finished code blocks, stick-to-bottom without `overflow-anchor`), and layout jumps are the main thing that makes a stream feel cheap ([S104](https://vercel.com/changelog/streamdown-2-5), [S109](https://raw.githubusercontent.com/samdenty/use-stick-to-bottom/main/README.md)). |
| 7 | **Move to OKLCH tokens: a dark scale hued to the iris accent, muted text at ≥4.5:1 everywhere it appears, separate fill and text versions of the accent, faint rings instead of borders, nested radii that follow outer = inner + padding, and `system-ui` type on Apple's 13/16 Mac scale.** | Muted text is the most common dark-mode contrast failure (Radix step 10 is only 4.15:1 [C]), and concentric radii plus fewer borders are the details practitioners single out ([S111](https://raw.githubusercontent.com/radix-ui/colors/main/src/dark.ts), [S114](https://jakub.kr/writing/details-that-make-interfaces-feel-better)). |
| 8 | **Retune motion and haptics: press to scale 0.97, springs from (duration, bounce) using the corrected formula, no animation on anything triggered from the keyboard, impact (not selection) haptic on long-press, error (not warning) haptic on failures, and a real Reduce Motion mode.** | Apple and Emil Kowalski agree on short, ease-out, interruptible motion with no animation on frequent actions, and the HIG restricts each haptic to its documented meaning ([S91](https://developer.apple.com/design/human-interface-guidelines/motion), [S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md), [S100](https://developer.apple.com/design/human-interface-guidelines/playing-haptics)). |
| 9 | **On Mac, do a native-conventions pass: default cursor, no hover on buttons, non-selectable chrome, a native `NSMenu` for every command, a working drag region, reveal only after first paint, and vibrancy behind the sidebar. On iPhone, make the composer and the sheets native.** | Critics call Electron AI apps "a website with window controls", and iOS 26 has WKWebView keyboard and viewport bugs that break fixed-bottom web composers ([S35](https://allenpike.com/2025/why-is-chatgpt-so-good-claude), [S34](https://daringfireball.net/2026/07/claudes_criminally_bad_mac_app_is_an_inside_job), [S43](https://developer.apple.com/forums/thread/800125)). |
| 10 | **Build identity from one motif. Make a layered Icon Composer icon whose glyph is a chunky version of the companion on an iris field, give the accent exactly three jobs, and use no sparkles.** | On macOS 26+ the icon shape is forced, so distinctiveness has to come from the motif inside it. A mascot-derived pixel sprite (Clawd) earned real attachment, while sparkles test as meaningless ([S78](https://developer.apple.com/design/human-interface-guidelines/app-icons), [S85](https://cloud.starkinsider.com/2025/10/clawd-ai-retro-mascot-command-line.html), [S75](https://www.nngroup.com/articles/ai-sparkles-icon-problem/)). |

---

## 2. Principles: twelve testable rules, each tied to evidence

These principles turn "premium" into checks you can fail. Each has a test you can run on a screenshot, a stopwatch or a three-person five-second test.

| # | Principle | How to test it | Evidence |
|---|---|---|---|
| P1 | **Colour means state, never decoration.** With the app at rest, at most one saturated hue is on screen. Amber means "needs you", red means error, iris means focus or a primary action. | Screenshot the idle app, desaturate everything except hues with OKLCH C > 0.08, and count the coloured regions. Target: zero at rest except the accent focus ring, plus amber only where something needs you. | Apple: sidebar icon colour must "serve a clear purpose", like Mail's yellow VIP ([S62](https://developer.apple.com/design/human-interface-guidelines/sidebars)). Linear removed coloured team icons ([S68](https://linear.app/now/behind-the-latest-design-refresh)). |
| P2 | **"What needs me?" can be answered without opening anything.** | In a five-second test, a first-time user points to the thread waiting for them, and to the one still working, without clicking. | Requests for glanceable status and a global unread view in Cursor and Codex ([S27](https://forum.cursor.com/t/dedicated-agent-progress-board-in-the-agents-sidebar-like-claude-desktop-orca/174813), [S19](https://community.openai.com/t/add-a-global-view-for-active-and-unread-side-chats/1398535.md)). |
| P3 | **Words before pictures.** Every navigation destination has a visible text label, and nothing the user creates requires an icon. | Audit: no icon-only control in navigation without a visible label or a native tooltip; the project-creation form has no icon picker. | NN/g: "always include a visible text label"; hover-only labels fail on touch ([S73](https://www.nngroup.com/articles/icon-usability/)). |
| P4 | **Summary first, detail on demand, and the agent's own words are never folded.** | A 40-tool-call run renders as three or fewer collapsed rows above the full reply; every assistant paragraph is visible without expanding anything; failed steps are visible without expanding. | Google: "scrolling through raw tool calls is tedious" ([S20](https://developers.googleblog.com/en/build-with-google-antigravity-our-new-agentic-development-platform/)); Cursor and Claude Code complaints about folded prose ([S28](https://forum.cursor.com/t/new-version-hides-agent-tool-call-details-in-defiance-of-setting/165292), [S124](https://claudeissues.com/issue/90425-desktop-app-collapses-assistant-text-written-between-tool-calls-substantive-answ)). |
| P5 | **Narration carries information first and flavour second.** | Every status string and companion pill is verb + object taken from a real event ("Running tests · 42/118"). No string comes from a random list, and no status text uses exclamation marks. | Claude Code spinner-verb complaints ("obnoxious", "unprofessional", an accessibility barrier), answered with a `spinnerVerbs` setting ([S87](https://github.com/anthropics/claude-code/issues?q=is%3Aissue+spinner+in%3Atitle), [S88](https://aiproductivity.ai/news/disable-claude-code-spinner-verbs/)); Nielsen: "avoid chirpy 'thinking' animations that don't map to real work" ([S107](https://www.uxtigers.com/post/progress-indicators)). |
| P6 | **Time is honest.** There are no percent-done bars for agent work, elapsed time only goes up, spinners appear after about 1 s and stay at least 0.5 s once shown, and stalls are named. | Stopwatch: nothing indicates "loading" under 1 s, and the timer never resets mid-run. Kill the event stream for 60 s and a "Still waiting on the model · 1m 02s" line appears. | Nielsen, Aug 2026: the agent "denominator problem", the 1 s spinner delay, minimum display time ([S107](https://www.uxtigers.com/post/progress-indicators)). |
| P7 | **Nothing animates that you do a hundred times a day.** Keyboard-triggered actions and palette open are instant; other UI motion stays at or under 300 ms (sheets excepted). | Use `document.getAnimations()` after ⌘K, ↑/↓ in the sidebar and ⌥⌘I: no running animations. Audit the token file: no UI duration above 300 ms except sheet and toast tokens. | Emil Kowalski: "Keyboard-initiated actions are never animated" ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)); HIG: avoid motion on frequent interactions ([S91](https://developer.apple.com/design/human-interface-guidelines/motion)). |
| P8 | **Anything you can grab can be caught mid-flight and keeps its velocity.** | Grab a sheet or panel during its animation: it follows the finger at once with no jump, and on release it springs from the release velocity. | WWDC23: springs keep velocity when retargeted ([S92](https://developer.apple.com/videos/play/wwdc2023/10158/)); Motion `visualDuration` includes the velocity of an interrupted gesture ([S99](https://motion.dev/docs/spring)). |
| P9 | **Nothing is applied, renamed or sent without you seeing it.** | Diffs can be reverted per hunk; review comments sit in a batch until you press ⌘↩; the app never renames a project, thread or branch without an undo toast. | Cursor users protesting auto-accepted edits ([S30](https://forum.cursor.com/t/cursor-auto-accepted-changes-without-my-review-on-2-6-19/154713)); Conductor renaming workspaces without asking ([S32](https://thenewstack.io/a-hands-on-review-of-conductor-an-ai-parallel-runner-app/)). |
| P10 | **Mac conventions beat web conventions.** | Checklist: arrow cursor on buttons, no hover highlight on filled buttons, chrome text cannot be selected, every palette command is also in the menu bar, the window drags from any empty top area, no system beep on keypress. | Evil Martians' Mac checklist; Raycast's "no pointer cursor or hover highlights"; the Claude drag-region bug ([S39](https://evilmartians.com/chronicles/how-to-make-absolutely-any-app-look-like-a-macos-app), [S36](https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast.md), [S35](https://allenpike.com/2025/why-is-chatgpt-so-good-claude)). |
| P11 | **Zero layout shift while streaming.** | Scroll up 400 px during a two-minute stream: the first visible line's `getBoundingClientRect().top` changes by 0 px. Reserved-height cards (file, question) never resize after first paint. | `use-stick-to-bottom` does its own anchoring because Safari lacked `overflow-anchor` until Safari 27 ([S109](https://raw.githubusercontent.com/samdenty/use-stick-to-bottom/main/README.md), [S46](https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-saf)). |
| P12 | **Accessibility settings switch modes, not just switch things off.** Reduce Motion swaps movement for cross-fades, Reduce Transparency makes surfaces solid, and Increase Contrast adds outlines. Feedback survives in every mode. | With each setting on: press feedback still visible (colour change), no transform animations, no `backdrop-filter`, rings ≥3:1. | Apple: Reduce Motion "disables any elastic properties", Reduce Transparency makes glass "frostier", Increase Contrast adds borders ([S101](https://developer.apple.com/videos/play/wwdc2025/219/)); "Fewer and gentler animations, not zero" ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)). |

---

## 3. Benchmark teardown: everyone converged on one skeleton and differs on the unit of work

By late 2026 every leading agent app arranges the window the same way. Sessions sit on the left, grouped by project. The conversation or task stream is in the centre with the composer at the bottom. Results (diff, files, browser, plan) live on the right. The apps disagree on the **unit of work**: a conversation thread in Claude Code desktop and Codex, a tiled agent in Cursor 3, an isolated branch workspace in Conductor, a commentable artifact in Antigravity, and a PR-bound task in GitHub mission control. Each choice reflects a theory of trust. Google says plainly that "delegating work to an agent requires trust, but scrolling through raw tool calls is tedious" ([S20](https://developers.googleblog.com/en/build-with-google-antigravity-our-new-agentic-development-platform/)). GitHub argues that "session logs show reasoning, not just actions" and that catching a problem five minutes in "might save an hour" ([S33](https://blog.github.com/ai-and-ml/github-copilot/how-to-orchestrate-agents-using-mission-control/)).

What reviewers notice first is a sidebar that makes kicking off tasks "dead simple" and a clean diff panel. Every's reviewers called Codex's right-hand diff sidebar "a standout feature" ([S11](https://every.to/p/codex-vibe-check)). Trust over weeks comes from accurate diffs that you can comment on, early steering, and an app that feels native. The sharpest criticism in 2026 is aimed at non-native feel: Gruber called Claude's desktop app an "Electron clunker", and Allen Pike contrasted it with ChatGPT's native Mac app, which "looks like a Mac app and feels like a Mac app" ([S34](https://daringfireball.net/2026/07/claudes_criminally_bad_mac_app_is_an_inside_job), [S35](https://allenpike.com/2025/why-is-chatgpt-so-good-claude)). For your app this matters because it is web inside a native shell. You get the agent-app information architecture from the web layer and the trust of native feel from the shell.

**Caveat on the motion, haptics, colour and type columns.** No fetched source documents these at value level for any agent app. Cells marked "n/s" (not sourced) mean exactly that. Nothing here was measured from the apps themselves.

### AI agent apps

| App (date) | Structure | Sidebar | Thread / task view | Side panel | Motion | Haptics | Colour & type | Onboarding & clarity | What to borrow |
|---|---|---|---|---|---|---|---|---|---|
| **Claude Code desktop** (Apr–Dec 2026) | Session list, chat, and panes you can drag, resize and pop out; split view dims the unfocused session ([S1](https://code.claude.com/docs/en/desktop)) | All active and recent sessions; filter by status, project or environment; group by project; + New (⌘N); Archived ([S1](https://code.claude.com/docs/en/desktop)) | Streams responses; view modes Normal / Thinking / Verbose (Summary was added in April and later removed); side chat ⌘; ; Esc stops ([S1](https://code.claude.com/docs/en/desktop), [S4](https://www.macrumors.com/2026/04/15/anthropic-rebuilds-claude-code-desktop-app/)) | Session details cards: Environment, Changes (`+12 −1` opens the diff), Context %, background tasks; panes for diff, browser, terminal, files, plan ([S2](https://code.claude.com/docs/en/desktop-changelog.md)) | Unfocused split pane dimmed; minimized pane floats ([S1](https://code.claude.com/docs/en/desktop)) | n/s | n/s; criticized as non-native Electron ([S34](https://daringfireball.net/2026/07/claudes_criminally_bad_mac_app_is_an_inside_job)) | Mode selector (Manual through Bypass) and usage ring in the composer; OS notification when a session you aren't viewing finishes ([S1](https://code.claude.com/docs/en/desktop)) | Summary cards that open panes; comment on a diff line → new diff; Code-review card with "Fix this one / Apply fixes" |
| **Claude iOS** (Nov 2026, iOS 26+) | Custom bottom tab bar: Chat, Projects, Code, Artifacts ([S9](https://claude.com/changelog/claude-for-ios-design-refresh)) | Long-press a tab for recent items; swipe across the bar to switch ([S8](https://designcompass.org/en/2026/11/23/claude-mobile-app-tab-bar-redesign/)) | Code tab starts a session on a connected device | n/s | Swipeable tab bar | n/s | Custom tab bar chosen "to draw more attention to the message input field" ([S8](https://designcompass.org/en/2026/11/23/claude-mobile-app-tab-bar-redesign/)) | Remote Control mirrors desktop sessions ([S1](https://code.claude.com/docs/en/desktop)) | Mobile as a remote control; the input stays the hero |
| **OpenAI Codex app** (Feb–Dec 2026) | Left threads by project, centre thread, right review sidebar ([S11](https://every.to/p/codex-vibe-check)); Electron ([S17](https://simonwillison.net/2026/Feb/2/introducing-the-codex-app/)); computer use and parallel agents on the Mac from Apr 2026 ([S13](https://mjtsai.com/blog/2026/04/17/)) | New chat, Pinned, Projects, Recents; projectless chats sit beside projects ([S14](https://learn.chatgpt.com/docs/features), [S12](https://codex.danielvaughan.com/2026/04/17/codex-app-workspace-pr-review-task-sidebar-artifact-viewer/)) | Plan mode, Goal; ⏎ approves and Esc declines a request; ⌘⌥A jumps to the next chat needing attention; ⇧Esc clears unread ([S15](https://learn.chatgpt.com/docs/reference/commands)) | Review pane with scopes (Unstaged, Staged, Commit, Branch, Last turn), stage or revert per hunk, inline comments ([S16](https://learn.chatgpt.com/docs/code-review?surface=app)); task sidebar with plan, sources and artifacts ([S12](https://codex.danielvaughan.com/2026/04/17/codex-app-workspace-pr-review-task-sidebar-artifact-viewer/)) | n/s | n/s | "Clean" ([S11](https://every.to/p/codex-vibe-check)); icon too similar to ChatGPT's ([S18](https://community.openai.com/t/feedback-distinguish-the-codex-and-chatgpt-classic-icons-more-clearly/1393191)) | Automations feed a review queue; complaints about worktree friction ([S10](https://dev.to/sivarampg/openais-new-codex-mac-app-is-an-agent-command-center-and-its-lighting-up-the-devtool-wars-3aek)) | "Last turn" diff scope; keyboard approve/decline; "next needing attention" shortcut; projectless chats |
| **Google Antigravity** (Nov 2025–Nov 2026) | Editor View plus an agent-first Manager surface ([S20](https://developers.googleblog.com/en/build-with-google-antigravity-our-new-agentic-development-platform/)) | Projects → conversations; ⌘K full-text picker ([S21](https://orbtile.com/guides/google-antigravity-agent-manager), third-party) | "Worked for" summary per turn; changed-files card with Review and Accept all / Reject all ([S21](https://orbtile.com/guides/google-antigravity-agent-manager)) | Overview: Subagents, Background Tasks, Goals, Artifacts, Documents, four items each plus "See all" ([S21](https://orbtile.com/guides/google-antigravity-agent-manager)) | n/s | n/a | n/s | Plan Review Policy (Always Ask / Always Proceed); comments steer without stopping execution ([S20](https://developers.googleblog.com/en/build-with-google-antigravity-our-new-agentic-development-platform/)) | Artifacts as the unit of review; the "Idle" state (finished but can be woken) |
| **Cursor 3 / 3.1** (Apr 2026) | Full-screen Agents Window with tiled panes whose layout persists ([S24](https://cursor.com/changelog/3-1)) | Group by status: Draft, Running, Needs attention, Done ([S26](https://forum.cursor.com/t/agent-window-statuses-broken/157310)) | Reads and searches always fold into "Explored N tools"; "Working for 1m 15s" ([S28](https://forum.cursor.com/t/new-version-hides-agent-tool-call-details-in-defiance-of-setting/165292)) | Per-agent diff that jumps to the line; Design Mode annotations on a browser preview ([S23](https://dev.to/gabrielanhaia/cursor-3-glass-replaced-composer-with-an-agents-window-1pcg)) | Voice shows waveform, timer and cancel/confirm; prompt buttons stay put ([S24](https://cursor.com/changelog/3-1)) | n/a | 600+ icons redrawn: 1.25 px stroke at 16 px, 1.5 px at 24 px ([S84](https://designcompass.org/en/cursor-icons-minor-adventures-icon-system-design/)) | Branch picker in the empty state; called complex for single-agent work ([S23](https://dev.to/gabrielanhaia/cursor-3-glass-replaced-composer-with-an-agents-window-1pcg)) | Four-state status vocabulary; stable button positions; icon stroke-per-size discipline |
| **Conductor** (2025–26) | One workspace equals one worktree and branch ([S32](https://thenewstack.io/a-hands-on-review-of-conductor-an-ai-parallel-runner-app/)) | Workspaces with auto-named city names | Chat with the query box at the bottom | Diff top-right, terminal bottom-right | n/s | n/a | n/s | Renamed workspace and branch without asking ([S32](https://thenewstack.io/a-hands-on-review-of-conductor-an-ai-parallel-runner-app/)) | A fixed three-zone layout; never rename silently |
| **GitHub mission control** (Dec 2025–) | Cross-repo task list → session → PR ([S33](https://blog.github.com/ai-and-ml/github-copilot/how-to-orchestrate-agents-using-mission-control/)) | Tasks across repos | Live session logs; pause, refine or restart | Files changed and checks | n/s | n/s | n/s | Review order: logs → files → CI | Steer early; show reasoning, not just actions |

### Craft and native-feel apps

| App (date) | Structure | Sidebar | Main view | Side panel | Motion | Haptics | Colour & type | Clarity | What to borrow |
|---|---|---|---|---|---|---|---|---|---|
| **Linear** (refresh Mar 12 2026; redesign Mar 2024) | "Inverted L" of global chrome (sidebar plus top bar) around the content ([S70](https://linear.app/now/how-we-redesigned-the-linear-ui)) | "A few notches dimmer" than content; muted inactive text; more vertical padding; smaller icons; no coloured team backgrounds; reorder, hide behind More, unread as dot or count ([S68](https://linear.app/now/behind-the-latest-design-refresh), [S71](https://linear.app/changelog/2024-12-18-personalized-sidebar)) | Compact rounded tab bar | Property rows (status, assignee…) beside issues [U] | n/s | iOS: custom glass without refraction; Increase Contrast adds solid outlines ([S72](https://linear.app/blog/linear-liquid-glass)) | LCH themes from 3 inputs; warmer, less saturated greys; Inter Display / Inter; icons redrawn and resized ([S70](https://linear.app/now/how-we-redesigned-the-linear-ui), [S68](https://linear.app/now/behind-the-latest-design-refresh), [S69](https://linear.app/changelog/2026-03-12-ui-refresh)) | "Structure should be felt not seen" | Dim the sidebar; fewer separators; 3-input theme generator; no refraction on dense UI |
| **Raycast 2.0** (beta May, v2.0 Aug 21 2026) | Swift/AppKit shell around React in WKWebView ([S36](https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast.md), [S37](https://raycast.com/changelog/1.103.0)) | n/a | Web content | Popovers and tooltips as native windows; Settings as a separate native window | Windows kept at alpha 0 and prewarmed to avoid flashes | n/a | Liquid Glass on Tahoe behind the web UI | "No pointer cursor or hover highlights on most controls" | The hybrid playbook: native windows, materials and overlays, web content |
| **Things 3** (review 2017) | Areas → projects → to-dos | Areas in bold, projects lighter, with a progress indicator; no per-project icons ([S76](https://www.macstories.net/reviews/things-3-beauty-and-delight-in-a-task-manager/)) | Whitespace-dominated | Details expand inline [U] | Magic Plus drag | On picking up a task, Magic Plus and pull-to-search ([S76](https://www.macstories.net/reviews/things-3-beauty-and-delight-in-a-task-manager/)) | n/s | Hierarchy through type weight | Type-weight hierarchy; delight confined to rare moments |
| **Arc** (secondary study, undated) | Spaces | Organized "by context, not recency"; Pinned persists, Today auto-archives ([S77](https://blakecrosley.com/guides/design/arc), secondary) | Web | n/a | n/s | n/a | Colour per Space, used for a few contexts | ⌘1/⌘2 to switch Spaces | Pinned vs ephemeral threads; colour at the context level only |
| **ChatGPT for Mac** (native; Nov 2025 review) | Native app | Native | Native | n/s | Native | n/a | Native controls | "Well-maintained, stable, performant, and pleasant" ([S35](https://allenpike.com/2025/why-is-chatgpt-so-good-claude)) | The reference critics compare Electron apps against |

---

## 4. Design spec: concrete values and old → new

### 4.1 Colour: a dark scale hued to the accent, with text that passes everywhere

Admired dark themes step surfaces by only about 3–4 OKLCH lightness points, so neighbouring surfaces sit at roughly 1.05–1.2:1 contrast. That works because hierarchy comes from tone, not borders. Radix's grey steps measure about 17.8%, 21.3% and 25.2% L [C], and its #111111 vs #191919 is 1.07:1 [C] ([S111](https://raw.githubusercontent.com/radix-ui/colors/main/src/dark.ts)). Linear made the sidebar "a few notches dimmer" than the content and moved to warmer, less saturated greys, warning that too warm "risks looking muddy" ([S68](https://linear.app/now/behind-the-latest-design-refresh)). Text is where dark themes break. In a Radix-style scale only steps 11–12 are safe for small text: step 10 (#7b7b7b) on #191919 is **4.15:1 and fails** AA [C]. Radix guarantees step 11 = APCA Lc 60 and step 12 = Lc 90 on step 2 ([S110](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale)). WebKit has supported `oklch()` since Safari 15.4, and Tailwind v4 ships its palette as OKLCH `@theme` variables ([S58](https://caniuse.com/mdn-css_types_color_oklch), [S115](https://tailwindcss.com/docs/colors)).

The tokens below are **[I] proposals with [C] values**. Hue 285 matches the iris accent, and neutral chroma stays at or below 0.01 (Tailwind zinc sits at hue ~286, chroma 0.005–0.017 ([S115](https://tailwindcss.com/docs/colors))). Hex values are the sRGB conversions. Contrast is WCAG 2 against the lightest and darkest surface each token is used on; APCA Lc is shown as a magnitude.

**Old → new, overall.** *Old:* near-black canvas, with sidebar and cards slightly lighter, one iris accent, and status colour on dots only. *New:* the canvas rises a little (L 19%), and the sidebar sits *below* the canvas (L 16%), following Linear's dimmer-sidebar rule so the content leads. On Mac the native sidebar material replaces that colour (section 6). Cards go up 3.5 L. The accent splits into a **fill** tone and a **text/ring** tone. Amber becomes the one colour allowed outside dots, reserved for "Needs you". Why: hierarchy points at content, every text token passes AA on every surface it is used on, and the accent stops failing as text.

**Dark (primary)**

| Token | Role | OKLCH | Hex | Contrast [C] |
|---|---|---|---|---|
| `surface-sidebar` | Sidebar (web fallback; native vibrancy on Mac) | 16.0% 0.006 285 | #0d0d10 | sidebar vs canvas 1.05:1 |
| `surface-canvas` | Thread and main background | 19.0% 0.006 285 | #131316 | — |
| `surface-raised` | Cards, user message, composer, inspector cards | 22.5% 0.007 285 | #1b1b1f | 1.08:1 vs canvas |
| `surface-hover` | Row and card hover | 25.5% 0.008 285 | #222227 | — |
| `surface-selected` | Selected row (neutral selection) | 28.5% 0.009 285 | #292a2e | — |
| `surface-overlay` | Menus, palette, popovers (plus ring and shadow) | 26.0% 0.008 285 | #232428 | — |
| `ring-subtle` | 1 px ring where equal surfaces touch | white at 7% | ≈ #252528 on canvas | non-semantic (Lc 15 floor) |
| `ring-strong` | Inputs, hover rings, Increase Contrast | white at 14% | — | ≥3:1 under Increase Contrast: use `text-tertiary` |
| `text-primary` | Body, titles | 94.0% 0.004 285 | #ebebee | 12.1–16.3:1 · Lc 91–95 |
| `text-secondary` | Meta, activity rows, icons | 77.5% 0.008 285 | #b5b5bb | 7.0–9.5:1 · Lc 59–62 |
| `text-tertiary` | Timestamps, hints, placeholder | 68.0% 0.010 285 | #97979e | **4.9–6.7:1** · Lc 43–46 |
| `text-disabled` | Disabled only (exempt from 1.4.3) | 52.0% 0.010 285 | #68686f | 2.6–3.5:1 |
| `accent` | Filled primary button, focus fill, selected-agent mark | 55.5% 0.150 282 | #6764c7 | white label on it **4.97:1** · Lc 80; vs canvas 3.73:1 |
| `accent-hover` | Hover on filled accent (pointer only) | 60.5% 0.140 282 | #7675d2 | — |
| `accent-text` | Links, accent text, **focus ring** | 79.0% 0.105 285 | #b3b1fc | 7.2–9.8:1 · Lc 60–64 |
| `accent-tint` | Edit-mode and queued-chip background | `accent` at 16% over canvas | ≈ #212033 | `text-primary` on it 13.4:1 |
| `attention` | "Needs you" dot, badge, text, pill border | 84.0% 0.150 80 | #fdbe45 | 8.6–11.7:1 · Lc 70–74 |
| `attention-tint` | Needs-you pill and card background | `attention` at 14% over canvas | ≈ #342b1d | `attention` text on it 8.4:1 |
| `danger-dot` / `danger-text` | Error dot / error text | 64.0% 0.190 25 / 78.0% 0.120 22 | #e9504d / #fb9795 | dot 3.9–5.3:1 (≥3 non-text); text 6.8–9.2:1 |
| `success-dot` / `success-text` | Tests green, merged | 65.0% 0.140 155 / 80.0% 0.150 155 | #33a868 / #61da92 | dot 4.7–6.4:1; text 8.2–11.0:1 |
| `info-dot` | Optional "running" dot if not neutral | 66.0% 0.150 245 | #2b99e7 | 4.7–6.3:1 |
| `diff-add` / `diff-del` bg | Diff line backgrounds | `success-dot` at 12% / `danger-dot` at 12% over raised | — | text stays `text-primary` |

The accent keeps a soft chroma (0.15, against Radix iris 9 at 0.184 [C]) so it reads calm and stays near sRGB, and screenshots look the same on P3 and sRGB displays [I]. On the darkest selected surface the fill accent is 2.88:1, below 3:1. So never use `accent` alone as a boundary on `surface-selected`; use `accent-text` for rings and selection edges.

**Light (secondary; must stay correct)**

| Token | OKLCH | Hex | Contrast [C] |
|---|---|---|---|
| `surface-sidebar` | 96.2% 0.003 285 | #f2f2f4 | — |
| `surface-canvas` | 99.0% 0.002 285 | #fbfcfd | — |
| `surface-raised` | 100% 0 0 | #ffffff | plus a black 8% ring, since raised vs canvas is only 1.03:1 |
| `surface-hover` / `surface-selected` | 94.0% 0.004 285 / 91.5% 0.006 285 | #ebebee / #e2e2e7 | — |
| `text-primary` | 22.0% 0.008 285 | #1a1a1e | 13.4–17.4:1 |
| `text-secondary` | 44.0% 0.012 285 | #525259 | 6.0–7.8:1 |
| `text-tertiary` | 50.0% 0.012 285 | #62626a | 4.7–6.0:1 |
| `accent` (fill) | 52.0% 0.170 282 | #5d55c6 | white label 5.87:1 |
| `accent-text` / focus ring | 48.0% 0.170 282 | #5349b9 | 5.4–7.0:1 |
| `attention` (text and dot) | 53.0% 0.110 65 | #975c16 | 4.9–5.3:1 on sidebar, canvas, raised (4.2:1 on selected: don't put amber text on a selected row) |
| `danger-text` / `danger-dot` | 52.0% 0.190 25 / 58.0% 0.200 25 | #be222a / #d73337 | text 4.7–6.1:1 |
| `success-text` / `success-dot` | 48.0% 0.105 155 / 57.0% 0.140 155 | #1d6e42 / #048f51 | text 4.8–6.1:1; dot 3.2–4.2:1 |

**Why not pure black?** Apple uses #000000 as the iOS base, but pro tools sit at L ~14–18% (Radix #111111, Tailwind neutral-950 at L 14.5%) ([S112](https://sarunw.com/posts/dark-color-cheat-sheet/), [S115](https://tailwindcss.com/docs/colors)). Pure black under pure white text increases halation for astigmatic readers [U]. Keep primary text off-white (L 94%).

**Standards stance.** WCAG 2.2 AA (4.5:1 text, 3:1 large text and non-text) is the only enforceable bar. WCAG 3's contrast method is "yet to be determined" as of April 2026, and APCA was removed from the draft in July 2023 ([S118](https://adrianroselli.com/2026/04/wcag3-contrast-as-of-april-2026.html)). Use APCA only as an extra dark-mode check: Lc ≥ 75 for body columns, ≥ 60 for other content text, ≥ 45 for outline icons ([S117](https://git.apcacontrast.com/documentation/APCA_in_a_Nutshell)). On that check, `text-tertiary` at Lc 43–46 suits timestamps and meta but not sentences; `text-secondary` (Lc ~60) is the floor for secondary sentences.

```css
/* Tailwind v4 — app.css (excerpt). [I] tokens, [C] values */
@theme {
  --color-*: initial;
  --color-surface-sidebar: oklch(16% 0.006 285);
  --color-surface-canvas:  oklch(19% 0.006 285);
  --color-surface-raised:  oklch(22.5% 0.007 285);
  --color-surface-hover:   oklch(25.5% 0.008 285);
  --color-surface-selected:oklch(28.5% 0.009 285);
  --color-surface-overlay: oklch(26% 0.008 285);
  --color-fg:              oklch(94% 0.004 285);
  --color-fg-2:            oklch(77.5% 0.008 285);
  --color-fg-3:            oklch(68% 0.010 285);
  --color-fg-disabled:     oklch(52% 0.010 285);
  --color-accent:          oklch(55.5% 0.150 282);
  --color-accent-fg:       oklch(79% 0.105 285);
  --color-attention:       oklch(84% 0.150 80);
  --color-danger:          oklch(64% 0.190 25);
  --color-danger-fg:       oklch(78% 0.120 22);
  --color-success:         oklch(65% 0.140 155);
  --color-success-fg:      oklch(80% 0.150 155);
}
[data-theme="light"] { /* override the same names with the light table */ }
```

### 4.2 Typography: the system font on Apple's own scale

In WKWebView, `font-family: system-ui, -apple-system` renders SF Pro, and you get Apple's automatic optical sizing and tracking with no font to load. Apple says "the system font dynamically adjusts tracking at every point size" ([S119](https://developer.apple.com/design/human-interface-guidelines/typography)). The macOS default is **13 pt body on a 16 pt line**, and iOS uses **17/22** ([S119](https://developer.apple.com/design/human-interface-guidelines/typography)). Rauno Freiberg's guidelines add four rules: `-webkit-font-smoothing: antialiased`, no weights below 400, no weight change on hover or selection (it shifts layout), and `tabular-nums` for numbers ([S120](https://raw.githubusercontent.com/raunofreiberg/interfaces/main/README.md)). WCAG 1.4.8 (AAA) sets the long-reading targets: at most 80 characters per line, line spacing at least 1.5 ([S102](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html)).

| Token | Mac (px/line, weight) | iPhone (px/line) | Use | Source basis |
|---|---|---|---|---|
| `caption` | 11/14, 600, sentence case | 12/16 | Sidebar section headers (sentence case, `text-tertiary`), badges | macOS Subheadline 11/14 ([S119](https://developer.apple.com/design/human-interface-guidelines/typography)) |
| `meta` | 12/15, 400, tabular | 13/18 | Timestamps, counts, "Worked for…" | macOS Callout 12/15; iOS Footnote 13/18 |
| `ui` | 13/16, 400 (500 for emphasis) | 15/20 | Sidebar rows, buttons, inspector rows, activity rows | macOS Body 13/16; iOS Subhead 15/20 |
| `ui-strong` | 13/16, 600 | 15/20, 600 | Project names, unread thread titles | macOS Headline is 13/16 Bold; 600 is calmer [I] |
| `title` | 15/20, 600 | 17/22, 600 | Thread title, card titles | macOS Title 3; iOS Headline |
| `reading` | **15/24 (1.6)**, 400, max-width **68ch** | **17/26 (1.53)** | Agent replies, user messages | WCAG 1.4.8 ≥1.5 spacing, ≤80 chars [I values] |
| `code` | 13/20, `ui-monospace` (SF Mono) | 14/20 | Code blocks, inline code (inline: 0.92em) | [I] |
| `heading` | 22/28, 600 | 28/34, 700 | Home board and empty-state headlines | macOS Title 1 22/26; iOS Title 1 28/34 |

There is no old value for type; this is net new. Rules: use only weights 400/500/600; put `text-wrap: balance` on titles and `pretty` on paragraphs ([S114](https://jakub.kr/writing/details-that-make-interfaces-feel-better)); `text-wrap: pretty` is in Safari 26.0 ([S44](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)). Code blocks and tables may break out of the 68ch column to about 90ch with horizontal scroll, so prose stays readable while code doesn't wrap [I]. iPhone inputs must be **≥16 px** to prevent focus zoom ([S120](https://raw.githubusercontent.com/raunofreiberg/interfaces/main/README.md)).

### 4.3 Spacing, sizes and radii

Use a 4 px base grid with an 8 px layout rhythm: **2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48** [I]. Measured agent-app spacing is not published, so the values below are inferences anchored to platform numbers where those exist.

| Element | Value | Basis |
|---|---|---|
| Sidebar width | default 260, resizable **220–360**, remembered | Guzman: min 225–275, max 350–400 pt ([S63](https://marioaguzman.github.io/design/sidebarguidelines)) |
| Sidebar row | **28 px** high, 13 px text, 16 px glyph slot, 8–10 px horizontal padding, 2 px gap | Native medium row ≈28 pt [U] |
| Inspector width | default **340**, min 260, max 480 (diff pane may take up to ~50% of the window) | Guzman: 225–275 / 350–400 pt ([S64](https://marioaguzman.github.io/design/inspectorguidelines)) [I for exact] |
| Turn spacing | **32 px** between turns, **12 px** between blocks within a turn | [I] spacing over borders |
| Paragraph gap | 0.75em (≥1.5× leading is the AAA aspiration) | [S102](https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html) |
| iPhone targets | ≥44 pt rows and buttons | Apple HIG [U this session] |

**Radii.** Apple's WWDC25 design system names three shapes: fixed, capsule and **concentric** ("subtracting padding from the parent's") ([S113](https://developer.apple.com/videos/play/wwdc2025/356/)). On the web, the rule is outer = inner + padding ([S114](https://jakub.kr/writing/details-that-make-interfaces-feel-better)). On macOS, small and medium controls stay rounded rectangles, and capsules are "best used for standout actions" ([S113](https://developer.apple.com/videos/play/wwdc2025/356/)). CSS `corner-shape: squircle` is **not** in stable Safari (Technology Preview 27.3 only) ([S57](https://caniuse.com/mdn-css_properties_corner-shape)), so use plain radii.

| Token | px | Use |
|---|---|---|
| `r-xs` | 4 | Badges, inline code, diff line highlights |
| `r-sm` | 6 | Sidebar selection pill, small buttons, chips |
| `r-md` | 8 | Buttons, inputs, menu items |
| `r-lg` | 12 | Cards, file chips, popovers, palette rows container |
| `r-xl` | 16 | Composer, user message bubble, palette window (12 + 4 padding) |
| `r-2xl` | 20 | iPhone web cards inside sheets; native sheets use system radii |
| `pill` | 9999 | Companion pills, the send button (standout action) |

### 4.4 Elevation and materials

Elevation comes from tone. Shadows appear only on floating layers.

| Level | Surface | Ring | Shadow | Material |
|---|---|---|---|---|
| 0 | `surface-sidebar` | none | none | **Mac: native `NSVisualEffectView` (`.sidebar`, behind-window) or `NSGlassEffectView` behind a transparent web view** ([S49](https://developer.apple.com/documentation/appkit/nsglasseffectview.md)) |
| 1 | `surface-canvas` | none | none | Opaque. Never glass behind long text [I] |
| 2 | `surface-raised` | `ring-subtle` only where it touches an equal surface | none | Opaque |
| 3 | `surface-overlay` | white 8% (Krehel's ring) ([S114](https://jakub.kr/writing/details-that-make-interfaces-feel-better)) | `0 8px 24px oklch(0% 0 0 / .45), 0 1px 2px oklch(0% 0 0 / .3)` [I] | Optional `backdrop-filter: blur(20px) saturate(1.4)` over an 85%-opaque tint, palette and floating toolbar only [I] |
| 4 | Dialog | white 10% | stronger shadow plus 40% black scrim | Opaque |

Safari 26.0 can blur native views behind a transparent WKWebView with `backdrop-filter` ([S44](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)), so a web palette can float over native vibrancy. Linear built iOS glass **without refraction** because refraction "can make dense professional interfaces harder to read" ([S72](https://linear.app/blog/linear-liquid-glass)). Follow that, and keep glass on navigation and control chrome only. Under Reduce Transparency, every level becomes opaque (bridge flag, section 4.7).

### 4.5 Icon rules

Lucide is drawn on a 24 px grid with 2 px strokes ([S121](https://lucide.dev/contribute/icons/design-principles.md)). At 16 px that scales to 1.33 px, which looks heavier than SF Symbols beside 13 px text [I]. Cursor's 2026 system is the best sourced reference: **1.25 px strokes at 16 px and 1.5 px at 24 px**, each drawn for its size, with angles limited to horizontal, vertical and 45° ([S84](https://designcompass.org/en/cursor-icons-minor-adventures-icon-system-design/)). The rules:

1. Use Lucide with `absoluteStrokeWidth` ([S122](https://lucide.dev/guide/react/basics/stroke-width)): **1.25 px at 14–16 px**, 1.5 px at 20–24 px, one stroke weight per size app-wide.
2. Icon colour is `text-secondary` and becomes `text-primary` when selected. Show selection with a tonal background, not by switching outline to fill. Icons get no accent colour except the focus ring and the active-agent mark.
3. Icons appear only where they carry convention: search, new thread, settings, stop, attach, inspector toggle, and file-type glyphs. Navigation icons always sit next to a visible label.
4. Fix optical alignment by trimming padding on the icon side of a button ([S114](https://jakub.kr/writing/details-that-make-interfaces-feel-better)).
5. Agent identity: keep the **letter monograms** but draw them in `text-secondary` on `surface-hover` tiles at 16–20 px, `r-xs`. Optionally give each agent a 2 px coloured underline taken from a fixed 4-hue palette if you run several at once [I]. Never use a sparkle ([S75](https://www.nngroup.com/articles/ai-sparkles-icon-problem/)).

### 4.6 Motion tokens: old → new

Apple describes springs by perceptual **duration** and **bounce**. "When you're not sure, use a spring with bounce 0." A bounce of about 0.15 reads as brisk, 0.3 is noticeable, and above 0.4 is "too exaggerated for a UI element" ([S92](https://developer.apple.com/videos/play/wwdc2023/10158/)). With mass 1, stiffness = (2π/d)² and **damping = (1 − b)·4π/d** (corrected form, above). In Motion for React, pass `{ type: "spring", visualDuration: d, bounce: b }`; `visualDuration` "incorporates the velocity of any interrupted animation or gesture" ([S99](https://motion.dev/docs/spring)). The web craft consensus: press 100–160 ms at scale 0.97, tooltips 125–200 ms, dropdowns 150–250 ms, UI under 300 ms, ease-out `cubic-bezier(0.23, 1, 0.32, 1)`, never ease-in, popovers scale from their trigger, keyboard actions never animated ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md), [S97](https://emilkowal.ski/ui/7-practical-animation-tips)).

| Interaction | Old | New | Spring k / c [C] (mass 1) | Why |
|---|---|---|---|---|
| **Press** | 80 ms, scale ~0.95 | Press-in **100 ms** to **scale 0.97**, `ease-out` (0.23,1,0.32,1); release spring **0.2 s, bounce 0**. Keyboard-triggered: none | 987 / 62.8 | 0.95 is the edge of the 0.95–0.98 range; 0.97 is the documented default; 80 ms is below the 100–160 ms band ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)). Rauno suggests ~0.96 ([S120](https://raw.githubusercontent.com/raunofreiberg/interfaces/main/README.md)) |
| **Select** | 220 ms, no bounce | Pointer: **200 ms spring, bounce 0**. Keyboard (↑/↓, ⌘1–9): **instant** | 987 / 62.8 | Frequency rule: selection happens dozens of times a day ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)) |
| **Appear** | 350 ms light spring | **0.35 s, bounce 0.1**, from scale 0.97, opacity 0, y +6 px | 322 / 32.3 | Keep; codify. "Never scale(0)" ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)) |
| **Exit** | 180 ms ease-out | Keep **180 ms ease-out**, opacity plus scale 0.98, no bounce | — | Exits subtler and shorter than entrances ([S114](https://jakub.kr/writing/details-that-make-interfaces-feel-better)) |
| Hover | — | 120 ms colour/opacity only, gated by `@media (hover:hover) and (pointer:fine)`, no scale; none on filled buttons | — | Mac convention ([S39](https://evilmartians.com/chronicles/how-to-make-absolutely-any-app-look-like-a-macos-app)) |
| Tooltip | — | 150 ms ease-out after a 500 ms first delay; then instant for neighbours | — | "Skip the delay and the animation" once one is open ([S97](https://emilkowal.ski/ui/7-practical-animation-tips)) |
| Menu / popover | — | Open **160 ms** ease-out from scale 0.96 at the trigger origin; close 120 ms; keyboard-opened: instant | — | Origin-aware popovers ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)) |
| Command palette | — | **Instant** open and close | — | Used 100+ times a day: "No animation. Ever." ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)) |
| Sidebar / inspector slide | — | Spring **0.3 s, bounce 0** on `transform` (or `grid-template-columns`); toolbar-click only, instant from the keyboard | 439 / 41.9 | No `interpolate-size` in Safari ([S54](https://caniuse.com/mdn-css_properties_interpolate-size)) |
| Web sheet (fallback only) | swipe-close exists | 500 ms `cubic-bezier(0.32,0.72,0,1)`; dismiss past 25% height or on a fast flick | — | Vaul constants ([S98](https://raw.githubusercontent.com/emilkowalski/vaul/main/src/constants.ts)) |
| List insert / remove | — | 220 ms height + opacity (`grid-template-rows: 0fr→1fr`), stagger 40 ms, capped at 5 items | — | Stagger 30–80 ms ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)) |
| Streamed text | — | Opacity 0→1 over **150 ms** on the newest chunk only; no translate | — | [I] high-frequency event |
| Status change (row dot, pill) | — | 200 ms cross-fade; amber dot gets one 600 ms scale pulse 1→1.3→1, once | 987 / 62.8 for the dot | [I] attention without looping |
| Route / thread switch | — | View Transition **250 ms**, bounce 0, on the thread header only | 632 / 50.3 (0.25 s) | 250–350 ms shared-element range [I] |
| Toast | — | 400 ms `ease` | — | Sonner ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)) |
| Completion moment | — | Companion hop: spring **0.4 s, bounce 0.3**, only for runs over 60 s or tests going green | 247 / 22.0 | Rare event, so delight is allowed ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)) |

For native SwiftUI parts, use `.spring(duration:bounce:)` with the same pairs; `spring` preserves velocity from one animation to the next ([S95](https://developer.apple.com/documentation/swiftui/animation)). `.smooth` is critically damped and `.snappy` slightly underdamped ([S125](https://nilcoalescing.com/blog/AnimationTimingInSwiftUI)). Their default bounce values (0 / ~0.15 / ~0.3) are [U]. **Conflict:** the notes disagree on Motion's default stiffness (1 vs 100). Always pass `visualDuration` and `bounce` explicitly. Use CSS `linear()` (Safari 17.2+ ([S53](https://caniuse.com/mdn-css_types_easing-function_linear-function))) only for non-interruptible springs, because a CSS curve can't take a starting velocity [I].

### 4.7 Reduce Motion and other accessibility modes

Apple's own glass under Reduce Motion "decreases the intensity of some effects and disables any elastic properties". Reduce Transparency makes it "frostier", and Increase Contrast makes elements "predominantly black or white" with a contrasting border ([S101](https://developer.apple.com/videos/play/wwdc2025/219/)). The current "cross-fades under Reduce Motion" is the right base. Make it complete:

| Setting | Detection | Behaviour |
|---|---|---|
| Reduce Motion | `prefers-reduced-motion: reduce` (supported) plus native flag over the bridge | Translate, scale, parallax and bounce go to 0; all springs use bounce 0; keep 150–200 ms opacity and colour fades; press shows a background change instead of scale; companion stays still and swaps frames (no walking); pills fade instead of slide; **haptics stay** |
| Reduce Transparency | **Native only** (`accessibilityDisplayShouldReduceTransparency` / `UIAccessibility.isReduceTransparencyEnabled`); CSS query unsupported in Safari ([S55](https://caniuse.com/mdn-css_at-rules_media_prefers-reduced-transparency)) | `data-reduce-transparency` on `<html>`: no `backdrop-filter`; sidebar uses solid `surface-sidebar`; native glass off |
| Increase Contrast | `prefers-contrast: more` plus native flag | Rings switch to `text-tertiary` (≥3:1); dividers visible; companion pills get a 1 px solid outline (Linear's approach ([S72](https://linear.app/blog/linear-liquid-glass))) |
| Prefer Cross-Fade Transitions (iOS) | Native `UIAccessibility.prefersCrossFadeTransitions` [U no CSS mapping] | Same as Reduce Motion for navigation transitions |
| VoiceOver | — | Announce only "Needs you", "Done" and "Failed" via `aria-live="polite"`; activity steps are not announced |

### 4.8 Haptic map (iPhone; trackpad on Mac)

The HIG's rules: use system patterns "according to their documented meanings", consistently, as a complement to visuals, rarely ("people may not be conscious of [it], but miss [it] when it's turned off"), short, and optional. Notification types mean the **outcome** of a task. Selection means "values… changing". Impacts are physical collisions. On Mac, trackpad haptics are only for drag alignment and force-click levels ([S100](https://developer.apple.com/design/human-interface-guidelines/playing-haptics)). The proposed map is **[I]** built on those definitions.

| Event | Old | New | Why |
|---|---|---|---|
| Send message | light | **Impact light** (intensity ~0.7), fired on press-commit; `prepare()` at touch-down | Small object "leaving"; `prepare()` hides bridge latency [U] |
| Long-press opens context menu | selection | **Impact medium** at the menu-open threshold | Selection is for changing values, not a pop [I] |
| Agent run done | success | **Success**, only when you were waiting in the foreground and the run took more than about 5 s; once per run; never per reply | Keep the meaning rare and real |
| Error | warning | **Error** for failed runs and actions; **warning** only for recoverable states (rate limit, context over 90%) | Documented meanings ([S100](https://developer.apple.com/design/human-interface-guidelines/playing-haptics)) |
| Answer a question card | — | **Selection** while moving between options; **impact light** on submit | — |
| Sheet crosses a detent or the dismiss threshold | — | **Impact light**, once per crossing | Snap metaphor |
| Stop run | — | **Impact rigid** | A hard stop [I] |
| Drag-reorder snap | — | **Impact soft**; Mac: `NSHapticFeedbackManager` `.alignment` | Mac alignment is the documented case ([S100](https://developer.apple.com/design/human-interface-guidelines/playing-haptics)) |
| Destructive confirm | — | **Impact medium**; never success | — |
| Streaming tokens, keystrokes, scroll, hover, background events | — | **None** | Overuse kills meaning |

Rate limit: at most one non-selection haptic per user action and per 100 ms. Add a Settings → Haptics toggle. On Mac, clicks and sends get no haptics.

---

## 5. Per-surface patterns

### 5.1 App icon and identity: one motif, one background, crisp edges

Apple's rules for 2025–2026: build a layered `.icon` in **Icon Composer** (free, ships with Xcode) with **one background and one or more foreground layers**, up to four groups. Use filled, crisp-edged vector shapes with no baked-in shadows, glows or blur, because the system adds specular, refraction and shadow dynamically. Use a 1024 px canvas with **no mask**: on macOS "the canvas shape now acts as a mask", and non-conforming icons get shrunk onto a grey plate ([S78](https://developer.apple.com/design/human-interface-guidelines/app-icons), [S79](https://developer.apple.com/videos/play/wwdc2025/220), [S80](https://developer.apple.com/videos/play/wwdc2025/361)). There are six appearances (default, dark, clear light/dark, tinted light/dark), annotated from three modes (default, dark, mono). For mono, at least one element must be white, and Apple warns a dark accent can vanish on black ([S80](https://developer.apple.com/videos/play/wwdc2025/361)). Apple recommends "leaning more into colored backgrounds" ([S79](https://developer.apple.com/videos/play/wwdc2025/220)). Rogue Amoeba's "Free the Icons" (Jun 2026) shows the forced shape is still contested, and Adam Engst counters that uniform shapes trade individuality for Dock consistency while blur hurts legibility ([S82](https://tidbits.com/2025/11/05/tahoes-terrible-icons-another-take/)), but nothing indicates macOS 27 relaxed it for third parties ([S81](https://weblog.rogueamoeba.com/2026/06/26/free-the-icons/), [S83](https://www.macstories.net/linked/wwdc-2026-macos-27-icon-refinements/)). Apple's macOS 27 correction moved toward **sharper, more defined** glass, away from 26's blur ([S83](https://www.macstories.net/linked/wwdc-2026-macos-27-icon-refinements/)).

**Recommended structure [I].** The background is a soft vertical gradient from iris oklch(50% 0.15 282) to oklch(36% 0.12 282) in default mode, and from oklch(30% 0.10 282) to oklch(20% 0.06 282) in dark mode. The foreground is a **chunky silhouette of the companion's head**, 10–12 "pixels" across the canvas with pixel corners rounded about 8%, in white or lilac (oklch 92% 0.04 285). Add one separate eye pixel in `attention` amber as a second foreground layer at 85% opacity for depth. The amber eye ties the icon to the "Needs you" colour, so the brand and the most important state share one hue. Use no text and no outline rings (HIG shows outlines as wrong) ([S78](https://developer.apple.com/design/human-interface-guidelines/app-icons)). A dark-first app still needs a strong **default** icon because the HIG derives dark from light. Test mono first: the head must read as a white silhouette on grey at 16 px.

```
 Icon layers (1024 canvas, no mask)          Small-size check
 ┌──────────────────────────┐                16 px  ▣  head reads as a blob with one eye
 │  background: iris grad   │                32 px  ▣  pixel steps visible, eye amber
 │      ▄▄▄▄▄▄▄▄▄▄          │                Dock   next to Claude/ChatGPT/Codex/Cursor:
 │     ██████████           │                       only saturated violet field + amber eye
 │     ██  ██████  ← eye    │
 │     ██████████  (layer 2)│
 │      ▀▀▀▀▀▀▀▀▀▀ (layer 1)│
 └──────────────────────────┘
```

**Identity around the icon [I].** Give the accent exactly three jobs: the icon field, focus/primary action, and the companion's highlight pixel. Use a lowercase wordmark in SF Pro Display semibold, tracked tight, with one square tittle or notched corner that echoes the pixels. Avoid sparkles, four-point stars, node graphs, chat bubbles and purple-to-pink gradients. NN/g found "no study participant linked [sparkles] to AI" ([S75](https://www.nngroup.com/articles/ai-sparkles-icon-problem/)). The Codex/ChatGPT confusion of Aug 2026 shows the cost of a look-alike icon in a crowded Dock ([S18](https://community.openai.com/t/feedback-distinguish-the-codex-and-chatgpt-classic-icons-more-clearly/1393191)). **First-time user:** the icon and the companion above the composer are visibly the same character, which is the whole point.

### 5.2 Sidebar: quiet names, one status slot, "Needs you" on top

**Structure.** Keep at most two levels, project → thread. Apple advises "no more than two levels of hierarchy" with disclosure controls, keeping the sidebar visible by default but hideable, auto-collapsing in narrow windows, and "avoid putting critical information or actions at the bottom" ([S62](https://developer.apple.com/design/human-interface-guidelines/sidebars)). That last rule is why "Needs you" goes at the **top**. Arc's "Pinned persists, Today ages out" maps onto threads ([S77](https://blakecrosley.com/guides/design/arc)), and Codex puts projectless chats beside projects ([S12](https://codex.danielvaughan.com/2026/04/17/codex-app-workspace-pr-review-task-sidebar-artifact-viewer/)).

```
┌────────────────────────────────┐
│ ● ● ●                   ⌕   ✎  │ ← traffic lights; search (⌘F in list); new thread (⌘N)
│                                │
│  ◉ Needs you               2   │ ← amber count; the only saturated element at rest
│  ◌ Running                 3   │ ← muted count
│                                │
│  Pinned                        │ ← 11/14 600, text-tertiary, 16 px top margin
│     Release checklist     2m   │
│                                │
│  Projects                   +  │
│  ▾ atlas-web                ●  │ ← 13/16 600; amber dot = a child needs you
│     ◌ Fix CI cache      0:42   │ ← Working: muted spinner + elapsed (tabular)
│     ● Onboarding copy          │ ← Needs you: amber dot, title 600
│     • Paywall review      5m   │ ← Done–unreviewed: white dot, title 600
│       Icon ideas         Tue   │ ← Idle/reviewed: no glyph, title 400
│     ! Migrate to SPM           │ ← Error: red "!", title 400
│  ▸ billing-api              ◌  │ ← collapsed: shows most urgent child state
│  ▸ Scratch                     │ ← projectless threads
│                                │
│     Show 14 older…             │ ← recency aging; archive is searchable
└────────────────────────────────┘
```

**Row anatomy.** Each row is a 28 px height with three parts: [12 px status slot] [title, one line, truncated, full title in a native tooltip] [trailing meta]. Trailing meta is either relative time in `meta`/`text-tertiary` or elapsed time while working, never both. On hover the meta swaps for a "⋯" button. Hover fill is `surface-hover` and selection is `surface-selected` with `r-sm`. Selection never changes font weight ([S120](https://raw.githubusercontent.com/raunofreiberg/interfaces/main/README.md)). There are **no per-project icons**. Things separates areas and projects with type weight alone ([S76](https://www.macstories.net/reviews/things-3-beauty-and-delight-in-a-task-manager/)), Linear removed coloured icon backgrounds ([S68](https://linear.app/now/behind-the-latest-design-refresh)), and NN/g shows icons rarely carry meaning without labels ([S73](https://www.nngroup.com/articles/icon-usability/)). If you want quick scanning, offer an optional 6 px colour dot per project, set only when you choose one [I].

**States.**

| State | Glyph (status slot) | Title | Trailing | Bubbles up? |
|---|---|---|---|---|
| Working | 10 px ring spinner in `text-tertiary`, 1 rotation / 1.2 s (static ring under Reduce Motion) | 400 | elapsed `0:42` | "Running" count; project row shows ◌ when collapsed |
| Needs you | 8 px `attention` dot (one pulse on entry) | 600 | — | "Needs you" count; project dot; app badge; notification |
| Done–unreviewed | 6 px `text-primary` dot | 600 | relative time | Clears when opened |
| Error | `!` in `danger-text` | 400 | relative time | Project row shows ! when collapsed |
| Idle / reviewed | none | 400 | relative time | — |
| Empty project | — | — | — | Row reads "No threads yet · Start one" in `text-tertiary` |
| Loading (cold start) | 3 skeleton rows at the real 28 px height, shown only after 1 s ([S107](https://www.uxtigers.com/post/progress-indicators)) | — | — | — |

The plan-approval wait must map to **Needs you**, never Done. Cursor shipped exactly that bug and fixed it in v3.2.21 ([S26](https://forum.cursor.com/t/agent-window-statuses-broken/157310)).

**Behaviours.** Drag to reorder pinned items and projects (Mac haptic `.alignment` on snap). Right-click (native `NSMenu`) offers Pin, Rename, Archive, Move to project and Reveal in Finder. Width persists between launches. ⌃⌘S toggles the sidebar, with a matching View menu item [U shortcut convention]. The sidebar auto-hides below about 900 px window width. ⌘⌥A jumps to the next thread that needs you (Codex's binding ([S15](https://learn.chatgpt.com/docs/reference/commands))). Unread can show as dot or count, as in Linear ([S71](https://linear.app/changelog/2024-12-18-personalized-sidebar)).

**First-time user.** The sidebar has one project named after the folder you picked and an empty state under it: "Threads are tasks you give an agent. Start one with ⌘N." Next to it are a **Start a thread** button and a **Try a sample task** link. This follows NN/g's three ingredients: system status, learning cues and direct pathways ([S74](https://nngroup.com/articles/empty-state-interface-design)). "Needs you" and "Running" stay hidden until they have something in them.

### 5.3 Thread and output: a fixed turn anatomy

**Structure of one agent turn.** The 2026 pattern folds exploration and keeps action and prose visible. Cursor always folds reads, searches and fetches into "Explored N tools", and its density setting only un-groups edits and commands ([S28](https://forum.cursor.com/t/new-version-hides-agent-tool-call-details-in-defiance-of-setting/165292)). Claude Code desktop exposes Normal / Thinking / Verbose ([S1](https://code.claude.com/docs/en/desktop)) and streams responses as they are generated ([S3](https://claude.com/blog/claude-code-desktop-redesign)). AI Elements' Reasoning component opens while streaming and closes when done, labelled "Thought for a few seconds" ([S106](https://elements.ai-sdk.dev/components/reasoning)). Antigravity puts a "Worked for" summary on every turn ([S21](https://orbtile.com/guides/google-antigravity-agent-manager)).

```
  Fix CI cache  ·  atlas-web                          ◐ Normal ▾   ⌥⌘I ▣
 ─────────────────────────────────────────────────────────────────────────
                               ┌──────────────────────────────────────┐
                               │ CI misses the cache on every run —   │ ← user: surface-raised,
                               │ can you find out why?                │   r-xl, px16 py10, 15/24
                               └──────────────────────────────────────┘
   ▸ Thought for 12s                                                    ← 13/16 fg-3, folded
   ▸ Explored 8 files · Ran 3 commands                                  ← 13/16 fg-2, folded
   ┌ ✎ ci.yml  +12 −3 ┐  ┌ ✎ src/cache.ts  +40 −8 ┐                   ← edit chips, r-lg
   The cache key hashes the whole repo, so any commit invalidates it.   ← prose 15/24, 68ch,
   I changed it to hash only the lockfile:                                never folded
   ┌───────────────────────────────────────────────────── ts ── ⧉ ┐
   │ const key = hash(await read("package-lock.json"))            │  ← code 13/20, r-lg,
   └──────────────────────────────────────────────────────────────┘    may widen to 90ch
   ┌ ! Tests failed · 2 of 118 · `npm test`        Show log  Retry ┐  ← error: never folded,
   └───────────────────────────────────────────────────────────────┘    danger-text title
   Worked for 4m 12s · 11:42 · 2 files +52 −11          Review changes ← meta 12/15, tabular
 ─────────────────────────────────────────────────────────────────────────
```

**Hierarchy by colour, weight and space [I].** There are four tiers. The user's words sit in a raised block. The agent's prose has no container and full reading colour. Actions are 13 px muted one-line rows inside collapsible groups. System events (finish time, model switch) are 12 px `meta`. Errors are the only tinted cards. Turns are separated by 32 px and blocks inside a turn by 12 px, with no dividers.

**Cards.**

| Card | Anatomy | One-step action | States |
|---|---|---|---|
| **Question / approval** | Title ("Run `npm install`?" or the question), 2–6 options as full-width rows with number hints 1–6, free-text "Answer in chat" | Number keys pick; ⏎ confirms; Esc declines or focuses the composer (Codex: ⏎ approve / Esc decline ([S15](https://learn.chatgpt.com/docs/reference/commands))); iPhone targets ≥44 pt | Pending: `attention` 1 px ring + `attention-tint` header strip. Answered: collapses to one line "You chose: Option B · 11:40" (as AI Elements Confirmation keeps outcomes ([S105](https://elements.ai-sdk.dev/llms.txt))) |
| **File produced** | Type glyph or 40 px thumbnail, name, size or line count, relative time | Click opens a wide preview (pane on Mac, sheet on iPhone); ⋯ offers Open in app, Reveal in Finder, Copy path, "Send feedback on this" | Generating: reserved height, shimmer on the name; done; missing (deleted): muted, struck through |
| **Edit chip** | ✎ filename `+12 −3` | Click opens Changes scoped to that file | — |
| **Run summary** | "Worked for 4m 12s · 11:42 · 2 files +52 −11" with **Review changes** | Opens Changes with "Last turn" scope ([S16](https://learn.chatgpt.com/docs/code-review?surface=app)) | Success adds "· tests ✓" in `success-text`; stopped reads "Stopped after 1m 03s" |
| **Error** | `!` + one-line cause in plain words + the command, **Show log**, **Retry** | Retry re-runs the step; Show log expands inline | Recoverable (amber, e.g. rate limit, with time to reset) vs failed (red) |

**Thread states.**

| State | What you see |
|---|---|
| Empty (new thread) | Centered: "What should the agent do?" with 3 example prompts drawn from this project's files, the agent picker and the composer focused |
| Loading (opening an old thread) | Nothing for <1 s; then the last 3 turns render first, older turns lazy-load above with `content-visibility: auto` |
| Working | Live "Thinking…" row with a shimmer on the text only; activity group shows the **current step** ("Running tests · 42/118") and elapsed time after 10 s |
| Needs you | Question card at the end of the stream, composer placeholder changes to "Answer above, or type to steer", companion pill in amber |
| Done | Footer summary; the thread goes Done–unreviewed in the sidebar until you scroll the footer into view |
| Error | Error card; composer offers "Retry" as a ghost chip |

**Density toggle.** Offer Summary / Normal / Verbose per thread (⌃O cycles, as in Claude Code ([S1](https://code.claude.com/docs/en/desktop))). Summary hides the activity groups entirely, Normal is the anatomy above, and Verbose expands everything. Under no setting is prose between tool calls folded. Users filed issues against both Claude Code and Cursor over exactly that ([S124](https://claudeissues.com/issue/90425-desktop-app-collapses-assistant-text-written-between-tool-calls-substantive-answ), [S28](https://forum.cursor.com/t/new-version-hides-agent-tool-call-details-in-defiance-of-setting/165292)).

**Streaming mechanics.** Render Markdown with **Streamdown**. It handles unterminated chunks, doesn't re-render completed code blocks (2.5, Mar 2026), scrolls long lines horizontally, and has Shiki highlighting with a copy button ([S103](https://vercel.com/changelog/introducing-streamdown), [S104](https://vercel.com/changelog/streamdown-2-5)). If your agent output arrives over your own bridge rather than the AI SDK, copy `smoothStream`'s behaviour on the client: buffer the text and release whole words about every 10 ms (its default), skipping delays when the document is hidden ([S108](https://ai-sdk.dev/docs/reference/ai-sdk-core/smooth-stream)). Flush at most once per animation frame, and catch up faster when the buffer grows [I]. Pin with **`use-stick-to-bottom`**. It separates user scrolls from its own scrolling, stops following on any upward scroll, uses `ResizeObserver`, and does its own anchoring because Safari lacked `overflow-anchor` ([S109](https://raw.githubusercontent.com/samdenty/use-stick-to-bottom/main/README.md)). Safari 27 now ships scroll anchoring ([S46](https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-saf)), so the library becomes a fallback for older OS versions [I]. Wrap completed turns in `React.memo` keyed by id plus a "final" flag. Put `content-visibility: auto; contain-intrinsic-size: auto 500px` on completed turns. It has full support only from Safari 26.0 ([S56](https://caniuse.com/mdn-css_properties_content-visibility_auto)). Don't combine it with native `<details>`, because of a Safari 18 regression ([S61](https://bugs.webkit.org/show_bug.cgi?id=277573)); use a React collapsible instead.

**First-time user.** A new thread shows the empty state above. After the first run, a one-time tooltip on the folded activity row explains: "Steps the agent took. Click to see them."

### 5.4 Inspector: a session overview of four cards, then drill in

**Structure.** The four current tabs hold different kinds of content. Changes is a work surface, Outputs a browser, Brain reference material, and Status ambient. Leading apps don't give these equal tabs. Claude Code desktop's session panel "shows cards for environment, changes, running items, and context usage", and the `+12 −1` counts open the diff ([S2](https://code.claude.com/docs/en/desktop-changelog.md)). Codex's task sidebar shows plan, sources, artifacts and a summary, with a separate diff pane ([S12](https://codex.danielvaughan.com/2026/04/17/codex-app-workspace-pr-review-task-sidebar-artifact-viewer/)). Mac inspector guidance: contextual to the selection, dense, collapsible sections and/or tabs, a right-edge sidebar inside the window rather than a floating panel, 225–275 to 350–400 pt wide, and a toolbar toggle plus a menu item labelled "Show Inspector" ([S64](https://marioaguzman.github.io/design/inspectorguidelines)).

```
 Overview (default)                         Drill-in: Changes (wide)
┌──────────────────────────────────┐   ┌───────────────────────────────────────────────┐
│ Session              ●  ⋯   ▣    │   │ ‹ Session  Changes   [Last turn ▾]  Stage all ⋯│
│                                  │   │ 3 of 6 files viewed                            │
│ ┌ Changes ─────────── +120 −34 ┐ │   │ ▾ src/cache.ts        +40 −8   ☐ Viewed   ⋯   │
│ │ 6 files · 2 in last turn   › │ │   │   @@ -12,7 +12,9 @@                            │
│ └──────────────────────────────┘ │   │   − const key = hash(repo)                     │
│ ┌ Files ───────────────────── 3 ┐ │   │   + const key = hash(await read(lockfile))  [+]│ ← hover + to comment
│ │ ▤ report.md  ▣ chart.png  › │ │   │ ▸ ci.yml              +12 −3   ☑ Viewed        │
│ └──────────────────────────────┘ │   │ ▸ README.md           +4 −0    ☐ Viewed        │
│ ┌ Context ─────────────── 42% ◔ ┐ │   │                                                │
│ │ 84K of 200K · 3 memory files › │ │   │ ┌ 2 comments ─────────── Send to agent ⌘↩ ┐  │
│ └──────────────────────────────┘ │   │ └──────────────────────────────────────────┘  │
│ ┌ Health ────────────────────── ● ┐ │   └───────────────────────────────────────────────┘
│ │ All OK · 2 agents running     │ │
│ └──────────────────────────────┘ │
└──────────────────────────────────┘
```

**Cards and their drill-ins.**

| Card (was tab) | Headline | Drill-in contents | Placement |
|---|---|---|---|
| **Changes** (Changes) | `+120 −34 · 6 files` | Scope selector (**Last turn** / All uncommitted / Branch), file list with collapsible unified diffs, stage or revert per file and per hunk, "Viewed" checkbox with "3 of 6 viewed", hover-+ line comments batched and sent with ⌘↩, ⌘-click opens the line in your editor | Opens as a **wide pane** (≥ 50% of window) or replaces the thread when the window is under 1100 px. Unified diff below ~900 px wide, split above [I]. Codex scopes, hunk actions and comments-as-guidance ([S16](https://learn.chatgpt.com/docs/code-review?surface=app)); Claude ⌘↩ batch and agent review comments in the same diff ([S2](https://code.claude.com/docs/en/desktop-changelog.md), [S6](https://claude.com/blog/preview-review-and-merge-with-claude-code)); multi-file review in one view ([S25](https://cursor.com/changelog/2-0)) |
| **Files** (Outputs) | 3 newest thumbnails | Grouped by run (run title · time · agent), newest first; each a file card (5.3); preview opens wide; "Send feedback on this" pre-fills the composer | Inline previews of PDF, docs, images, HTML, as Codex and Antigravity do ([S12](https://codex.danielvaughan.com/2026/04/17/codex-app-workspace-pr-review-task-sidebar-artifact-viewer/), [S22](https://www.antigravity.google/docs/artifacts)) |
| **Context** (Brain) | Ring + `42%` | (1) Context meter with a segmented bar by category (instructions, memory, tools, files read, conversation), tokens on hover; (2) **Loaded now**: memory and instruction files with a source badge (global / project / auto), size, Open/Edit; (3) **Learned this session**: recent memory writes with undo | Mirrors Claude Code's `/context` breakdown and editable Instructions/Memory ([S7](https://code.claude.com/docs/en/context-window.md), [S2](https://code.claude.com/docs/en/desktop-changelog.md)); users asked loudly for a visible context indicator ([S123](https://github.com/anthropics/claude-code/issues/20041)) |
| **Health** (Status) | One dot + "All OK · 2 agents running" or the first problem | Running agents with elapsed time and Stop; accounts and rate limits **only** when over 80% or erroring | Ambient status expands only when something is wrong; degrade gracefully (Codex shows no PR details without `gh` auth rather than erroring ([S12](https://codex.danielvaughan.com/2026/04/17/codex-app-workspace-pr-review-task-sidebar-artifact-viewer/))) |

**Chrome and persistence [I].** Default width 340, min 260, max 480, with a 6 px leading drag handle (`cursor: col-resize`, double-click resets). Animate open and close with the 0.3 s spring, but only from the toolbar button; from the keyboard it is instant. The inspector pushes the content when the window is at least 1100 px wide and overlays it below that. Remember `{open, width, view}` per project in UserDefaults through the bridge. Shortcuts: **⌥⌘I** Show/Hide Inspector (Apple's naming), **⌥⌘1–4** jump to a card's detail, **⌘⇧D** opens Changes (Claude Code's binding ([S2](https://code.claude.com/docs/en/desktop-changelog.md))), and **Esc** returns to the overview. SwiftUI's `.inspector` opened at its minimum instead of its ideal width in a reported case ([S67](https://developer.apple.com/forums/thread/735559)), one more reason to keep the inspector in web and own its width yourself.

**States.** Empty: "Nothing yet. Changes, files and context from this thread appear here." Loading: cards keep their real heights with shimmer only on the numbers. Working: the Changes count updates live, like Claude Code's diff panel that shows changes "as Claude edits them" ([S5](https://claude.com/changelog/claude-code-diff-panel)). Needs you: no change, because the inspector is not where attention lives. Error: the Health dot turns red and the card shows the first problem in plain words.

**First-time user.** The inspector starts **closed** with the toolbar toggle visible (Cursor users pushed back on review panels forced open ([S31](https://forum.cursor.com/t/can-we-remove-this-review-panel-in-the-agent-make-it-opt-in-at-least/147619.md))). The first time a run produces a change, the toggle shows a small dot and the run footer's **Review changes** opens it.

### 5.5 Composer and companion: input is the hero, narration is real

**Composer anatomy.**

```
                      ▗▄▖                                         ← companion (sits on the top edge)
             ┌ Needs you · approve `npm install`? ┐               ← pill: attention-tint, 1px attention ring
 ┌──────────────────────────────────────────────────────────────┐
 │ ⋯ Queued: "also update the README"                  ✎   ✕   │ ← queued chip (accent-tint), editable
 │ Ask, or steer the running agent…                             │ ← 15/24 text, field-sizing: content
 │                                                              │
 │ [+]  Claude Code ▾   Plan ▾   atlas-web ▾       ◔ 42%   [■]  │ ← agent, mode, project; context ring; Stop
 └──────────────────────────────────────────────────────────────┘
```

Keep the controls in fixed positions while the state changes. Cursor kept prompt buttons in place during voice processing and showed a waveform, timer and cancel/confirm ([S24](https://cursor.com/changelog/3-1)). While a run is active: **Enter queues** the message as a chip, **⌘Enter sends now and steers**, and **Esc stops** (Esc-to-stop is Claude Code's binding ([S1](https://code.claude.com/docs/en/desktop)). Queue and steer mirror Codex's Steer/Queue ([S126](https://community.openai.com/t/a-practical-codex-app-steer-workflow-splitting-a-task-into-staged-follow-ups/1377757)); the exact key bindings are [I]). Use `field-sizing: content` (Safari 26.2) instead of JavaScript autosize ([S45](https://webkit.org/?p=17640)). ↑ in an empty composer restores the last prompt (Codex ([S15](https://learn.chatgpt.com/docs/reference/commands))).

**The waiting timeline** follows Nielsen's thresholds ([S107](https://www.uxtigers.com/post/progress-indicators)):

| Elapsed since send | What appears | Rule |
|---|---|---|
| 0–100 ms | Your message appears optimistically, the composer clears, impact-light haptic on iPhone | Feels instantaneous below 0.1 s |
| 100 ms–1 s | Nothing new | No spinner under ~1 s |
| ~1 s with no first event | One calm status line, "Starting Claude Code…", shimmer on the text only; once shown it stays ≥0.5 s | No reply skeleton: its shape is unknown, and skeletons must match what arrives |
| 1–10 s | The status line names real steps: "Reading package.json" | Narration in user terms |
| >10 s | Elapsed timer `Working · 0:42` plus the current step and step count | Determinate, honest; elapsed time never goes backward; **no ETA, no %** |
| 60 s with no events | "Still waiting on the model · 1m 02s" | Name stalls; stalls are what users dislike most |
| >60 s total, window not focused or thread not visible | Native notification on completion or when it needs you; app badge | "Assume the user has left" after about a minute |

**Companion spec [I, synthesized from HIG motion, the Clippy lessons and the spinner complaints].** The companion speaks **only on state transitions** you care about: started ("On it · planning"), phase change (plan → edit → test), **needs you** (amber pill, the most distinct), failed (plain words, no joke), and done ("Done · 2 files, tests green"). Allow at most one pill per phase change and about one per 20–30 s on long runs. Coalesce bursts ("Edited 6 files"). Pills fade after 3–4 s, but the latest status stays readable on hover or tap. After the first 10–15 s of a long run the sprite **stops walking**, sits, and blinks every few seconds, while progress lives in the status text. Allow one optional flavour line per run, at start or finish only, from a short hand-written list, never random. A "Plain status" setting removes flavour entirely. The users in Claude Code issue #100280 wanted a fixed "Thinking" ([S87](https://github.com/anthropics/claude-code/issues?q=is%3Aissue+spinner+in%3Atitle)). Settings → Companion offers **On / Quiet / Off**, and a context-menu "Hide for this session" sits on the sprite. Rendering: integer-scale, nearest-neighbour sampling (`image-rendering: pixelated`), a 3–4 value palette from the UI greys plus iris, animation paused when the window is not key or the app is in the background, and no overlap with the text or the send button. Under Reduce Motion the sprite stays still and swaps frames. VoiceOver announces only the needs-you, done and failed pills. The evidence: Apple says to "avoid adding motion to UI interactions that occur frequently" and "make motion optional" ([S91](https://developer.apple.com/design/human-interface-guidelines/motion)). Clippy failed because it **interrupted** and couldn't be dismissed ([S89](https://office-watch.com/2026/microsoft-clippy-history-copilot/)). Clawd works because it does little: "No fancy animation. Just a tiny pixel pal" ([S85](https://cloud.starkinsider.com/2025/10/clawd-ai-retro-mascot-command-line.html)). Mailchimp's rule fits: "It's always more important to be clear than entertaining" ([S90](https://styleguide.mailchimp.com/voice-and-tone/)).

**Microcopy rules [I].** Use plain verb + object ("Reading `auth.ts`", "Running tests · 42/118"). Warmth belongs only in transitions. Never joke on errors, cost or permission prompts. Use no exclamation marks in status text. Speak in the agent's name, not "I".

**First-time user.** The companion greets once ("Hi. I'll tell you what the agent is doing.") and then stays silent until the first run starts. Hovering it shows "Companion · On · Change in Settings".

### 5.6 iPhone layout: a list of what needs you, a native composer, native sheets

Apple's guidance for iPhone is to "consider using a tab bar first", and `NavigationSplitView` collapses to a push stack ([S62](https://developer.apple.com/design/human-interface-guidelines/sidebars)). NN/g has long criticised hidden hamburger navigation ([S73](https://www.nngroup.com/articles/icon-usability/)). Claude's iOS redesign built a custom bottom tab bar to keep the message field prominent ([S8](https://designcompass.org/en/2026/11/23/claude-mobile-app-tab-bar-redesign/)). iOS 26 sheets float inset as Liquid Glass at partial detents and become opaque at `.large` ([S66](https://nilcoalescing.com/blog/PresentingLiquidGlassSheetsInSwiftUI)).

```
 Home (root, replaces the drawer)     Thread                               Inspector sheet (.medium)
┌───────────────────────────┐   ┌───────────────────────────┐   ┌───────────────────────────┐
│ Agents            ⌕   ✎   │   │ ‹ atlas-web   Fix CI cache ⋯│   │           ───             │
│                           │   │                           │   │ Session            ● Done │
│ Needs you · 2             │   │ ▸ Explored 8 files        │   │ Changes   +120 −34      › │
│ ● Onboarding copy         │   │ ✎ ci.yml +12 −3           │   │ Files     3             › │
│   atlas-web · 3m          │   │ The cache key hashes the  │   │ Context   42%  ◔        › │
│ ● Approve npm install     │   │ whole repo, so…           │   │ Health    All OK        › │
│   billing-api · 1m        │   │                           │   │                           │
│ Running · 3               │   │ Worked for 4m 12s · 11:42 │   │  (.large → diff / preview)│
│ ◌ Fix CI cache     0:42   │   │         ▗▄▖               │   └───────────────────────────┘
│ Projects                  │   │┌─────────────────────────┐│
│ atlas-web              ›  │   ││ Ask or steer…     mic  ↑ ││ ← NATIVE composer
│ billing-api            ›  │   │└─────────────────────────┘│   (.safeAreaInset bottom)
└───────────────────────────┘   └───────────────────────────┘
```

**Structure [I].** The root screen is **Home**: Needs you, Running, Projects, plus a search field. It replaces the drawer as the primary navigation, and a left-edge swipe can keep the drawer as a secondary path. Tap a project for its threads, tap a thread for the conversation. Phase 2 moves this stack to a native `NavigationStack` with a native `List` for back-swipe and large titles (section 6). The inspector, project picker and file previews are **native sheets** (`.presentationDetents([.medium, .large])` with a drag indicator) hosting the same web bundle at a route ([S65](https://nilcoalescing.com/blog/InspectorInSwiftUI), [S66](https://nilcoalescing.com/blog/PresentingLiquidGlassSheetsInSwiftUI)). At medium detent the sheet is non-modal, so the thread stays usable. Long runs can use a Live Activity in place of the companion [I]. Approvals arrive as push notifications, something Codex users explicitly asked for ([S19](https://community.openai.com/t/add-a-global-view-for-active-and-unread-side-chats/1398535.md)).

**States.** Home empty: "No agents running. Start a thread from a project." Needs you uses the same amber dot and count as the Mac sidebar. Error rows show the red "!". Loading uses list skeletons only after 1 s.

### 5.7 Smaller surfaces

The **command palette** opens and closes instantly. Results are grouped as Actions, Threads and Files, with recent agent results first; Cursor 3.1's ⌘K shows "a shorter list of recent, relevant agent results" ([S24](https://cursor.com/changelog/3-1)). It is a web `popover` on Mac, or a native `NSPanel` if you want a global hotkey (section 6). The **home board** uses the same status vocabulary as three lanes (Needs you · Running · Done today) across projects, never one tile per project with decorative icons. **Morning brief cards** carry one line per project ("atlas-web · 2 need you · 3 done overnight · +312 −90") with a single primary action each. Every surface uses the same five glyphs and words, so learning one teaches all of them.

---

## 6. Native vs web: native shell, menus and overlays; web for content

Successful hybrids keep the window, menus, popovers, settings and global entry points native and keep dense content in web. **Raycast 2.0** is the clearest 2026 case. It has a Swift/AppKit shell, React in WKWebView, native popovers and tooltips, a native Settings window, and Liquid Glass behind the web view. It reports gaining sub-second hot reload and one codebase. The costs: memory rose from about 200–300 MB to 350–450 MB, there are four runtimes to debug, and cold-opened windows start more slowly ([S36](https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast.md)). 37signals calls this "progressive enhancement": going native "isn't an all-or-nothing decision" ([S41](https://dev.37signals.com/announcing-hotwire-native/)). Craft found that Mac Catalyst's WKWebView broke input, momentum scrolling and right-click, which the AppKit and iOS WKWebView did not ([S38](https://craft.do/blog/thinking-outside-of-the-wkwebview)). Your AppKit host is the right base; never move to Catalyst.

| Surface | Mac | iPhone | Cost [I] | Why |
|---|---|---|---|---|
| Window frame, toolbar, menu bar | **Native now**: `.fullSizeContentView`, transparent title bar, `NSToolbar` `.unified`, every command in `NSMenu` routed to web | n/a | 2–4 days | Fixes the "website with window controls" critique and the drag bug ([S35](https://allenpike.com/2025/why-is-chatgpt-so-good-claude)) |
| Sidebar | **Native container**: `NSSplitViewController` sidebar item hosting a transparent web view over sidebar material; list stays web | Web Home list now; native `NavigationStack` + `List` later | 3–6 days (container) | Native collapse, material, traffic-light layout. A fully native list only if drag-reorder and type-select matter |
| Composer | Web (`field-sizing`) | **Native**: SwiftUI `TextField(axis: .vertical)` in `.safeAreaInset(edge: .bottom)`, native send/voice, height passed to CSS as `--composer-h` | 4–8 days | iOS 26 `visualViewport` stays ~24 px short after keyboard dismissal and breaks `position: fixed` footers; no public workaround ([S43](https://developer.apple.com/forums/thread/800125)) |
| Sheets | n/a (popovers) | **Native** `.sheet` + detents hosting web routes | 3–5 days | Native physics, interactive dismiss, iOS 26 glass; web sheets fight nested scroll vs drag |
| Context menus | Native `NSMenu` via bridge (~1 day) | Native `UIMenu` via bridge, or web | 1 day | Right-click is part of Mac feel ([S39](https://evilmartians.com/chronicles/how-to-make-absolutely-any-app-look-like-a-macos-app)) |
| Command palette | Web popover; optional native `NSPanel` hosting a prewarmed web view for a global hotkey | Web | 2–4 days (optional) | Raycast's pattern ([S36](https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast.md)) |
| Thread, inspector content, diff, Markdown | **Web** | **Web** | — | Rich text and Markdown are cheaper on the web ([S36](https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast.md)) |
| Settings | Native window (later) | Native | 2–3 days | Raycast keeps Settings native |

**Native-feel checklist for the web layer** (sources: Evil Martians ([S39](https://evilmartians.com/chronicles/how-to-make-absolutely-any-app-look-like-a-macos-app)), Tauri tips ([S40](https://dev.to/akr/8-tips-for-creating-a-native-look-and-feel-in-tauri-applications-3loe)), Raycast ([S36](https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast.md)); items marked [U] were not verified this round):

1. **Cursor and selection.** Set `cursor: default` everywhere; keep the pointer only for links that open a browser. Make chrome `user-select: none` and keep selection only on message content.
2. **Hover.** Give filled buttons, triggers and checkboxes no hover state; ghost buttons and menu items do highlight.
3. **Keydown beep.** Call `preventDefault()` on `keydown` when the target is not editable. This stops the macOS beep.
4. **Scroll containers.** Put `overscroll-behavior: none` on `html, body` and `contain` on nested scrollers. Use one scroll container per pane. Leave native rubber-banding inside content [U for the version detail].
5. **Commands.** Define every command in `NSMenu`. Native calls `callAsyncJavaScript("app.run('newThread')")`, and the web layer must not also bind the same shortcut. Keep Edit-menu selectors so ⌘C/V/Z reach the web view [U].
6. **Drag region.** WKWebView has **no** `app-region: drag` ([S40](https://dev.to/akr/8-tips-for-creating-a-native-look-and-feel-in-tauri-applications-3loe)). Either put a native strip at title-bar height, or mark `data-drag-region` in the DOM and call `window.performDrag(with:)` on `mousedown`. Double-click should honour the user's title-bar preference [U]. Pass the traffic-light frame into CSS as a variable.
7. **No white flash.** Put an inline `<style>html{background:…}</style>` and `<meta name="color-scheme">` in `index.html`, make the web view transparent, and reveal the window only after the page posts a `firstPaint` message (sent after two `requestAnimationFrame`s). A forum thread found that waiting for `readyState` still flashes and recommends this page-signals-native handshake ([S42](https://developer.apple.com/forums/thread/757450)). The `drawsBackground` KVC trick is private and [U].
8. **Materials.** Put `NSVisualEffectView` or `NSGlassEffectView` (macOS 26) behind a transparent web view and paint the sidebar region transparent ([S49](https://developer.apple.com/documentation/appkit/nsglasseffectview.md)). Gate on Reduce Transparency through the bridge.
9. **iOS basics.** Use `viewport-fit=cover` with `env(safe-area-inset-*)`, inputs at least 16 px, `-webkit-tap-highlight-color: transparent`, `-webkit-touch-callout: none` on chrome only, `touch-action: manipulation`, and `keyboardDismissMode = .interactive` [U for details].
10. **Debugging.** Set `isInspectable = true` and profile on device with Safari Web Inspector Timelines [U version].

**Web techniques and WebKit support (Dec 2026: Safari 27.x shipping, 27.3 in beta ([S46](https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-saf), [S47](https://developer.apple.com/videos/play/wwdc2026/204/))).** Your WKWebView engine is the user's OS WebKit, so the OS version sets the minimum.

| Technique | WebKit support | Use in this app |
|---|---|---|
| Same-document View Transitions | Safari **18.0** ([S50](https://webkit.org/blog/16301/webkit-features-in-safari-18-2/)); 26.2 adds `document.activeViewTransition` ([S45](https://webkit.org/?p=17640)) | Thread switch, inspector drill-in (250 ms) |
| Cross-document View Transitions, types/classes | Safari **18.2** ([S50](https://webkit.org/blog/16301/webkit-features-in-safari-18-2/), [S51](https://caniuse.com/cross-document-view-transitions)) | Not needed in a single-page app |
| Element-scoped `element.startViewTransition` | **Not in Safari** through 27.3 ([S52](https://caniuse.com/wf-view-transitions-element-scoped)) | Avoid |
| Scroll-driven animations | Safari **26.0** ([S44](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)) | Header hairline that fades in on scroll |
| `linear()` easing | Safari **17.2** ([S53](https://caniuse.com/mdn-css_types_easing-function_linear-function)) | Non-interruptible springs as CSS |
| `@starting-style`, `transition-behavior: allow-discrete` | Safari 17.5 / 17.4 [U] | Popover and dialog enter/exit |
| Popover attribute | Safari **17.0** ([S44](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)) | Menus, tooltips |
| Invoker commands `command`/`commandfor` | Safari **26.2** ([S45](https://webkit.org/?p=17640)) | Declarative menu and dialog triggers |
| Anchor positioning | Safari **26.0**; `position-try` flips and `position-visibility` in **26.2**; transform-aware in **27** ([S44](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/), [S45](https://webkit.org/?p=17640), [S46](https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-saf)) | Popovers anchored to rows, composer suggestions |
| `field-sizing: content` | Safari **26.2** ([S45](https://webkit.org/?p=17640)) | Auto-growing composer |
| `text-wrap: pretty` | Safari **26.0** ([S44](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)); `balance` 17.5 [U] | Reply paragraphs, titles |
| `content-visibility: auto` | Full in **26.0**; partial 18.x ([S56](https://caniuse.com/mdn-css_properties_content-visibility_auto)) | Old turns |
| Scroll anchoring `overflow-anchor` | Safari **27** ([S46](https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-saf)) | Streaming thread (library fallback below 27) |
| `scrollend`, `scrollbar-color`, Navigation API, `hidden="until-found"` | Safari **26.2** ([S45](https://webkit.org/?p=17640)) | "Jump to latest" logic; find-in-page reveals folded steps |
| `backdrop-filter` over a transparent WKWebView | Safari **26.0** ([S44](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)) | Palette over native material |
| Customizable `<select>` (`appearance: base-select`) | Safari **27** ([S46](https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-saf)) | Agent and model pickers |
| `contrast-color()` | Safari **26.0** ([S44](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)) | Labels on user-picked project dots |
| `oklch()` | Safari **15.4** ([S58](https://caniuse.com/mdn-css_types_color_oklch)) | All tokens |
| `interpolate-size` / `calc-size()` | **Technology Preview only** ([S54](https://caniuse.com/mdn-css_properties_interpolate-size)) | Don't use; animate `grid-template-rows` |
| `corner-shape: squircle` | **Technology Preview only** ([S57](https://caniuse.com/mdn-css_properties_corner-shape)) | Don't use |
| `prefers-reduced-transparency` | **Unsupported** ([S55](https://caniuse.com/mdn-css_at-rules_media_prefers-reduced-transparency)) | Native bridge flag |
| SwiftUI `WebView` / `WebPage` (iOS/macOS 26) | WWDC25 ([S48](https://developer.apple.com/videos/play/wwdc2025/231/)) | Optional cleaner iOS shell (progress, theme colour, scroll position, `findNavigator`) |

**On 120 Hz.** Treat WKWebView as 60 Hz for JavaScript-driven animation until you measure otherwise on your devices ([S59](https://bugs.webkit.org/show_bug.cgi?id=173434), [S60](https://developer.apple.com/forums/thread/773222)). The practical consequence is to keep moving things on `transform` and `opacity`, driven by CSS or WAAPI. Whether compositor-driven CSS animations display at 120 Hz in WKWebView is **unconfirmed** [I]. Unlocking the Safari preference through private `WKPreferences` keys is App-Store-risky [U].

---

## 7. Ranked backlog: thirty one-day slices

The slices are ordered by impact on perceived quality and clarity per day of effort. Clarity foundations come first because they change what every later screen shows. Native work comes last because it costs the most per slice, though it carries the Mac reviewers' biggest complaint. Each slice is about one focused day, and multi-day items are split. Targets marked [I] are proposed thresholds, not sourced benchmarks. One measurement caveat: the Layout Instability API (`layout-shift` entries) is Chromium-only [U]. Measure shift in WKWebView with an anchor element's `getBoundingClientRect()`, or run the same build in Chrome and read CLS there as a proxy.

### Phase A: foundations (week 1)

| Rank | Slice | Surface | Acceptance checks | Depends on |
|---|---|---|---|---|
| 1 | **Colour tokens v2.** OKLCH `@theme` for dark and light (section 4.1); replace ad-hoc colours; split the accent into fill and text tones | All | A script computes WCAG contrast for every text token × surface pair in use: all text ≥ **4.5:1**, dots and rings ≥ **3:1**; white on `accent` ≥ 4.5:1 (4.97 [C]); the idle-app screenshot has no hue with C > 0.08 except the focus ring | — |
| 2 | **Type, spacing and radius tokens.** `system-ui` / `ui-monospace` stacks, the scale in 4.2, `antialiased`, `tabular-nums` on times and counts, radius tokens with concentric rule | All | 0 webfont requests; a ticking elapsed timer keeps a constant width (±0 px); no element changes `font-weight` on hover or selection (DOM diff); lint rejects arbitrary `rounded-[…]` | 1 |
| 3 | **Mac conventions in CSS.** Default cursor, `user-select` rules, hover gating, keydown-beep fix, `overscroll-behavior` | Mac shell + web | 0 system beeps over 20 random keypresses with focus in the thread; computed `cursor` is `default` on all buttons; ⌘A in the thread selects only message text | — |
| 4 | **Launch without a flash.** Inline background and `color-scheme`, transparent web view, reveal on a `firstPaint` message (Mac and iOS) | Both shells | 10 cold launches recorded at 60 fps show **0 frames** of white or unstyled UI; launch-to-reveal ≤ 600 ms on an M-series Mac [I] | 1 |
| 5 | **Thread status model.** Five states (Working, Needs you, Done–unreviewed, Error, Idle), derived from agent events, persisted, with notification hooks | Data layer | Unit tests cover ≥ 12 transitions, including **plan-approval wait → Needs you (never Done)**; state survives a relaunch; "Done–unreviewed" clears when the run footer has been visible ≥ 1 s | — |

### Phase B: clarity (week 2)

| Rank | Slice | Surface | Acceptance checks | Depends on |
|---|---|---|---|---|
| 6 | **Sidebar rows v2.** Remove per-project icons; type hierarchy; 12 px status slot; trailing meta; hover ⋯; native tooltip on truncation | Sidebar | Rows are 28 px ±0; all five states render distinctly in a fixture; amber is the only saturated hue at rest; tooltip shows truncated titles | 1, 2, 5 |
| 7 | **"Needs you" and "Running" rows, bubbling, ⌘⌥A, app badge** | Sidebar, Dock | Counts match the state store in 5 fixtures; a collapsed project shows its most urgent child; ⌘⌥A visits waiting threads oldest-first; Dock badge equals the Needs-you count | 5, 6 |
| 8 | **Sidebar behaviours.** Pinned, "Show N older" aging, archive, filter field, resize 220–360 remembered, ⌃⌘S, auto-hide below 900 px | Sidebar | Width persists across relaunch; hides at 899 px and returns at ≥ 900 px; filter narrows 200 threads in < 16 ms per keystroke [I] | 6 |
| 9 | **First-run and empty states** (project, thread, inspector, Home) with a learning cue, one primary action and "Try a sample task" | All | Five-second test with 3 people: 3/3 can say what a project and a thread are and where to start; no screen shows "No records" while loading ([S74](https://nngroup.com/articles/empty-state-interface-design)) | 6 |

### Phase C: thread and waiting (week 3)

| Rank | Slice | Surface | Acceptance checks | Depends on |
|---|---|---|---|---|
| 10 | **Turn anatomy.** "Thought for Ns", activity group with summary, edit chips, run footer, error breakout, Summary/Normal/Verbose toggle (⌃O) | Thread | A 40-tool-call fixture renders ≤ 3 collapsed rows above the reply; **0 assistant paragraphs hidden** in any density; the failed step is visible with the group collapsed | 1, 2 |
| 11 | **Streaming pipeline.** Streamdown, word buffer flushed per animation frame with catch-up, memoized finished turns | Thread | In a 2-minute fixture stream: no main-thread task > 50 ms (Web Inspector Timelines); ≥ 58 fps average at a 60 Hz budget; React Profiler shows 0 re-renders of finished turns | 10 |
| 12 | **Scroll pinning.** `use-stick-to-bottom`, "Jump to latest" pill, `content-visibility: auto` on finished turns | Thread | A 1 px upward scroll stops following; while scrolled up, the first visible line moves **0 px** over 60 s of streaming; the pill appears ≤ 100 ms after leaving the bottom; a 500-turn thread opens in < 500 ms [I] | 11 |
| 13 | **Waiting timeline** (5.5 table) and native completion notifications | Thread, shells | Fixture delays of 0.5 / 2 / 15 / 70 s match the spec within ±100 ms; no indicator in the 0.5 s case; once shown, a status line stays ≥ 0.5 s; a notification fires only when the thread is not visible and the run is > 60 s | 5, 10 |
| 14 | **Question, approval, file and summary cards.** Keys 1–9 / ⏎ / Esc; answered cards collapse to a record; reserved heights | Thread | The whole answer flow works keyboard-only; card height changes 0 px from first paint until answered; iPhone targets ≥ 44 pt | 10 |
| 15 | **Queue, steer, stop.** Enter queues a chip, ⌘Enter steers, Esc stops; `field-sizing: content`; controls stay put | Composer | The queued chip is editable and removable; Esc stops the agent within 300 ms of the keypress [I]; the x-position of every control is identical (±0 px) across idle, running and voice states | 13 |

### Phase D: inspector (week 4)

| Rank | Slice | Surface | Acceptance checks | Depends on |
|---|---|---|---|---|
| 16 | **Inspector shell.** 340 px default, 260–480, drag handle with double-click reset, per-project persistence, push ≥ 1100 px / overlay below, ⌥⌘I, ⌥⌘1–4, Esc back, "Show Inspector" menu item | Inspector | Width and open state persist per project; ⌥⌘I runs no animation; the toolbar toggle animates with the 0.3 s spring | 1, 20 |
| 17 | **Session overview cards** (Changes, Files, Context, Health) with live headlines | Inspector | Changes counts equal `git diff --numstat` on a fixture repo; Health is one line when everything is OK; all four cards fit in 600 px of height | 16 |
| 18 | **Changes drill-in, part 1.** Scope selector (Last turn / All / Branch), unified diff with per-file collapse, "N of M viewed" | Inspector, wide pane | "Last turn" shows only files touched in the latest turn; split view appears only at ≥ 900 px pane width | 17 |
| 19 | **Changes drill-in, part 2.** Revert or stage per hunk via the backend; hover-+ comments batched and sent with ⌘↩ | Inspector | Hunk revert result matches `git checkout -p` on the fixture; no comment is sent before ⌘↩; the agent receives comments as one message | 18 |
| 20 | **Files and Context drill-ins.** Files grouped by run with wide preview; context meter with category bar, loaded memory files (editable, undo), "learned this session" | Inspector | Category segments sum to the meter % (±1); memory edits are undoable; "Send feedback on this" pre-fills the composer | 17 |

### Phase E: feel, accessibility, identity (week 5)

| Rank | Slice | Surface | Acceptance checks | Depends on |
|---|---|---|---|---|
| 21 | **Motion tokens v2** (4.6) using Motion `visualDuration`/`bounce`, plus the keyboard-instant rule | All | `document.getAnimations()` is empty after ⌘K, ↑/↓ and ⌥⌘I; press reads `scale(0.97)`; no token > 300 ms except sheet and toast | 1 |
| 22 | **Accessibility bridge.** Reduce Motion, Reduce Transparency, Increase Contrast and cross-fade flags as `data-*` attributes; 2 px focus ring at 2 px offset in `accent-text` | Both shells + web | Attributes update within 1 s of a settings change; no computed `backdrop-filter` with Reduce Transparency on; focus ring 9.4:1 on canvas [C], ≥ 3:1 against every adjacent colour; focused elements are never fully hidden by sticky UI (SC 2.4.11) | 21 |
| 23 | **Haptic map v2** (4.8): `prepare()` at touch-down, Settings toggle, rate limit; Mac `.alignment` on reorder snap | iOS shell, Mac | A 10-minute event log shows ≤ 1 haptic per user action and 0 during streaming; turning haptics off silences all of them | — |
| 24 | **Companion v2** (5.5): event-driven pills, rate limit, idle sit, On/Quiet/Off, stationary under Reduce Motion, paused when the window isn't key | Composer | A 5-minute fixture run yields ≤ 12 pills (about 1 per 25 s), each built from an event; no pill appears while you type; Reduce Motion means no translation; web-process CPU ≤ 1% with the window in the background [I] | 5, 13, 22 |
| 25 | **App icon** in Icon Composer (2 slices): background gradient, head layer, amber-eye layer; default, dark and mono annotations | Icon | All six appearances previewed; readable at 16 px in Finder list view; mono silhouette identifiable by 3 of 3 people; in a Dock screenshot beside Claude, ChatGPT, Codex and Cursor it is the only violet-field icon | — |

### Phase F: native (weeks 6–8)

| Rank | Slice | Surface | Acceptance checks | Depends on |
|---|---|---|---|---|
| 26 | **Native menus and context menus.** Every palette command in `NSMenu`; right-click lists use `NSMenu` via the bridge | Mac | 100% of palette commands have a menu item with its shortcut; 0 commands fire twice; Help-menu search finds commands | 3 |
| 27 | **Window chrome.** `.unified` toolbar, drag region (native strip or `performDrag`), traffic-light inset CSS variable, native sidebar and inspector toggles | Mac | Dragging any empty pixel in the top 52 px moves the window; double-click follows the System Settings choice; nothing overlaps the traffic lights at any width | 26 |
| 28 | **Native sidebar container with vibrancy** (2–3 slices): `NSSplitViewController` sidebar item hosting a transparent web view | Mac | Native collapse animation and material visible; state sync between web views < 50 ms [I]; added memory ≤ 150 MB (Raycast saw about +150 MB from its multi-entry design ([S36](https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast.md))) | 6, 27 |
| 29 | **Native iPhone composer** (3 slices): SwiftUI field in `.safeAreaInset`, native send and voice, `--composer-h` to CSS, interactive keyboard dismissal | iOS | 20 keyboard show/hide cycles cause 0 px misalignment between composer and thread; dictation works; the draft survives the app being killed | 15 |
| 30 | **Native iPhone sheets and Home root** (2–3 slices): `.sheet` with `.medium`/`.large` detents hosting web routes; Home list with Needs you first | iOS | The inspector at `.medium` leaves the thread interactive; swipe-dismiss is native; Home lists Needs-you threads first; at least one web view prewarmed (sheet content paints < 200 ms [I]) | 7, 17 |

The command palette polish (instant open, grouped results, recent agent results) is small enough to fold into slice 21.

---

## 8. Anti-patterns, with real examples

| Anti-pattern | Real example | Do instead |
|---|---|---|
| **Random whimsical status words** | Claude Code's 187 hard-coded spinner verbs ([S86](https://www.tomsguide.com/ai/i-thought-ai-was-getting-smarter-until-i-saw-the-code-that-proves-its-razzmatazzing-us)) drew issues titled "Spinner Gerunds Obnoxious", "unprofessional and dismissive", an accessibility report, and requests for "meaning" and opt-out; the most-reacted (+121) asked to disable the summary spinner ([S87](https://github.com/anthropics/claude-code/issues?q=is%3Aissue+spinner+in%3Atitle)) | Verb + object from real events; at most one hand-written flavour line per run; a Plain status mode |
| **Whimsy during a hang** | "Claude Code freezes during API call ('Befuddling' spinner)" ([S87](https://github.com/anthropics/claude-code/issues?q=is%3Aissue+spinner+in%3Atitle)) | Name the stall: "Still waiting on the model · 1m 02s" |
| **Folding the agent's own words** | Cursor 3.10.20 hid MCP widgets and thinking inside "Worked for Ns" against the user's setting ([S28](https://forum.cursor.com/t/new-version-hides-agent-tool-call-details-in-defiance-of-setting/165292)); Claude desktop issue "collapses assistant text written between tool calls" ([S124](https://claudeissues.com/issue/90425-desktop-app-collapses-assistant-text-written-between-tool-calls-substantive-answ)) | Fold tool calls only; prose and widgets stay visible at every density |
| **A status that lies** | Cursor showed a plan-approval wait as "completed" (fixed in v3.2.21) ([S26](https://forum.cursor.com/t/agent-window-statuses-broken/157310)) | Waiting on you is always "Needs you"; test the transitions |
| **Applying changes without review** | "Cursor auto-accepted changes without my review on 2.6.19"; "Bring back per-change Apply" ([S30](https://forum.cursor.com/t/cursor-auto-accepted-changes-without-my-review-on-2-6-19/154713), [S29](https://forum.cursor.com/t/bring-back-per-change-apply-inline-diff-review-you-re-throwing-away-your-best-ux-advantage/160856)) | Hunk-level revert; comments sent only on ⌘↩ |
| **…and forcing review on people who don't want it** | "Can we remove this review panel… make it opt-in" ([S31](https://forum.cursor.com/t/can-we-remove-this-review-panel-in-the-agent-make-it-opt-in-at-least/147619.md)) | The inspector starts closed; the run footer offers "Review changes" |
| **Renaming things silently** | Conductor renamed workspaces and branches without asking ([S32](https://thenewstack.io/a-hands-on-review-of-conductor-an-ai-parallel-runner-app/)) | Propose a rename with an undo toast |
| **"A website with window controls"** | Claude's Electron app can't be dragged by its top area during a chat ([S35](https://allenpike.com/2025/why-is-chatgpt-so-good-claude)); Gruber's "Electron clunker" ([S34](https://daringfireball.net/2026/07/claudes_criminally_bad_mac_app_is_an_inside_job)) | Section 6 checklist; native window, menus and drag region |
| **Hosting WKWebView in Mac Catalyst** | Craft: double-click input, no scroll momentum, right-click broken by an OS update ([S38](https://craft.do/blog/thinking-outside-of-the-wkwebview)) | Stay on AppKit |
| **`position: fixed` web composer on iOS 26** | `visualViewport` stays ~24 px short after keyboard dismissal (FB19889436) ([S43](https://developer.apple.com/forums/thread/800125)) | Native composer |
| **A look-alike or sparkle icon** | Codex vs ChatGPT Classic icons confused in the Dock (Aug 2026) ([S18](https://community.openai.com/t/feedback-distinguish-the-codex-and-chatgpt-classic-icons-more-clearly/1393191)); sparkles read as "favourite" or "save" ([S75](https://www.nngroup.com/articles/ai-sparkles-icon-problem/)) | One ownable motif with a distinct hue |
| **An interrupting mascot** | Clippy's core failure was interrupting, without a reliable off switch ([S89](https://office-watch.com/2026/microsoft-clippy-history-copilot/)) | Ambient companion; speaks on state changes; On/Quiet/Off |
| **Coloured icon backgrounds on every row** | Linear removed coloured team-icon backgrounds in its calm refresh ([S68](https://linear.app/now/behind-the-latest-design-refresh)) | Names with type-weight hierarchy; colour only for state |
| **Refractive glass over dense content** | Linear skipped refraction because it "can make dense professional interfaces harder to read" ([S72](https://linear.app/blog/linear-liquid-glass)) | Glass on chrome only; opaque reading surfaces |
| **Fake percent-done for agent work** | Nielsen: the "denominator problem"; bars must never move backward or stall silently ([S107](https://www.uxtigers.com/post/progress-indicators)) | Step list plus monotonic elapsed time |
| **Animating keyboard actions** | Emil Kowalski: "Keyboard-initiated actions are never animated" ([S96](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)) | Instant palette, instant keyboard selection |
| **Muted text that fails contrast** | Radix grey step 10 is 4.15:1 on step 2 [C] ([S111](https://raw.githubusercontent.com/radix-ui/colors/main/src/dark.ts)) | `text-tertiary` at L 68% (4.9:1 minimum on any surface [C]) |
| **Critical items at the bottom of the sidebar** | HIG: people move windows so the bottom edge is hidden ([S62](https://developer.apple.com/design/human-interface-guidelines/sidebars)) | "Needs you" at the top |

---

## 9. Open questions, with the recommended option first

| # | Decision | Recommended | Alternatives and trade-off |
|---|---|---|---|
| 1 | Minimum OS for both apps | **macOS 26.2 / iOS 26.2**: unlocks `field-sizing`, invoker commands, `scrollend` and the Navigation API, and you are the main user ([S45](https://webkit.org/?p=17640)) | 26.0: loses those, keeps scroll-driven animation, anchor positioning and full `content-visibility`. 27: adds native scroll anchoring and customizable `<select>`, but you lose any device still on 26 |
| 2 | Mac sidebar implementation | **Native split-view container hosting web content** (slice 28) | Pure web with vibrancy behind it (cheapest, about 80% of the feel [I]); fully native `NSOutlineView` (best feel, most state-sync work) |
| 3 | Project identity in the sidebar | **Name only, optional 6 px colour dot** | Keep icons (noise and a decision at creation time); 1–2-letter monograms (confusable with agent monograms) |
| 4 | Inspector model | **Session overview cards that drill in** | Keep four tabs but rename them (less work, less glanceable); remove the inspector and put everything in the run footer (too thin for diffs) |
| 5 | Inspector names | **Changes · Files · Context · Health** | Keep Brain/Outputs/Status (charming, but newcomers have to learn them) |
| 6 | Colour of "Working" | **Neutral grey spinner**, keeping amber for "Needs you" as the only saturated state | Iris accent for working (lively, but it competes with focus and dilutes P1); blue (`info-dot`, adds a hue) |
| 7 | Neutral temperature | **Cool, iris-tinted (H 285, C ≤ 0.01)** to harmonise with the accent | Warm grey, Linear's 2026 move (warmer feel, risk of mud with a violet accent ([S68](https://linear.app/now/behind-the-latest-design-refresh))) |
| 8 | Companion default | **On**, with event-only narration and a Quiet option one click away | Quiet by default (calmest, but hides the brand moment); Off by default |
| 9 | Default transcript density | **Normal** (thinking and exploration folded, edits and prose visible) | Summary (calmest, hides how the agent got there); Verbose (log dump) |
| 10 | Naming of the unit of work | **"Threads"**, with the empty-state line "A thread is one task for an agent" | "Chats" (Codex's word ([S14](https://learn.chatgpt.com/docs/features)), but implies talk over work); "Tasks" (implies a checklist) |
| 11 | Projectless threads | **Yes: a "Scratch" project** for brainstorming, as Codex allows chats beside projects ([S12](https://codex.danielvaughan.com/2026/04/17/codex-app-workspace-pr-review-task-sidebar-artifact-viewer/)) | Force a project on every thread (friction at first run) |
| 12 | iPhone primary navigation | **Home list (Needs you, Running, Projects) as the root**, drawer as secondary, native stack later | Keep the drawer (hidden navigation); native tab bar now (more native work up front) |
| 13 | Icon motif | **Chunky companion head with an amber eye** | Abstract monogram (safer at 16 px, less ownable); a wordmark-only icon (the HIG discourages text) |

---

## Conclusion

The research points to a less obvious definition of premium for agent apps. Polish counts for less than **legibility of delegated work**. Every 2025–2026 complaint cited here is a trust failure rather than a styling failure: a status that lied, edits applied unseen, prose folded away, whimsy during a hang, a rename without asking. The admired moves are trust features: "Last turn" diff scopes, comment-then-new-diff, Esc to stop, notifications only when you're away. For a solo developer that is good news. Most of the gap is information architecture and state modelling in the React layer you already own, and the first fifteen slices need no native code at all.

The second insight is about where to spend native effort. Critics don't punish web content. They punish **web conventions in the frame**: a pointer cursor, a dead title bar, a web sheet that doesn't track the finger, a composer that drifts after the keyboard closes. Raycast's architecture shows the boundary. Your companion is both the biggest risk and the biggest asset. Narrating real events and staying quiet otherwise, it can be the identity that ties icon, status and warmth together; given free rein, it repeats the spinner-verb backlash in pixel form. Uncertainties remain. No source measured agent-app colour, type or motion values, 120 Hz in WKWebView is unconfirmed, and several spec numbers are reasoned rather than sourced. Treat the [I] values as starting points to check on your own devices, and keep the acceptance checks as the contract.

---

## 10. Sources

Dates are publication or last-update dates as given in the research notes. "Third-party" marks secondary sources; "title only" means the page itself wasn't read in this research and only its title or headline is used.

1. Claude Code Docs, "Desktop" (current Dec 2026). https://code.claude.com/docs/en/desktop
2. Claude Code Docs, desktop changelog (current Dec 2026). https://code.claude.com/docs/en/desktop-changelog.md
3. Anthropic, "Redesigning Claude Code on desktop" (Apr 14, 2026). https://claude.com/blog/claude-code-desktop-redesign
4. MacRumors, "Anthropic rebuilds Claude Code desktop app" (Apr 15, 2026). https://www.macrumors.com/2026/04/15/anthropic-rebuilds-claude-code-desktop-app/
5. Claude changelog, Claude Code diff panel (Sep 3, 2026). https://claude.com/changelog/claude-code-diff-panel
6. Anthropic, "Preview, review and merge with Claude Code" (Feb 20, 2026). https://claude.com/blog/preview-review-and-merge-with-claude-code
7. Claude Code Docs, "Explore the context window" (current Dec 2026). https://code.claude.com/docs/en/context-window.md
8. Design Compass, "Claude mobile app tab bar redesign" (Nov 23, 2026). https://designcompass.org/en/2026/11/23/claude-mobile-app-tab-bar-redesign/
9. Claude changelog, "Claude for iOS design refresh" (Nov 20, 2026). https://claude.com/changelog/claude-for-ios-design-refresh
10. dev.to (Sivaram P.), "OpenAI's new Codex Mac app is an agent command center" (Feb 3, 2026; third-party). https://dev.to/sivarampg/openais-new-codex-mac-app-is-an-agent-command-center-and-its-lighting-up-the-devtool-wars-3aek
11. Every, "Codex vibe check" (Feb 2, 2026). https://every.to/p/codex-vibe-check
12. Daniel Vaughan, "Codex app workspace: PR review, task sidebar, artifact viewer" (Apr 17, 2026; third-party, single source). https://codex.danielvaughan.com/2026/04/17/codex-app-workspace-pr-review-task-sidebar-artifact-viewer/
13. Michael Tsai, roundup (Apr 17, 2026). https://mjtsai.com/blog/2026/04/17/
14. OpenAI, Codex/ChatGPT docs: features index (current Dec 2026). https://learn.chatgpt.com/docs/features
15. OpenAI, Codex commands reference (current Dec 2026). https://learn.chatgpt.com/docs/reference/commands
16. OpenAI, Codex code review (app) (current Dec 2026). https://learn.chatgpt.com/docs/code-review?surface=app
17. Simon Willison, "Introducing the Codex app" (Feb 2, 2026). https://simonwillison.net/2026/Feb/2/introducing-the-codex-app/
18. OpenAI Community, "Distinguish the Codex and ChatGPT Classic icons more clearly" (Aug 28, 2026). https://community.openai.com/t/feedback-distinguish-the-codex-and-chatgpt-classic-icons-more-clearly/1393191
19. OpenAI Community, "Add a global view for active and unread side chats" (2026; title only; the push-for-approvals request is likewise title only). https://community.openai.com/t/add-a-global-view-for-active-and-unread-side-chats/1398535.md
20. Google Developers Blog, "Build with Google Antigravity" (Nov 20, 2025). https://developers.googleblog.com/en/build-with-google-antigravity-our-new-agentic-development-platform/
21. Orbtile, "Google Antigravity agent manager" guide (Nov 2026; third-party, single source). https://orbtile.com/guides/google-antigravity-agent-manager
22. Google Antigravity docs, "Artifacts" (2026). https://www.antigravity.google/docs/artifacts
23. dev.to (Gabriel Anhaia), "Cursor 3 Glass replaced Composer with an Agents Window" (Apr 27, 2026; third-party). https://dev.to/gabrielanhaia/cursor-3-glass-replaced-composer-with-an-agents-window-1pcg
24. Cursor changelog 3.1 (Apr 13, 2026). https://cursor.com/changelog/3-1
25. Cursor changelog 2.0 (Oct 29, 2025). https://cursor.com/changelog/2-0
26. Cursor forum, "Agent window statuses broken" (Apr 10, 2026; fixed v3.2.21, May 5, 2026). https://forum.cursor.com/t/agent-window-statuses-broken/157310
27. Cursor forum, "Dedicated agent progress board in the agents sidebar" (Oct 15, 2026). https://forum.cursor.com/t/dedicated-agent-progress-board-in-the-agents-sidebar-like-claude-desktop-orca/174813
28. Cursor forum, "New version hides agent tool call details in defiance of setting" (Jul–Oct 2026). https://forum.cursor.com/t/new-version-hides-agent-tool-call-details-in-defiance-of-setting/165292
29. Cursor forum, "Bring back per-change Apply + inline diff review" (2026). https://forum.cursor.com/t/bring-back-per-change-apply-inline-diff-review-you-re-throwing-away-your-best-ux-advantage/160856
30. Cursor forum, "Cursor auto-accepted changes without my review on 2.6.19" (2026). https://forum.cursor.com/t/cursor-auto-accepted-changes-without-my-review-on-2-6-19/154713
31. Cursor forum, "Can we remove this review panel… make it opt-in" (2026). https://forum.cursor.com/t/can-we-remove-this-review-panel-in-the-agent-make-it-opt-in-at-least/147619.md
32. The New Stack, "A hands-on review of Conductor" (Oct 11, 2025). https://thenewstack.io/a-hands-on-review-of-conductor-an-ai-parallel-runner-app/
33. GitHub Blog, "How to orchestrate agents using mission control" (Dec 1, 2025). https://blog.github.com/ai-and-ml/github-copilot/how-to-orchestrate-agents-using-mission-control/
34. John Gruber, Daring Fireball, "Claude's criminally bad Mac app is an inside job" (Jul 3, 2026). https://daringfireball.net/2026/07/claudes_criminally_bad_mac_app_is_an_inside_job
35. Allen Pike, "Why is ChatGPT for Mac so good?" (Nov 30, 2025). https://allenpike.com/2025/why-is-chatgpt-so-good-claude
36. Raycast, "A technical deep dive into the new Raycast" (May 2026). https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast.md
37. Raycast 2.0 changelog (Aug 21, 2026). https://raycast.com/changelog/1.103.0
38. Craft, "Thinking outside of the WKWebView" (Aug 9, 2024). https://craft.do/blog/thinking-outside-of-the-wkwebview
39. Evil Martians, "How to make absolutely any app look like a macOS app" (Jun 16, 2022). https://evilmartians.com/chronicles/how-to-make-absolutely-any-app-look-like-a-macos-app
40. UEDA Akira, "8 tips for creating a native look and feel in Tauri applications" (Oct 7, 2022). https://dev.to/akr/8-tips-for-creating-a-native-look-and-feel-in-tauri-applications-3loe
41. 37signals, "Announcing Hotwire Native" (Sep 25, 2024). https://dev.37signals.com/announcing-hotwire-native/
42. Apple Developer Forums, thread 757450 (pre-rendering WKWebView to avoid flashing; undated). https://developer.apple.com/forums/thread/757450
43. Apple Developer Forums, thread 800125 (iOS 26 visualViewport after keyboard; 2025). https://developer.apple.com/forums/thread/800125
44. WebKit, "WebKit features in Safari 26.0" (Sep 2025). https://webkit.org/blog/17333/webkit-features-in-safari-26-0/
45. WebKit, "WebKit features in Safari 26.2" (late 2025). https://webkit.org/?p=17640
46. WebKit, "News from WWDC26: WebKit in Safari 27" (Jun 2026). https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-saf
47. Apple, WWDC26 session 204, "WebKit for Safari 27" (Jun 2026). https://developer.apple.com/videos/play/wwdc2026/204/
48. Apple, WWDC25 session 231, "Meet WebKit for SwiftUI" (Jun 2025). https://developer.apple.com/videos/play/wwdc2025/231/
49. Apple Developer Documentation, `NSGlassEffectView` (macOS 26). https://developer.apple.com/documentation/appkit/nsglasseffectview.md
50. WebKit, "WebKit features in Safari 18.2" (Dec 2024). https://webkit.org/blog/16301/webkit-features-in-safari-18-2/
51. caniuse, cross-document View Transitions (checked Dec 2026). https://caniuse.com/cross-document-view-transitions
52. caniuse, element-scoped View Transitions (checked Dec 2026). https://caniuse.com/wf-view-transitions-element-scoped
53. caniuse, CSS `linear()` easing (checked Dec 2026). https://caniuse.com/mdn-css_types_easing-function_linear-function
54. caniuse, `interpolate-size` (checked Dec 2026). https://caniuse.com/mdn-css_properties_interpolate-size
55. caniuse, `prefers-reduced-transparency` (checked Dec 2026). https://caniuse.com/mdn-css_at-rules_media_prefers-reduced-transparency
56. caniuse, `content-visibility: auto` (checked Dec 2026). https://caniuse.com/mdn-css_properties_content-visibility_auto
57. caniuse, `corner-shape` (checked Dec 2026). https://caniuse.com/mdn-css_properties_corner-shape
58. caniuse, `oklch()` (checked Dec 2026). https://caniuse.com/mdn-css_types_color_oklch
59. WebKit Bugzilla 173434, "Support for 120Hz requestAnimationFrame" (snapshot May 19, 2026). https://bugs.webkit.org/show_bug.cgi?id=173434
60. Apple Developer Forums, thread 773222 (WKWebView rAF capped at 60 Hz; 2025). https://developer.apple.com/forums/thread/773222
61. WebKit Bugzilla 277573, details/summary with `content-visibility:auto` regression (2024). https://bugs.webkit.org/show_bug.cgi?id=277573
62. Apple HIG, "Sidebars" (updated Jun 8, 2026). https://developer.apple.com/design/human-interface-guidelines/sidebars
63. Mario Guzman, "Sidebar guidelines" (undated, Tahoe-era; practitioner). https://marioaguzman.github.io/design/sidebarguidelines
64. Mario Guzman, "Inspector guidelines" (Jun 7, 2026, rev. Jun 11, 2026; practitioner). https://marioaguzman.github.io/design/inspectorguidelines
65. Nil Coalescing, "Inspector in SwiftUI" (undated). https://nilcoalescing.com/blog/InspectorInSwiftUI
66. Nil Coalescing, "Presenting Liquid Glass sheets in SwiftUI" (Jul 18, 2025). https://nilcoalescing.com/blog/PresentingLiquidGlassSheetsInSwiftUI
67. Apple Developer Forums, thread 735559 (inspector column width; Sonoma beta era, 2023). https://developer.apple.com/forums/thread/735559
68. Linear, "Behind the latest design refresh" (Charlie Aufmann, Maxime Heckel; Mar 12, 2026). https://linear.app/now/behind-the-latest-design-refresh
69. Linear changelog, "UI refresh" (Mar 12, 2026). https://linear.app/changelog/2026-03-12-ui-refresh
70. Linear, "How we redesigned the Linear UI (part II)" (Mar 28, 2024). https://linear.app/now/how-we-redesigned-the-linear-ui
71. Linear changelog, "Personalized sidebar" (Dec 18, 2024). https://linear.app/changelog/2024-12-18-personalized-sidebar
72. Linear, "Linear Liquid Glass" (Robb Böhnke; Oct 21, 2025). https://linear.app/blog/linear-liquid-glass
73. NN/g, "Icon usability" (Aurora Harley; Jul 27, 2014). https://www.nngroup.com/articles/icon-usability/
74. NN/g, "Designing empty states in complex applications" (Kate Kaplan; Sep 19, 2021). https://nngroup.com/articles/empty-state-interface-design
75. NN/g, "The AI sparkles icon problem" (Kate Kaplan; Sep 20, 2024). https://www.nngroup.com/articles/ai-sparkles-icon-problem/
76. MacStories, "Things 3: beauty and delight in a task manager" (Ryan Christoffel; May 2017). https://www.macstories.net/reviews/things-3-beauty-and-delight-in-a-task-manager/
77. Blake Crosley, "Arc design study" (undated, 2026 copyright; secondary, Arc defaults not verified against Browser Company docs). https://blakecrosley.com/guides/design/arc
78. Apple HIG, "App icons" (updated Oct 28, 2026). https://developer.apple.com/design/human-interface-guidelines/app-icons
79. Apple, WWDC25 session 220, "Say hello to the new look of app icons" (Jun 2025). https://developer.apple.com/videos/play/wwdc2025/220
80. Apple, WWDC25 session 361, "Create icons with Icon Composer" (Jun 2025). https://developer.apple.com/videos/play/wwdc2025/361
81. Rogue Amoeba (Paul Kafasis), "Free the icons" (Jun 26, 2026). https://weblog.rogueamoeba.com/2026/06/26/free-the-icons/
82. TidBITS (Adam Engst), "Tahoe's terrible icons: another take" (Nov 5, 2025). https://tidbits.com/2025/11/05/tahoes-terrible-icons-another-take/
83. MacStories, "WWDC 2026: macOS 27 icon refinements" (~Jun 10, 2026). https://www.macstories.net/linked/wwdc-2026-macos-27-icon-refinements/
84. Design Compass, "Cursor icons by Minor Adventures" (Aug 31, 2026). https://designcompass.org/en/cursor-icons-minor-adventures-icon-system-design/
85. Stark Insider, "Clawd: AI retro mascot" (Oct 2025). https://cloud.starkinsider.com/2025/10/clawd-ai-retro-mascot-command-line.html
86. Tom's Guide, Claude Code spinner verbs (Apr 1, 2026). https://www.tomsguide.com/ai/i-thought-ai-was-getting-smarter-until-i-saw-the-code-that-proves-its-razzmatazzing-us
87. GitHub, anthropics/claude-code issues matching "spinner" (titles, dates and reactions as of Dec 11, 2026; issue bodies not read). https://github.com/anthropics/claude-code/issues?q=is%3Aissue+spinner+in%3Atitle
88. AIProductivity, "Disable Claude Code spinner verbs" (2026). https://aiproductivity.ai/news/disable-claude-code-spinner-verbs/
89. Office Watch, "Clippy at 30" (2026). https://office-watch.com/2026/microsoft-clippy-history-copilot/
90. Mailchimp Content Style Guide, "Voice and tone" (undated). https://styleguide.mailchimp.com/voice-and-tone/
91. Apple HIG, "Motion" (Liquid Glass guidance added Sep 9, 2025). https://developer.apple.com/design/human-interface-guidelines/motion
92. Apple, WWDC23 session 10158, "Animate with springs" (Jun 2023). https://developer.apple.com/videos/play/wwdc2023/10158/
93. Apple Developer Forums, thread 739811 (spring damping formula correction; 2023, no Apple reply). https://developer.apple.com/forums/thread/739811
94. Apple Developer Documentation, `Spring`. https://developer.apple.com/documentation/swiftui/spring
95. Apple Developer Documentation, `Animation`. https://developer.apple.com/documentation/swiftui/animation
96. Emil Kowalski, review-animations STANDARDS.md (2026, undated file). https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md
97. Emil Kowalski, "7 practical animation tips" (undated). https://emilkowal.ski/ui/7-practical-animation-tips
98. Vaul, `src/constants.ts` (current). https://raw.githubusercontent.com/emilkowalski/vaul/main/src/constants.ts
99. Motion, "spring" docs (current). https://motion.dev/docs/spring
100. Apple HIG, "Playing haptics" (last changed May 7, 2024). https://developer.apple.com/design/human-interface-guidelines/playing-haptics
101. Apple, WWDC25 session 219, "Meet Liquid Glass" (Jun 2025). https://developer.apple.com/videos/play/wwdc2025/219/
102. W3C, Understanding WCAG 2.2 SC 1.4.8 Visual Presentation. https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html
103. Vercel changelog, "Introducing Streamdown" (Aug 21, 2025). https://vercel.com/changelog/introducing-streamdown
104. Vercel changelog, "Streamdown 2.5" (Mar 16, 2026). https://vercel.com/changelog/streamdown-2-5
105. AI Elements, llms.txt (current). https://elements.ai-sdk.dev/llms.txt
106. AI Elements, Reasoning component (current). https://elements.ai-sdk.dev/components/reasoning
107. Jakob Nielsen, UX Tigers, "Progress indicators ease the wait" (Aug 8, 2026). https://www.uxtigers.com/post/progress-indicators
108. AI SDK reference, `smoothStream` (current; ai v7). https://ai-sdk.dev/docs/reference/ai-sdk-core/smooth-stream
109. StackBlitz Labs, `use-stick-to-bottom` README (v1.1.6). https://raw.githubusercontent.com/samdenty/use-stick-to-bottom/main/README.md
110. Radix Colors, "Understanding the scale". https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale
111. Radix Colors, `src/dark.ts` (current). https://raw.githubusercontent.com/radix-ui/colors/main/src/dark.ts
112. Sarun W., "Dark color cheat sheet" (Nov 2019; iOS 13 values). https://sarunw.com/posts/dark-color-cheat-sheet/
113. Apple, WWDC25 session 356, "Get to know the new design system" (Jun 2025). https://developer.apple.com/videos/play/wwdc2025/356/
114. Jakub Krehel, "Details that make interfaces feel better" (undated). https://jakub.kr/writing/details-that-make-interfaces-feel-better
115. Tailwind CSS docs, "Colors" (v4). https://tailwindcss.com/docs/colors
116. W3C, Understanding WCAG 2.2 SC 2.4.13 Focus Appearance. https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
117. APCA, "APCA in a nutshell". https://git.apcacontrast.com/documentation/APCA_in_a_Nutshell
118. Adrian Roselli, "WCAG3 contrast as of April 2026" (Apr 2026). https://adrianroselli.com/2026/04/wcag3-contrast-as-of-april-2026.html
119. Apple HIG, "Typography" (changes Mar 7, 2025 and Dec 16, 2025). https://developer.apple.com/design/human-interface-guidelines/typography
120. Rauno Freiberg, "Web interface guidelines" README (current). https://raw.githubusercontent.com/raunofreiberg/interfaces/main/README.md
121. Lucide, "Icon design principles". https://lucide.dev/contribute/icons/design-principles.md
122. Lucide, "Stroke width" (React guide). https://lucide.dev/guide/react/basics/stroke-width
123. GitHub, anthropics/claude-code issue #20041 (context usage indicator request; 2026). https://github.com/anthropics/claude-code/issues/20041
124. claudeissues mirror, issue #90425 "Desktop app collapses assistant text written between tool calls" (2026; title only). https://claudeissues.com/issue/90425-desktop-app-collapses-assistant-text-written-between-tool-calls-substantive-answ
125. Nil Coalescing, "Animation timing in SwiftUI" (Jun 4, 2026). https://nilcoalescing.com/blog/AnimationTimingInSwiftUI
126. OpenAI Community, "A practical Codex app Steer workflow" (2026). https://community.openai.com/t/a-practical-codex-app-steer-workflow-splitting-a-task-into-staged-follow-ups/1377757

**Not verified in this research (stated in the text as [U]):** native macOS sidebar row metrics; SwiftUI preset bounce values; `@starting-style`, `allow-discrete` and `text-wrap: balance` Safari versions; the `drawsBackground` KVC trick; `isInspectable` version; the iOS 44 pt target; Codex's Electron status beyond Simon Willison's report; Linear's inspector layout; the Layout Instability API's absence from Safari; whether CSS compositor animations reach 120 Hz in WKWebView.
