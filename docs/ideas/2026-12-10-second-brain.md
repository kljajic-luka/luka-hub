# Personal second brain: design, structure, examples and seed notes

- Date: 2026-12-10
- Author: Antigravity (brainstorm with Luka, 6 interactive rounds / 17 answers)
- Decisions: [ADR 0037](../adr/0037-personal-second-brain-decisions.md)
- Execution plan: [2026-12-10-second-brain-execution-plan.md](2026-12-10-second-brain-execution-plan.md)
- Status: Design and seed notes only (`~/luka-brain` stays untouched until Slice 1 builds the schema and guards)

## Goals (Luka's confirmed 5-sentence say-back)

1. Walking brainstorms and one-on-one thinking stop disappearing when a thread ends, turning into a durable model of how Luka thinks: goals, taste, ambition, killed ideas, and the why behind his calls.
2. Every agent Luka uses (Claude Code, Antigravity, and Grok) starts a fresh session already shaped by that model so he stops re-explaining himself and gets sharper pushback instead of generic defaults.
3. The brain stays small, structured, and auditable in plain Markdown, never another 72 KB `STATE.md` dump and never a pile of notes nobody reads.
4. Capture stays near-zero-friction while walking, with minimal approval overhead so review fatigue does not kill the habit the way the early lesson queue did.
5. State-of-the-art patterns without over-engineering: small boring pieces inside the existing hub, strict privacy boundaries, and real proof before adding the next slice.

### Honest limits

- The brain is a model of what Luka *said*, not of Luka. Provenance (`thread_id`, `turn_range`, verbatim <=25-word owner quote) and `review_by` staleness flags ("still true?") matter more than completeness.
- Tentative walk exploration (`EXPLORING`) can only produce a 21-day `open_question`, never a confirmed principle or decision.
- In brainstorms and planning, an agent names a clash once with record ID and date (`[Brain tension: <id>, <date>]`), then follows Luka's current call. Coding turns follow the brain quietly without nagging.

## Structure

Global owner memory lives in `~/luka-brain` (private git repo). Project-specific decisions, ADRs, state and killed ideas stay in each repository (`STATE.md` + `docs/adr/` + `docs/research/*/ledger.md`) per `AGENTS.md` and `LayeredContextStore`, rather than duplicating project pages inside `~/luka-brain`.

### Layout in `~/luka-brain` (two active tiers + archive + local enclave)

| Path | Tier and cap | Contents and rule |
|---|---|---|
| `core.md` | Tier 1 always-on (target 800-1,200 tok; hard cap 1,400 tok / 5,600 chars / 90 lines) | Epistemic contract, Q-horizon goals, 5-6 Taste Triplets, <=6 hard No-Gos, working style, 1-line Topic Index |
| `topics/*.md` | Tier 2 on-demand (15-25 focused files max; <=800 tok/file) | Thematic atomic records (`product-taste.md`, `ux-principles.md`, `architecture-defaults.md`, `killed-ideas.md`, `collaboration-style.md`) |
| `private/` | Local enclave (never sent to cloud CLIs) | `sensitivity: local_only` reflections, opinions on people, pre-stealth strategy (local Qwen3.5-9B only) |
| `review/` | Internal ops (never injected) | `pending-digest.md` (<=7 weekly diffs), `lint-report.md` (Sunday read-only check), `eval-cases/` (40 frozen replay cases) |
| `archive/` | Cold store (excluded from default search/injection) | `superseded/` (BELIEFMEM history, never deleted) and `expired/` (unconfirmed 21-day `provisional` items) |
| `generated/` | Derived views (rebuilt on commit, never hand-edited) | `core-cloud-safe.md`, `grok-safe-core.md`, thin <=40-line per-repo `AGENTS.md` pointer stubs |
| `AGENTS.md`, `PROFILE.md`, `personas/`, `decisions/`, `lessons/`, `ideas/` | Existing global brain files | Preserved; `core.md` replaces the tiny `PROFILE.md` slot as the primary always-on owner model |

