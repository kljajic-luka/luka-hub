# Calm and fun: two Deep Research prompts (less on screen, fun to use)

- Date: 2026-12-13
- Agent: Claude Code (Fable 5.2)
- Status: Both prompts approved to send at Max depth (Luka, 2026-12-13, "Send both at Max right after this round"). Sent from the thread with `hub-research` (ADR 0044), one block per reply. Reports land in `docs/research/<date>-ux-calm-default-surface/` and `docs/research/<date>-ux-playful-delight-motion/`.
- Next: when both reports are in, one brainstorm with question cards over both ledgers, then an ADR and an execution plan with one kickoff per slice (built on Fable 5.2).
- Based on: Luka's brief (2026-12-13). The hub does more than Turnstone and Claude Code's desktop app, but shows too much at once and is not fun to use. He wants Claude Code's calm (one bar and one sidebar, depth underneath) and Turnstone's charm, on Mac and iPhone.

## Luka's answers (2026-12-13)

| # | Question | Answer | Recommended? |
|---|---|---|---|
| 1 | How to split the research | Two reports: Less on screen, and Fun to use | yes |
| 2 | How far Less on screen aims | One bar and a sidebar at rest, with a staged route | yes (the boldest option) |
| 3 | The new line for fun | **Playful by default**: ambient character life, idle animation, celebration effects | no (recommended was Earned moments) |
| 4 | Most bloated screens | Thread and composer, Home, sidebar and inspector | yes (first), plus two more |
| 5 | Turnstone's feel in the prompt | Public material only | no (recommended was Luka dictating 5 to 10 moments) |
| 6 | Sending | Both at Max right after the round, without a payload review | no (recommended was to review first) |

## Clashes with earlier decisions (named, not yet changed)

- **Answer 3 against `pr-2026-004`, ADR 0048 and ADR 0049.** The taste record says "no decorative animation". ADR 0048's personality answer was "motion confirms, never decorates". ADR 0049 removed the companion's sparkles and props and made it event-only. Report 2 is asked to mark every slice that reverses this. Nothing is reversed until the brainstorm after the report; if it holds, the new ADR amends 0048 and 0049, and a `core.md` edit for `pr-2026-004` is proposed for Luka to accept.
- **Answer 2 against ADR 0048 decisions 5, 8 and 12.** The inspector's four cards, the iPhone Home root and the menu bar "Needs you" were chosen two days ago. Report 1 may move or fold them. Same rule: the new ADR decides.
- **`pr-2026-004` falsifier.** "Real use shows he misses information that a denser view would have hidden." Report 1 is asked what must never be hidden and how to notice a miss early.

## What the survey found (2026-12-13)

- The premium craft report (2026-12-11, ledger rows U01 to U31) is built. It asked how to polish each surface, never which surfaces should be visible. That is the gap.
- Six coding tools shipped the same "command center" layout between February and July 2026 (Cursor 3, Claude Code desktop, Antigravity 2.0, Devin Desktop, Codex inside ChatGPT). Claude Code's desktop app handles depth with Verbose, Normal and Summary views.
- Turnstone's in-app feel is barely documented. Two public lines: "the cute little agents are a nice touch" and "super lightweight compared to other bloated tools". Its site shows one thread, one composer and inline cards.
- No solid causal evidence that animation or a mascot improves retention. The peer-reviewed work measures short-term emotion and perceived usability. Nielsen Norman Group: deep delight comes from a smooth workflow; surface delight (animation, copy) works only on top of it. Report 2 must grade its evidence.

## Measured baseline (2026-12-13)

Visible, clickable controls at rest, counted in a throwaway QA hub with sample data (`ops/qa/shots.mjs` with a one-off counting script, dark theme). Real use shows more: the sample has no morning brief, digest, quota card or attachments.

| Screen | Controls at rest | Where |
|---|---|---|
| Mac thread, 1440 px | 47 | sidebar 21, title bar 9, composer 8, last reply 6, other 3 |
| Mac Home, 1440 px | 40 | sidebar 21, title bar 6, page 13 |
| iPhone thread, 390 px (web layout) | 24 | top bar 8, composer 7, last reply 6, other 3 |
| iPhone Home, 390 px (web layout) | 17 | top bar 6, page 11 |

