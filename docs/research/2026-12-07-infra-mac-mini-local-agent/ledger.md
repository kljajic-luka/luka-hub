# Mac Mini Local Agent Architecture

- Report date: 2026-12-07
- Language: Serbian. Prompt: `docs/ideas/2026-12-06-mac-mini-local-agent-research-prompt.md`
- Decisions: ADR 0024. Findings: `docs/ideas/2026-12-08-mac-mini-local-agent-research-findings.md`
- Checked against code: 2026-12-08 (`8c9166c`)

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| M01 | Do most monitoring with plain scripts, no model | built | `apps/server/src/watch/github.ts#If-None-Match`, `apps/server/src/watch/service.ts#morning-brief-` |
| M02 | Poll GitHub with conditional requests instead of opening a public webhook | built | `apps/server/src/watch/github.ts#If-None-Match` |
| M03 | A read-only GitHub token that agents never see | built | `apps/server/src/infra/config.ts#HUB_GITHUB_READ_TOKEN`, `packages/core/src/adapters/agentGuards.ts#HUB_GITHUB_READ_TOKEN` |
| M04 | Read Claude quota from the status line, never from the undocumented usage endpoint | built | `ops/claude-statusline.mjs#rate_limits` |
| M05 | A SQLite queue with immediate transactions and idempotency keys | built | `apps/server/src/watch/store.ts#BEGIN IMMEDIATE` |
| M06 | A morning brief as a hub card, a file and one phone push | built | `apps/server/src/watch/service.ts#morning-brief-`, `apps/server/src/watch/push.ts#ntfy` |
| M07 | Set up the Mac mini for unattended 24/7 running under launchd | partial | `ops/setup-mac-mini.mjs#pmset`, `ops/setup-launchd.mjs#KeepAlive`. Missing: running it on the physical Mac mini, including one unattended reboot. |
| M08 | Run one resident Qwen3.5-9B on llama-server for triage, summaries and routing | parked | ADR 0024 Phase 2. Reopen when: Phase 1 runs on the Mac mini and the brief alone is not enough. |
| M09 | Contain the local worker: separate macOS user, sandbox runtime, firewall rule, append-only audit log, stop switch | parked | ADR 0024 Phase 2. Reopen when: the local model is installed. |
| M10 | Give the local model no tools and validate every output against a closed schema | parked | ADR 0024 Phase 2. Reopen when: the local model is installed. |
| M11 | Run the router in shadow mode against a golden set of 45 to 50 real cases with injection samples | parked | ADR 0024 Phase 3. Reopen when: Phase 2 is stable. |
| M12 | Escalate doubtful cases to a cheap cloud model with a hard daily cap | open | Listed as keep or drop, not decided (ADR 0024). |
| M13 | The local agent only proposes; it never starts the large models itself | rejected | ADR 0024: it may dispatch Opus or Gemini within a nightly budget, with draft pull requests as the furthest point. |
| M14 | Block remote images in cards written from untrusted text | open | The Markdown renderer has no image rule, so a message can load a remote address. Required before the dispatcher (ADR 0024). |
| M15 | Search with SQLite full-text search, adding vectors only past several thousand records | built | `packages/core/src/brain/brainFts.ts#export function writeBrainFts`, `packages/core/src/brain/brainFts.ts#export function searchBrainFts`. Built 2026-12-12 (ADR 0042 decision 10, ADR 0051 decision 5): `brain_fts` in `~/luka-brain/generated/brain_fts.sqlite`, rebuilt from scratch on every compile, BM25 with title and tags weighted 4x, `private/` and `local_only` never indexed; `npm run brain -- search`. Vectors stay out until the records pass 5,000. |
| M16 | Prefer Ollama as the runtime | rejected | ADR 0024: hidden cache memory, a structured-output hang and security flaws. |
| M17 | Buy the 24 GB machine for larger models | rejected | ADR 0024: the 16 GB machine is already owned. |
| M18 | Adopt OpenClaw, the GitHub MCP server or an agent framework | rejected | The report advises against all three: security record, injection risk and needless weight (ADR 0024). |
| M19 | Never rotate Google accounts automatically or use two at once on one machine | rejected | ADR 0026: all three run in parallel, and the risk that Google restricts them is accepted. Confirmed again on 2026-12-09 (ADR 0032) after reading Google's terms, FAQ and forum replies first-hand: the terms do not mention one person owning several accounts, and the "Not Supported" wording comes from forum replies. |
| M20 | Turn off telemetry in every Antigravity profile | open | A setting inside the app; the code cannot show it. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Google's Antigravity terms allow unmodified headless use (`agy -p`). They do not ban two or more paid accounts on one machine: their pooling clause covers "multiple users", and the penalty is suspension of Antigravity access only, with an appeal path. The ban on concurrent accounts and on automated rotation appears only in forum replies of 16 Nov and 28 Sep (no staff marker on the pages). Read first-hand on Google's own pages | 2026-12-09 | 2026-12-14 |
| Unmodified Claude Code headless use on a personal plan is allowed; the planned separate billing for it is paused, not cancelled | 2026-12-07 | 2027-02-01 |
| Claude Max and Ultra plans include monthly API credits. Unverified | 2026-12-07 | 2027-01-07 |
| Best resident model for 16 GB is Qwen3.5-9B, with Gemma 4 12B second | 2026-12-07 | 2027-03-01 |
| llama-server is steadier than Ollama for unattended use | 2026-12-07 | 2027-03-01 |
