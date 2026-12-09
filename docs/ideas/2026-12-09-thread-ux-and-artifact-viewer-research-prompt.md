# Thread UX/UI, Loading Choreography & Unified Artifact Viewer: Deep Research Prompt

- Date: 2026-12-09
- Agent: Antigravity
- Status: Ready to run. Add the report with `npm run research -- add` and fill its ledger (`docs/research/README.md`); decisions go in a new ADR.
- Based on: Codebase audit of `apps/web/src/components/{MessageList,OutputPreviewModal,OutputCard,ThinkingActivityPanel,Markdown,DiffDrawer}.tsx` & `apps/web/src/utils/streamReducer.ts`, ADRs 0004/0016/0018/0023/0029/0030, and `npm run research -- brief`.

## Prompt (copy everything below the line)

---

# Research task: state-of-the-art AI thread UX/UI, TTFT & loading choreography, flicker-free streaming markdown, and a unified artifact/file viewer

You have no prior context. Everything you need is below. Research the current state of the art (today is December 2026; prefer 2025–2026 primary sources) and design the most premium, calm, responsive thread and artifact UX for my situation.

## 1. What I want & goal metric

I am a solo developer using a personal AI hub daily to brainstorm, plan, and run coding agents across desktop, iPad, and iPhone. I want the **in-thread reading, waiting, steering, and file-copying experience** to feel noticeably calmer, faster, and higher-craft than mainstream AI chat apps—no janky loading spinners, no layout jumps while Markdown streams in, no cluttered log dumps, and effortless one-click reuse of every file an agent produces.

**Target goal metrics:**
- **Perceived speed & calm:** Instant send feedback (`<16 ms`), unambiguous non-anxious status during long 5–60s silent thinking/tool spans, and zero layout shift (`CLS = 0`) as thinking transitions into streamed text, tool receipts, and interactive question cards.
- **Flicker-free streaming:** 60 fps on desktop and mobile WebViews with zero code-block/table re-mount flicker and zero scroll-hijacking when the user scrolls up to read earlier messages.
- **1-click artifact ergonomics:** Every file produced in a thread—whether an ephemeral run output (`.md`, `.html`, `.svg`, `.json`) or an agent-created repository file (`.md` plans, research prompts, specs)—opens in a unified viewer with rock-solid **one-click Copy** across macOS WebView, desktop browsers, iPad Safari, and iOS `WKWebView`.

## 2. How the system works today (verified baseline)

- **Stack & surfaces:** React 19 + Vite + Tailwind CSS v4 web app ("Quiet Studio" monochrome aesthetic), wrapped in a native macOS WebView app and a native iOS `WKWebView` app reached over a private Tailscale HTTPS network. Tested via a headless Chrome QA kit at `1440 px`, `390 px`, and `320 px` in light and dark themes with automated console, HTTP, horizontal overflow, and WCAG AA contrast checks.
- **Current thread UI:**
  - User bubbles + agent replies rendered via `react-markdown` + `remark-gfm`, collapsible `ThinkingActivityPanel` (up to 200 live thinking/tool items, auto-expanded while streaming), structured interactive `hub-questions` choice cards, `RunSummaryCard`, `RunErrorCard`, pixel-art companion sprite, and inline `OutputCard`s.
  - Streaming arrives via SSE (`fetch` + `ReadableStream`) through a shared `streamReducer`, with per-thread background stream state.
- **Specific UX/UI gaps today:**
  1. **TTFT & silent-wait choreography:** While waiting for first text output from a CLI session (`claude -p` or `agy -p`), thinking/tool phases can sit silently for 5–45s or shift layout when the answer, output cards, or interactive question blocks finalize.
  2. **Fragmented produced-file experience:** Files written to the run's outputs directory appear as `OutputCard`s and open in `OutputPreviewModal` (which only had Download/Delete), whereas `.md` files created directly inside the git repository (e.g., plans, ADRs, research prompts) render as raw file links that open in `DiffDrawer` (a code diff view) instead of a clean rendered document viewer with one-click copy.
  3. **Scroll, rendering & state weight:** Root `App.tsx` is still ~4,400 lines with composer state near the root; long threads and large diffs are not yet virtualized; OKLCH + APCA perceptual contrast tokens are only partially adopted (`B14`).
  4. **Multi-agent visibility:** A companion architecture workstream is adding zero-latency mid-thread switching (`Antigravity ↔ Claude` with Delta Sync vs Fresh Brief); the thread timeline needs a calm, inspectable **Handoff Seam** UI so switches are transparent without visual noise.

