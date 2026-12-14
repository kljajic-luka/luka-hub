# Prompt

- Sent: 2026-12-13T19:15:14.622Z by claude, depth max
- Attached: nothing. The library brief is inside the prompt, under "What earlier research already settled"

---

# Research task: how a feature-heavy AI agent workspace can show one bar and a sidebar at rest, and keep everything else one step away (macOS and iOS, late 2026)

You have no prior context. Everything you need is below. Today is December 2026. Prefer primary sources from 2025 and 2026: design write-ups and changelogs from the companies that build these apps, talks and posts by their designers, Apple's Human Interface Guidelines and WWDC sessions, usability research (Nielsen Norman Group, peer-reviewed HCI work), and credible teardowns. Where you rely on your own inspection of an app, a screenshot or a video instead of a written source, say so.

## 1. Who I am and what I want

I am a solo developer. I build and use every day a personal AI workspace: one app where I run AI coding agents from several subscriptions (Claude Code, OpenAI Codex, Google Antigravity and others) on my projects. I brainstorm with them, watch them work, review their changes and steer them. It runs as a Mac app and an iPhone app.

The app is very capable and I do not want to remove any capability. The problem is that too much is on screen at once, so it feels bloated and heavy next to lighter products.

Two products show the feeling I want:

- **Claude Code's desktop app.** It looks like one message bar and one left sidebar. It has a great deal of depth, but almost none of it is visible until I need it.
- **Turnstone** (myturnstone.ai, a Y Combinator company launched in 2026; not the unrelated open-source project of the same name). It does far less than my app, and users describe it as "super lightweight compared to other bloated tools". Public material about its interface is thin, so use what you can find: its site and demo, App Store page and screenshots, launch posts, videos and reviews.

**The target I have chosen:** at rest, on Mac and on iPhone, my app is one message bar and one sidebar. Everything else is summoned, appears only when it is relevant, or is handled automatically. I want you to design the route to that state in stages, so the first stages can ship within three to five days and each stage can be undone.

## 2. What is already settled (do not research again)

An earlier report answered "what makes an AI agent workspace feel premium", and all of it is built: perceptual colour tokens, an Apple-scale type system, spring motion tokens, a haptic map, a five-state thread status model (Working, Needs you, Done but not reviewed, Error, Idle), a fixed anatomy for each agent turn, a native Mac sidebar and window frame, a native iPhone message bar and native sheets.

So do not spend the report on colour, type, spacing, materials or motion values. This report is about one thing: **what is visible, when, and where the rest lives.** A second report, running in parallel, covers delight, animation and character. Leave those to it.

## 3. The app today (measured baseline)

**Stack:** a React web app inside a native macOS app (AppKit window with a web view) and a native iOS app (SwiftUI shell around a web view). Dark theme first.

**Measured on 2026-12-13:** the number of visible, clickable controls on screen at rest, with a small sample project. Real use shows more, because several cards below appear only with real data.

| Screen | Controls at rest | Where they are |
|---|---|---|
| Mac, a thread (1440 px wide) | 47 | sidebar 21, title bar 9, message bar 8, last agent reply 6, other 3 |
| Mac, Home | 40 | sidebar 21, title bar 6, page 13 |
| iPhone, a thread (390 pt wide) | 24 | top bar 8, message bar 7, last agent reply 6, other 3 |
| iPhone, Home | 17 | top bar 6, page 11 |

The iPhone numbers come from the web layout at phone width. In the native iPhone app the message bar is already down to four controls ("+", the field, dictate, send), with agent, model and mode inside the "+" menu.

**Mac sidebar (21):** app name with a collapse button; a search field that opens the command palette; Home; a "Needs you" section listing every thread waiting for me; a "Pinned" section; a "Projects" header with a filter button and a new-thread button; each project as a foldable row with its threads under it (each thread row shows a status dot, a title and an age); a connection status; a theme toggle.

**Mac title bar on a thread (9):** project and thread title (a menu); a pill saying how many background agents are building; a "this got in my way" feedback button; a usage pill for the current subscription; a sound toggle; a transcript density picker (Summary, Normal, Verbose); a pill that opens the review of this thread's code changes; new thread; show inspector.

**Message bar (8 controls plus an effort label):** the text field; a "+" menu (actions, attachments, review chains); an agent picker; a model picker; a thinking-effort label; a context meter (percent of the context window used); a "tidy up this prompt" button; dictate; send. A small pixel-art companion character sits on the top edge of the bar and reports what the agent is doing.

**Each finished agent reply:** a model chip; chips for edited files; the prose; a footer line (worked for 3 m 4 s, time, files and lines changed); a "Review changes" button; copy; hand off to another agent; a "more" menu.

**Mac Home (13 on the page):** a greeting; a "Needs you" list; a brain-health line; an inbox with four filter tabs (All, Follow up, Reviews, Auto-runs); a project list where each row has three small buttons; a card for my shared memory with Sync, Inspect and Open.

**Right-hand inspector (closed by default):** four summary cards (Changes, Files, Context, Health), each opening a detail view. Changes opens a wide diff review.

**Things that appear only sometimes, and add to the load when they do:** queued-message chips above the bar; attachment tiles; a row showing a tidied prompt for review; multiple-choice question cards from the agent; a plan-approval card; a live activity group while the agent works; a one-line waiting status; file cards for produced files; a card when a subscription runs out of quota; a morning brief card; a weekly memory digest card; a supervisor panel for background agent runs; a handoff brief when I switch agents mid-thread; companion speech pills.

**Other entry points that already exist:** a command palette (26 commands), full native Mac menus and context menus, keyboard shortcuts for every command, and a "+" menu on the iPhone message bar that already holds model and mode.

