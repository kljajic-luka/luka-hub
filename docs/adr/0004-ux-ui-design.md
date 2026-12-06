# 0004. Multi-Device UX & UI Architecture

Date: 2026-12-06
Status: Accepted

## Context

`luka-ai-hub` uses a single unified PWA frontend served from Luka's always-on personal host (WSL2 now, migrating to a personal Mac Mini 16 GB Apple Silicon later) over Tailscale HTTPS (`https://<host>.<tailnet>.ts.net`). Luka uses that one interface seamlessly across:
- **Laptop / Desktop** (remote over Tailscale)
- **iPad** (Safari PWA / split or touch workflow)
- **iPhone** (Safari PWA / quick capture, check-ins, and handoffs on the go)

The UI must feel clear, innovative, presentable, and minimalistic, while making multi-agent usage, rate-limit health, and "which agent to use for what" immediately understandable.

## Decisions

### 1. Visual Aesthetic — Monochrome Studio ("Linear × Apple Craft")
- **System-aware Dark Graphite default** with a **1-tap Light Mode toggle**.
- Hairline borders, generous whitespace, and crisp typography (system/Inter sans for conversation + monospace for code, diffs, and IDs).
- Color is reserved strictly for semantic meaning:
  - Subtle per-agent accent badges (Warm Amber for Claude Pro, Cool Indigo/Blue for Antigravity, Slate/Emerald for Grok personas).
  - Calm status rings for agent health/quota (`ok` emerald, `approaching / pending` amber, `rate_limited / error` red).

### 2. Adaptive 3-Zone Multi-Device Shell (One Frontend)
- **Laptop / Desktop (`>= 1024px`)**:
  - Slim left rail: Workspaces / "Companies" (`Global Brain` + registered personal repos) and thread list.
  - Centered conversation canvas (`max-w-3xl`) for distraction-free reading and coding review.
  - Collapsible right inspector: Shared Brain (`STATE.md`, Ideas, ADRs), Git Diff viewer, and Usage breakdown.
- **iPad (`768px–1023px`)**:
  - Full conversation canvas with slide-over left workspace/thread drawer and slide-over right Brain/Diff sheet.
- **iPhone (`< 768px`)**:
  - Single-column thread, compact top bar (Home icon + active workspace pill + live status dot), thumb-friendly bottom composer with the inline Agent Fuel Bar and `Ask / Edit` toggle, plus native-feeling bottom sheets for Workspaces, Brain, and Diffs.
- **Launch Behavior**: Resume the **last active thread** immediately on open, with a 1-tap Home icon to open the **Company Hub** board.

### 3. The "Agent Fuel Bar" & Decision Popover (Usage & Routing Clarity)
- A whisper-quiet status bar directly above the composer shows compact agent pills with clear role hints and health rings:
  - `Claude · UI/Brainstorm` (single personal Claude Pro CLI)
  - `Antigravity · Heavy Code` (single primary personal Google AI Pro `agy` CLI — no multi-account quota pooling/rotation, per ADR-0003 and Google APIs ToS 2(d))
  - `Grok · PM / Critic / Ops` (async multi-persona bridge + pending reply badge)
- Displays a compact live context budget gauge (e.g. `~4.2k / 16k chars` merged bundle) and the `Ask/Plan` vs `Edit` mode toggle.
- Tapping or hovering opens a **Decision Popover** showing per-agent session turns, last status/cooldown, recommended role fit, and a **1-tap Switch or Cross-Agent Handoff** action when an agent hits a limit.

### 4. Four Core Signature Interactions
1. **Visual "Company Hub" Home**: Clean minimal project cards (`Global Brain` + each registered personal repo) displaying the project's `STATE.md` headline, uncommitted git diff count, latest thread, and pending Grok replies.
2. **1-Tap In-Thread Message Actions**: Subtle hover/tap action strip on any assistant message (`Hand off →`, `Save Idea`, `Draft ADR`, `Update STATE`, `Copy for Grok`) — no clunky form modals to capture decisions.
3. **Global `⌘K` / Quick Action Sheet**: Instant command palette on laptop (`⌘K`) and 1-tap quick button on iPhone/iPad to jump workspaces, switch agents/Grok personas, trigger a handoff, or capture a thought from anywhere.
4. **Inline File-Change Pills → Slide-Over Diff Drawer**: Coding turns render compact file-change pills; tapping opens a clean unified diff drawer with 1-tap Discard/Revert or Local Commit (never auto-push).

### 5. Frontend Technical Stack (Phase 4)
- **React + Vite + TypeScript + Tailwind CSS** paired with lightweight **Radix / headless primitives** for accessible dialogs, popovers, mobile bottom sheets, and the `⌘K` command menu.

### 6. Backend Data Contracts for Phases 2 & 3
- **Phase 2 (`ContextStore`)** must expose per-workspace `STATE.md` summary metadata (`stateHeadline`, `openQuestionsCount`, `ideasCount`, `lastUpdated`) and context bundle budget metadata (`bundle`, `usedChars`, `maxChars`, `sources[]`) so Company Hub cards and the Agent Fuel Bar work directly without client-side parsing.
- **Phase 3 (Adapters & Telemetry)** must emit normalized usage/rate-limit signals, changed-file summaries in `Edit` mode, and named Grok persona metadata (`@grok-pm`, `@grok-critic`, `@grok-ops`).

## Consequences

- One codebase adapts cleanly across Laptop, iPad, and iPhone without separate UIs or duplicated state.
- Multi-agent usage, context budget, and role selection ("who is best for what right now") remain visible without cluttering the conversation canvas.
- Phases 2 and 3 have explicit UI-driven API contracts before Phase 4 begins.