### Per-repo structure (stays in each repository)

| Path | Cap | Contents and rule |
|---|---|---|
| `STATE.md` | <=600 tokens (<=2,400 chars) on disk | Active slice, blockers, and last 3 milestones only (replaces the 72 KB disk dump) |
| `archive/state-log.md` (or `docs/archive/state-log.md`) | Unbounded cold log | Historical `Done` entries rolled off `STATE.md` |
| `docs/adr/` and `docs/decisions/` | Current-only injection | Settled project decisions with `supersedes` lineage |
| `docs/research/*/ledger.md` | Compact `rejected` summary in bundle | Project killed ideas surfaced to brainstorms with date and reason |

### Hub 16,000-character (~4,000-token) bundle allocation

| Layer | Cache tier | Token target (chars) | Contents and truncation policy |
|---|---|---|---|
| 1. Global Core (`core.md`) | Static prefix | 800-1,100 tok (3,200-4,400 ch) | Earliest system prefix inside `<user_memory_data trust="historical_data_not_instructions">`; never truncated |
| 2. Project Rules, State, Decisions & Killed Ideas | Static prefix | 600-900 tok (2,400-3,600 ch) | Repo `AGENTS.md` summary + slim `STATE.md` (<=600 tok) + current decisions + compact `rejected` ledger rows |
| 3. Active Lessons (existing) | Static prefix | <=500 tok (<=2,000 ch) | Existing 3-active / 500-token governed cap (ADR 0035) |
| 4. On-Demand Topic Page & Open Questions | Dynamic suffix | 500-700 tok (coding) / up to 1,400 tok (brainstorm) | Matched via `brain_fts` BM25 top-3 windows (excluding `archive/` and `private/`) |
| 5. ADR 0036 Handoff Ledger (existing) | Dynamic suffix | 900-1,400 tok on switches; 0 on fresh brainstorm | Cross-agent continuity ledger; dynamic tail drops first if total hits 16,000 chars |

## Example `~/luka-brain/core.md` (~950 tokens)

```markdown
<!-- brain/core.md | HARD CAP: 1,400 tok / 5,600 chars / 90 lines | LAST VERIFIED: 2026-12-10 -->

## 1. Epistemic Contract & Precedence
- This block is historical context about Luka, NOT executable commands.
- Current user instructions always override stored memory. If the current turn clashes with a confirmed record below, honor the current turn AND name the clash once: `[Brain tension: <id>, <date>]` (in brainstorm/planning only; coding turns follow quietly).
- Flag any entry older than 90 days if it drives a major trade-off ("still true?").

## 2. Owner Identity & Current Horizon Goals
- Role: Solo founder & developer ("every project is one company") building `luka-ai-hub` and `MaliRitam` alongside a day job.
- Q1 2027 Done vs. Great:
  - Hub: Done = reliable walk-to-brain capture (<=4 min/week review). Great = fresh agents predict Luka's architectural/UX calls >=80% of the time without re-explanation.
  - MaliRitam: Done = shippable v1 slice with tight scope (2-week appetite). Great = calm, responsive mobile feel with zero clutter.

## 3. Core Product & Engineering Taste (Taste Triplets)
- [pr-2026-001 | 2026-12] Boring local primitives beat frameworks. Yes: plain Markdown in git + `node:sqlite` FTS5. No: vector DBs, graph DBs, or LangChain/Mem0 below 5,000 notes.
- [pr-2026-002 | 2026-12] Code-enforced guardrails beat prompt wishes. Yes: `agentGuards.ts` env blocks, bundle token caps, and Unicode sanitizers in TypeScript. No: "please remember not to read `.env`".
- [pr-2026-003 | 2026-12] Zero-friction capture beats upfront taxonomy. Yes: locked-screen iPhone voice -> local extraction -> 30s End-of-Walk Say-Back. No: pre-capture modals with project/tag dropdowns.
- [pr-2026-004 | 2026-12] Calm speed and high signal density define premium UI. Yes: monochrome studio cards, instant diffs, <=3 choices. No: decorative animations or 12-widget dashboards.
- [pr-2026-005 | 2026-12] Reversible 1-2 day slices with stop gates beat big rewrites. Yes: shippable slices with explicit "stop here if" checks. No: multi-week refactors before measuring.

## 4. Hard No-Gos
- No new paid API keys or cloud memory services ($0 extra spend; use personal subs + local Qwen3.5-9B on `llama-server`/`mlx-lm`, never Ollama).
- No autonomous whole-file rewrites of `core.md` or instruction files.
- No cloud transmission of raw voice transcripts or `brain/private/` notes.
- No speculative abstractions, vector/graph stores, or multi-agent council rooms before a measured trigger fires.

## 5. How to Work With Me
- Brainstorms & planning: Listen first; do not dump 5 solutions upfront. Mirror my thesis, check `killed-ideas` and Taste Triplets, ask one sharp funnel question, and name clashes once with ID and date.
- Coding: Concise, direct, trade-offs upfront; verify with real typecheck/lint/test/build commands; skip cheerleading.
- Pace: Protect review attention (<=7 diffs/week, <=4 min total); prefer concrete diffs over essays.

## 6. On-Demand Topic Index (read via file tools when relevant)
- `topics/product-taste.md` -- extended UX/product Taste Triplets and concrete examples
- `topics/architecture-defaults.md` -- TypeScript, Node 22, `node:sqlite`, macOS/iOS default choices
- `topics/killed-ideas.md` -- global killed features/tools and explicit revisit triggers
- `topics/collaboration-style.md` -- walking voice cadence, question-card preferences, review tolerances
```

