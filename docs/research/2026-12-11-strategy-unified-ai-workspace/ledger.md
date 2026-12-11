# Unified AI workspace: how to build one thread and one brain over every AI subscription

- Report date: 2026-12-11
- Checked against code: not yet
- Drafted by the hub from claims.json. Every row starts as open until Luka decides.

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| A01 | Add OpenAI Codex first via codex app-server (JSON-RPC 2.0 over stdio) and tail local JSONL logs alongside /status13. | open | Adopted 2026-12-11, not built. Terms confirmed by the second report (T01, ADR 0052); read quota through `account/rateLimits/read` and `account/usage/read` in place of the log files. Report C01: recommendation, high confidence, sources 18, 21, 23, 49, 57. Not checked against the code yet. |
| A02 | Add SpaceXSI Grok Build CLI (grok-build) second as your fourth local adapter while keeping Grok Bot restricted to async web/research jobs8. | parked | Reopen when: the Codex adapter is live and run 2 clears Grok's terms. Report C02: recommendation, medium confidence, sources 44, 47, 96, 98, 101. Not checked against the code yet. |
| A03 | Keep thin per-vendor adapters shaped around an internal canonical Thread/Turn/Item model instead of waiting on ACP alone28. | open | Adopted 2026-12-11, not built. Report C03: recommendation, high confidence, sources 2, 33, 35, 49, 93. Not checked against the code yet. |
| A04 | Run claude \-p non-bare with repo hook/MCP preflight checks, \--permission-mode dontAsk, CLAUDE\_CODE\_DISABLE\_AUTO\_MEMORY=1, and a \--bare-default probe alarm4. | open | Adopted 2026-12-11, not built. Report C04: recommendation, high confidence, sources 1, 3, 5, 76. Not checked against the code yet. |
| A05 | Build deterministic brain compile from Markdown-in-git to native per-engine files plus derived FTS5 and keep vector DBs and graphs rejected1. | open | Adopted 2026-12-11, not built. Report C05: recommendation, high confidence, sources 25, 26, 27, 30, 62. Not checked against the code yet. |
| A06 | Standardize portable skills in .agents/skills/ with minimal frontmatter (name, description, when\_to\_use) and enforce security in hub/CLI permissions rather than hooks11. | open | Report C06: recommendation, high confidence, sources 62, 63, 64, 74. Not checked against the code yet. |
| A07 | Route all in-turn memory writes through a sanitized staging inbox with source\_trust gating and BELIEFMEM weekly review10. | open | Report C07: recommendation, high confidence, sources 26, 31, 83, 85. Not checked against the code yet. |
| A08 | Enforce asymmetric cross-vendor verification—non-author vendor on specs/plans/brain diffs, and same-model fresh or Low-effort merge-blocker scan on code diffs14. | open | Report C08: recommendation, high confidence, sources 39, 41, 43, 102. Not checked against the code yet. |
| A09 | Keep trained routers rejected and route deterministically by mode, live quota, effort escalation, and an OutcomeStore Wilson scoreboard3. | open | Report C09: recommendation, high confidence, sources 21, 51, 68, 72, 102. Not checked against the code yet. |
| A10 | Deterministically harvest expiring 5-hour quota windows above a 25% interactive reserve using p90 mode-burn ceilings13. | open | Report C10: recommendation, medium confidence, sources 21, 80, 93. Not checked against the code yet. |
| A11 | Build Pass 2 dialect compilation \+ legacy-habit linting over Pass 1 Intent Cards, paired with universal strict JSON Schemas and 3-stage deterministic repair16. | open | Report C11: recommendation, high confidence, sources 102, 103, 104, 106. Not checked against the code yet. |
| A12 | Implement ContextLedger write-time output masking (\>4 KB file handles) and tail-only handoff placement instead of retroactive transcript editing21. | open | Report C12: recommendation, high confidence, sources 79, 80, 81, 91. Not checked against the code yet. |
| A13 | Add startup doctor probes (probe\_ok), a hot-reloadable models.json role catalog, numbered SQLite migrations, and zero-custody XDG config separation24. | open | Report C13: recommendation, high confidence, sources 16, 40, 53, 57, 94. Not checked against the code yet. |
| A14 | OpenAI documents codex app-server OAuth token sharing as permitted for local and open-source apps while barring hosted or commercial services7. | open | Report C14: fact, high confidence, sources 23, 57. Not checked against the code yet. |
| A15 | Anthropic's \--bare flag speeds first-API-request startup by \~14% (secondary report) and is slated to become \-p's default, but skips OAuth/keychain auth and hooks4. | open | Report C15: fact, high confidence, sources 1, 2, 3, 5. Not checked against the code yet. |
| A16 | SpaceXSI acquired Cursor in August 2026, consolidated Grok Build and Grok Bot into The X Subscription in October, and renamed Cursor to Grok Build on November 30, 20268. | open | Report C16: fact, high confidence, sources 44, 47, 100. Not checked against the code yet. |
| A17 | Wokey's Sept–Dec 2026 coding-terminal telemetry reports 86.2K avg tokens (224.6K Claude Code), 99.0%–99.5% input share, 91%–95% cache hit, and 5.0s–9.7s P50 TTFT ≥128K49. | open | Report C17: fact, medium confidence, sources 58. Not checked against the code yet. |
| A18 | Editing an earlier system prompt or message destroys exact-prefix KV cache and can trigger HTTP 400 errors on Claude Fable 5.2 preserved\_thinking calls22. | open | Report C18: fact, high confidence, sources 80, 81, 82. Not checked against the code yet. |
| A19 | On 150 planted defects (arXiv:2610.01471v1), cross-model review beat same-model review on documents (30.1%–42.1% vs 17.4%–24.5% F1) and raised 2-pass union recall from 42.7% to 56.7% (*p* \= 0.006)15. | open | Report C19: fact, medium confidence, sources 41, 43. Not checked against the code yet. |
| A20 | In KDD '26 evaluation on LiveCodeBench, Claude Opus 4.7 reviewing Codex GPT-5.5 improved correctness while GPT-5.5 self-review left its 91.4% baseline unchanged14. | open | Report C20: fact, medium confidence, sources 39. Not checked against the code yet. |
| A21 | When two models both err, 60% of both-wrong pairs produce the same wrong answer (ICML 2025), while agreement correlates weakly with correctness (Spearman ρ \= 0.20–0.59)94. | open | Report C21: fact, medium confidence, sources 42. Not checked against the code yet. |
| A22 | Letta migrated its agent memory into git-versioned Markdown in February 2026, and Hindsight's AMB Manifesto notes 1M-token windows reduce LoCoMo/LongMemEval discrimination1. | open | Report C22: fact, high confidence, sources 25, 30. Not checked against the code yet. |
| A23 | Cross-agent tests across 6 coding CLIs found 8 of 10 SKILL.md skills worked cleanly via .agents/skills/, while hook-based workflows degraded without native hooks11. | open | Report C23: fact, high confidence, sources 62, 63, 64. Not checked against the code yet. |
| A24 | ContextLedger write-time file-handle masking achieved a 44.0% reversible reduction in tool-output tokens on OpenCode21. | open | Report C24: fact, medium confidence, sources 91. Not checked against the code yet. |
| A25 | Destyling untrusted text cut prompt-injection attack success from 61% to 10% (ICML 2026), while 2026 security audits found flaws in 17.3% of skills and 86% of sampled agent repos12. | open | Report C25: fact, medium confidence, sources 84, 85. Not checked against the code yet. |
| A26 | OpenAI merged ChatGPT Thinking and Codex into a shared token allowance in December 2026, and Plus logs show large cached sessions (238K median) or Astra runs rapidly exhaust 5-hour windows13. | open | Report C26: risk, high confidence, sources 18, 20, 21, 22. Not checked against the code yet. |
| A27 | Rapid CLI and model turnover (GPT-5.5 retired Oct 14, Jules ending Dec 31, claude \-p \--bare transition, Grok rebrand) risks adapter breakage without capability probes4. | open | Report C27: risk, high confidence, sources 1, 47, 51, 59. Not checked against the code yet. |
| A28 | Unaudited third-party MCP servers (25 of 129 audited servers publishing no source) and OWASP ASI06 memory poisoning risk silent long-term hijacking without source\_trust gating89. | open | Report C28: risk, high confidence, sources 60, 83. Not checked against the code yet. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
