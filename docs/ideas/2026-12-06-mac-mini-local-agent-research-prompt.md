# Mac mini local agent: deep research prompt

- Date: 2026-12-06
- Agent: Claude Code (drafted with Luka's answers from an interactive brainstorm)
- Status: Run on 2026-12-08. Findings in `2026-12-08-mac-mini-local-agent-research-findings.md`; decisions in ADR 0024 (the local model became a dispatcher that may start Opus or Neon runs).

## Decisions that shaped the prompt (Luka, 2026-12-06)

- Jobs: **watchdog + janitor** and **cheap first-pass router**. Not an overnight code worker, not a lesson distiller (yet).
- Autonomy: **propose only**. The local agent never commits, pushes, merges or edits a repo; it writes drafts, reports and proposals that Luka approves.
- Models: **local open-weight model plus the cheap tiers of subscriptions Luka already pays for**. No new paid API keys (ADR 0013 removed the paid Gemini key).
- Deliverable: report with sources, one ranked recommendation, phased rollout that fits the hub.

## Prompt (copy everything below the line)

---

# Research task: a local agent on a Mac mini that makes our 24/7 improvement loop cheaper and better

## Who I am and what exists

I'm a solo developer. I run a personal "AI hub" (`luka-ai-hub`, a private GitHub repo): a Node 22 + Hono server with a React web UI, SQLite, git worktrees, and adapters that drive two coding agents through their CLIs:

- **Claude Code** on my personal Anthropic subscription (the host `claude` login, no API key, no company account).
- **Antigravity (`agy` CLI)** on up to three of my own Google AI Pro accounts, each in its own home folder, switched with my confirmation. `agy` exposes `gemini-*` models with effort levels (`low` to `xhigh`) and orchestrator models without effort levels.

The hub keeps a "loop" of plain files that every agent reads: `STATE.md` (Done / In flight / Next / Open questions), ADRs in `docs/adr/`, ideas in `docs/ideas/`, a lessons file per repo, a task board and a hand-off file. Source control is PR-only on `main`. The hub is bound to `127.0.0.1` and will later be reachable over Tailscale. It also has an async file exchange (`.hub/inbox`, `.hub/outbox`) and a `/btw` side channel that answers quick questions about a running agent with a cheap model (Claude Haiku at low effort, a low-effort Gemini model).

I want to move the hub to an always-on **Mac mini** and run a small **local agent** there, 24/7.

## Hardware (verify, don't assume)

I described it as "Mac mini M6, 16 GB RAM". Confirm what chip and memory bandwidth that actually is (the exact SoC name, unified memory bandwidth, Neural Engine, whether a 16 GB configuration exists). If my naming doesn't match a shipping product, say so and research the closest real configuration. Budget it honestly: macOS, the hub, SQLite, browsers/CLIs and two agent CLIs already use several GB, so assume roughly **8 to 10 GB** is usable for a resident model plus its KV cache, and that the box must stay responsive and cool while running around the clock. "Comfortably" means: no swapping, no thermal throttling, idle power draw that is reasonable, and the model stays loaded or reloads quickly.

## What the local agent should do

1. **Watchdog + janitor** (low risk, mostly reading and summarizing):
   - Watch CI, open PRs, review comments, Dependabot PRs, stale branches and the hub's own health (process up, port, disk, SQLite size).
   - Watch subscription quota readings (Claude usage, per-account `agy usage`) and warn before a window runs out.
   - Keep `STATE.md`, the task board, the ideas folder and the lessons file tidy: spot stale "In flight" items, duplicate entries, contradictions with merged PRs, missing ADRs for decisions made in threads.
   - Summarize overnight runs and threads into a short morning brief with what needs my decision.
2. **Cheap first-pass router**:
   - Classify incoming tasks and questions (size, risk, which repo, which agent fits), trim and pack context, and recommend which agent and which model or effort level should get the task, so expensive subscription quota is spent only when needed.
   - Draft the prompt or hand-off brief; I approve before anything is sent.

## Hard constraints

- **Propose only.** The local agent never commits, pushes, merges, force-pushes, edits a repo, changes settings or sends messages on my behalf. Its outputs are drafts, reports, proposals and notifications that I approve. Design the permissions, sandboxing and an audit log so this is enforced by the system, not by the model behaving.
- **Account separation.** Personal Claude login and my own Google accounts only. Never company credentials, never storing subscription OAuth tokens in new places. No new paid API keys. Check each provider's current terms for what automated, unattended use of a **consumer subscription** CLI is allowed (Claude Code, Antigravity/Gemini CLI), including anything that restricts accounts used this way, and say plainly what is risky. I accept some risk for `agy` (ADR 0013) but want to know where the lines are.
- **Security.** Single-user, loopback or Tailscale only. Treat everything it reads (PR comments, issue text, web pages, CI logs) as untrusted data and plan for prompt injection, since a watchdog reads text written by third parties.
- **Cost.** The aim is to spend less subscription quota, not more. A design that burns Claude or Gemini quota to babysit the loop defeats the purpose.
- **Fit.** It must plug into what exists (the hub's HTTP API, `.hub/inbox` and `.hub/outbox`, launchd on macOS, git) rather than replace it. Prefer small, boring, observable pieces over a big framework.

## Questions to answer

### A. Local model and runtime on this hardware
1. Which local runtimes are mature on Apple Silicon for an always-on, tool-calling agent (Ollama, MLX / mlx-lm, LM Studio, llama.cpp server, others)? Compare stability, memory overhead, tool/function calling and structured-output support, KV-cache and prompt-cache reuse, idle behaviour, auto-start under launchd, and an OpenAI-compatible API.
2. Which open-weight models are the best fit for roughly 8 to 10 GB resident: size, quantization (e.g. 4-bit), context length that actually fits, tokens per second on this class of chip, and quality for **classification, routing, summarization, log/CI triage and structured JSON output**. Name concrete current models and versions with benchmarks that are close to my tasks (not just general leaderboards). Say what is **not** realistic locally on 16 GB.
3. Should it be one resident model or a small model plus an occasionally loaded larger one? What do model swap times and memory pressure cost?
4. What is the real throughput, latency, idle and loaded power, and thermal behaviour for 24/7 use on a Mac mini?

### B. Using my existing subscriptions' cheap tiers
5. For tasks the local model can't do well, which **cheap tiers I already pay for** are the best fallback: Claude Haiku-class models at low effort through the Claude Code CLI, and low-effort Gemini models through `agy`? What do the current plans actually include, how is quota measured and shared with my interactive use, and how much headroom does a watchdog realistically consume?
6. How do I make unattended CLI calls cheap and safe: no-tools mode, no MCP connectors, no session persistence, short prompts, caching, batching, and read-only modes? What did others learn running these CLIs headlessly on schedules?
7. Design a **tiered escalation policy**: when does a step stay local, when does it go to a cheap subscription model, when does it only recommend that I use a big model myself? Give concrete thresholds and signals (confidence, task type, context size, risk).

### C. Architecture and orchestration
8. What is the simplest reliable architecture for a 24/7 propose-only agent on one Mac: launchd jobs plus a small worker, a queue in SQLite or the file inbox, scheduled vs event-driven triggers (GitHub webhooks vs polling, `gh`), and how it reports (hub UI card, notification, morning brief)? Compare a few real approaches and recommend one.
9. Which existing open-source agent frameworks or patterns are worth reusing for this (and which are overkill)? Include local-first agent runners, MCP servers for GitHub/CI, and watchdog/"ops agent" patterns. Judge by maintenance, security record and how much they add.
10. How do I give it **memory** without building a heavy system: reading the repo's plain files, a short rolling summary, and a small SQLite log? When does a vector store become worth it (I have little data today, so the default is no)?
11. How do I enforce propose-only and contain prompt injection in practice: a separate macOS user, read-only tokens (fine-grained GitHub PAT or GitHub App with read scope), no shell tool or an allow-listed one, sandbox-exec or containers, network egress limits, output schema validation, an immutable audit log, and a kill switch?
12. How do I evaluate it: a tiny benchmark from my own history (past CI failures, PRs, STATE.md drifts, routing decisions), precision/recall for "needs my attention" alerts, the alert-fatigue risk, and the quota it saved versus a baseline of doing nothing?

### D. Value and honesty check
13. What is the realistic payoff? List what a small local model reliably does well here, what it does badly, and where a plain script, cron job or GitHub Action beats any model. Be willing to conclude that part of the plan should be a script, not an agent.
14. What are the failure modes of 24/7 local agents that run unattended (silent hangs, model drift after updates, memory leaks, runaway loops, noisy alerts, injection), and the cheapest mitigation for each?
15. What changed in the last 6 months that I should know (new Apple Silicon capabilities, new small models, new CLI features such as headless or non-interactive modes, policy changes)? Prefer sources from 2026.

## Output format

1. **Answer first**: a one-page recommendation (runtime, model, orchestration, escalation policy) and a clear yes/no/partly on "is this worth doing on a 16 GB Mac mini now".
2. **Comparison tables** for runtimes and models with concrete numbers and the date of each source.
3. **Reference architecture** as a short text diagram plus the exact moving parts (launchd jobs, queue, tokens and scopes, reporting path).
4. **Escalation policy** as a table: task type, local or cheap-tier, model and effort, expected quota cost.
5. **Phased rollout** in four steps, each small enough to finish in a day or two, with a "stop here if X" check, starting with the lowest-risk read-only watchdog.
6. **Risks and unknowns**, including terms-of-service questions for unattended subscription CLI use and anything you could not verify.
7. Cite every non-obvious claim with a link and a date. Separate verified facts from your judgment. Flag disagreements between sources. If something is unknown or unmeasurable from public sources, say so instead of guessing.

Keep it practical and specific to a single-user setup; skip enterprise material. Don't recommend anything that needs a new paid API key, company accounts, or unattended write access to my repositories.