**Duplication I can see:** on Mac Home the same waiting thread is shown three times (the sidebar's "Needs you" section, the sidebar's project list and the page's "Needs you" list). Status and progress for one running turn can show in the sidebar dot, the waiting line, the activity group, the companion pill and the title bar pill at once.

**Where it feels most bloated to me, in order:** the thread and its message bar; Home; the sidebar and the inspector.

## 4. What to research

Go wide on how the best products do this today, then narrow to my app. I do not want "use progressive disclosure" as an answer. I want specific, observable practices, with counts and numbers where they exist.

### A. Evidence: what actually makes an interface feel light or bloated
- What does research say about the number of visible choices, perceived complexity and perceived capability? Cover Hick's law and its limits, feature fatigue, the aesthetic-usability effect, and the difference between information density (which can feel calm, as in Linear) and the number of affordances.
- What does hiding cost? Cover the evidence on hidden navigation and discoverability ("out of sight, out of mind"), and what it means for an expert who uses the app for hours a day compared with a newcomer.
- Grade each piece of evidence: peer-reviewed study, company-published experiment, or practitioner opinion.

### B. Teardown: what is on screen at rest in the best products
For each product below, describe or count what is visible at rest in its main working view, list where its depth lives, and report what users praise and complain about.
- AI agent apps: Claude Code desktop (the April 2026 redesign and later), the Claude desktop app, Codex inside the ChatGPT desktop app, Cursor 3's Agents Window, Google Antigravity 2.0's Agent Manager, Devin Desktop, Turnstone, and any newer agent workspace you find.
- Craft leaders outside AI: Linear, Raycast, Things 3, Superhuman, Arc and Dia, Notion, Figma (including the reaction to its UI3 redesign), and Apple's own apps on macOS 26 and iOS 26.
- One observer argues that six coding tools converged on the same "command center" layout during 2026, and that a rich supervision interface signals distrust of the agent and should shrink as trust grows. Test that claim against what you find.

### C. A catalogue of ways to hold depth out of sight
For each mechanism: what it suits, how users find it, when it fails, and a named example.
- Command palette; slash commands and @-mentions typed in the message bar; a "+" menu; hover reveal; controls that exist only when relevant (for example a changes pill only when there are changes); a single status line; keyboard-only actions; context menus and long-press on iPhone; sheets with detents; toolbars that hide on scroll; peek panels; settings.
- **Automation instead of a control:** a good default that removes the need for the control at all (for example the app choosing the model unless told otherwise).
- **One status surface:** a single place that carries what several indicators carry today, in the spirit of the iPhone's Dynamic Island. Could one element (for example my companion character) replace the waiting line, the activity summary and the status pills?

### D. A decision rule for every control
- Give me a rubric that sorts any control into one of five outcomes: stay visible, appear only when relevant, move behind one step (say where), become automatic, or be removed.
- Base it on how often it is used, how urgent it is, whether I need to see it or only to do it, and whether hiding it harms trust.
- **What must never be hidden in an app that supervises agents?** Consider: an agent waiting for me, an agent failing, money or quota being spent, and changes made to my code.

### E. The message bar as the one bar
- What do the best agent apps show in the message bar at rest, on focus, while typing, and while an agent runs? How does it change between those states without things jumping around?
- Where do agent, model, thinking effort, mode, context usage, attachments, voice and prompt helpers live in each product: a visible chip, a menu, an inline command, or automatic?
- What is the right equivalent on iPhone?

### F. Sidebar, Home, title bar, inspector, and the reply
- **Sidebar:** the leanest pattern that still shows projects, threads and which ones need me. Should "Needs you" be its own section, a sort order, or a filter?
- **Home:** do the best apps have a home screen at all, or do they open to a centred message bar or the last thread? If my sidebar already lists what needs me, what should Home be, if anything?
- **Title bar:** what belongs in it. Describe the trend toward nearly empty title bars and where their former contents went.
- **Inspector:** a right-hand panel on demand versus showing the same facts inline in the thread at the moment they matter.
- **Agent reply:** how much of each reply's chrome (model, footer, actions) the best apps show at rest, on hover, or only on the newest reply.

### G. iPhone
- The same goal at 390 pt, one-handed. Which iOS 26 patterns hold depth well (menus, sheets with detents, toolbars that collapse, long-press, swipe actions), and which top apps use them best?

### H. Keeping hidden things findable
- How do the best products teach hidden depth without a tutorial: hints in the palette, shortcut hints on hover, empty states, surfacing a feature at the moment it is needed?
- How can a solo developer measure that nothing important got lost? Propose measures I can run alone, such as a control-count budget per screen, time to first action, or a count of palette searches that find nothing.

### I. Staging and risk
- What went wrong in simplifying redesigns that users rejected (for example Figma UI3, the 2024 Sonos app, Slack's 2023 redesign), and what did successful ones do differently?
- How should I stage this so each step can be undone and I notice early if I start missing something?
- Is there precedent for a **budget enforced by automated checks**, such as a maximum number of visible controls per screen at rest, the way teams enforce performance budgets? Propose numbers for each of my screens.

## 5. Constraints

- One developer, part-time. Work must land in slices of about a day each, on top of the existing React app and the two thin native shells. No rewrites.
- No capability is deleted. Things move, become contextual or become automatic.
- The Mac app is keyboard-first. Every hidden thing needs a keyboard route.
- Accessibility stays at WCAG 2.2 AA at least. VoiceOver must still reach everything that is tucked away.
- No paid design tools or services.

## 6. What the report must contain

Use the report format given at the end of this prompt. Inside it:

- **In Findings**, include, in this order:
  1. Six to ten short, testable principles for a calm resting state, each tied to its evidence.
  2. The benchmark table from section B, with what each product shows at rest and where its depth lives.
  3. The decision rubric from section D.
  4. **A disposition table for my app:** one row for every control and card named in section 3, with its outcome (stay, contextual, tuck, automate, remove), where it goes, and how I reach it by pointer, by keyboard and on iPhone.
  5. **The target resting state** for the Mac thread, Mac Home, iPhone thread and iPhone Home, as ASCII wireframes, with the control count for each next to today's count.
  6. The proposed control budget per screen.
  7. "Decisions for the owner": the choices only I can make, each with your recommended option first.
- **In Recommendations**, give a ranked list of slices of about a day each. For each: what changes, on which screen, checks a developer can verify (including measurable ones such as the control count at rest), and what it depends on. Mark the set that fits the first three to five days. Mark any slice that reverses a common convention or is hard to undo.
- **In Risks and unknowns**, name what I am most likely to miss once it is hidden, and how I would notice.

## What earlier research already settled

### The system

- A single-user personal hub that runs coding agents (Claude Code CLI, Google Antigravity CLI, OpenAI Codex through codex app-server, and a Grok bot over an async webhook and files) from a web UI, wrapped in a native Mac app and a native iPhone app, reached over a private Tailscale network.
- TypeScript monorepo: a Hono server on Node 22 with the built-in node:sqlite, a React and Vite web app, and plain Markdown in git as the shared memory (rules, state, decisions, lessons).
- Personal subscriptions only: unmodified official CLIs, no paid API keys. Up to three of the owner's Google AI accounts. Codex runs on the owner's own ChatGPT sign-in (no OpenAI API key, its token file is never read) and is picked by hand, never by the router. Gemini Deep Research runs in the Gemini web app on a Grok Bot's own cloud computer, not through an API key.
- Agents run with full access on the owner's Mac. That risk is accepted.
- Unattended improvement runs (default three a day) are paused while their loop is redesigned. Until now typecheck, lint, tests, build and a diff-size limit had to pass before one merged; in the redesign a run also needs a check that fails before its change and passes after.
- A Mac mini (M6, 16 GB) is planned as the always-on host. The laptop runs the hub today.
- Direction since 2026-12-11: one product over every AI subscription a person has (Claude, OpenAI, Google, Grok), with any engine per thread or turn and one shared brain. Built for the owner first, so that others could later install their own copy with their own subscriptions. No pooled, shared or resold subscriptions.
- The owner builds this beside a day job. Something earns its place only if it saves time every week; vector databases, agent frameworks and enterprise infrastructure have not.

### Already built (do not recommend these again)

- Private GitHub repos for the hub and the brain, with CI
- Replay recorded agent streams in tests
- Stop asking for lessons at the end of every turn
- Log friction automatically and reflect on demand
- Keep AGENTS.md short and link to detail
- Guard memory writes: strip invisible characters, mark provenance, require approval
- A short handoff brief and one-click review of a diff by a different model family
- Add a Codex adapter
- Read each project's own state, decision and lesson files without changing their format
- A design token contract that keeps agents on style
- Push to the phone when a run finishes, fails or needs you
- Queue follow-ups while a run is working, and collapse tool activity
- Fit the phone screen: dynamic height and safe areas
- Give the hub its own way to verify the running app
- Put effort into the cross-provider brain and the founder cockpit, not into running agents
- Do most monitoring with plain scripts, no model
- Poll GitHub with conditional requests instead of opening a public webhook
- A read-only GitHub token that agents never see
- Read Claude quota from the status line, never from the undocumented usage endpoint
- A SQLite queue with immediate transactions and idempotency keys
- A morning brief as a hub card, a file and one phone push
- Search with SQLite full-text search, adding vectors only past several thousand records
- Freeze a red test and run it on two SHAs: it must fail on main for the intended reason and pass on the change
- Persist a de-duplicated finding queue with claim, lease token and a durable decision
- One explicit auto-merge size policy: 300 production and 600 total changed lines, six production files, one outcome
- Independent review that is complete and fails closed
- Attach app-level QA (a required audit, one deterministic fixture scenario) to the proof receipt
- Schedule work against measured train capacity, with area leases only if workers wait
- Join automatic-run outcomes to the existing retro
- Measure kept-and-noticed yield with its denominators (day-14 verdict, exposure, active minutes, quota per pool)
- Owner approval for each versioned loop change (one lesson delta, provenance, a frozen regression case, rollback)
- Event-driven streaming and lock-free, batched git status
- Harden SQLite: busy timeout, WAL, immediate write transactions, indexes, checkpoint when idle
- Keep the shared brain when a repo has its own AGENTS.md, and start new projects with a small kit
- No blocking model call at the end of a turn
- Route by task and live quota with a small deterministic router, no model-based router
- A stronger model reviews weaker models' diffs before they merge
- Verify, diff-size and screenshot gates run outside the model
- Split the bundle and recover from missing chunks after an update
- Harden the Mac app: stable signing, supervised server, menu bar item, deep links
- Harden the iPhone app: reconnect, error screens, segmented recording, deep links
- Handle the 7-day free signing: pay for a developer account, or warn before expiry
- Add a thread kind and participants to the database now
- Cursor watermarks and ancestry-based invalidation
- Deterministic ledger and compaction
- Cache-aware switch router
- Hub-owned disclosure artifacts with line counts
- Continue, independent Critique, and Unstick
- Seam event and editable preview
- Offline handoff replay and manual live eval
- Split project STATE.md into slim active state.md (<=600 tok) plus archive/state-log.md (R1)
- Author brain/core.md (800-1,200 tok) with Taste Triplets, Shape-Up No-Gos, Topic Index and a 1,400-tok hard cap (R2)
- Run Qwen3.5-9B (4-bit MLX, 32K ctx) on the 16 GB Mac mini serialized after whisper.cpp for local Stage 1/3 extraction (R3)
- Add 3-part End-of-Walk Say-Back and ambient provisional auto-filing with 21-day TTL from owner voice only (R4)
- Add derived brain_fts SQLite FTS5 index (title/tags 4x weighted) rebuilt on git commit (R5)
- Implement BELIEFMEM conflict resolver (EXP/REV/DUP/CON/TENSION) and 7-card Weekly Diff Digest (R6)
- Add Brainstorm Partner standing instructions (human-first, brain-grounded pushback, devil's advocate, 3-part wrap) (R7)
- Build deterministic Unicode/BiDi/Tag sanitizer, brain/private/ cloud hard-block, and <user_memory_data> wrapper (R9)
- Harden CLI permissions (Read(.env), settings/core.md write denies) and block third-party text from automated memory writes (R10)
- Standardize injection across Claude Code (--append-system-prompt-file + compact hook), Antigravity (AGENTS.md), and Grok ("Copy Grok-Safe Pack") (R11)
- Add weekly Read-Only Local Lint pass (contradictions, >90d staleness, 2-repo promotions, cap checks) (R12)
- Build 40-case blind paired Decision Replay script (exact McNemar's test) and 3-number weekly CUSUM drift script (R13)
- Add cited_count, last_cited_at, and on-disk cap enforcement to lessons file, plus disable or sync Claude Code auto-memory (R14)
- Build your Codex adapter over unmodified codex app-server (stdio JSON-RPC) using its native account/rateLimits/read and account/usage/read RPCs, and keep it personal or MIT open-source rather than behind a closed-source paywall
- Keep your \--bare-default startup probe active on claude \-p, evaluate \--safe-mode, and reopen your parked Max API-credit option as a ready fallback before \--bare flips to default
- Add OpenAI Codex first via codex app-server (JSON-RPC 2.0 over stdio) and tail local JSONL logs alongside /status13
- Run claude \-p non-bare with repo hook/MCP preflight checks, \--permission-mode dontAsk, CLAUDE\_CODE\_DISABLE\_AUTO\_MEMORY=1, and a \--bare-default probe alarm4
- Build deterministic brain compile from Markdown-in-git to native per-engine files plus derived FTS5 and keep vector DBs and graphs rejected1
- Colour tokens v2: OKLCH dark/light scale hued to the iris accent, fill and text accent tones (slice 1)
- Type, spacing and radius tokens: system-ui on Apple's 13/16 scale, tabular numbers, concentric radii (slice 2)
- Mac conventions in CSS: default cursor, non-selectable chrome, hover gating, no keydown beep (slice 3)
- Launch without a flash: inline background, transparent web view, reveal on firstPaint (slice 4)
- Five-state thread status model (Working, Needs you, Done-unreviewed, Error, Idle) (slice 5)
- Sidebar rows v2: no per-project icons, type hierarchy, status slot, trailing meta (slice 6)
- Needs you and Running rows, state bubbling, next-needing-you shortcut, Dock badge (slice 7)
- Sidebar behaviours: pinned, aging, archive, filter, resizable width, auto-hide (slice 8)
- First-run and empty states with a learning cue and one primary action (slice 9)
- Turn anatomy: Thought for Ns, folded activity group, edit chips, run footer, density toggle; prose never folded (slice 10)
- Streaming pipeline: Streamdown, word buffer flushed per frame, memoized finished turns (slice 11)
- Scroll pinning with Jump to latest and content-visibility on old turns (slice 12)
- Waiting timeline (1 s status line, 10 s timer, 60 s stall notice) and completion notifications when away (slice 13)
- Question, approval, file and summary cards with keyboard answers and reserved heights (slice 14)
- Queue, steer, stop in the composer with fixed control positions (slice 15)
- Inspector shell: resizable, per-project persistence, Show Inspector shortcut (slice 16)
- Session overview cards: Changes, Files, Context, Health (slice 17)
- Changes drill-in part 1: Last turn / All / Branch scopes, per-file collapse, viewed count (slice 18)
- Changes drill-in part 2: stage or revert per hunk, batched line comments sent with Cmd-Enter (slice 19)
- Files and Context drill-ins: files by run, context meter by category, editable loaded memory (slice 20)
- Motion tokens v2 with springs from duration and bounce; keyboard actions never animate (slice 21)
- Accessibility bridge: Reduce Motion, Reduce Transparency, Increase Contrast flags; focus ring (slice 22)
- Haptic map v2: documented meanings, prepare at touch-down, rate limit (slice 23)
- Companion v2: event-only pills, rate limit, sits on long runs, On / Quiet / Off (slice 24)
- App icon in Icon Composer: companion head on an iris field with an amber eye (slice 25)
- Native menus and context menus for every command (slice 26)
- Window chrome: unified toolbar, drag region, traffic-light inset (slice 27)
- Native sidebar container with vibrancy hosting web content (slice 28)
- Native iPhone composer (slice 29)
- Native iPhone sheets with detents and Home root (slice 30)
- Switching provider mid-thread: build a deterministic five-part handoff packet locally from an event-sourced SQLite thread with no LLM call (goal and verbatim decisions, real git state, budgeted tail without foreign thinking signatures, images re-attached as content blocks, a hub_read_thread MCP tool for older history); keep the native session when only the model or effort changes within one provider
- Normalize interactive questions from every agent (Claude AskUserQuestion, Codex requestUserInput, the Antigravity picker) into one decision card stored as an immutable decision event, with an "answer and switch to Codex" action
- Cut usage with a stable prompt prefix and deferred MCP tool loading, late batched masking of old tool outputs, effort changes instead of mid-thread model downgrades, side questions that don't enter the main history, direct shell commands, and a CLAUDE.md under 200 lines
- Don't adopt viral CLI output compressors such as RTK: an independent JetBrains A/B test measured 7.6% higher cost at low effort and no saving at high effort
- Fix the silent Start button: write queued → preflight optimistically, preflight the binary, sign-in, git repo, worktree and quota, capture stdin/stdout/stderr into the job log, resolve the GUI PATH, and pass explicit headless permission flags
- A live quota broker that reads each CLI's own telemetry (Codex account/rateLimits/read, Claude Code rate limits, agy usage), skips exhausted providers before dispatch and fails over mid-run with a WIP commit and a handoff
- Gate every auto run with an independent verifier (tests and review), safety stops, and asynchronous escalation of questions and permissions to an attention inbox
- Quota failover mode: one-click confirmation with a handoff preview in interactive threads, fully automatic with a WIP commit in background auto runs
- Before coding keep-alive, smoke-test it on the installed CLI versions (Claude fork keeps over 90% cache reads without touching the parent; Codex minimal turn plus rollback keeps the cache)
- First walking skeleton: fix Start with the daemon's queued → preflight → provisioning → running states and live output and quota for all three CLIs, and prove a cross-agent handoff, before UI polish
- Before building anything, find out which sources feed the changes badge and the sidebar list today (edit events, git, a cache), with a triage log, since the likely cause is two sources or an error rendered as empty
- Compute one revision-stamped snapshot per scope: file rows computed once tree-to-tree, every total derived by summing those rows, and the client commits only whole snapshots with the scope named next to the number
- Capture the working tree into an immutable git tree object per revision in a hub-owned object store (temp index), so the user's index is never touched; keep working-tree git diff HEAD plus untracked files as the fallback. Spike and benchmark it first
- Count definition: count all rows, include untracked files, detect renames, and mark binary and mode-only rows that have no line counts; give loading, empty, error and capped states their own look
- Record a baseline tree at thread start and at every turn start, giving four named scopes (This turn, This thread, Uncommitted, Branch) in one list with thread-membership marks; tool events are used only for provenance
- Default to the This thread scope and show a muted repo count only when it differs
- Handle concurrent writers with a writer lock, and use a worktree per thread only for genuinely parallel threads, because snapshot diffs cannot separate two writers in one checkout
- Keep the thread baseline across mid-thread commits, detect foreign HEAD movement (pull, rebase, checkout) and offer a re-baseline; keep baselines for a short, explicit retention with gc
- On the phone, use the whole-row toggle with hunks in place, and a sheet with previous and next for per-file review
- Treat comments as queued, line-anchored context for the next message (a visible queue with "send now") before any revert; guard any per-hunk revert by content match
- Replace the "N steps" counter with 3-tier semantic phase folding: read-only discovery and thinking fold into one shimmering present-tense line that settles into a past-tense summary; edits, commands and subagent runs stay as one-line rows with counts and duration that expand to diff or output; failures and watchlist paths are pinned and auto-expanded. All through one trace-row primitive
- Show an upfront plan checklist header only when the agent plans more than about three steps or touches risky systems
- "User choice wins": never auto-collapse a phase the user expanded (a per-node userToggled flag)
- Classify shell commands by command prefix or harness safety annotations into read-only discovery (git status, rg, ls) versus durable footprints (npm test, git commit, rm)
- Streaming stage 1: publish the first chunk immediately, then flush deltas at most once per animation frame with low-priority updates in startTransition, and flush synchronously on completion or error
- Streaming stage 2: split the live message into Markdown blocks, memoize finished blocks, repair unclosed syntax while streaming, and keep code highlighting stable (Streamdown)
- Streaming stage 3: a per-word blur-in reveal of 200–300 ms, falling back to a 150 ms fade on touch and honouring reduced motion; the CSS shimmer only on single-line status labels
- Streaming stage 4: anchor a sent prompt near the top of the viewport and follow the reply with a scroll that yields as soon as the user scrolls
- Keep all motion durations and easings in one motion-tokens file with a rule against ad-hoc timings, and choose between the blur-in reading feel and a zero-fade developer-precision mode
- Model each question batch with explicit states (pending, minimized, answered, superseded, skipped, cancelled); sending a chat message supersedes the pending batch and folds it into a muted, expandable receipt
- Render the question card inline under the trade-off analysis, one question at a time for batches of up to four, with 1–4 / Space / Enter / Tab-note keys, a built-in custom-text row and an "Accept recommended" action
- On iPhone, put message actions in normal flow below each bubble inside the safe padding (trailing for sent, leading for replies) with 44×44 pt hit targets
- Always show a quiet action footer under assistant replies; reveal actions on tap for sent messages, with the latest one showing them by default, without hijacking iOS long-press text selection
- Make edit semantics explicit: a queued message is taken back to the composer; editing a sent message says whether it forks the conversation or rewinds a git checkpoint
- Build Tidy up as a conservative, single-call rewriter that never loses or invents a requirement, grounds vague mentions in the repo, and keeps every step visible and reversible
- Build a 30 to 50 case golden set from the owner's own past requests (plus about 20 synthetic cases) before any UI work, scored by code checks first and then binary LLM judges, and compare raw, light cleanup, full rewrite and rewrite plus review, with raw passthrough as the honest control
- A local pre-pass in code: snapshot the raw text, redact secrets, extract literals (numbers, versions, paths, identifiers, decision record ids, negations), match against repo vocabulary to produce hints rather than replacements, and pass short clear input through unchanged
- Context pick: a cached manifest of every Markdown file (path, title, decision record number, status, aliases, when relevant) and 3 to 5 deterministic picks, excluding superseded and draft decision records and rules the target agent already auto-loads; cache the whole corpus instead if an audit shows it is small
- Clarifying questions capped at three, non-blocking, each with a recommended default, re-rendering the prompt when answered, and never asking what the repo answers
- Conflicts with an accepted decision go to an "Unclear" chip, never silently resolved and never pasted into the prompt
- Set an eval pass bar that blocks a prompt or model change (promptfoo or a vitest harness)

### Partly built (deeper advice on the missing part is welcome)

- Check where requests come from and verify Tailscale identity. Missing: asking Tailscale who the caller is, and per-device tokens.
- Filter proposals hard and turn them into checks before prose. Missing: drafting the lint rule or test itself.
- Measure whether lessons help, including runs with and without them. Missing: a with-and-without run for the repo's lessons (the replay switches the brain core and killed ideas only).
- Show pull requests and CI failures in the attention inbox. Missing: they appear in the Morning Brief only, not as inbox rows.
- A command palette with prefixes, highlighted matches and recency ranking. Missing: prefixes, highlights and ranking.
- Notion sync, and removal of the stub that exists for it. Missing: deleting the stub.
- Set up the Mac mini for unattended 24/7 running under launchd. Missing: running it on the physical Mac mini, including one unattended reboot.
- Give a fresh fixer a per-finding pack (scoped symbols, one neighbouring test, one extra-read request) instead of the whole project-state file. Missing: a red trace (a fresh fixer has none before its red test), the "one additional-read request" step, a compiler-backed symbol map (it reads exports and registered routes with line patterns), and the 1k static preamble (it is about 3.1k tokens).
- Budget attempts by stage and by measured quota, with time and tool limits and a hard stop on quota exhaustion. Missing: a reserve for interactive use and the estimated cost of work in flight, a read-only scout stage, and ceilings calibrated from p90 attempt deltas once there are enough runs with usage on the ledger.
- Seed discovery from observed user journeys, with an optional read-only scout that may return nothing. Missing: naming which user action an observation prevented, and the read-only scout.
- One typed triage inbox in place of several attention surfaces. Missing: one inbox for the Morning Brief card and the lesson review sheet, which are still separate surfaces.
- Split the root App component, keep composer state local, turn on the React Compiler. Missing: the feature split (App.tsx is still about 4,400 lines with composer state at the root) and the React Compiler.
- Keep the prompt prefix stable and mask old tool output in blocks. Missing: saving tool output over 4 KB to files and masking stale blocks. The CLIs own their transcripts, so check what the hub can control first.
- A human-approved ready-for-auto queue, at most three changes a day and a weekly cleanup run. Missing: the QA kit's findings queue without the owner approving each one (he can decline them), and there is no weekly cleanup run.
- Lessons graduate into checks, with a cap, hit counts and pruning. Missing: hit counts per line (lessons there carry no ids, so pruning is by age).
- OKLCH palette with contrast checks, calm streaming and one-column diffs on phones. Missing: the OKLCH palette and APCA.
- Harden CLI telemetry and evaluate persistent Antigravity. Missing: Phase 5 ACP/stream pooling is parked. Reopen when: live profiling shows a continuity or latency gap that justifies pooling.
- Consolidate Antigravity CLI to one personal account and turn off training/telemetry across all three providers (R8). Missing: the training and telemetry switches in each account's own settings (the owner's clicks, listed in STATE.md).
- Disable model training and telemetry across all four consumer accounts immediately and apply grok\_safe redaction before any shared-brain pack reaches consumer Grok. Missing: the training and telemetry switches in each account's own settings (the owner's clicks).
- Keep thin per-vendor adapters shaped around an internal canonical Thread/Turn/Item model instead of waiting on ACP alone28. Missing: moving the Claude and Antigravity adapters onto it (left for later on purpose). Report C03: recommendation, high confidence, sources 2, 33, 35, 49, 93.
- iPhone Live Activity for a run: step, elapsed time, Needs you, tap to open (added in an earlier decision, slice F6; not in the report). Missing: updates from the hub while the app is closed, which need APNs (a push key from the owner's Apple account).
- Store a per-provider binding pointer (synced_up_to_event_id) so returning to an earlier agent (A → B → A) replays what happened on B, inject the handoff exactly once when the first message after a failover is edited, and account for Claude Code's native auto-continue at usage limits. Missing: a test for editing the first message after a switch.
- Keep a pre-warmed shared codex app-server and agy acp process so a switch is one local JSON-RPC call, with an optimistic UI and a quiet transition marker in the timeline. Missing: a pre-warmed agy acp, parked under H09.
- Auto runs: a durable SQLite queue with separate jobs and attempts tables, an ordered routing chain across providers, budgets (max turns, max quota share, stall timeout) and explicit states, with workers in the local daemon rather than the UI window. Missing: a stall timeout that stops a run with no progress, and seat controls in the app (checked 2026-12-13).
- Give every auto run its own auto/<slug> branch and worktree, copy-on-write clones of node_modules and build caches, isolated ports and a repo WORKFLOW.md. Missing: isolated ports and a WORKFLOW.md. Runs start no servers of their own, so nothing needs the ports today; ask the owner before building either.
- Folded rows: status glyph, dim directory that truncates first, bright filename, tabular green and red counts with plus and minus glyphs, one whole-row toggle (accordion heading button); all rows collapsed by default with a persisted preference, Expand all and Collapse all in the header, stable order, and a viewed state that resets when the file changes. Missing: Expand all and a saved default for open rows. an earlier decision decision 4 starts every comparison folded and loads lines on demand, so ask the owner before adding either.
- No auto-expand or auto-follow of the agent by default (follow is opt-in), and live updates never move content under the reader's finger. Missing: the opt-in follow. Plan decision 11 is "No auto-follow", so ask the owner before adding it.
- Engineering: a summary-first protocol, immutable hunk bodies keyed by content id, the git CLI rather than libgit2, a coalescing watcher (@parcel/watcher), plain-text-first highlighting with Shiki in workers, and property tests for the "never contradicts" promise. Missing: syntax highlighting, which an earlier decision leaves out.
- On every app resume, reconcile with a plain fetch() plus a watchdog, whatever the socket transport, because iOS socket recovery is unreliable; test it on the phone over Tailscale after backgrounding. Missing: the background test on the real iPhone over Tailscale, which needs the owner.
- Keep structured answer recommendations on the main agent; use a small fast model only for one narrow ambient job in v1 (extracting prose questions into quick-reply pills, ghost-text next prompts with an accept-rate kill switch, preference pre-selection, or voice-answer cleanup). Missing: the ambient job for a small fast model. It was refused, not forgotten: the approved plan rules out a second model, ghost prompts and inferred choices (section 3, TX13). Don't build it without new evidence and the owner's yes.
- A meaning guard in code at stream end: check literals, negations, path existence, new proper nouns and length ratio, and show chips such as "Dropped: never" with one-tap restore. Prototype it against the golden set first. Missing: a check for new proper nouns.
- Review UI: stream into the field dimmed until final, keep the original one keystroke away (Original toggle, Cmd/Ctrl+Z), show Used / Assumed / Unclear chips, an on-demand diff, Regenerate, and Send as the single primary action; never block Send and never auto-send. Missing: Regenerate (there is no such action; undo and press again), ⌘Z for Tidy up, and a run on a real iPhone.
- Log raw text, sent text, edit distance, time to first token, cache tokens and accept, edit or reject, for the eval and any later learning; keep that data local to the Mac mini. Missing: edit distance as a number. Both texts are stored, so it can be computed, but slice 5 did not need it.
- Measure time to first token and total time on the real prompt from the Mac mini for Haiku 5.5, Sonnet 5.5 and the other candidates, cold and warm cache. Missing: Haiku and Antigravity through the server, and more than one sample after a long pause (the one taken after 7 idle hours gave 1.42 s).
- Capture stays on iOS keyboard dictation for now; an in-app mic with server speech recognition and repo keyterms is phase 2, after on-device tests of the standalone PWA. Missing: repo keyterms for whisper, which stay off because no size helped. Don't turn them on without a new measurement.

### Rejected (re-suggest only with new evidence, and say what changed)

- Upgrade to Node 24 for full-text search: full-text search already works on Node 22.
- Sandbox every agent and deny access to credentials: full access stays on a single-user Mac.
- Persist every run event and run agents detached so restarts lose nothing: event sourcing is overkill. Runs replay from memory and leave checkpoints for a "Continue session" card.
- Full-text and vector hybrid search over the brain: no data to justify it.
- A nightly job that consolidates memory: no data to justify it.
- Remove the keyword router: an earlier decision kept a deterministic router and added quota failover.
- An in-browser code editor: On the report's own do-not-build list: pair with real editors.
- No native iPhone or Mac wrappers: Both were built: voice recording with a locked screen needs a native app.
- Multi-user accounts, a server database or shared subscriptions: The report's own do-not-build list: no payoff for one person. Confirmed 2026-12-11; other people installing their own copy with their own subscriptions is a separate, open question.
- The local agent only proposes; it never starts the large models itself: it may dispatch Opus or Gemini within a nightly budget, with draft pull requests as the furthest point.
- Prefer Ollama as the runtime: hidden cache memory, a structured-output hang and security flaws.
- Buy the 24 GB machine for larger models: the 16 GB machine is already owned.
- Adopt OpenClaw, the GitHub MCP server or an agent framework: The report advises against all three: security record, injection risk and needless weight.
- Never rotate Google accounts automatically or use two at once on one machine: all three run in parallel, and the risk that Google restricts them is accepted. Confirmed again on 2026-12-09 after reading Google's terms, FAQ and forum replies first-hand: the terms do not mention one person owning several accounts, and the "Not Supported" wording comes from forum replies.
- Pin automated Google work to one identity: an earlier decision and an earlier decision decision 1: the owner chose all three accounts in parallel after reading the terms, the FAQ and the forum replies first-hand, and accepts the risk that Google restricts them (ledger M19 in the Mac mini report stays rejected). Slice 3 keeps the three pools apart and adds per-account headroom. an earlier decision lists a recheck of the terms on 2026-12-14.
- A blocked, safety-adjusted 50-slot comparison of the old and the new loop: . the owner declined running the 50-slot A/B comparison in an earlier decision because arm A would require rebuilding a safety-adjusted legacy baseline and 25 slots per arm only detect gross differences; real cohort yield and cost are tracked directly in OutcomeStore instead.
- Permanent Slack-like channels where agents chat: The report's own skip list: many times the tokens, drift and agreement for its own sake.
- A vector database, semantic retrieval or a knowledge graph: no data to justify it. Plain Markdown in git is faster to audit.
- Heavy spec-driven waterfall toolkits: The report's own skip list: more documentation than code, soon stale.
- A telemetry stack per worktree, or cloud microVMs: The report's own skip list: too much memory and upkeep for one person.
- A trained or model-based router: The report's own skip list: latency and upkeep outweigh the savings at this volume.
- When cloud automations must run remotely, use a persistent external browser profile with a sticky residential proxy or persistent cloud desktop instead of Cursor's Playwright MCP or storageState replay: Rejected 2026-12-11: Costs money every month against the $0 rule, and the bot's persistent computer already keeps the sign-in. Report C03: recommendation, high confidence, sources 1, 3, 23, 24, 27, 29, 36. Not checked against the code yet.
- Desktop shell: Tauri 2 with a Rust daemon over a disciplined Electron with a Rust core, Zed GPUI, or a native Swift shell with a web view: an earlier decision defaults: the native Mac and iPhone apps exist, so a desktop shell rewrite buys nothing.
- Antigravity in v1: decide between agy acp only with no keep-alive, or the Gemini API credits included in the Google AI plan for background auto runs: an earlier decision decision 8 takes neither option: Antigravity stays on agy -p with no API key (AGENTS.md rule 4, $0 extra spend), is never pinged, and agy acp stays parked (H09). Slice e (2026-12-13) keeps it so: A1 and A3 are seats in the chain on agy -p, a run can move to or from them at a quota wall, and nothing pings them.
- On supersede, inject a synthetic tool_result before the user's text (or call the wrapped CLI's cancel or permission hook) so the thread never hits the HTTP 400 for unanswered tool calls: These are completed replies. No synthetic tool response or cancellation. checks the observed batch inside the transaction for chat and explicit answers.
- Move secondary and destructive message actions into a thumb-zone bottom sheet (Vaul on the web, a native sheet in the app): The approved fix preserves existing menus. No new sheet or destructive action.
- One streamed call to Claude Haiku 5.5 with thinking off, the manifest in a cached prefix, picked documents and <raw_message> after the breakpoint, and the cache pre-warmed on input focus; Sonnet 5.5 behind a "Stronger rewrite" action: Decided 2026-12-12, an earlier decision decision 2. No Messages API key (killed idea ki-2026-006, an earlier decision decision 4b). Sonnet at low effort on the Claude subscription instead: measured first words 0.8 to 1.1 s through the unmodified CLI with its own system prompt. Restructure replaces "Stronger rewrite".
- Output plain Markdown in a fixed shape (Task with mode, Context, Requirements, Do not, Done when, Notes), only sections with content, no longer than the input, with no added scope, no invented done-check and no emphasis words; convert indirect phrasing into an explicit mode: Decided 2026-12-12, an earlier decision decision 1. No fixed Task and Requirements shape: restructuring is what flattened the owner's tone (an earlier decision context). Kept from this row: the model adds no scope, and the kind of request stays a chip.

### Parked until a trigger

- Upgrade to Claude Max and run background calls on its API credits. Reopen when: Anthropic's own pricing page confirms the credits.
- Rebuild the mascot in Rive. Reopen when: the Rive account leaves the free plan, which adds a splash screen.
- Scan, log and retire installed skills. Reopen when: the hub installs third-party skills.
- Run one resident Qwen3.5-9B on llama-server for triage, summaries and routing. Reopen when: Phase 1 runs on the Mac mini and the brief alone is not enough.
- Contain the local worker: separate macOS user, sandbox runtime, firewall rule, append-only audit log, stop switch. Reopen when: the local model is installed.
- Give the local model no tools and validate every output against a closed schema. Reopen when: the local model is installed.
- Run the router in shadow mode against a golden set of 45 to 50 real cases with injection samples. Reopen when: Phase 2 is stable.
- Short multi-agent council rooms: blind first round, two rounds at most, human judge. Reopen when: the app split, the review gate and lesson graduation are finished and a decision needs a second model's view.
- Put local inference behind one configurable provider for background jobs. Reopen when: Phase 2 of the Mac mini dispatcher starts.
- Qwen3.5-9B semantic worker. Reopen when: Mac mini 24/7 cutover is complete and eval:handoff --live shows deterministic-only continuity gaps.
- Run Gemini Deep Research locally on the Mac mini (or current laptop hub) using three separate non-default Chrome user_data_dir profiles serialized via the Hono SQLite queue without a heavy agent framework. Reopen when: two bot runs fail on sign-in or browser errors in 30 days, or the Mac mini runs 24/7. Report C01: recommendation, high confidence, sources 22, 27, 28, 29. Not checked against the code yet.
- Demote Grok Bot to a human-supervised live-view fallback rather than the primary unattended Deep Research runner until its playwright-proxy stability improves. Reopen when: a bot run fails on a playwright-proxy or browser error. Report C04: recommendation, medium confidence, sources 7, 8, 9, 10, 11. Not checked against the code yet.
- Trigger a pause-and-notify circuit breaker via existing phone alerts on login, 2FA, or CAPTCHA challenges, closing the profile cleanly instead of scripting logins. Reopen when: the first sign-in or CAPTCHA failure happens. Report C05: recommendation, high confidence, sources 9, 14, 27, 36. Not checked against the code yet.
- Replace your Grok Bot → Gemini web-UI Deep Research route with Google's official Interactions API (deep-research-preview-04-2026) funded by the \$10/month Gemini API credits bundled into each Google AI Pro plan. Reopen when: any warning or restriction on the Google account signed in on the Grok Bot, or two failed runs in a row. Report C02: recommendation, high confidence, sources 25, 30, 31, 33, 37. Not checked against the code yet.
- Reopen your rejected Google multi-account decision and pin Antigravity CLI (agy) to one dedicated personal Google account, routing parallel bursts via per-process Gemini API keys backed by bundled monthly API credits. Reopen when: any agy account gets a warning or lock, Google's terms name several personal accounts, or a public version is prepared (then one account per vendor if the rules require it). Two accounts remain since 2026-12-11 (A1, A3); the cancelled one was removed. Report C03: recommendation, high confidence, sources 27, 30, 33, 46. Not checked against the code yet.
- Add SpaceXSI Grok Build CLI (grok-build) second as your fourth local adapter while keeping Grok Bot restricted to async web/research jobs8. Reopen when: the Codex adapter is live and run 2 clears Grok's terms. Report C02: recommendation, medium confidence, sources 44, 47, 96, 98, 101. Not checked against the code yet.
- Offer an optional handoff-granularity shortcut (decisions only, condensed transcript, transcript with thinking, full transcript with tools) on top of the default packet, never as a modal on every switch. Reopen when: in daily use an engine asks for something the brief left out, or a real brief hits the 6,000 cap.
- Replace a uniform keep-alive with a provider-aware adaptive daemon: Claude Code gets a 1h main-thread / 5m subagent cache TTL, live cache telemetry and a ping at TTL − 5 min through an isolated non-persisted fork; Codex is not pinged for the first 25 minutes, then gets a minimal-effort turn on the same thread followed by thread/rollback(1); consumer Antigravity is never pinged, only measured. Reopen when: 14 days of slice c data (from 2026-12-26) show idle-expiry rereads at 3% or more of an engine's input-side spend. the owner's Claude logs show about 1% today. Slice c records the data since 2026-12-12 (usage_events.cache_break, first_prompt_tokens, first_cache_read_tokens). Antigravity is never pinged.
- Guard keep-alive with a telemetry kill switch (stop when a ping returns 0 cached tokens), OS presence and screen-lock detection, a hard cap at the break-even pause, and no keep-alive for subagents. Reopen when: keep-warm is enabled for an engine in slice f (see AU06). The rules are set in an earlier decision and the plan's section 9: at most 2 pings per pause, stop at the first ping that reads under half from cache, a switch per engine, every ping in the meter.
- Use pre-expiry idle compaction or a handoff snapshot a few minutes before the cache expires as a complement to pinging. Reopen when: 14 days of slice c numbers (read in slice f) show large cold sends that went out past the hint.
- Zero-latency feel: a local-first store with optimistic writes, frame-batched streaming rendered with Streamdown, and @pierre/diffs for diffs. Reopen when: a row of [2026-12-12-ux-thread-experience](../2026-12-12-ux-thread-experience/ledger.md) or the craft gate shows a latency gap these would close.
- Keyboard-first instrument design: a Cmd+K palette for every key action, an attention-first sidebar grouped by where you are needed, and a per-thread telemetry bar with a cache countdown ring. Reopen when: the craft backlog reaches the palette, the sidebar grouping or a thread telemetry bar. Slice c added warm or cold as quiet text, not a countdown ring.
- Renderer: spike @pierre/diffs behind an adapter with a thin custom unified renderer as the fallback, judged on time to first row, INP and heap on iPhone, bundle size and accessibility. Reopen when: it misses a scrolling or memory target on the real iPhone.
- Later, as progressive enhancement: an LLM grouping layer computed per snapshot hash that silently falls back to the plain diff. Reopen when: repeated real reviews show difficulty navigating large mixed changes.
- Keep a local model (Qwen3.5-9B) only as an offline and secret-bearing-input fallback. Reopen when: Tidy up has to work offline.

### Suggested before, not decided yet

- Scan for secrets and hidden Unicode characters in CI
- Numbered database migrations instead of adding columns on start
- Back up the hub database itself
- Split the large server module into domain modules
- Drive Antigravity through its agent protocol server instead of command flags
- Give Grok read-only GitHub access to the brain and turn its training off
- Shape Up style pitches with appetite and no-gos
- A weekly shipping digest and a deterministic "what next"
- Virtualize long streams and large diffs
- Add mascot states for blocked, rate limited and overnight
- Install a pinned set of third-party agent skills
- Escalate doubtful cases to a cheap cloud model with a hard daily cap
- Block remote images in cards written from untrusted text
- Turn off telemetry in every Antigravity profile
- Give each parallel run its own file scope before it starts
- Isolate the three automated Google AI accounts from any primary personal Google account (Gmail, Drive, Photos, Workspace)
- Start every Deep Research task in a fresh Gemini chat and pace runs around the 5-hour refresh and weekly cap without aggressive auto-retries
- Keep non-Deep-Research unattended Google tasks on unmodified Antigravity CLI rather than automating the Gemini web UI
- Cursor Cloud Agents and Automations boot from mandatory environment Builds on isolated AWS Ubuntu VMs, and cursor-playwright MCP lacks persistent storageState or userDataDir configuration
- Grok Bot provides one persistent cloud computer shared across all Bots on an account, retaining browser sessions even after a Bot is deleted
- Grok Bot users reported playwright-proxy MCP server exited outages, browser-task refusals, and computer-use stalls in November 2026
- Google blocks scripted Playwright logins due to headless checks, Runtime.enable leaks, datacenter IP reputation, and IP/device drift, while Chrome DBSC protects Google authentication cookies
- Google's Terms of Service and Generative AI Prohibited Use Policy bar bypassing protective measures and automated data mining or scraping, and Reddit users report warnings and whole-account bans
- Since May 17, 2026, personal Gemini AI plans use a compute-based 5-hour and weekly meter rather than fixed Deep Research report counts, falling back to Flash-Lite when exhausted
- Google does not publish its exact anti-bot thresholds, DBSC enforcement scope on gemini.google.com, or Deep Research compute formula, leaving low-volume ban probability unquantified
- Any code or agent sharing a Chrome user_data_dir or CDP endpoint can access all authenticated cookies inside that profile
- When adding SpaceXSI later, drive the official Apache-2.0 grok binary via grok agent stdio (ACP) or grok \-p \--output-format streaming-json with \--no-auto-update, Privacy Mode enabled, and binary verification
- Hold off on launching a paid product for at least 6 months; build for yourself first and, if testing external pull, open-source only the deterministic Markdown brain compiler and local CLI adapters under MIT/Apache-2.0
- Before distributing to external users, default to Supervised/Plan permissions, finish Tailscale WhoIs \+ per-device tokens, enforce source\_trust memory-write gating with Unicode sanitization, and ship a zero-telemetry doctor
- Anthropic's US Consumer Terms (Oct 8, 2025\) omit a blanket commercial-use ban, whereas Anthropic Ireland, Limited's EEA/Switzerland Consumer Terms (Oct 8, 2025\) explicitly bar any commercial or business use (with UK Consumer Terms reported to mirror it)
- Anthropic's June 15, 2026 separate Agent SDK/claude \-p billing split remains paused as of Oct 30, 2026, while \--bare (which skips OAuth/keychain auth) is documented to become \-p's future default without OAuth support
- Anthropic Max ($100/mo)andUltra($200/mo, renamed from Max 20x) bundle \$100/mo and \$200/mo in Claude Platform API credits (Oct 7, 2026), usable for claude \-p with an API key but not interactive Claude Code
- OpenAI's codex app-server docs state app-server authentication has never been permitted for commercial or hosted services, directing paid or remotely hosted apps to the gated *Sign in with ChatGPT* commercial waitlist
- OpenAI merged ChatGPT Thinking and Codex into a shared token allowance in December 2026 (Instant exempt; Pro has no 5-hour cap), added card/device multi-account caps (Nov 2), and bundled $100–$500/mo API credits on Pro plans
- Google's Nov 30–Dec 1, 2026 Antigravity Terms §6 and FAQ rewrite explicitly permits wrapping unmodified agy via ACP or headless agy \-p from another harness and scopes violations strictly to Antigravity access
- Google AI Pro ($19.99/mo),Ultra5x($99.99/mo), and Ultra 20x (\$199.99/mo) bundle \$10, \$40, and $100/monthinrolling12-monthGeminiAPIcredits(Nov13,2026),whichcovertheofficialDeepResearchInteractionsAPI($1–\$3 preview estimate/task, within 5,000 free monthly Search queries)
- Google's Dec 9, 2026 AI Ultra pilot allows direct plan sign-in in 7 named agents (Amp, fx, Hermes Agent, omp, OpenClaw, OpenCode, Pi) through Jan 9, 2027 under Unpaid Services (training-eligible) terms, while explicitly confirming ACP tools like T3 Code do not need the pilot
- SpaceXSI renamed Cursor to Grok Build Desktop and the CLI to Grok Build TUI (grok, Apache-2.0) on Nov 30, 2026; Consumer ToS (Oct 27, 2026\) grants an irrevocable, perpetual license to Inputs, and Grok Bot Terms §3 shift third-party site ToS compliance to the user
- Traycer (MIT, \$0 solo, 22 agents) and AgentsRoom (closed, €7.99/mo, 26 CLIs) already combine cross-provider shared memory, mid-thread switching, and prompt/planning layers, while Orca (158K stars) and T3 Code (82.8K stars) dominate \$0 MIT orchestration
- Anthropic banned 11.4M accounts in H1 2026 with a 10.55% appeal overturn rate (42K of 398K appeals, unsplit by paid vs. free/bot), and community moderators report Google Antigravity allows only one reinstatement appeal per account
- At cross-industry developer-tool self-serve medians (10% visitor-to-install, 5% free-to-paid), 10,000 targeted visitors yield \~\$3,950 gross at $79one-timeor~$4,800–\$7,200 ARR at $96–$144/yr—too thin to sustain part-time support across four volatile CLIs
- Automating gemini.google.com via a cloud browser bot or rotating multiple consumer Google accounts on one Mac risks automated suspension, including whole-Google-account lockouts outside Antigravity's isolation shield
- Charging for a closed-source local app over codex app-server auth or Claude subscriptions risks vendor enforcement, Terms disputes, or abrupt breakage when Anthropic flips \--bare or resumes separate Agent SDK billing
- Weekly breaking CLI updates across four labs and external user security/support incidents represent the primary operational failure modes for a part-time solo developer
- The December 7, 2026 Interoperable Context consortium (Nvidia, OpenAI, Microsoft, Notion) backs portable work artifacts/skills (AGENTS.md, MCP) while explicitly leaving personal memories and conversation histories private inside each platform
- Standardize portable skills in.agents/skills/ with minimal frontmatter (name, description, when\_to\_use) and enforce security in hub/CLI permissions rather than hooks11
- Route all in-turn memory writes through a sanitized staging inbox with source\_trust gating and BELIEFMEM weekly review10
- Enforce asymmetric cross-vendor verification—non-author vendor on specs/plans/brain diffs, and same-model fresh or Low-effort merge-blocker scan on code diffs14
- Keep trained routers rejected and route deterministically by mode, live quota, effort escalation, and an OutcomeStore Wilson scoreboard3
- Deterministically harvest expiring 5-hour quota windows above a 25% interactive reserve using p90 mode-burn ceilings13
- Build Pass 2 dialect compilation \+ legacy-habit linting over Pass 1 Intent Cards, paired with universal strict JSON Schemas and 3-stage deterministic repair16
- Implement ContextLedger write-time output masking (\>4 KB file handles) and tail-only handoff placement instead of retroactive transcript editing21
- Add startup doctor probes (probe\_ok), a hot-reloadable models.json role catalog, numbered SQLite migrations, and zero-custody XDG config separation24
- OpenAI documents codex app-server OAuth token sharing as permitted for local and open-source apps while barring hosted or commercial services7
- Anthropic's \--bare flag speeds first-API-request startup by \~14% (secondary report) and is slated to become \-p's default, but skips OAuth/keychain auth and hooks4
- SpaceXSI acquired Cursor in August 2026, consolidated Grok Build and Grok Bot into The X Subscription in October, and renamed Cursor to Grok Build on November 30, 20268
- Wokey's Sept–Dec 2026 coding-terminal telemetry reports 86.2K avg tokens (224.6K Claude Code), 99.0%–99.5% input share, 91%–95% cache hit, and 5.0s–9.7s P50 TTFT ≥128K49
- Editing an earlier system prompt or message destroys exact-prefix KV cache and can trigger HTTP 400 errors on Claude Fable 5.2 preserved\_thinking calls22
- On 150 planted defects (arXiv:2610.01471v1), cross-model review beat same-model review on documents (30.1%–42.1% vs 17.4%–24.5% F1) and raised 2-pass union recall from 42.7% to 56.7% (*p* \= 0.006)15
- In KDD '26 evaluation on LiveCodeBench, Claude Opus 4.7 reviewing Codex GPT-5.5 improved correctness while GPT-5.5 self-review left its 91.4% baseline unchanged14
- When two models both err, 60% of both-wrong pairs produce the same wrong answer (ICML 2025), while agreement correlates weakly with correctness (Spearman ρ \= 0.20–0.59)94
- Letta migrated its agent memory into git-versioned Markdown in February 2026, and Hindsight's AMB Manifesto notes 1M-token windows reduce LoCoMo/LongMemEval discrimination1
- Cross-agent tests across 6 coding CLIs found 8 of 10 SKILL.md skills worked cleanly via.agents/skills/, while hook-based workflows degraded without native hooks11
- ContextLedger write-time file-handle masking achieved a 44.0% reversible reduction in tool-output tokens on OpenCode21
- Destyling untrusted text cut prompt-injection attack success from 61% to 10% (ICML 2026), while 2026 security audits found flaws in 17.3% of skills and 86% of sampled agent repos12
- OpenAI merged ChatGPT Thinking and Codex into a shared token allowance in December 2026, and Plus logs show large cached sessions (238K median) or Astra runs rapidly exhaust 5-hour windows13
- Rapid CLI and model turnover (GPT-5.5 retired Oct 14, Jules ending Dec 31, claude \-p \--bare transition, Grok rebrand) risks adapter breakage without capability probes4
- Unaudited third-party MCP servers (25 of 129 audited servers publishing no source) and OWASP ASI06 memory poisoning risk silent long-term hijacking without source\_trust gating89
- Put a thread id trailer on commits the hub makes, so a diff or commit links back to the session that produced it

### Facts to re-check (they came from earlier research and expire)

- Google's Antigravity terms allow unmodified headless use (agy -p). They do not ban two or more paid accounts on one machine: their pooling clause covers "multiple users", and the penalty is suspension of Antigravity access only, with an appeal path. The ban on concurrent accounts and on automated rotation appears only in forum replies of 16 Nov and 28 Sep (no staff marker on the pages). Read first-hand on Google's own pages (as of 2026-12-09)
- Antigravity's additional terms permit headless use of the unmodified CLI and say nothing about one person owning several accounts; forum replies (28 Sep, 16 Nov, no staff marker) call account rotation and concurrent consumer accounts unsupported (as of 2026-12-09)
- Tailscale versions below 1.98.9 have a local privilege escalation (as of 2026-12-06)
- Claude Max and Ultra plans include monthly API credits. Unverified (as of 2026-12-07)
- agy usage --json lists quota groups with a weekly and a 5-hour window (remaining_fraction, reset_time), and agy -p --output-format stream-json reports usage per step and cumulatively in result.usage (as of 2026-12-09)
- The auto-run model is Gemini 4 Hydrogen at high effort (gemini-4-hydrogen-high); the quota group is found by the model's label in the group description (as of 2026-12-09)
- Anthropic: claude -p draws from the plan's limits when signed in with the plan (as of 2026-10-30)
- Subscription prices and plan limits for Claude, Google, Grok and ChatGPT (as of 2026-12-06)
- Unmodified Claude Code headless use on a personal plan is allowed; the planned separate billing for it is paused, not cancelled (as of 2026-12-07)
- Google Antigravity Additional Terms: Interactions may be human-reviewed and used to improve models unless Telemetry is OFF; deletion requires emailing <email>; section 6(b) bars raw model proxies and section 6(c) bars pooling across multiple users (verified on antigravity.google/terms/) (as of 2026-12-09)
- Claude Code --bare skips CLAUDE.md, auto-memory, hooks and OAuth and may become default for -p, while --append-system-prompt-file continues to work (as of 2026-12-09)
- OpenAI's whisper-1 and gpt-4o-transcribe shut down on 2027-02-26 (as of 2026-12-12)
- Antigravity documents an agent protocol server for outside clients (as of 2026-12-06)
- Competing tools that run agents (Happy, Emdash, Zed, Conductor) still have no shared memory across providers (as of 2026-12-06)
- Best resident model for 16 GB is Qwen3.5-9B, with Gemma 4 12B second (as of 2026-12-07)
- llama-server is steadier than Ollama for unattended use (as of 2026-12-07)
- Benchmark and cost figures quoted in the report (task-mix gaps, repair rates, token savings) (as of 2026-12-08)
- Model rankings, prices and benchmark figures quoted for routing and review (as of 2026-12-08)
- Anthropic Consumer Terms (Claude Code Free/Pro/Max/Ultra): training ON retains 5 years, training OFF retains 30 days; /feedback, /bug and /share retain 5 years even with training OFF; EEA/UK/Switzerland Consumer Terms bar commercial use (verified on code.claude.com/docs/en/data-usage) (as of 2026-12-09)
- SpaceXSI Consumer ToS and Grok Bot Terms: Inputs grant an irrevocable, perpetual, sublicensable license; Grok Private Chat queues deletion within 30 days; Grok Bots for the same user share one persistent cloud environment (verified on spacexsi.com/legal/terms-of-service) (as of 2026-12-09)
- Qwen3.5-9B (4-bit MLX, ~6.0 GB) fits a 16 GB Mac mini alongside whisper.cpp (~11.4 GB sequential); head-to-head extraction accuracy vs. Haiku 4.5 / Gemini 3 Flash on messy 15-30 min founder voice walks is unmeasured (as of 2026-12-09)
- Claude Code interactive subscription sessions wait for the 5-hour limit reset and auto-continue (since v2.1.234) (as of 2026-12-12)
- Changing effort keeps the prompt cache on Claude 5.5 / Fable 5.1+ and on Codex (since 2026-10-24) (as of 2026-12-12)
- claude -p without a permission flag starts in Manual mode and blocks on stdin (v2.1.302+) (as of 2026-12-12)
- Consumer Antigravity's implicit cache drops sharply after a 25–60 s pause on Gemini 4 Neon and Carbon (as of 2026-12-12)
- Codex iOS app release of December 10, 2026 shows change badges counting staged, unstaged and untracked files in the selected worktree (as of 2026-12-12)
- Meta acquired Conductor (November 4, 2026); its core features work until early next year and the cloud product shut down (as of 2026-12-12)
- Claude Code keeps 100 checkpoints and sweeps them at about 30 days; OpenCode prunes snapshots at 7 days (as of 2026-12-12)
- Claude Haiku 5.5 released 2026-10-07, about 75% cheaper on average than Haiku 4.5 per Anthropic (as of 2026-12-12)
- Cursor 3.1 changelog: about 87% fewer dropped frames during large streaming edits (as of 2026-12-12)
- The Claude Agent SDK question tool allows at most 4 questions per call (as of 2026-12-12)
- shadcn/ui AI Elements unified Trace primitives (October 2026) (as of 2026-12-12)
- Claude Haiku 5.5 costs $0.10 in and $0.50 out per million tokens, with a 5x price step above 100,000 prompt tokens (as of 2026-12-12)
- Haiku 5.5 streams about 215 to 257 tokens per second depending on effort (Artificial Analysis) (as of 2026-12-12)
- Free Apple signing lasts 7 days and cannot send push or update Live Activities remotely (as of 2026-12-08)
- JetBrains A/B test (July 2026): RTK costs 7.6% more at low effort, 0% saving at high effort (as of 2026-12-12)
- Safari has no prefers-reduced-transparency; corner-shape and interpolate-size are Technology Preview only (as of 2026-12-11)
- WKWebView requestAnimationFrame may be capped at 60 Hz (WebKit bug 173434 open) (as of 2026-12-11)

## Report format (required)

Write the report with exactly these headings, in this order:

1. **Summary**: at most 10 lines.
2. **Findings**
3. **Recommendations**: a numbered list, most valuable first. Each item is one sentence, then why.
4. **Risks and unknowns**
5. **What would change these conclusions**
6. **Claims**: one Markdown table with exactly these columns:

   | ID | Claim or recommendation | Kind | Confidence | Sources |
   |---|---|---|---|---|
   | C01 | ... | recommendation | high | 3, 7 |

   `Kind` is `fact`, `recommendation` or `risk`. `Confidence` is `high`, `medium` or `low`. `Sources` are numbers from the source list. Every ranked recommendation appears in this table.
7. **Sources**: a numbered list with the title, URL and date of each source.

Put charts in as images with a caption.
