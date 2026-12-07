# 0010. Obsidian Soot-Sprite Mascot Companion, `/btw` Side-Channel, and Tactile Feedback

- Date: 2026-12-06
- Status: Accepted (partially superseded by [ADR 0018](0018-living-buddy-narrator-and-run-feedback.md): PNG drop-in, prompt pack, placement, and `/btw` trigger replaced)
- Deciders: Luka, Antigravity (brainstorm & implementation)

## Context

Luka wants the hub to feel alive, expressive, and genuinely fun to build with across desktop and iPhone — without compromising the calm Quiet Studio aesthetic (`docs/ui-spec.md`). Specifically:
- A dark little coding mascot perched right beside live status lines and empty states, animating according to what the session is doing.
- Clicking the mascot triggers a non-disruptive `/btw` check-in (matching the `/btw` mental model in Claude Code and Antigravity) to ask what is happening right now without interrupting the running agent.
- A clean way for Luka to generate custom sprite sheets externally and drop them straight into the app without waiting or rebuilding.

## Decisions

1. **Mascot Aesthetic**: Cozy obsidian ink-blob / soot-sprite with glowing iris eyes (`#8b8cff`) and tiny expressive hands. Melts naturally into `#0b0b0d` dark mode with soft iris rim-light and reads cleanly in light mode.
2. **Sprite-Sheet Drop-In Pipeline + Built-In Procedural Renderer**:
   - All 8 mascot states (`idle`, `thinking`, `typing`, `terminal`, `searching`, `waiting`, `celebrating`, `dizzy`) ship immediately via a procedural SVG obsidian soot-sprite renderer.
   - Custom horizontal PNG sprite sheets (`apps/web/public/mascot/<state>.png` + `manifest.json`) are detected dynamically by `GET /api/mascot/manifest` and served live from `GET /mascot/:filename` with `cache-control: no-cache`, upgrading each state automatically without a rebuild.
3. **Warm & Witty Studio-Buddy Narration**:
   - Plain-English live narration (`"running tests… fingers crossed"`, `"patching server.ts"`, `"hunting through the codebase"`) replaces raw tool names on the primary line, while keeping the collapsible raw tool/thinking log intact underneath.
4. **Click-to-`/btw` Side-Channel Popover**:
   - Clicking the mascot opens a speech-bubble popover anchored directly on him with 3 zero-quota instant chips (`"What's it doing?"`, `"Is it stuck?"`, `"Summarize so far"`) and a free-text input.
   - Instant chips are synthesized server-side from live `RunManager` buffered events and recent thread messages (0 CLI/API quota).
   - Free-text questions (or `"Ask model deeper"`) call `POST /api/btw` which runs a fast read-only side-channel `adapter.run(...)` (`executionMode: "ask"`, `haiku`/`low` effort) with **no `conversationId`** and **no database message mutation**, so it never disturbs the active run, session ID, or worktree for either Claude Code or Antigravity.
5. **Tactile Micro-Feedback & Roaming Companion Dock**:
   - Optional Web Audio synthesized lo-fi micro-sounds (`tick`, `pop`, `success`, `error`, toggleable in header & `⌘K`) plus `navigator.vibrate` haptics and springy animations (respecting `prefers-reduced-motion`).
   - A floating bottom-right **Roaming Companion Dock** appears when the user scrolls away from an active stream, switches threads/hub while a run is active, or when a background run just finished.
6. **Mascot Lab & Prompt Pack**:
   - Accessible via `⌘K → Open Mascot Lab`, from the `/btw` popover footer, or `?lab=mascot`, providing an 8-state stage, FPS/zoom/backdrop controls, local drag-and-drop PNG strip tester, disk drop-in reloader, and 1-click copyable sprite-sheet prompts (`docs/mascot-prompts.md`).