## 3. Decided priorities & hypotheses to challenge

I want this report to go deep on two core priorities plus the cross-agent seam:

### Priority 1: TTFT & Loading Choreography + Flicker-Free Streaming Markdown
- **Send-to-First-Token choreography (0–500 ms and 5–60s):** Optimistic turn mount, deterministic real phase progression (`Connecting → Syncing handoff → Thinking → Reading/Editing → Verifying → Drafting`), honest quiet stall/heartbeat cues without fake percentage bars, and smooth height/opacity transitions when thinking collapses into the answer.
- **Flicker-free streaming Markdown & scroll physics:** Block-level memoization / incremental Markdown parsing (handling unclosed code fences, incomplete GFM tables, nested lists, and inline `hub-questions` stripping cleanly without visual pops), `requestAnimationFrame` token batching, strict user-scroll-intent locking + floating "Jump to latest", and compatibility with React 19 + React Compiler.

### Priority 2: Unified Artifact & Produced-File Viewer with One-Click Copy
- **One coherent model for ALL produced files:** Unify ephemeral run outputs and workspace-created `.md`/`.html`/`.svg`/code/image files behind one inline card & viewer pattern (desktop split-pane or spacious sheet vs iPhone full-height sheet).
- **One-click Copy that never fails:** Instant copy button directly on inline cards AND inside the viewer header, supporting **Copy Raw Markdown**, **Copy Formatted Text** (rich HTML + plain text via `ClipboardItem`), and **Copy Path**, specifically hardened for Safari & iOS `WKWebView` async user-gesture clipboard restrictions (`ClipboardItem` with Promise blobs vs fallback).
- **Document ergonomics:** Rendered / Raw Source / Git Diff view switcher, collapsible heading outline (TOC) for long `.md` prompts/reports, quick export shortcuts (e.g., *Copy full prompt*, *Copy for external bot*), and zero-clutter visual polish.

### Cross-Link: In-Thread Handoff Seam & Composer Switch Preview
- Design a compact, collapsible `Antigravity → Claude` divider (showing sync mode—*Delta Sync* vs *Fresh Brief*—token count, and click-to-inspect/edit handoff summary) plus a low-friction composer switch indicator.

### Hypotheses to challenge rigorously
1. Does **block-level memoization + incomplete-syntax buffering** (e.g., Vercel Streamdown-style token healing or remark block splitting) eliminate streaming jitter with minimal bundle cost compared to heavy rich-text editors (Lexical/ProseMirror)?
2. On desktop (`1440 px`), does a **resizable side-by-side Artifact Drawer/Pane** beat a centered modal (`Dialog`) when iterating on `.md` prompts, plans, and HTML mockups alongside the conversation?
3. What clipboard API pattern actually works **100% reliably** when clicking Copy on a file whose full text hasn't been fetched yet inside iOS `WKWebView` and Safari?

## 4. What earlier research already covered (context & boundaries)

### Already built (do NOT re-recommend)
- Calm 4-filter Attention Inbox on Home
- Queueing follow-ups while a run is working, and collapsing tool activity (`ThinkingActivityPanel`)
- Phone dynamic viewport height and safe areas, plus native macOS WebView and iOS `WKWebView` shells
- Route/modal bundle splitting and chunk recovery after self-update
- Automated headless Chrome QA screenshot & contrast audit (`1440 / 390 / 320` light/dark)
- Interactive `hub-questions` multiple-choice cards and desktop/mobile mockup viewport toggle

### Partly built (deeper architecture welcome on the missing pieces)
- **OKLCH palette with contrast checks, calm streaming, and one-column diffs on phones (`B14`):** Missing the OKLCH token palette + APCA perceptual contrast verification (WCAG 2.1 AA contrast checks already run in QA).
- **Split the root `App.tsx` (~4,400 lines), keep composer state local, and enable React Compiler:** Still pending; explain how the streaming markdown + artifact viewer cleanly decouples from root re-renders.
- **Design token contract check:** Missing an automated check that rejects off-spec token values.

### Open (suggested before, not decided yet — evaluate clearly)
- **Virtualizing long streams and large diffs:** Assess CSS `content-visibility: auto` vs `@tanstack/react-virtual` (especially impact on Ctrl/Cmd+F find-in-page, dynamic-height streaming blocks, and scroll anchoring).

