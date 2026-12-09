# Seamless Mid-Thread Agent Switching (Antigravity ↔ Claude): Deep Research Prompt

- Date: 2026-12-09
- Agent: Antigravity
- Status: Ready to run. Add the report with `npm run research -- add` and fill its ledger (`docs/research/README.md`); decisions go in a new ADR.
- Based on: Codebase audit of `apps/server/src/server.ts` & `apps/server/src/compact.ts`, ADRs 0012/0013/0024/0030, and `npm run research -- brief`.

## Prompt (copy everything below the line)

---

# Research task: seamless, zero-latency mid-thread switching between heterogeneous CLI coding agents (Antigravity ↔ Claude)

You have no prior context. Everything you need is below. Research the current state of the art (today is December 2026; prefer 2025–2026 primary sources) and design the best architecture for my situation.

## 1. What I want & goal metric

I am a solo developer with a personal AI hub that runs coding and brainstorming agents from one web/native UI against my git repositories. I split my work across two primary CLI coding agents:
- **Claude Code CLI** (`claude -p`, personal subscription): strong at UI/UX design, architecture, critique, and brainstorming.
- **Google Antigravity CLI** (`agy -p`, up to three personal Google AI Pro accounts): primary heavy coding and repo-wide implementation engine.

I want to switch seamlessly between Antigravity and Claude **mid-session, inside the exact same thread and git worktree**—for example `Antigravity → Claude`, `Claude → Antigravity`, and multi-hop round-trips (`Antigravity → Claude → Antigravity → Claude`)—without amnesia, without the incoming agent wasting tokens re-reading files or re-asking answered questions, and without waiting 5–15 seconds for a blocking summarization spinner whenever I switch.

**Target goal metric:** Maximize **First-Turn Continuity Score** (incoming agent immediately acts on locked decisions, edited files, and verification state with zero redundant reads or re-asked questions) per **extra token/quota spent** and per **millisecond of switch latency** (target: `0 ms` blocking wait at switch time).

## 2. How the system works today (verified baseline)

- **Stack:** TypeScript monorepo — Hono server on Node 22, built-in `node:sqlite` (WAL mode, immediate write transactions), React + Vite web UI wrapped in native macOS and iPhone apps over a private Tailscale network, and plain Markdown in git as shared project memory (`AGENTS.md`, `STATE.md`, decisions, lessons).
- **Agent execution:** Unmodified official CLIs only (`claude -p --resume <sessionId>` and `agy -p --output-format stream-json --conversation <id>`). No paid API keys; personal subscriptions only. Both agents operate on the same thread's git worktree and share the same SQLite `messages` timeline and `run_outputs` artifacts.
- **Planned local worker hardware:** An always-on 16 GB Mac mini (M6) running `llama-server` with a resident `Qwen3.5-9B` model (no tools, closed JSON schema validation) for background triage/dispatch tasks; my laptop runs the hub when away from the mini.
- **Existing schema & primitives:**
  - `threads` table already stores `agent_sessions_json` (per-agent CLI session IDs), `agent_context_usage_json`, `thread_kind`, and `participants_json`.
  - Prompt construction already enforces **static-first KV-cache prefix ordering** (shared workspace rules/context first, dynamic per-turn handoff/deltas last).
  - Structured user choices are captured via fenced `hub-questions` cards and persisted as explicit answers in the thread.
  - Per-run artifacts (reports, mockups, screenshots) are indexed in dedicated run output folders.
- **Why mid-thread switching breaks or feels rough today:**
  1. **Lossy fallback on normal composer switches:** When switching to an agent that has no saved CLI session in the thread, the server injects `buildPriorThreadContext`, which clips the last 12 messages to 500 characters each (`4,000` characters total) and drops tool outputs, file diffs, code snippets, and verification receipts.
  2. **The `A → B → A` round-trip blind spot:** Because `agentSessions` retains Agent A's previous CLI session ID (`resumedSession = true`), switching from `Antigravity → Claude` and then back to `Antigravity` resumes Antigravity's old CLI conversation **without injecting any prior-thread context**. Antigravity wakes up completely blind to everything Claude just said, decided, or modified in the worktree.
  3. **Blocking, cache-destroying capacity switch:** The explicit capacity-switch path runs a synchronous LLM compaction call (last 24 messages clipped to 800 chars, max 2,200-char summary) and wipes the incoming agent's saved session ID. That causes a 5–15 second switch freeze, burns interactive quota, loses fine-grained details, and discards warm CLI prompt caches.