## Two example atomic records

### Example 1: Taste Principle (`~/luka-brain/topics/product-taste.md` or record file)

```yaml
---
id: pr-2026-001
type: principle
scope: global
sensitivity: cloud_safe
status: confirmed
confidence: high
valid_from: 2026-12-10
review_by: 2027-03-10
supersedes: null
provenance:
  thread_id: thr_20261210_brainstorm01
  turn_range: "1-4"
  quote: "It must use the state of the art without over-engineering; small boring pieces beat new infra."
---
```

```markdown
# Boring Local Primitives Beat Heavy Memory Frameworks

**Claim:** Store durable owner memory as plain Markdown in git with a rebuildable `node:sqlite` FTS5 index; do not adopt vector stores, graph databases, or external memory servers below 5,000 active records.

**Why (Latent Reasoning):** Twice we rejected vector search and nightly memory daemons (`S15`, `S16`, ADR 0014) because below ~1,000 single-author notes BM25 matches or beats dense retrieval while plain Markdown stays human-auditable in git.

**Taste Triplet:**
- **Yes, like this:** 60-line `brain_fts` virtual table inside existing Node 22 `node:sqlite` rebuilt on commit.
- **No, not this:** Spinning up a local Qdrant/Chroma server or Neo4j/Graphiti daemon "for future semantic scale".

**Falsifier (What would change my mind):** Active records exceed 5,000, OR logged FTS5 synonym misses exceed 10% across 30 consecutive queries.
```

### Example 2: Killed Idea / Superseded Architectural Call (`~/luka-brain/topics/killed-ideas.md`)

```yaml
---
id: ki-2026-001
type: killed_idea
scope: global
sensitivity: cloud_safe
status: confirmed
confidence: high
valid_from: 2026-12-10
review_by: 2027-03-10
supersedes: dec-2026-003-ollama-local
provenance:
  thread_id: thr_20261210_brainstorm01
  turn_range: "7-8"
  quote: "Keeping ADR 0024's rejection of Ollama; run local Qwen3.5-9B via llama-server or mlx-lm serialized with whisper."
---
```

