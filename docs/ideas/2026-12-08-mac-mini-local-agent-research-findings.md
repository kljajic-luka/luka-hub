# Mac mini local agent: research findings

- Date: 2026-12-08
- Agent: Claude Code (summary of Luka's deep research report "Mac Mini Local Agent Architecture", 43 pages, in Serbian, run from `2026-12-06-mac-mini-local-agent-research-prompt.md`)
- Status: Research notes. Decisions taken from them are in ADR 0024.
- Caution: the report is a research-tool output. Figures, dates and CLI flags are its claims, cited to blogs and forums of mixed quality; a few citations are `unknown_url`. Verified locally on 2026-12-08: Claude Code 2.1.339 has `--safe-mode`, `--restricted`, `--permission-prompts`, `--bare`, `--json-schema`, `--no-session-persistence`, `--effort`.

## Verdict

**Partly yes.** Worth doing on a 16 GB Mac mini M6 for watchdog/janitor and first-pass routing, on two conditions: half to two-thirds of the checks should be plain scripts with no LLM, and the model class is 4B-9B, nothing bigger.

## Hardware (Mac mini M6, shipped 2026-09-22)

- 16 GB has 153 GB/s of memory bandwidth; 24 and 32 GB have 170 GB/s. A 24/512 configuration costs $1,299.
- On the M6, GPU neural accelerators make prompt prefill about 3.5× faster than the M4 (742 tok/s on a 9B Q4 model). Decode is bandwidth-bound: about 22-27 tok/s. That suits a watchdog that reads long logs and writes short JSON.
- After macOS 26, the hub and 1-2 CLI sessions, 7.8-10.7 GB is free. A safe 24/7 target is ≤ 7.5-8.5 GB for model + KV cache.
- Power: about 4-6 W averaged over 24/7 use, 38 W peak under a full LLM load, quiet.

## Runtime

| Runtime | Verdict |
|---|---|
| `llama-server` (llama.cpp 1.0, 2026-11-13) | **First pick.** About 100 MB idle, a hard RAM ceiling, the most reliable grammar JSON Schema output, a pinned `.gguf`. Decode runs about 10-15% slower than pure MLX. |
| Ollama 0.40.x (MLX by default) | Second. Pitfalls: a 4K default context, a hidden 8 GiB prompt cache (#18264), the MLX JSON-schema "endless spaces" bug (#18567) and three CVEs in 2026. |
| LM Studio / llmster, oMLX, mlx_lm.server, vllm-mlx, Splash, uzu | Closed source, too young, not production-ready, overkill, or needs ≥ 24 GB. |

## Models (8-10 GB budget)

| Model | Total @ 32K | Note |
|---|---|---|
| **Qwen3.5-9B Q4_K_M** | ~6.8-7.3 GB | **#1.** Hybrid KV (8/32 layers), BFCL-V4 66.1. Keep thinking off for routing; IFBench drops from 66.7% to 37.8% without it, so use grammar JSON. |
| Gemma 4 12B QAT | ~8.4-9.2 GB | #2. Better prose and long step chains, but it leaves too little RAM headroom. |
| Qwen3.5-4B | ~3.8-4.3 GB | #3. The fallback when memory pressure leaves green. |
| Granite 4.2 8B, Ministral 3 8B | ~8-8.7 GB | Their dense KV caches choke on long CI logs. |
| gpt-oss-20b and anything 20B+ | ≥ 13 GB | Not realistic. Swapping drops output to 1-2 tok/s. |

What a 9B model cannot do: multi-file code work (0.5% on Terminal-Bench 4.0), deep planning, or defending itself against injection (open models obey injected text in 74% of runs, pi-bench 2026-10-30).

## Subscriptions as a cheap tier

- **Claude Haiku 5.5** (2026-10-07): has all five `--effort` levels and is about 40× cheaper than Opus 5.5. Claude Pro shares its quota with interactive use. Max and Ultra include $100/$200 a month in Console API credits (with `--bare` + an API key, interactive quota is untouched).
- Headless on the personal login: `--bare` needs an API key, so use `--safe-mode --restricted --tools ""` instead.
- Read quota from the `statusLine` JSON (`rate_limits.five_hour` / `seven_day`), never from `/api/oauth/usage`, which returns persistent 429s.
- **agy:** Gemini 4 Hydrogen is the thrifty model (about 0.67% of the 5-hour window for a whole coding task on high effort). Opus inside agy used 9.6% of the 5-hour window in one call. Turn telemetry off in `/config`. Use `agy usage --json` sparingly.

## Escalation (report's 4 tiers)

0. Scripts: health, quota, stale branches, STATE.md vs merged PRs.
1. Local 9B: CI triage ≤ 12K tokens, PR-comment digest, task classification, brief drafts. Stays local if Zod validation passes within 2 tries and confidence is ≥ 0.75.
2. Haiku 5.5 low (primary), or Hydrogen low on one account: at most 10-15 calls a day, blocked when 5-hour use is above 75%.
3. Only a suggestion that Luka runs Sonnet, Opus or Neon himself.

ADR 0024 changes tier 3: the dispatcher may start Opus or Neon itself, behind a gate, a source list and a budget.

## Architecture the report recommends

launchd + a small Node 22 worker + a SQLite WAL job queue (`BEGIN IMMEDIATE` + lease, idempotency keys) + FTS5 memory (no vector DB below about 5-10K records) + GitHub REST polling with ETags (no public webhooks). Avoid OpenClaw (543 CVEs, banned for Claude subscriptions), the GitHub MCP server (structural repo leaks through injection), and heavy frameworks (LangGraph, CrewAI, n8n, Mastra).

Security layers: a `hubwatch` user, a read-only PAT kept away from the LLM (even a read-only Issues PAT can post on public repos), zero LLM tools, `srt` with explicit `denyRead` (reads are open by default), a per-UID `pf` anchor, CSP with no remote images, an append-only audit log, and the `.hub/STOP_AGENT` kill switch.

## Terms (as the report reads them, 2026-12-06)

- **Anthropic:** the unmodified `claude -p` on your own machine for personal scripts is allowed. Extracting OAuth tokens for other tools has been banned since 2026-04-04. The 2026-06-15 billing split for `-p` is paused, not cancelled, and `--bare` may become the default.
- **Google Antigravity** (Additional Terms §6, 2026-11-30 / 12-01): unmodified `agy -p` in scripts is allowed, and a breach now suspends only Antigravity, not the whole Google account. **But it bans account rotation, quota pooling and running 2+ paid consumer accounts in parallel on one machine.** Even manual switching is described as risky. Weekly quotas reportedly dropped about 40% on Dec 1.

## Failure modes → cheapest fix

Hangs and thinking loops → thinking off, `max_tokens`, timeouts, heartbeat. Memory leaks → fixed llama-server limits, a nightly worker restart, a memory-pressure alarm. Model drift → a pinned gguf + SHA, golden set before any change. Runaway quota → idempotency keys, one retry, a daily cap. Alert fatigue → three urgency levels, a 12 h cooldown, one morning brief. Power loss with FileVault → an explicit choice and a tested reboot.