## 3. Decided design direction & hypotheses to challenge

I want this report to go deep on two tightly integrated priorities, and challenge every assumption:

### Priority 1: Deterministic Living Handoff Ledger + Async Local `Qwen3.5-9B` + File Pointers
- **Zero blocking wait at switch time:** Instead of summarizing only when the user clicks "Switch agent", maintain a **Living Handoff Ledger** asynchronously after each turn completes.
- **Hybrid split:**
  - *Deterministic extraction (0 tokens, exact truth):* git status / diff stat since thread start and per turn, exact file paths + line ranges touched, symbol names changed, answered interactive decision cards (`hub-questions`), test/lint/build/QA outcomes, errors, and produced output file paths.
  - *Async semantic synthesis:* A background pass (running on the 16 GB Mac mini's `Qwen3.5-9B` via `llama-server` with grammar-constrained JSON and zero tools, or a clean deterministic/fast-cloud fallback when the local server is unavailable) updates the concise narrative fields: Current Goal, Active Hypothesis, Locked Decisions, Open Questions, and Rejected Approaches.
- **Filesystem-backed progressive disclosure:** Write full verbatim turn transcripts, large tool outputs (>4 KB), and full git patches to deterministic files inside the hub/run directory, and include compact **file pointers** inside the handoff ledger so the incoming agent reads exact code/logs only on demand instead of bloating every turn's prompt.

### Priority 2: Per-Agent Session Cursor & Delta Sync (`A → B → A` Round-Trips)
- Track a **per-agent cursor** alongside each saved CLI session ID (e.g., `lastSeenMessageId`, `lastSeenTurnSeq`, `lastSeenTreeHash` / git HEAD+worktree fingerprint).
- **First visit (`A → B`):** `B` starts a fresh CLI session with static-first workspace prefix + the **Living Handoff Ledger** (~800–1,500 tokens) + file pointers.
- **Return visit (`A → B → A`):** Instead of wiping `A`'s session or blindly resuming `A` with zero context, resume `A`'s warm CLI session (preserving `A`'s KV cache!) and inject **only a Delta Patch** covering the user turns, `B` turns, answered decisions, and git diff changes since `A`'s cursor—falling back to a fresh session + full Living Ledger only if `A`'s session expired, was compacted, or the delta exceeds a threshold.

### Hypotheses to challenge rigorously
1. When does **resuming Agent A + injecting a Delta Patch** genuinely beat **starting a fresh session with the Living Ledger** in reasoning accuracy, KV-cache hit rate, and total token quota—and at what delta size or worktree divergence should we force a fresh session instead?
2. Can a 9B local model (`Qwen3.5-9B`) reliably maintain an incremental structured handoff ledger across 10+ multi-agent switches without gradual "telephone-game" drift or hallucinated file symbols—or should the local model write *append-only turn deltas* while deterministic code maintains the canonical state?
3. How much of the handoff can be 100% deterministic (no LLM at all) while still giving Claude and Antigravity seamless conversational continuity?

## 4. What earlier research already covered (context & boundaries)

### Already built (do NOT re-recommend)
- Static-first prompt prefix ordering (`KV-cache prefix stability`)
- No blocking model call at the end of an interactive turn
- Deterministic, quota-aware model/account router (no trained/model-based router)
- `thread_kind` and `participants_json` columns in SQLite
- SQLite WAL mode, `busy_timeout`, immediate write transactions, covering indexes
- Per-agent CLI session IDs (`--resume`, `--conversation`) with automatic stale-session clear and crash recovery checkpoints
- Repo-owned plain-Markdown memory (`AGENTS.md`, `STATE.md`, decisions, lessons) with zero extra prefix injection when a repo has `AGENTS.md`

### Partly built (deeper architecture welcome on the missing pieces)
- Short handoff brief and cross-model diff review (`S22`): exists for capacity switches and auto-run pre-merge review; missing seamless mid-thread normal switching and one-click cross-model review in normal threads.
- Masking old tool outputs and offloading >4 KB outputs to files (`B06`): note that `claude` and `agy` CLIs own their internal conversation transcripts on `--resume` / `--conversation`, so evaluate what the hub can actually control vs what only applies at handoff boundaries.
- Resident `Qwen3.5-9B` behind a configurable background provider: parked until Mac mini Phase 2 — specify the exact interface and graceful degradation for laptop-only use.

### Rejected (do NOT re-suggest without strong new evidence)
- Vector databases, semantic/RAG retrieval over threads, or knowledge graphs
- Agent frameworks (LangGraph, CrewAI, OpenClaw) or MCP server sprawl
- Full event sourcing of every run event
- Ollama as the local runtime (use `llama-server`)
- Nightly memory consolidation jobs or Slack-style autonomous agent-to-agent chat channels
- Cloud microVMs or sandboxing agents away from the local repo

### Facts to re-check (verify against current December 2026 primary sources)
- `claude -p` draws from personal plan limits when signed in with the plan (as of 2026-10-30); check current `--resume`, `--fork-session`, `--append-system-prompt`, and session JSON/transcript export flags.
- `agy -p --output-format stream-json` reports step and cumulative usage, supports `--conversation`, and documents an agent protocol server for outside clients (as of 2026-12-06 / 2026-12-09).
- Best resident model on a 16 GB Apple Silicon Mac is `Qwen3.5-9B` (with `Gemma 4 12B` second), and `llama-server` is steadier than Ollama for unattended structured output (as of 2026-12-07).
- Competing multi-agent tools (Happy, Emdash, Zed, Conductor) still lack shared cross-provider thread handoff state (as of 2026-12-06).

## 5. Constraints

- **Personal subscriptions & unmodified CLIs only:** No paid API keys for Claude/Gemini; all turns must run through unmodified `claude` and `agy` CLIs (with up to three Google accounts, user-confirmed switches only).
- **Small, boring, maintainable TypeScript:** Fits Node 22 + Hono + `node:sqlite` + React; built and maintained by one developer beside a day job.
- **16 GB Mac mini ceiling:** Any local model must share 16 GB unified memory comfortably with Node, SQLite, headless Chrome QA, and macOS (so low RAM footprint, fast inference, zero OOM risk, and non-blocking execution).
- **Prompt-injection safety:** Untrusted text inside tool outputs, web fetches, or repo issues can enter the thread; local summarization must use zero tools, strict closed schemas, and structural delimiters so untrusted text cannot hijack the handoff ledger.
- **Cross-link to UX:** The handoff architecture must expose clean metadata (sync mode, token budget, editable brief/delta, provenance) for an inspectable in-thread Handoff Seam UI (researched in a companion UX report).

## 6. Prioritized research questions

### A. Living Handoff Ledger & Hybrid Compilation
1. What is the optimal **schema and token budget** (e.g., 600 vs 1,200 vs 2,000 tokens) for a cross-model coding/brainstorming handoff ledger? Which fields prevent amnesia most effectively (e.g., Goal, Non-Goals, Locked Decisions, Rejected Attempts, Active Hypothesis, Exact Modified Files/Symbols, Verification Truth, Next Action)?
2. How do we split **deterministic state** (extracted directly from git, tool events, `hub-questions` answers, and test outputs) from **LLM-synthesized state** so incremental updates across 10+ switches never suffer telephone-game drift or hallucinated symbol/file claims?
3. Compare **append-only per-turn semantic deltas** merged by deterministic code vs **rewriting a single rolling summary** (including ACE-style incremental deltas, arXiv 2510.04618).

### B. Per-Agent Session Cursors, Delta Sync & KV-Cache Mechanics
4. How do `claude -p --resume <id>` and `agy -p --conversation <id>` actually manage their internal context windows and server-side KV caches when a new user message arrives after worktree files were edited externally by another agent? Does external file mutation invalidate tool-read assumptions in Agent A's resumed context, and how should the Delta Patch explicitly declare invalidated file reads (`git diff --name-status` since A's cursor)?
5. Define the exact **decision rule / threshold** for `Resume A + Delta Patch` vs `Fresh Session + Full Living Ledger` (e.g., based on delta token count, % context window remaining, number of intervening turns/files changed, or elapsed time).
6. How should **mid-thread git commits, branch renames, worktree resets, or aborted/errored turns** update per-agent cursors so an agent never sees phantom diffs or misses committed changes made by the other agent?

### C. Filesystem-Backed Progressive Disclosure & Quota Optimization
7. What is the cleanest **file-pointer protocol** (directory layout, index manifest, chunked/line-numbered transcript + patch files) that both Claude Code and Antigravity reliably understand without wasting 3–5 exploratory tool calls?
8. What measurable **token and quota savings** come from passing a 1,000-token Living Ledger + file pointers instead of raw transcript replay, and how do we prevent the incoming agent from reflexively re-reading the entire workspace or entire transcript file?
9. Since unmodified CLIs own their internal transcripts on `--resume`, where can observation masking / tool-output offloading (ledger item `B06`) actually be applied cleanly (e.g., handoff artifacts, resumed-fresh transcripts, `agy` protocol server vs CLI flags)?

### D. Local `Qwen3.5-9B` Background Worker Engineering
10. For a 16 GB Apple Silicon Mac mini running `llama-server`: recommend exact quantization (e.g., Q4_K_M / Q5_K_M / Q8 KV), context cap, grammar/GBNF or JSON-schema enforcement, expected latency per turn-delta extraction, and memory coexistence alongside Node + Chrome.
11. How should the background handoff pipeline behave when: (a) the user switches agents **immediately** (within 500 ms) before the async local pass finishes, (b) the Mac mini is offline / laptop-only mode is active, or (c) `Qwen3.5-9B` outputs malformed or low-confidence JSON?
12. What specific prompt-injection guards are needed when `Qwen3.5-9B` summarizes turns that contain untrusted repo/web text?

### E. Intent-Aware Handoff Modes & Cross-Model Critique
13. Should handoffs adapt automatically based on **switch intent**—e.g.:
    - *Continue / Execute* (Claude brainstorm → Antigravity codes),
    - *Review / Critique* (Antigravity coded → Claude reviews diff skeptically without anchoring on Antigravity's excuses!),
    - *Unstick / Debug* (Agent A hit an error or loop → Agent B gets failure trace + rejected approaches so it doesn't repeat them)?
    Show how each mode alters the injected handoff framing.
14. What exact data contract should the server persist and emit over SSE so the UI can render a calm, inspectable **Handoff Seam** divider (and allow the user to tweak or override what gets handed off before sending)?

### F. Handoff Fidelity Evaluation & CLI Capability Check
15. Design a lightweight, deterministic **Handoff Fidelity Eval** using 10–20 recorded real multi-turn threads (replayed offline): what metrics (e.g., Decision Retention, Redundant-Read Count, File-Diff Awareness, Hallucinated-State Rate, First-Turn Token Cost) reliably prove the new handoff beats `buildPriorThreadContext` and blocking compaction?
16. Check current `claude` CLI and `agy` CLI capabilities (late 2026): does `agy` protocol server or `claude --fork-session` / session export unlock cleaner session inspection, forked sub-branches, or zero-overhead transcript access?

### Starting leads (verify primary sources; find newer/better work)
Anthropic's *Effective Context Engineering for AI Agents* and long-running agent harnesses; Factory.ai's context compression / structured handoff evaluation; JetBrains Research & SWE-agent observation masking; Amp / Claude Code / Codex CLI compaction and subagent handoff patterns; MemGPT / Letta memory blocks; Agentic Context Engineering (ACE, arXiv 2510.04618); `llama.cpp` `llama-server` GBNF/JSON-schema decoding benchmarks on Apple Silicon M-series; official `claude` CLI and `agy` CLI references.

## 7. How to report back

1. **Answer first** (max 1 page): the recommended end-to-end switching architecture, the 3 highest-leverage changes, your verdict on `Resume + Delta` vs `Fresh + Living Ledger`, and expected latency & quota impact.
2. **Architecture & data model:** concise text diagram of turn lifecycle → async handoff pipeline → switch/resume router, plus exact SQLite columns/tables and on-disk pointer layout.
3. **Schemas & prompts:** exact JSON schema for the **Living Handoff Ledger** and **Delta Patch**, plus the constrained `Qwen3.5-9B` delta-extraction prompt and intent-mode framing templates (*Continue*, *Critique*, *Unstick*).
4. **Decision matrix & edge cases:** exact rule for `Resume + Delta` vs `Fresh + Ledger`, immediate-switch race handling, laptop-only fallback, and git mutation/revert handling.
5. **Handoff Fidelity Eval plan:** runnable with ~15 recorded threads, exact scoring rubric and pass criteria.
6. **Phased rollout:** 1–2 day slices, starting with the highest-value slice (fixing `A → B → A` delta sync + deterministic ledger before adding local `Qwen3.5-9B`).
7. **What NOT to build** (and why).
8. **Fact re-check & evidence table:** re-verify all facts from Section 4 with dates and primary links; mark vendor claims vs independent measurements; never invent URLs.

Number every recommendation (`R1, R2, …`), one change each, so it can be tracked. For each recommendation, include:
- **What it saves or protects**
- **Build effort**
- **Smallest version worth building**
- **Codebase verification question** (one concrete question answerable by reading the code, e.g., `"Does X already do Y?"`)