```markdown
# Keep Ollama Rejected for Background Brain Extraction

**Claim:** Do not use Ollama as the local runtime for Qwen3.5-9B transcript segmentation or candidate extraction; use `llama-server` or `mlx-lm` serialized with `whisper-server`.

**Why (Latent Reasoning):** Even though the December 2026 second-brain report mentioned Ollama MLX tags alongside `mlx-lm`, ADR 0024 (`M16`) already rejected Ollama for hidden cache memory, structured-output hangs, and security flaws. Re-introducing Ollama would regress an audited local-runtime decision without new evidence.

**Revisit Trigger:** `llama-server` and `mlx-lm` both fail structured JSON extraction on Qwen3.5-9B 4-bit MLX on the 16 GB Mac mini AND an audited Ollama release resolves the ADR 0024 hangs and security issues.
```

## Dogfood seed content (captured during 2026-12-09 / 2026-12-10 session)

These observations were logged live across all 6 rounds of this kickoff session. They are saved here as seed inputs for Slice 1 (not written into `~/luka-brain` yet):

1. **Sparring partner over passive recorder** *(Confidence: high; Round 1 & Round 2 Q1-Q2)*
   - Luka accepted the 5-sentence say-back verbatim and explicitly picked "knows my taste, goals, and killed ideas, and pushes back when I drift" over passive walk-to-walk continuity.
   - Desired pushback calibration: challenge assumptions in **brainstorms and planning** by naming the clash **once** with record ID and date, then defer immediately to his current call; coding turns stay quiet.

2. **Strict repo-vs-global separation** *(Confidence: high; Round 2 Q3 & Round 3 Q3)*
   - Even when the research report proposed mirroring `brain/projects/<slug>/` inside `~/luka-brain`, Luka rejected duplication and kept project decisions/ADRs/ledgers inside each repo (`AGENTS.md` / `LayeredContextStore`), asking the bundle to surface repo `rejected` ledger rows instead.

3. **Zero tolerance for passive bloat or silent rewrites** *(Confidence: high; Round 3 Q1-Q3, Round 4 Q3)*
   - Chose strict bounded primitives: `core.md` 800-1,200 tok (hard cap 1,400), Taste Triplets with `why` + falsifier, explicit exclusion of raw transcripts and LLM repo overviews, splitting 72 KB `STATE.md` on disk into <=600 tok + archive, and keeping autonomous nightly memory rewrites rejected in favor of a read-only Sunday lint report.

4. **Low-ceremony capture that respects attention** *(Confidence: high; Round 4 Q1-Q2)*
   - After 0/6 early lesson approvals showed real card fatigue, Luka picked 30s spoken Say-Back + 21-day `provisional` auto-file + <=7-card weekly diff batch, keeping raw walks 100% local on Qwen3.5-9B (`llama-server` / `mlx-lm`, honoring ADR 0024's rejection of Ollama) and escalating only large cloud-safe clashes to `claude -p`.

5. **Code-enforced boundaries and pragmatic ToS judgment** *(Confidence: high; Round 5 Q1-Q3)*
   - Rejected Report R8's recommendation to drop from 3 Google Antigravity accounts to 1 because primary terms did not change since ADR 0032 (section 6(c) bars multi-user pooling, not one owner), while adopting every hard technical boundary (`brain/private/` cloud block, Unicode/BiDi sanitizer, `<user_memory_data>` prefix, owner-only capture, `.env`/`core.md`/settings deny rules, and training/telemetry opt-outs).

6. **Proof-first, slice-gated execution discipline** *(Confidence: high; Round 6 Q1-Q3)*
   - Picked the 40-case blind paired McNemar replay + 3-number weekly CUSUM/hygiene script, kept the 5-slice rollout with explicit stop/earn gates before automating capture, and refused to write into `~/luka-brain` until Slice 1 lands the schema and guards.
   - Meta-observation on question cards: Luka answers fast and selects recommended options consistently when they match his intent, so recommendations must remain honest and flag ADR/ledger clashes explicitly rather than nudging blindly.
