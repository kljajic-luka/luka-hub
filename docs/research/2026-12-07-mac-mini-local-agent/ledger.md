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
| M03 | A read-only GitHub token that agents never see | built | `apps/server/src/config.ts#HUB_GITHUB_READ_TOKEN`, `packages/core/src/adapters/agentGuards.ts#HUB_GITHUB_READ_TOKEN` |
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
| M15 | Search with SQLite full-text search, adding vectors only past several thousand records | parked | Nothing indexes the files today. Reopen when: plain-file search often misses a decision that exists, or the records pass 5,000. |
| M16 | Prefer Ollama as the runtime | rejected | ADR 0024: hidden cache memory, a structured-output hang and security flaws. |
| M17 | Buy the 24 GB machine for larger models | rejected | ADR 0024: the 16 GB machine is already owned. |
| M18 | Adopt OpenClaw, the GitHub MCP server or an agent framework | rejected | The report advises against all three: security record, injection risk and needless weight (ADR 0024). |
| M19 | Never rotate Google accounts automatically or use two at once on one machine | rejected | ADR 0026: all three run in parallel, and the risk that Google restricts them is accepted. The terms were never read first-hand. |
| M20 | Turn off telemetry in every Antigravity profile | open | A setting inside the app; the code cannot show it. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Google's Antigravity terms (30 November 2026) allow unmodified headless use but ban account rotation and two or more paid consumer accounts on one machine. Second-hand: not read on Google's own page | 2026-12-07 | 2026-12-14 |
| Unmodified Claude Code headless use on a personal plan is allowed; the planned separate billing for it is paused, not cancelled | 2026-12-07 | 2027-02-01 |
| Claude Max and Ultra plans include monthly API credits. Unverified | 2026-12-07 | 2027-01-07 |
| Best resident model for 16 GB is Qwen3.5-9B, with Gemma 4 12B second | 2026-12-07 | 2027-03-01 |
| llama-server is steadier than Ollama for unattended use | 2026-12-07 | 2027-03-01 |