A waiting thread shows three times on Mac Home (sidebar "Needs you", sidebar project list, the page's list).

## Ideas beyond the reports' obvious scope

- **Soot as the one status surface.** The companion replaces the waiting line, the run footer and the pills, so the app gets livelier and quieter in one move. Both prompts ask about it.
- **A screen budget in the craft gate.** `npm run craft` fails when a screen shows more controls at rest than its cap, so bloat cannot creep back. Report 1 is asked for numbers. The counting script above is the seed of that check.
- **Boldest path and its cost.** "One bar and a sidebar" on both platforms is about 1 to 2 weeks of slices, not a few days. The work runs through `apps/web/src/App.tsx` (7,899 lines). The risk is hiding something Luka relies on, such as Needs you. The first slices can still land in 3 to 5 days.

## What the hub adds when sending

The hub appends "What earlier research already settled" (the library brief) and "Report format (required)" (Summary, Findings, Recommendations, Risks and unknowns, What would change these conclusions, Claims, Sources). Both prompts place their deliverables inside those headings, so nothing competes with the contract.

## Prompt 1: Less on screen

- Title: `Calm default surface: how a feature-heavy agent workspace shows one bar and a sidebar at rest`
- Area `ux`, topic `calm-default-surface`, depth `max`

````markdown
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
````

## Prompt 2: Fun to use

- Title: `Playful delight and motion: what makes a pro agent app fun to use and worth returning to`
- Area `ux`, topic `playful-delight-motion`, depth `max`

````markdown
# Research task: what makes a professional AI agent app fun to use and worth returning to: animation, character, seamlessness and play (macOS and iOS, late 2026)

You have no prior context. Everything you need is below. Today is December 2026. Prefer primary sources from 2025 and 2026: design and engineering write-ups from the companies that build these apps, talks and posts by their designers and animators, Apple's Human Interface Guidelines and WWDC sessions, published product experiments, and peer-reviewed HCI research. Where you rely on your own inspection of an app, a screenshot or a video instead of a written source, say so.

## 1. Who I am and what I want

I am a solo developer. I build and use every day a personal AI workspace: one app where I run AI coding agents from several subscriptions (Claude Code, OpenAI Codex, Google Antigravity and others) on my projects. I brainstorm with them, watch them work, review their changes and steer them. It runs as a Mac app and an iPhone app.

The app is capable, calm and correct. It is not yet fun. It does not feel smooth and alive the way the most loved apps do, and I do not look forward to opening it the way I should.

One product triggered this: **Turnstone** (myturnstone.ai, a Y Combinator company launched in 2026; not the unrelated open-source project of the same name). It does far less than my app, but it is charming. Users mention its "cute little agents" and say it feels light. Public material about its interface is thin, so use what you can find: its site and demo, App Store page and screenshots, launch posts, videos, changelog and reviews.

**The direction I have chosen: playful by default.** Until now my rule was "motion confirms, never decorates", and my companion character only reacted to real events, with no effects. I am deliberately loosening that. Ambient character life, idle animation, celebration and small surprises are now in scope. I want you to find how far a tool used for hours a day can go, where the line is, and exactly how to build it.

## 2. What is already settled (do not research again)

An earlier report settled the visual system, and all of it is built: colour and type tokens, spring motion tokens, a haptic map, native Mac window and sidebar, native iPhone message bar and sheets. A second report, running in parallel with this one, covers reducing what is on screen (one message bar and one sidebar at rest). Leave layout and feature density to it.

This report is about **feel**: animation, choreography, character, sound, haptics, voice, perceived speed, and what honestly brings people back.

## 3. The app today (verified baseline)

- **Stack:** a React web app inside a native macOS app (AppKit window with a web view) and a native iOS app (SwiftUI shell around a web view, with a JavaScript bridge for haptics). Dark theme first. Animation in the web view may be capped at 60 frames per second.
- **Motion today:** springs defined by duration and bounce; a press scales to 0.97 in 100 ms and releases in 200 ms; panels and sheets use a light spring; streamed text fades in over 150 ms; actions started from the keyboard never animate. Reduce Motion keeps fades and removes movement.
- **Haptics today (iPhone):** a documented map: light on send, selection on long-press, success when a run finishes, warning on error, with a rate limit.
- **Sound today:** three tiny optional sounds (sent, needs you, done), off by default.
- **The companion character:** a small pixel-art soot ball on a 32 by 32 grid, with two tufts, two big eyes and mitten hands, in dark ink greys with lilac eyes. It is drawn by rule in code and rendered on a canvas, not hand-animated. It sits on the top edge of the message bar. It has nine states: several working states that differ by where the eyes look, typing (the mittens tap), waiting for me (amber eyes and a raised hand), celebrating (happy eyes, both hands up), dizzy after an error (slumped, dim eyes), and sitting during long runs (one slow breath every six seconds, slow blinks). It shows a short text pill for real events only, at most one per 30 seconds. It has no effects: no sparkles and no props. It stops when the window loses focus. Under Reduce Motion it shows one still pose per state. Settings offer On, Quiet and Off. Its head is the app icon.
- **iPhone extras:** a Live Activity on the Lock Screen and Dynamic Island shows a running agent's step and elapsed time.
- **The moments that happen all day:** I send a message; I wait for the first word; text streams; the agent changes step; it asks me a question; it finishes; it fails; I switch threads; I open the sidebar or a sheet; I start a new thread; I attach a file; I dictate; a pull request merges.

## 4. What to research

Go wide on how the most loved products do this, then narrow to my app. I do not want "add micro-interactions" as an answer. I want specific, observable practices with timings, frame counts and numbers where they exist.

### A. Evidence: does delight bring people back?
- What is actually known about delight, animation, mascots and retention? Separate three grades: peer-reviewed studies, experiments published by companies (for example Duolingo on streaks, its mascot, animation and sound), and practitioner opinion. Many articles quote retention gains with no checkable source. Do not repeat those; say when a number has no primary source.
- Cover the ideas that predict what lasts: the peak-end rule, the aesthetic-usability effect, delighters decaying into expectations (the Kano model), novelty wearing off, and Nielsen Norman Group's distinction between surface delight and deep delight.
- **The hundredth-time problem.** For a tool used for hours every day, what stays pleasant on the hundredth repetition and what becomes irritating? What do the best products do so that play does not wear out (variation, rarity, restraint, user control)?
- Is there evidence specific to professional and developer tools, as opposed to consumer and learning apps?

### B. Teardown: the products people call fun
For each, describe what it does, how often, and what users say about it. Say when you are inferring from a video.
- **Turnstone:** its agent characters, how agents are given personality, animation, onboarding, empty states and the tone of its copy.
- **AI products with personality:** the thinking and streaming animations in Claude and ChatGPT, voice interfaces, and any agent app that uses characters or avatars for its agents. Find more than I have named.
- **Craft leaders:** Things 3, Linear, Raycast, Arc and Dia, Telegram, Family (the wallet app), Amie, Duolingo, Headspace, Finch, Asana's celebration creatures, Slack, and Apple's own apps on macOS 26 and iOS 26.
- **Cautionary cases:** Clippy, and any recent product whose mascot, sounds or animations users asked to turn off.

### C. Motion choreography, moment by moment
- For each moment listed at the end of section 3, what does the best current practice look like? Cover what moves, where it comes from and goes to, spring or duration values, and whether it can be interrupted.
- Cover spatial continuity and shared-element transitions, stagger, anticipation and follow-through (the classic animation principles applied to interfaces), and gesture-driven transitions on iPhone.
- **Signature moments:** the two to four moments an app is remembered for. How do the best apps choose and build theirs? Propose candidates for mine.
- **Frequency:** how often a flourish may fire before it becomes noise, and how variation keeps it fresh.

### D. The character
- **Ambient life:** idle loops, glances, reacting to my typing or cursor, sleeping at night, noticing a long wait. What reads as alive, and what reads as distracting while I read or type?
- **Role:** narrator, pet, or the agent's own face. With several AI engines in one app, should there be one character, or a variant per engine?
- **Carrying status:** how a character can replace status indicators instead of adding to them, so the screen gets both livelier and quieter.
- **Growth and surprise:** accessories, seasonal looks, rare animations, easter eggs, streaks. What works, and where does it become manipulative gamification?
- **Placement:** on the Mac (message bar edge, menu bar, Dock icon) and on the iPhone (message bar, Dynamic Island, Live Activity, widgets, alternate app icons).
- **Pixel-art animation craft:** frame counts and timing, squash and stretch on a small grid, sub-pixel movement, effects such as dust, sparkles and props. Compare a rig drawn by rule in code with hand-drawn sprite sheets, Rive and Lottie, for quality, effort for one developer, and cost. I use no paid tools; say plainly if that limits what is possible and what the cheapest good path is.
- **Performance:** the cost of a constantly animated character in a web view (canvas, CSS or WebGL), battery impact on a laptop and a phone, and when to pause.

### E. Sound and haptics as play
- Which apps have sound that people keep turned on, and why? How small is a good set, and should it be on by default?
- Custom haptic patterns on iPhone beyond the standard ones, and trackpad haptics on the Mac. Which events deserve them?

### F. Voice and microcopy
- Tone for greetings, empty states, waiting lines and completions in a professional tool. Where does humour wear thin, and how do the best products vary their lines?

### G. Seamlessness and perceived speed
- What makes an app feel instant: optimistic updates, hiding latency, preloading, and avoiding spinners and layout jumps.
- What is possible in a web view on macOS 26 and iOS 26 in late 2026: frame rate, the View Transitions API, scroll-driven animation, spring easing in CSS. Which hybrid apps feel fully native, and how?

### H. Control and accessibility
- What a playful app does under Reduce Motion, and for vestibular and photosensitivity safety.
- How the best apps let users dial play up or down, and stay quiet during focus or long runs.

### I. Measuring fun with very few users
- I am the first user; others may install the app later. How can I tell that a change made the app more enjoyable and not just busier? Propose measures a solo developer can run, including automated limits such as frame-time budgets and caps on how often a flourish fires.

## 5. Constraints

- One developer, part-time. Work must land in slices of about a day each, on top of the existing React app and the two thin native shells. No rewrites.
- The app must stay fast and readable. Nothing may delay an action, move text I am reading, or animate under my typing.
- Accessibility stays at WCAG 2.2 AA at least, with a real Reduce Motion experience.
- No paid design tools, asset packs or services. Small, maintained open-source libraries are fine.

## 6. What the report must contain

Use the report format given at the end of this prompt. Inside it:

- **In Findings**, include, in this order:
  1. Six to ten short, testable principles for play in a tool used all day, each tied to its evidence and its grade.
  2. The benchmark table from section B: what each product does, how often, and what to borrow or avoid.
  3. **A motion storyboard table:** one row per moment from section 3, with the trigger, what moves, duration or spring values, haptic, sound, the Reduce Motion version, and a frequency cap.
  4. **A character behaviour spec:** states, idle loops with frame counts and timings, triggers, effects, how it carries status, and placement on Mac and iPhone.
  5. Two to four signature moments for my app, described precisely enough to build.
  6. A sound and haptic set, with defaults.
  7. "Decisions for the owner": the choices only I can make, each with your recommended option first.
- **In Recommendations**, give a ranked list of slices of about a day each. For each: what changes, checks a developer can verify (including measurable ones such as frame time, layout shift or flourish frequency), and what it depends on. Mark the set that fits the first three to five days. Mark every slice that reverses my earlier rule that motion only confirms.
- **In Risks and unknowns**, name where playfulness is most likely to become irritating in daily use, and how I would notice early.
````
