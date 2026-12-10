# Kickoff Prompt: Thread UX, Loading Choreography & Unified Artifact Viewer (3 Sequential PRs)

> 2026-12-10: written before later work merged. PR 1 is done (#67) and the output-copy prerequisite is on `main` (#64), so start at PR 2 and check the code first. `AGENTS.md` rule 7 (ADR 0039) now allows agents to push branches and open PRs, which replaces the older push rule inside the prompt.

Use this prompt verbatim to start a fresh execution session (Antigravity or Claude Code) implementing ADR 0043 across three sequential vertical PRs.

---

```markdown
You are implementing **ADR 0043: Thread UX, Loading Choreography & Unified Artifact Viewer** (`docs/adr/0043-thread-ux-and-unified-artifact-viewer.md`) in `luka-ai-hub` across **3 sequential, independent vertical PRs**.

## Read First (Ground Truth & Rules)
1. Read `AGENTS.md`, `docs/LESSONS.md`, `docs/ui-spec.md`, and `docs/adr/0043-thread-ux-and-unified-artifact-viewer.md`.
2. Read the Deep Research source report `/Users/luka/Downloads/Thread UX & Artifact Viewer.pdf` for implementation details (token values, state machine edge cases, clipboard matrix, QA assertions) while obeying every guardrail in **What NOT to Build** below.
3. Follow `AGENTS.md` Rule 7 & `docs/LESSONS.md`:
   - Check `git log HEAD..origin/main` before inspecting or branching.
   - Never commit, push, or force-push `main`. Work on a `<type>/<slug>` branch off latest `origin/main` with Conventional Commits (`feat(web): ...`, `feat(server): ...`, `feat(qa): ...`).
   - Do **not** push branches or open PRs unless Luka explicitly confirms.
   - Start any headless browser only via `launchChrome` in `ops/qa/cdp.mjs` (or `--use-mock-keychain`); quote globs in `grep`; never use `sed -i`.
   - Note prerequisite for PR 2: `feat/output-copy-and-research-prompts` (commit `23e6388`, which introduced `apps/web/src/utils/outputCopy.ts` and `GET /api/git/file` in `apps/server/src/server.ts`) must be merged into `origin/main`—or cherry-picked/rebased onto your PR 2 branch if still unmerged when you start PR 2.

---

## Delivery Plan: 3 Sequential Vertical PRs

### PR 1 — Flicker-Free Streaming Markdown, Scroll-Intent Lock, Activity Choreography & `content-visibility`
**Branch:** `feat/thread-streaming-scroll-activity` (from `origin/main`)

**In-Scope Files:**
- `apps/web/package.json` (add `marked` and `remend`)
- `apps/web/vite.config.ts` (include `marked` and `remend` in `manualChunks.markdown`)
- `apps/web/src/components/Markdown.tsx`
- `apps/web/src/hooks/useThreadScrollLock.ts` (new)
- `apps/web/src/utils/streamReducer.ts`
- `apps/web/src/components/ThinkingActivityPanel.tsx`
- `apps/web/src/components/MessageList.tsx`
- `apps/web/src/App.tsx` (wire `useThreadScrollLock` + hidden-tab `100ms` rAF fallback + live-streaming props; preserve all existing `LivingBuddy` & `threadSessions` behavior)
- `apps/web/src/styles.css` (grid-row collapse transition, `content-visibility: auto`, reduced-motion rules)
- `apps/web/test/` (unit tests for `Markdown` block splitting / `remend` tail healing / `hub-questions` masking, `streamReducer` `lastEventAt` & tool grouping, and `useThreadScrollLock` intent transitions)

**Requirements:**
1. **Block-Memoized Streaming Markdown (`R2`, `R3`):**
   - Keep `react-markdown` + `remark-gfm` and existing `CodeBlock` / workspace `file://` link buttons / `.md-table` wrapper. Do **not** add a syntax highlighter.
   - Replace `splitMarkdownBlocks`'s 1,500-char heuristic with `marked.lexer(working, { gfm: true })`, mapping non-space tokens to `.raw` slices. Render closed blocks `0 .. N-2` via `MemoMarkdownBlock` keyed by `${turnId}-b-${idx}` (stable keys when `turnId` is `clientKey ?? id`).
   - Run `remend(rawTail, { katex: false })` **only** on the active tail block (`N-1`) while `isStreaming === true`.
   - Keep `maskStreamingHubQuestions` suppression so partial/complete ` ```hub-questions ` JSON never flashes raw; show the quiet `48px` reserved placeholder row (`Preparing structured choices…`) while open.
   - In `App.tsx`'s `scheduleFlush`, keep the foreground `requestAnimationFrame` batcher and bump the `document.visibilityState === "hidden"` fallback timer from `16ms` to `100ms`.
2. **Scroll-Intent Lock State Machine (`R4`):**
   - Extract scroll logic from `App.tsx` (`lines ~1189-1240`) into `apps/web/src/hooks/useThreadScrollLock.ts` (`PINNED`, `DETACHED`, `REANCHORING`).
   - Detach **only** on explicit upward user intent: `wheel` (`deltaY < 0`), `touchmove` dragging content downward (`> 6px`), scrollbar drag away from bottom, or `PageUp` / `ArrowUp` / `Home`. Never detach on programmatic scroll or streaming resize.
   - Re-pin when user scrolls within `<= 28px` of bottom, submits a message, presses `End`, or clicks the floating `Jump to latest` pill (which shows `↓ Streaming…` when active and `↓ Jump to latest` when idle, `>= 44×44px` touch target, inert/hidden when pinned).
   - While `PINNED`, `ResizeObserver` sets `scrollTop = scrollHeight - clientHeight` immediately (no smooth-scroll lag).
   - Provide `preserveAnchorDuringToggle(panelEl, toggleFn)` for pre-Safari-27 WebKit (`!CSS.supports('overflow-anchor', 'auto')`) so collapsing a panel above the viewport adjusts `scrollTop += delta` synchronously. Remove `[overflow-anchor:none]` on `<main>` where appropriate or ensure anchor compensation works cleanly across Chromium and Safari.
3. **Waiting Choreography & Dense Tool Grouping harmonized with `LivingBuddy` (`R1`, `R4`, `R9`):**
   - Do **not** build a second narrator competing with `LivingBuddy.tsx` (`BuddyTimer` + `WhatsHappeningCard`).
   - Track `lastEventAt` (ISO/epoch) on streaming message metadata in `streamReducer.ts` (updated on `run`, `start`, `route`, `thinking`, `tool`, `delta`, `narration`, `todos`, `context`).
   - Inside `ThinkingActivityPanel.tsx`:
     - **Live state:** Show `PhaseTrack` (`Understanding → Planning → Changing → Checking → Done`) while streaming. Add a quiet isolated `1000ms` leaf heartbeat/elapsed line when silent `>= 8s` (`last event Xs ago`) and calm reassurance at `>= 30s` (`Still running — long reasoning or test pass`) without parent re-renders. Keep the bounded `max-h-[240px]` internal scroll area.
     - **Zero-CLS Collapse:** Once visible prose starts flowing for `400ms` (or on run completion if user hasn't manually toggled), collapse the `ThinkingActivityPanel` body smoothly via `display: grid; grid-template-rows: 1fr → 0fr` (`220ms cubic-bezier(0.2, 0, 0, 1)`, `overflow: hidden`) paired with `preserveAnchorDuringToggle`.
     - **Completed Turn Receipt (Tier 1):** Hide the 5-pill `PhaseTrack` once settled (unless errored/user expanded) and show one compact hairline receipt pill (`Thought 28s · 12 tools · 3 files ▸`, plus error/retry cue when failed).
     - **Grouped Action Timeline (Tier 2):** Coalesce consecutive read/search tool items (`Read`, `View`, `Glob`, `Grep`, `LS`, `Find`, `Search`, `git status/diff/log`) into one expandable cluster row (`Inspected N files` with clickable file chips) while keeping state-mutating calls (`Edit`, `Write`, `Bash`/commands) as crisp 1-line rows with status icon and duration.
     - **Lazy Raw Payload Inspector (Tier 3):** Lazy-mount `<pre>` for `outputPreview` only on row click, capped at `80` lines with a `Show full output` toggle.
4. **Native `content-visibility: auto` (`R5` first half):**
   - Apply `content-visibility: auto; contain-intrinsic-size: auto 320px;` on settled `MessageRow` items (`idx < messages.length - 1` and `!isStreamingThis`), explicitly keeping `content-visibility: visible` on the active/last turn.

---

### PR 2 — Unified `ArtifactViewer`, Responsive Side-Pane, Expanded `/api/git/file`, Clipboard v2, Native Swift Bridges & Shortcuts
**Branch:** `feat/unified-artifact-viewer-and-clipboard` (from `origin/main` after PR 1 + `23e6388`)

**In-Scope Files:**
- `apps/server/src/server.ts` & `apps/server/test/gitFile.test.ts`
- `apps/web/src/types.ts` & `apps/web/src/api.ts`
- `apps/web/src/utils/artifacts.ts` (new — `ArtifactRecord` normalizer, heading slugger for TOC, prompt-body frontmatter/preamble stripper, smart default tab picker)
- `apps/web/src/stores/artifactStore.ts` (new — small `useSyncExternalStore` store for `activeArtifact`, `viewerTab`, `desktopPaneWidth`, keeping pane state isolated from `MessageList` / composer)
- `apps/web/src/utils/outputCopy.ts` & `apps/web/test/outputCopy.test.ts` (and `apps/web/test/artifacts.test.ts`)
- `apps/web/src/components/ArtifactViewer.tsx` (new — replaces `OutputPreviewModal.tsx`; remove `OutputPreviewModal.tsx` once all callers migrate)
- `apps/web/src/components/OutputCard.tsx`
- `apps/web/src/components/MessageList.tsx`
- `apps/web/src/components/InspectorPanel.tsx`
- `apps/web/src/App.tsx`
- `apps/ios/LukaHub/AppBridge.swift` & `apps/mac/Sources/main.swift`

**Requirements:**
1. **Expand `GET /api/git/file` (`apps/server/src/server.ts`):**
   - Keep all existing security checks (`resolveSafePath`, `realpath` symlink check inside `targetDir`, reject `.git`/`.hub`/`..`/absolute paths, `2 MB` size cap).
   - Expand beyond `.md`/`.markdown` to safe UTF-8 text/code/markup artifacts (`.html`, `.htm`, `.svg`, `.json`, `.yaml`, `.yml`, `.txt`, `.csv`, `.ts`, `.tsx`, `.js`, `.jsx`, `.css`, `.sh`, `.sql`, `.swift`, `.py`, `.mjs`). Return `{ workspaceId, threadId, path, content, sizeBytes, mimeType }` (or `raw` download mode for binary/images within repo if needed, rejecting binary payloads on text read with `415`/`400`). Add unit tests in `gitFile.test.ts`.
2. **Unified `ArtifactRecord` Model (`R6`):**
   - Normalize ephemeral `RunOutputRecord` (`source: "run-output"`) and workspace files (`source: "workspace-file"`, from `file://` Markdown links or `changedFiles` rows) into one `ArtifactRecord` (`id`, `source`, `kind: "markdown" | "html" | "svg" | "json" | "code" | "image" | "text"`, `title`, `filename`, `relPath?`, `mimeType?`, `sizeBytes?`, `diffStat?`, `outputId?`, `workspaceId`, `threadId?`, `hasDiff?`).
   - Clicking an `OutputCard`, a `file://` link in `Markdown.tsx`, or an individual file row inside `MessageList.tsx`'s `changedFiles` card opens `ArtifactViewer`.
   - Smart default tab on open: `Rendered` for `.md`, `.html`, `.svg`, and images; `Diff` for modified code/JSON (`hasDiff === true`); `Raw` otherwise.
   - Keep `DiffDrawer.tsx` strictly for multi-file Git actions (`Review` button, header diff pill, `Commit`, `Discard`, `Merge into main`, branch rename).
3. **Responsive Unified `ArtifactViewer` & Desktop Layout (`R7`):**
   - **Desktop (`>= 1024px`):** Unified right slot — opening an artifact replaces `InspectorPanel` (never two right panels simultaneously). Render a resizable split-pane with a drag handle (`~48%` thread / `52%` artifact default; min `380px` thread, min `420px` artifact; width persisted in `localStorage`). At `1024–1279px`, auto-collapse `WorkspaceSidebar` to `56px` while the artifact pane is open so the thread remains readable. Pressing `Esc` or closing restores centered thread reading measure and prior sidebar state if auto-collapsed.
   - **Tablet (`768–1023px`):** Right slide-over sheet (`82%` viewport width, soft scrim, click-outside/Esc dismiss).
   - **Phone (`< 768px`, `390px` & `320px`):** Full-height `@radix-ui/react-dialog` bottom sheet (`height: 100dvh`, top grabber, `padding-bottom: env(safe-area-inset-bottom)`) with sticky bottom action bar (`Copy` + `More`), `>= 44×44px` touch targets, zero horizontal overflow.
   - **Viewer Features:** Segmented header switcher (`Rendered | Raw | Diff` — showing `Diff` tab when workspace file has git diff hunks, reusing single-column mobile / desktop diff display); Desktop / Mobile (`390px`) viewport toggle inside `Rendered` for `.html` mockups (sandboxed iframe); collapsible `180px` Markdown heading TOC rail on wide panes (`>= 680px`) and Radix popover `Outline ▾` on narrower panes/mobile whenever `>= 3` `h1–h3` headings exist; Delete action for `run-output` artifacts.
4. **Clipboard v2 & Native Swift Fallback (`R8`):**
   - Upgrade `apps/web/src/utils/outputCopy.ts`:
     - Add bounded 64-entry LRU prefetch cache (`<= 256 KB` auto-prefetch on `OutputCard` mount / `pointerenter` / viewer open).
     - Ensure `navigator.clipboard.write([new ClipboardItem(...)])` is called **synchronously before any `await`** inside click handlers, resolving Promise-wrapped Blobs.
     - Add split Copy menu in `ArtifactViewer`: primary `Copy` (`Copy Raw`, also `Cmd/Ctrl+Shift+C`), plus `▾` popover with `Copy Formatted` (dual `text/html` via `marked.parse` with clean light inline styles + `text/plain` inside one `ClipboardItem`), `Copy Prompt Body` (strips leading YAML `---` frontmatter and pre-separator preamble), `Copy Repo Path` (when `relPath` exists), and `Download`.
     - Gate `Copied ✓` feedback strictly on Promise resolution.
     - Add native fallback: call `window.webkit?.messageHandlers?.lukaApp?.postMessage({ cmd: "copy", text, html })` (iOS) or `window.webkit?.messageHandlers?.lukaMac?.postMessage({ cmd: "copy", text, html })` (macOS) when Web Clipboard API fails/unavailable. If all paths fail, surface a small selectable-text fallback popover with text pre-selected (never lie with `Copied ✓`).
   - Wire `case "copy":` (~15 lines) inside `apps/ios/LukaHub/AppBridge.swift` (`UIPasteboard.general.setItems` supporting plain + HTML with existing host-origin guard) and `apps/mac/Sources/main.swift` (`NSPasteboard.general` supporting `.string` + `.html` with existing localhost guard).
5. **Keyboard Shortcuts (Mac/iPad):**
   - `Cmd+\` (or `Ctrl+\`): toggle the Artifact Side-Pane (open last/latest thread artifact or close active pane).
   - `Cmd+Shift+C` (or `Ctrl+Shift+C`): 1-click copy open artifact (or latest produced copyable artifact in the active thread when none is open).
   - `Esc`: close active Artifact Side-Pane when no modal/popover owns focus.

---

### PR 3 — OKLCH/APCA Token Lift, `DiffDrawer` Contrast Fixes, Headless QA Gates & Research Library Sync
**Branch:** `feat/oklch-apca-tokens-qa-and-ledger` (from `origin/main` after PR 2)

**In-Scope Files:**
- `apps/web/src/styles.css`
- `apps/web/src/components/DiffDrawer.tsx` (fix pre-existing WCAG contrast warnings on `"M"` status pill and disabled `"Discard all"` button)
- `package.json` / `ops/qa/shots.mjs` (add `apca-w3@0.1.9` devDependency + APCA checks alongside existing WCAG 2.1 checks)
- `apps/web/test/qa/` (new deterministic headless QA proof scripts driven by `ops/qa/shots.mjs` / local SSE replay fixture)
- `docs/research/2026-12-09-ux-thread-artifact-viewer/` (created via `npm run research -- add`)
- `docs/research/2026-12-08-strategy-ai-native-blueprint/ledger.md` (update `B14`)
- `docs/research/2026-12-06-strategy-hub-architecture/ledger.md` (update `S33`)
- `STATE.md` (update at session end)

**Requirements:**
1. **OKLCH + APCA Palette Lift (`R11` tokens only):**
   - Migrate light & dark neutral/semantic tokens in `apps/web/src/styles.css` to calibrated `oklch(...)` values using powerless `none` hue on neutrals (`oklch(L 0 none)`), lifting dark `--text-muted` from `#8b8b94` (~Lc −40) to `>= Lc 60` (`oklch(0.775 0 none)` / `#b6b6b6` or equivalent calibrated step) and dark `--text-subtle` / status tokens to pass both WCAG AA and APCA floors.
   - **Preserve Quiet Studio's signature iris accent** (`--accent`, `--accent-fg`, `--accent-soft`) tuned in OKLCH so it passes APCA & WCAG AA on light and dark surfaces.
   - Fix `DiffDrawer.tsx` pre-existing WCAG contrast warnings (`"M"` status pill and disabled `"Discard all"` button) while preserving Quiet Studio tone.
2. **Automated Headless QA Gates:**
   - Extend `ops/qa/shots.mjs` with `apca-w3@0.1.9` verification alongside existing WCAG 2.1 checks (`|Lc| >= 75` for body copy `>= 14px`, `|Lc| >= 60` for fluent metadata, exempting explicitly disabled/placeholder elements).
   - Add deterministic QA scripts (`apps/web/test/qa/`) replaying a local SSE stream fixture (`24`-char chunks at `16ms` + simulated `10s` silent-tool gap) verifying at `1440`, `390`, `320` in light & dark:
     1. **Zero-CLS Gate (`PerformanceObserver`):** `totalCLS < 0.01` across optimistic mount → tool steps → `400ms` collapse → streamed Markdown + `hub-questions` + `ArtifactCard`.
     2. **Closed-Block DOM Stability Gate (`MutationObserver`):** closed `pre` and `table` nodes stay `isConnected === true` with zero removals while 200+ chunks stream into the tail block.
     3. **Scroll-Intent Lock Gate:** upward wheel (`deltaY: -180`) / downward touch swipe keeps `Math.abs(scrollTopAfter - scrollTopBefore) <= 1` while `Jump to latest` is visible; clicking `Jump to latest` re-pins and hides the pill.
     4. **Clipboard Payload & Honesty Gate:** click Copy on an unfetched workspace `.md` artifact and assert `navigator.clipboard.readText()` matches exact Markdown; trigger `Copy Formatted` and assert `ClipboardItem` contains both `text/plain` and `text/html`; stub `navigator.clipboard.write` to reject with `NotAllowedError` and assert UI never shows `Copied ✓` and reveals the selectable fallback popover.
     5. **Overflow & Touch Target Gate:** `document.documentElement.scrollWidth <= window.innerWidth` with `ArtifactViewer` open across `1440`/`390`/`320` and `rect.width >= 44 && rect.height >= 44` on interactive buttons at `390` and `320`.
3. **Research Library Import & Ledger Sync (ADR 0030):**
   - Run:
     ```bash
     npm run research -- add "/Users/luka/Downloads/Thread UX & Artifact Viewer.pdf" \
       --slug ux-thread-artifact-viewer \
       --title "Thread UX/UI, Loading Choreography & Unified Artifact Viewer" \
       --date 2026-12-09
     ```
   - Fill `docs/research/2026-12-09-ux-thread-artifact-viewer/ledger.md` with accurate `built` / `partial` / `open` / `parked` / `rejected` statuses + verified `file#symbol` code refs for `R1`–`R12` and expiring facts.
   - Update `docs/research/2026-12-08-strategy-ai-native-blueprint/ledger.md` (`B14` → `built` with new OKLCH/APCA refs) and `docs/research/2026-12-06-strategy-hub-architecture/ledger.md` (`S33` → `partial` noting `content-visibility: auto` built for threads, diff virtualization parked).
   - Run `npm run research -- check` until it passes with zero errors.

---

## Explicit What NOT to Build Guardrails
- **Do NOT install `oxlint` or `@evilmartians/design-lint`** (`eslint.config.mjs` already covers lint; zero Tailwind palette-class drift exists).
- **Do NOT enable React Compiler 1.0** or add Babel compilation to `vite.config.ts`.
- **Do NOT perform a full `App.tsx` `ThreadComposer` / `threadStore` rewrite (`R10`)** in these PRs; only extract `useThreadScrollLock.ts` and `artifactStore.ts`.
- **Do NOT install `@tanstack/react-virtual`** or virtualize diffs/threads (`S33` diff virtualization stays parked until real >500-line diff profiling demands it).
- **Do NOT build `R12` (Handoff Seam Divider & Composer Switch Preview)**; it stays parked until the companion *Seamless Agent Switching* work locks the backend `Delta Sync` vs. `Fresh Brief` schema.
- **Do NOT adopt Lexical, ProseMirror, TipTap, MDXEditor, or swap `react-markdown` for `streamdown`.**
- **Do NOT add fake progress percentages, optimistic ETAs, glowing AI shimmer overlays, or a second narrator competing with `LivingBuddy`.**

---

## Verification Gates (Required After Final Edits on Every PR)
1. **Static & Unit Checks:**
   ```bash
   export PATH="$HOME/.local/bin:$PATH"
   LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 npm run typecheck
   npm run lint
   LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 npm test
   npm run build
   ```
   *(If `npm run research -- check` is separate from `npm test`, run it explicitly in PR 3.)*
2. **Native Shell Checks (PR 2):**
   - Run `npm run build:mac` (or `swift build` in `apps/mac`) and verify `apps/ios` compiles (`xcodebuild` if available on host; if simulator SDK is unavailable, report exact status without claiming it ran).
3. **Visual & Runtime Browser QA (`ops/qa/shots.mjs`):**
   - Run `node ops/qa/shots.mjs --route "/" --route "/thread" --widths 1440,390,320 --themes light,dark` and inspect screenshots/audits (including open `ArtifactViewer` and `DiffDrawer` states in PR 2/3, plus all 5 PR 3 runtime QA gates).
4. **Handoff:**
   - Update `STATE.md` at session end and present concise verification results + exact `git push` / `gh pr create` commands if push permissions are gated.
```
