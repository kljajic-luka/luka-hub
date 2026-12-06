# 0012. Smart Capacity Switcher & Single-Key Overflow

- Date: 2026-12-06
- Status: Accepted, implemented 2026-12-06 (see Implementation notes). Decision 1 and Path C superseded by ADR 0013 (three Google accounts; paid key overflow removed)
- Deciders: Luka, Antigravity
- Amends / Resolves: Open question in `STATE.md` regarding extra Google subscriptions; builds on ADR 0003 (Rule 4 / ToS 2(d)), ADR 0008 (Usage & Pickers), and ADR 0009 (Compact & Handoff)

## Context

When driving heavy coding sessions with Antigravity (`agy` CLI), the 5-hour quota window on `Gemini Models` can drop near zero while the session still has rich in-flight work, worktree changes, and context. Luka wants a frictionless way inside `luka-ai-hub` to keep working with **zero loss of context, Global Brain knowledge, memory, skills, or git worktree state**.

Inspection of the host `agy` CLI (`1.5.25`) and project rules confirmed:
1. `AGENTS.md` Rule 4 and ADR 0003 prohibit multi-account Google login/key rotation (Google APIs ToS 2(d)).
2. `agy --help` provides no account-switching, profile, or `--config-dir` flags — it uses the single host desktop/CLI login.
3. `agy usage --json` exposes **two independent 5-hour & weekly quota pools** under the single login:
   - `Gemini Models` (`Gemini 4 Neon`, `Gemini 4 Carbon`, `Gemini 4 Hydrogen`, `Orchestrator`)
   - `Claude and GPT models` (`Claude Opus 5.5`, `Claude Sonnet 5.5`)
4. Additionally, the hub already supports separate **Claude Code** CLI sessions (`~/.claude-personal`) and allows a **single paid `GEMINI_API_KEY`** (`AGENTS.md` Rule 4 & `config.ts`).

## Decisions

1. **Single-Account Policy Resolved (`AGENTS.md` Rule 4 / Google ToS 2(d)):**
   - The hub remains strictly **single-account** for Google/Antigravity — no multi-account Google login rotation or credential swapping.
   - Capacity continuity uses **three sanctioned, ToS-compliant paths** unified behind a **Smart Capacity Switcher**.

2. **Three Continuity Paths (All Preserving Thread, Worktree, Brain, Memory & Skills):**
   - **Path A — Intra-`agy` Quota-Pool Hop:** When the active `agy` model's quota group (e.g. `Gemini Models`) is low (`<=15%` remaining / `>=85%` used) or rate-limited while another `agy` quota group (`Claude and GPT models`, e.g. `Claude Opus 5.5`) has ample quota, switch the `agy` model selection (`PUT /api/accounts/antigravity/selection`) to that model. Because it stays inside the same `agy --conversation <id>` thread session, zero context is lost.
   - **Path B — Context-Packed Cross-Agent Handoff (`Antigravity <-> Claude Code`):** One-click switch between `antigravity` and `claude` inside the **same hub thread and git worktree**. Uses `compactThreadSession` (or an atomic `/api/threads/:id/switch-capacity` endpoint) to generate a crisp handoff brief (goal, completed work, key decisions, changed worktree files, next steps), attaches it cleanly to the target agent's first turn (`=== COMPACTED SESSION HANDOFF ===`), and updates the thread's `activeAgent` while preserving all Global Brain / Project Brain / Lessons / Decisions / Skills.
   - **Path C — Single Paid `GEMINI_API_KEY` Overflow Toggle:** Expose a hub-level **"Paid API Overflow"** boolean state (persisted in `.hub/agent-models.json` or `.hub/overflow.json`, only active when `GEMINI_API_KEY` is configured on the server; disabled by default so `$0` subscription quota is always used first). When toggled ON, `AntigravityAdapter` injects the single configured `GEMINI_API_KEY` into `agy` child processes; when OFF, `buildAntigravityChildEnv` scrubs `GEMINI_API_KEY` so `agy` strictly uses the Google subscription login.

3. **Proactive & Non-Intrusive UX:**
   - **Header `UsageHeaderPill`:** Displays all quota groups, clearly shows available backup pools (`agy Claude & GPT`, `Claude Code`, `Paid API Overflow` status), and offers 1-click switch actions inside the popover.
   - **Inline Composer Banner:** When the selected agent/group drops to **<=15% remaining (`>=85%` used)** on its 5-hour window—or immediately upon a `rate_limited` / `quota_exceeded` turn error—show a calm **"5h quota low — Keep going seamlessly"** strip right above the composer with 1-click action buttons ranked by highest remaining capacity (recommended option first) and a dismiss button.
   - **No silent auto-switching:** Luka explicitly chooses when to hop pools, hand off to Claude Code, or turn on Paid API Overflow.

## Consequences

- `STATE.md` open question about the extra Google subscriptions is resolved cleanly in favor of single-account adherence + cross-pool/cross-agent continuity + optional single paid `GEMINI_API_KEY` overflow.
- Existing `AntigravityAdapter` needs dynamic per-turn `usePaidApiKey?: () => boolean` gating (instead of unconditionally passing `config.geminiApiKey` whenever env var is set), so `GEMINI_API_KEY` can sit safely configured in `.env` while remaining OFF until Luka toggles Overflow ON.

## Implementation notes (2026-12-06)

- Overflow state lives in `.hub/overflow.json` (`{ "paidGeminiOverflow": true }`), kept apart from `agent-models.json` so the model picks file stays agent-keyed.
- `isPaidOverflowEnabled()` is false whenever no key is configured, even if the file says ON.
- A cross-agent switch summarizes with the incoming agent first, since the outgoing one is usually the one out of quota, and clears the incoming agent's stale CLI session so the handoff brief is injected on its first turn.
- The banner offers paid overflow only while the active agy pool is the Gemini pool: a Gemini API key is assumed not to buy agy's Claude/GPT pool.
- Exactly 85% used counts as low (float-safe threshold).