### Rejected (do NOT re-suggest without strong new evidence)
- An in-browser code editor (pair with real editors instead; viewer should support Read / Raw / Diff / Copy, not full IDE editing)
- Rebuilding the mascot in Rive (free-plan watermark; pixel TS renderer stays)
- Heavy agent/UI frameworks or enterprise multi-user/telemetry bloat

### Facts to re-check (verify against current December 2026 primary sources)
- WebKit / Safari and iOS `WKWebView` async `navigator.clipboard.write([new ClipboardItem(...)])` Promise-blob support and user-gesture timeout behavior (as of late 2026).
- Current React 19 + `react-markdown` / `Streamdown` / incremental Markdown streaming benchmarks and bundle sizes (as of late 2026).
- Browser support and scroll-anchoring behavior for CSS `content-visibility: auto` + `overflow-anchor` vs virtualizers in WebKit (macOS/iOS) and Chromium (as of late 2026).

## 5. Constraints

- **Tech stack:** React 19, Vite, Tailwind CSS v4, TypeScript, Radix primitives already in repo (`@radix-ui/react-dialog`, `@radix-ui/react-popover`), Lucide icons. Keep new dependencies tiny, well-maintained, and justified.
- **Targets & accessibility:** macOS WebView, Chromium/Safari desktop (`1440 px`), iPad split/portrait, and iPhone `WKWebView` (`390 px` / `320 px`) over Tailscale; dark and light themes; WCAG AA + APCA contrast; full `prefers-reduced-motion` compliance; `>=44 px` touch targets on touch devices.
- **Aesthetic:** "Quiet Studio" monochrome craft—high typographic discipline, generous whitespace, hairline borders, crisp tabular numbers, subtle status cues—zero neon gradients, zero fake AI shimmer slop, zero noisy chrome.
- **Testability:** Must be verifiable via deterministic unit tests and headless Chromium QA assertions (CLS, overflow, contrast, DOM node stability, clipboard behavior).

## 6. Prioritized research questions

