# Premium Craft for an AI Agent Workspace: Deep Research Prompt

- Date: 2026-12-11
- Agent: Claude Code
- Status: Ready to run (Max depth). Send it from a thread (`hub-research`, ADR 0044) or paste it into Gemini Deep Research by hand. File the report as `docs/research/<date>-ux-premium-craft/` with its ledger (`docs/research/README.md`); decisions go in a new ADR. Execution happens in a separate session from the report's ranked backlog.
- Based on: Luka's brief (2026-12-11): the Mac and iPhone apps don't feel premium yet (app icon, project icons in the sidebar, the sidebar itself, the thread's output and feedback, the right-hand inspector with Brain / Outputs / Changes / Status), and a first-time user can't easily tell what is what. Baseline from `docs/ui-spec.md` ("Quiet Studio"), ADR 0023 (motion tokens, haptics) and ADR 0029 (native craft).
- Luka's answers (brainstorm, 2026-12-11), all the recommended option:
  - **Benchmarks:** AI agent apps (Claude desktop / Claude Code, Codex app, Antigravity, Cursor and similar) plus craft leaders (Linear, Raycast, Things, Arc-style browsers).
  - **Platform:** keep the hybrid (React web core in native shells); make it feel native, and name only the few surfaces where native SwiftUI/AppKit is clearly worth it.
  - **Personality:** calm pro tool with a bit of warmth; dark-first; one accent; motion confirms, never decorates; the pixel companion stays as the one playful element.
  - **Deliverable:** a spec plus a ranked backlog sized into slices with acceptance checks.
- Deliberately broad: the prompt asks for the practices and standards of premium AI-tool craft, not for answers to our own specific decisions (for example whether projects need icons). Those get decided when the report is executed.

## Prompt (copy everything below the line)

---

# Research task: what makes an AI agent workspace feel premium in late 2026, across macOS and iOS, and how to get a hybrid app there

You have no prior context. Everything you need is below. Today is December 2026; prefer primary sources from 2025–2026 (Apple Human Interface Guidelines and WWDC sessions, design write-ups and changelogs from the companies that build these apps, talks and posts by their designers and engineers, credible teardown and review pieces). Where you rely on your own inspection of an app rather than a source, say so.

## 1. Who I am and what I want

I'm a solo developer. I build and use daily a personal "AI workspace" app: one place where I run AI coding and execution agents (Claude Code, Google Antigravity and others) on my projects, brainstorm with them, watch them work, review what they produced and steer them. It runs as a Mac app and an iPhone app.

It works, but it doesn't feel premium. I want it to stand next to the best AI agent apps of today (Claude's desktop app and Claude Code, OpenAI's Codex app, Google Antigravity, Cursor) and the best-crafted productivity apps (Linear, Raycast, Things, Arc-style browsers), and not look like the lesser one in the comparison, in every detail: visual design, layout, typography, color, motion, scrolling and sliding, haptics, feedback, and how understandable it is.

Two goals carry equal weight:

1. **Premium feel.** The small things add up: how a panel slides, how a list scrolls, how a press responds, how text streams in, how a state change is confirmed, how quiet the screen stays while an agent works for minutes.
2. **Instant clarity for a first-time user.** Someone opening the app for the first time should understand within seconds what is what and where is where: what a project is, what a thread is, what the agent is doing right now, where its results went, what changed, and what needs them.

## 2. The app today (verified baseline)

- **Stack:** a React 19 + Vite + Tailwind CSS v4 web app, wrapped in a native macOS app (`WKWebView` in an AppKit window, transparent title bar, menu bar item, native notifications) and a native iOS app (SwiftUI shell around a `WKWebView`, with a JavaScript bridge for haptics, theme, voice recording and deep links). Icons come from the Lucide set. A small pixel-art companion character walks along the top edge of the message composer and narrates what the agent is doing in short pills.
- **Look today ("Quiet Studio"):** dark-first monochrome surfaces (near-black canvas, slightly lighter sidebar and cards), one accent color (a soft iris violet) used for focus and edit mode, status color only on small dots, few borders (hierarchy through tonal surfaces), agents shown as letter monograms on neutral tiles. Light mode exists, but dark is what I use.
- **Motion and haptics today:** press 80 ms (scale ~0.95), select 220 ms with no bounce, appear 350 ms with a light spring, exit 180 ms ease-out, cross-fades under Reduce Motion. Haptics on iPhone only: light on send, selection on long-press, success on done, warning on error. Phone bottom sheets can be swiped closed.
- **Main surfaces:**
  1. **App icon** and overall brand identity. It currently feels generic.
  2. **Left sidebar:** a scrollable list of projects (workspaces), each currently with its own small icon, and the threads inside them. Collapsible; a drawer on iPhone.
  3. **The thread:** my messages and the agents' replies (streamed Markdown), a collapsible activity panel of the agent's live thinking and tool steps, interactive multiple-choice question cards, run summary and error cards, cards for files the agent produced, the time each reply finished, and the composer with the companion above it.
  4. **Right-hand inspector panel** with tabs: Brain (memory and context), Outputs (files the agent produced), Changes (git diff of what it edited), and Status (agents, accounts, health).
  5. Smaller surfaces: a command palette, a home board of projects, morning brief cards, bottom sheets on iPhone.
- **What's wrong, in my words:** the icon is weak; the sidebar and its per-project icons don't feel premium and may not need icons at all; the thread's output, feedback and colors don't feel premium; the inspector isn't premium or clearly structured; and a newcomer wouldn't know what is what.

## 3. What to research

Treat the questions below as the scope. Go wide on how the best apps do it today, then narrow to what applies to my app. Don't stop at "be consistent" or "use whitespace": I want specific, observable practices with numbers where they exist.

### A. What "premium" means for AI agent apps in 2026
- What separates the most admired AI agent and coding apps from average ones, as designers, reviewers and heavy users describe it? Which qualities do people notice first, and which build trust over weeks of use?
- How do the leading agent apps (Claude desktop and Claude Code, Codex app, Antigravity, Cursor, and newer agent workspaces you find) structure their main window: navigation, the conversation or task view, side panels, and where an agent's work and results live? Where do they agree, and where do they differ and why?
- Which recent design shifts matter most (for example Apple's Liquid Glass and the 2025–2026 OS redesigns, the move from chat to task or agent views, background and parallel agents, review-first flows)?

### B. Clarity and orientation for a first-time user
- How do the best tools make their information architecture obvious without a tutorial: naming, labels versus icons, empty states, progressive disclosure, first-run moments, and the "where am I / what's happening / what needs me" signals?
- When does an icon help and when does a text label do better, in navigation and in lists of user-created items? What do research and current practice say?
- How do the best apps make an agent's status, progress and results legible at a glance, and separate "the agent is working", "the agent needs you" and "done, review this"?

### C. Navigation and the sidebar
- Patterns for a premium, scannable sidebar holding projects and many conversations or tasks: grouping, hierarchy, density, row anatomy, selection and hover states, unread and activity indicators, recency, pinning, search and filtering, collapse behavior, and how it adapts to a narrow window and to iPhone.
- What gives a sidebar a native, high-craft feel on macOS (vibrancy and materials, translucency, spacing rhythm, type sizes, scroll behavior, drag to reorder) and on iOS?

### D. The conversation and agent-output stream
- How the best apps present streaming AI output: typography and measure for long Markdown, code blocks, tables, diffs inline, tool calls and their results, thinking or reasoning traces, long-running steps, errors, and the end of a turn.
- How they handle feedback while waiting, from milliseconds to many minutes: send acknowledgement, first-token wait, progress narration, calm versus anxious indicators, interruption and steering mid-run, notifications when done.
- How they use color, weight and space to separate my words, the agent's words, the agent's actions and system events, without turning the thread into a log dump.
- How produced files, artifacts and questions the agent asks me are presented so I can act on them in one step.

### E. Inspector and side panels
- Patterns for a right-hand inspector or detail panel in pro tools and agent apps: tabs versus sections versus contextual panels, what belongs there versus in the main view, how changes and diffs are reviewed, how outputs are browsed, how memory or context is shown so it is understandable, and how status and health are shown without noise.
- Opening, closing, resizing and remembering panel state in a way that feels native on Mac, and the right equivalent on iPhone (sheets, detents, full-screen pushes).

### F. Visual system
- Color for dark-first pro tools: background layering, elevation without shadows or with them, accent use, semantic status colors, perceptual color spaces (OKLCH) and contrast standards (WCAG 2.2 and APCA). Give concrete examples or values from admired apps where available.
- Typography: typefaces in use (system fonts versus custom), sizes, weights, line heights and tracking for dense UI and for long reading, monospace pairing for code.
- Iconography: icon weight, size, optical alignment, when to use filled versus outline, and how icon sets are kept coherent.
- Spacing, density modes, corner radii, hairlines and materials. Which details make the strongest difference in perceived quality?

### G. Motion, physics and haptics
- Current best practice for UI motion in premium Mac and iOS apps: spring parameters, durations, easing, interruptible and gesture-driven animation, shared-element and layout transitions, list insert and remove, panel slides, sheet physics, scroll feel, and what is too much.
- Haptics on iPhone (and trackpad feedback on Mac): which events deserve which haptic, how often, and how the best apps keep them meaningful.
- Reduce Motion and other accessibility settings: what premium apps do instead of just switching motion off.
- How to make streaming text and live updates feel smooth (no flicker, no layout jumps, no scroll hijacking) at 60–120 Hz.

### H. Hybrid web-in-native craft
- What makes a web UI inside `WKWebView` feel indistinguishable from native on macOS and iOS: scroll physics, rubber-banding, text selection, context menus, keyboard shortcuts and focus, window chrome and title bar, materials and vibrancy behind web content, drag and drop, native menus, and startup without flashes.
- Which surfaces are commonly worth moving to native SwiftUI or AppKit in a hybrid app (for example the sidebar, sheets, menus, the window frame), what that costs, and what successful hybrid apps did. Give a clear recommendation of the few surfaces where native is clearly worth it for an app like mine.
- Web techniques available in 2026 that close the gap (View Transitions API, scroll-driven animations, CSS spring and `linear()` easing, `@starting-style`, anchor positioning, content-visibility and virtualization) and their support in Safari / WebKit.

### I. App icon and identity
- What makes an app icon feel premium on macOS and iOS in 2026: Apple's current icon guidelines and layered icon format (Icon Composer, light, dark, tinted and clear variants), shape, depth and material, simplicity at small sizes, and how admired AI and dev-tool icons achieve it.
- How a small personal product can build a coherent identity (icon, wordmark, accent color, a mascot) without looking generic or like a template.

### J. Personality: calm with a little warmth
- How premium tools stay calm and focused but not cold: microcopy tone, delight moments, a mascot or companion, celebrations of completion, and where the line is before it becomes noise. Include examples that work and examples users complain about.

## 4. Constraints

- One developer, part-time. Recommendations must be buildable in small slices on top of the existing React + Tailwind web app and the two thin native shells. Prefer improving what exists over rewrites, except where you clearly argue native is worth it.
- Dark mode is the main target; light mode should stay correct but is secondary.
- Mac (laptop and large display) and iPhone matter most; iPad matters less.
- No paid design tools or services are required to apply the recommendations. Open-source libraries are fine if they are small and maintained.
- Keep accessibility at least at WCAG 2.2 AA, with real Reduce Motion support.

## 5. Output I need

1. **Executive summary:** the 10 changes that would most raise perceived quality and first-time clarity, each with one line of why.
2. **Principles:** 8–12 short, testable design principles for this app, each tied to the evidence behind it.
3. **Benchmark teardown:** a table comparing the AI agent apps and craft apps on structure, sidebar, thread or task view, side panel, motion, haptics, color and type, onboarding and clarity, and what to borrow from each.
4. **Design spec, with concrete values:** color tokens for dark (and light) with roles, a type scale, spacing and radius scale, elevation and materials, icon rules, motion tokens (spring stiffness and damping or response and damping fraction, durations, easings per interaction kind), and a haptic map (event → haptic type). Where you recommend changing my current values (section 2), show old → new and why.
5. **Per-surface patterns:** for the app icon, the sidebar, the thread and its output, the inspector, the composer and the iPhone layout: the recommended structure, row or block anatomy, states (empty, loading, working, needs you, done, error), and what a first-time user sees. Describe them precisely enough to build; ASCII wireframes are welcome.
6. **Native versus web:** which surfaces to move to native, which to keep in web, and the techniques that make the web parts feel native.
7. **Ranked backlog:** 15–30 changes ranked by impact on perceived quality and clarity versus effort, grouped into slices of about a day each. For each: what changes, which surface, acceptance checks a developer can verify (including measurable ones such as frame rate, layout shift, contrast ratios or timing), and dependencies.
8. **Anti-patterns:** what to avoid, with examples from real apps.
9. **Open questions:** decisions only the owner can make, each with your recommended option first.
10. **Sources:** numbered, with dates, cited inline. Mark anything you could not verify.
