Here's a research plan for that topic. If you need to update it, let me know!

### Minimalist AI Agent Workspace Design

**Research Websites**

(1) Gather empirical HCI and product-usability evidence on perceived interface lightness, bloat, and hiding trade-offs:
   (a) examine peer-reviewed HCI studies, published product experiments, and Nielsen Norman Group research on visible choice counts, perceived complexity versus perceived capability, Hick's law and its limits, feature fatigue, the aesthetic-usability effect, and the distinction between calm information density (as in Linear) and high affordance counts
   (b) evaluate evidence on hidden navigation, progressive-disclosure failure modes, and discoverability penalties, contrasting daily expert power users against newcomers, and grade each source as peer-reviewed study, company experiment, or practitioner opinion
(2) Conduct a resting-state interface teardown of 2025–2026 AI agent workspaces and craft-leading productivity apps, explicitly noting where findings rely on written primary sources (changelogs, designer posts, talks, documentation) versus direct screenshot, video, or app inspection:
   (a) inspect AI agent workspaces: Claude Code desktop (April 2026 redesign onward), Claude desktop, Codex inside ChatGPT desktop and iOS, Cursor 3 Agents Window (and post-rebrand Grok Build Desktop), Google Antigravity 2.0 Agent Manager, Devin Desktop, Turnstone (myturnstone.ai, YC 2026, distinct from the unrelated open-source project), and notable newer 2026 agent workspaces
   (b) inspect craft leaders outside AI: Linear, Raycast, Things 3, Superhuman, Arc, Dia, Notion, Figma (including UI3 reactions), and Apple's native apps on macOS 26 and iOS 26
   (c) count or catalog resting-state visible controls, document where hidden depth resides, collect user praise and complaints, and test the 2026 observer claim that coding tools converged on a command-center layout whose supervision chrome signals distrust and shrinks as trust grows
(3) Catalog depth-holding mechanisms, automation-over-controls defaults, and unified status-surface consolidation patterns:
   (a) document suitability, discovery paths, failure modes, WCAG 2.2 AA and VoiceOver accessibility implications, and named examples for command palettes, inline slash commands and @-mentions, composer plus menus, hover reveal, contextual controls, single status lines, keyboard-only actions, context menus and iOS long-press, detented sheets, scroll-hiding toolbars, peek panels, and settings
   (b) analyze automation patterns where strong defaults eliminate manual controls altogether (such as automatic model or route selection with manual override)
   (c) evaluate single-status-surface designs in the spirit of Dynamic Island and Live Activities to assess whether one element—including evaluating the owner's companion character versus an alternative unified indicator—can replace the overlapping sidebar dot, waiting line, activity summary, companion pill, and title-bar status pills without duplicating separate delight or character-animation work
(4) Analyze resting-state architecture across individual desktop workspace zones using 2025–2026 primary sources and Apple's macOS 26 HIG:
   (a) study how top agent apps transition one message bar across resting, focused, typing, and active-run states without layout shift, and map where agent, model, thinking effort, mode, context usage, attachments, voice, and prompt helpers live (visible chip, menu, inline command, or automatic)
   (b) compare lean patterns for sidebars (representing projects, threads, and items needing attention as a dedicated section, sort order, or filter while eliminating three-way duplication), Home screens (dedicated page versus centered composer or last thread), near-empty title bars and where relocated controls go, on-demand right-hand inspectors versus inline thread disclosures, and finished agent reply chrome (at rest, on hover, or latest reply only)
(5) Investigate iOS 26 one-handed ergonomics and compact depth patterns at 390 pt width:
   (a) review Apple's iOS 26 Human Interface Guidelines, WWDC 2025–2026 sessions, and top iOS apps for menus, sheets with detents, collapsing toolbars, swipe actions, and non-intrusive long-press patterns
   (b) align these patterns with the owner's existing SwiftUI native composer (four controls) and native sheets while respecting settled decisions (44x44 pt hit targets, normal-flow quiet action footers, preserving iOS text selection, and keeping existing menus rather than adding rejected destructive bottom sheets)
(6) Research organic discoverability, simplifying-redesign postmortems, and automated UI complexity budgets:
   (a) study how craft apps teach hidden depth without tutorials (command-palette hints, hover shortcut cues, empty states, just-in-time contextual surfacing) and design lightweight solo-developer instrumentation (control-count tracking, time to first action, zero-result palette queries)
   (b) examine what went wrong in user-rejected simplifying redesigns (Figma UI3, 2024 Sonos app, 2023 Slack redesign) versus successful simplifications to establish safe staging and early-warning detection practices
   (c) investigate engineering precedents for automated CI complexity budgets—such as maximum resting-state visible controls enforced via DOM or accessibility-tree checks—analogous to performance budgets
(7) Synthesize resting-state principles, a five-outcome decision rubric, and an exhaustive control disposition for the owner's baseline app:
   (a) derive 6 to 10 short, testable, evidence-tied principles for a calm resting state and a five-outcome rubric (stay visible, contextual, tuck one step away, automate, remove) grounded in usage frequency, urgency, passive monitoring versus active invocation, and non-negotiable agent-supervision trust signals (agent waiting, agent failure, quota or money burn, and code changes)
   (b) map every baseline control and intermittent card across Mac thread (47), Mac Home (40), iPhone thread (24), iPhone Home (17), and the inspector to its outcome, destination, pointer route, Mac keyboard route, iPhone route, and VoiceOver path—removing zero capabilities and respecting all settled and rejected architectural constraints
(8) Design target resting-state architectures, per-screen control budgets, owner decision points, and a reversible day-sliced rollout:
   (a) specify target resting-state layouts (suitable for ASCII wireframes) with before-and-after resting control counts and proposed automated budgets for Mac thread, Mac Home, iPhone thread, and iPhone Home, alongside owner-only design choices ranked with recommended defaults
   (b) sequence the transition into roughly one-day reversible slices on top of the existing React web app and thin AppKit/SwiftUI shells, identifying the 3-to-5-day initial shipping batch, verifiable developer checks per slice (including control-count assertions), dependencies, convention reversals or hard-to-undo slices, and the hidden items the owner is most likely to miss with detection signals

**Analyze Results**

**Create Report**

Ready in a few mins