### A. TTFT, Silent-Wait & Streaming Choreography
1. How do the highest-craft 2025–2026 AI products (Claude.ai, Cursor, Linear, ChatGPT, Perplexity, Raycast, Zed) choreograph the **three wait regimes**: `0–300 ms` (optimistic ack), `0.3–8 s` (model TTFT / reasoning start), and `8–60 s` (multi-tool silence)?
2. What visual patterns communicate **real liveness and progress** during long silent CLI tool turns without inducing anxiety, wasting vertical space, or using dishonest fake progress bars?
3. How should the UI transition cleanly from **Thinking/Tools → Streaming Text → Trailing Metadata (`hub-questions`, `RunSummaryCard`, `OutputCard`)** with `CLS = 0` (zero vertical jump or button-shift under the user's cursor/thumb)?

### B. Flicker-Free Streaming Markdown & Scroll Physics
4. Compare the leading 2026 React 19 patterns for streaming Markdown:
   - Memoizing completed top-level AST/blocks while re-parsing only the active tail block,
   - Token/syntax healing for unclosed code fences, incomplete tables, and partial links (e.g., Streamdown-style approaches),
   - `requestAnimationFrame` / transition-batching cadence on fast SSE bursts vs slow token streams.
   Give concrete latency, bundle-size, and flicker-prevention trade-offs.
5. What is the cleanest **scroll-intent state machine** for chat threads (auto-follow when pinned at bottom, instant disengage on wheel/touch-up/scrollbar drag, floating "Jump to latest" pill with unread-activity hint, zero jump when collapsing/expanding `ThinkingActivityPanel` above the viewport)?
6. For long threads (50–200+ turns) and large diffs, compare CSS `content-visibility: auto` + `contain-intrinsic-size` against `@tanstack/react-virtual` in WebKit (`WKWebView`) and Chromium—specifically around dynamic height changes, text selection across turns, and browser `Cmd+F`.

### C. Unified Artifact & Produced-File Viewer + One-Click Copy
7. Design the **Unified Artifact / File UX** covering both ephemeral run outputs and agent-created workspace files (`.md`, `.html`, `.svg`, `.json`, images, code):
   - Inline thread card anatomy (compact vs rich preview, quick copy right on the card, open in viewer),
   - Viewer layout across viewports: resizable desktop side-pane (read chat + inspect/copy file side by side) vs tablet/phone sheet,
   - Multi-mode viewer tabs (`Rendered`, `Raw`, `Diff`) + auto-generated heading TOC for long `.md` documents + quick action bar (*Copy Markdown*, *Copy Rich Text*, *Copy Path*, *Download*).
8. Document the exact **Safari & iOS `WKWebView` Clipboard Matrix**: when `navigator.clipboard.write([new ClipboardItem({ "text/plain": promise })])` succeeds vs fails over Tailscale HTTPS or local WebViews, how pre-fetching vs Promise-wrapped `Blob` vs synchronous `execCommand` fallback behaves, and how to handle rich Markdown → HTML + plain text dual-format copy cleanly.

### D. Dense Agent Feedback & Multi-Agent Handoff Seam UI
9. How should dense agent execution feedback (20–200 tool calls, file chips, diff stats, verification/QA receipts, interrupted/error states) be grouped and summarized so a thread remains effortless to skim?
10. Design the **Handoff Seam UI** (matching companion Report 1): how should an `Antigravity → Claude` switch look in the timeline (compact hairline divider vs subtle pill, *Delta Sync* vs *Fresh Brief* badge, token count, expandable/editable handoff summary, and composer pre-send switch preview)?

### E. Visual Craft, OKLCH/APCA Tokens & Automated UX QA
11. Provide a concrete **OKLCH + APCA token strategy** tailored to a monochrome "Quiet Studio" palette (surface elevation steps, hairlines, muted metadata, code blocks, semantic status accents) that guarantees crisp legibility on both Apple Retina displays and dim/bright mobile screens.
12. What **automated headless browser checks** (extendable into an existing Playwright/CDP QA script) catch streaming flicker, layout shift (`PerformanceObserver` CLS), broken scroll-lock, and clipboard regressions before code ships?

### F. React 19 Architecture & Perf Budgets
13. How should streaming state, markdown block caches, and the artifact viewer be structured cleanly to decouple them from a monolithic root `App.tsx` (enabling React Compiler and zero unnecessary re-renders of older turns or the composer)?

### Starting leads (verify primary sources; find newer/better work)
Vercel Streamdown & AI SDK streaming UI architecture; Anthropic Claude Artifacts & thinking-block transitions; Linear UI craft, animation timing & keyboard-first drawers; Cursor / Zed / Ghostty / Raycast inspector & file-preview patterns; WebKit blog & W3C Async Clipboard API (`ClipboardItem` with Promises); Myndex / APCA contrast specification & Tailwind v4 OKLCH patterns; `content-visibility: auto` WebKit/Chromium behavior.

## 7. How to report back

1. **Answer first** (max 1 page): the top 4 architectural/UX upgrades with the highest perceived-quality payoff, desktop vs mobile layout verdict for the Unified Artifact Viewer, and target performance budgets (TTFT ack, frame budget, CLS).
2. **Interaction & visual spec** for the 4 core surfaces: (a) Waiting/TTFT & silent-tool choreography, (b) Flicker-free streaming Markdown & scroll state machine, (c) Unified Artifact/File Viewer + 1-click Copy menu, (d) Multi-agent Handoff Seam divider & composer preview.
3. **Reference React 19 code patterns:** (a) block-memoized streaming Markdown renderer + RAF batcher, (b) Safari/`WKWebView`-hardened multi-format `copyArtifact` helper, (c) scroll-intent lock hook.
4. **OKLCH/APCA token & motion table:** exact light/dark surface, hairline, text, and motion timing guidelines (`prefers-reduced-motion` safe).
5. **Automated QA spec:** concrete CDP/browser assertions for CLS, scroll pinning, overflow, contrast, and copy feedback.
6. **Phased rollout:** 1–2 day slices ordered by immediate daily payoff.
7. **What NOT to build** (and why).
8. **Fact re-check & evidence table:** re-verify Section 4 facts with dates and primary links; mark vendor claims vs independent measurements; never invent URLs.

Number every recommendation (`R1, R2, …`), one change each, so it can be tracked. For each recommendation, include:
- **What it saves or protects**
- **Build effort**
- **Smallest version worth building**
- **Codebase verification question** (one concrete question answerable by reading the code, e.g., `"Does X already do Y?"`)
