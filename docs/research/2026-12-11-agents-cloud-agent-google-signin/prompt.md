# Prompt

- Sent: 2026-12-11T13:01:19.764Z by claude, depth standard
- Attached: nothing. The library brief is inside the prompt, under "What earlier research already settled"

---

How do cloud coding-agent automations (Cursor background agents and automations, plus similar products from 2025–2026) handle persistent browser sessions? Specifically: can such an agent stay signed in to a Google account in its browser across separate webhook-triggered runs? Does Google block or challenge sign-ins from these cloud VMs, and what do Google's terms say about automated use of the Gemini web app? Give practical setups that work today, the failure modes users report, and a ranked recommendation for running Gemini Deep Research through such an agent with low risk to the Google account.

## What earlier research already settled

### The system

- A single-user personal hub that runs coding agents (Claude Code CLI, Google Antigravity CLI, and a Grok bot over an async webhook and files) from a web UI, wrapped in a native Mac app and a native iPhone app, reached over a private Tailscale network.
- TypeScript monorepo: a Hono server on Node 22 with the built-in node:sqlite, a React and Vite web app, and plain Markdown in git as the shared memory (rules, state, decisions, lessons).
- Personal subscriptions only: unmodified official CLIs, no paid API keys. Up to three of the owner's Google AI accounts. Gemini Deep Research runs in the Gemini web app on a Grok Bot's own cloud computer, not through an API key.
- Agents run with full access on the owner's Mac. That risk is accepted.
- Unattended improvement runs (default three a day) are paused while their loop is redesigned. Until now typecheck, lint, tests, build and a diff-size limit had to pass before one merged; in the redesign a run also needs a check that fails before its change and passes after.
- A Mac mini (M6, 16 GB) is planned as the always-on host. The laptop runs the hub today.
- The owner builds this beside a day job. Something earns its place only if it saves time every week; vector databases, agent frameworks and enterprise infrastructure have not.

### Already built (do not recommend these again)

- Private GitHub repos for the hub and the brain, with CI
- Replay recorded agent streams in tests
- Stop asking for lessons at the end of every turn
- Log friction automatically and reflect on demand
- Keep AGENTS.md short and link to detail
- A short handoff brief and one-click review of a diff by a different model family
- Read each project's own state, decision and lesson files without changing their format
- Push to the phone when a run finishes, fails or needs you
- Queue follow-ups while a run is working, and collapse tool activity
- Fit the phone screen: dynamic height and safe areas
- Give the hub its own way to verify the running app
- Put effort into the cross-provider brain and the founder cockpit, not into running agents
- Do most monitoring with plain scripts, no model
- Poll GitHub with conditional requests instead of opening a public webhook
- A read-only GitHub token that agents never see
- Read Claude quota from the status line, never from the undocumented usage endpoint
- A SQLite queue with immediate transactions and idempotency keys
- A morning brief as a hub card, a file and one phone push
- Freeze a red test and run it on two SHAs: it must fail on main for the intended reason and pass on the change
- Persist a de-duplicated finding queue with claim, lease token and a durable decision
- One explicit auto-merge size policy: 300 production and 600 total changed lines, six production files, one outcome
- Independent review that is complete and fails closed
- Attach app-level QA (a required audit, one deterministic fixture scenario) to the proof receipt
- Schedule work against measured train capacity, with area leases only if workers wait
- Join automatic-run outcomes to the existing retro
- Measure kept-and-noticed yield with its denominators (day-14 verdict, exposure, active minutes, quota per pool)
- Owner approval for each versioned loop change (one lesson delta, provenance, a frozen regression case, rollback)
- Event-driven streaming and lock-free, batched git status
- Harden SQLite: busy timeout, WAL, immediate write transactions, indexes, checkpoint when idle
- Keep the shared brain when a repo has its own AGENTS.md, and start new projects with a small kit
- No blocking model call at the end of a turn
- Route by task and live quota with a small deterministic router, no model-based router
- A stronger model reviews weaker models' diffs before they merge
- Verify, diff-size and screenshot gates run outside the model
- Split the bundle and recover from missing chunks after an update
- Harden the Mac app: stable signing, supervised server, menu bar item, deep links
- Harden the iPhone app: reconnect, error screens, segmented recording, deep links
- Handle the 7-day free signing: pay for a developer account, or warn before expiry
- Add a thread kind and participants to the database now
- Cursor watermarks and ancestry-based invalidation
- Deterministic ledger and compaction
- Cache-aware switch router
- Hub-owned disclosure artifacts with line counts
- Continue, independent Critique, and Unstick
- Seam event and editable preview
- Offline handoff replay and manual live eval

### Partly built (deeper advice on the missing part is welcome)

- Check where requests come from and verify Tailscale identity. Missing: asking Tailscale who the caller is, and per-device tokens.
- Filter proposals hard and turn them into checks before prose. Missing: drafting the lint rule or test itself, and weekly batching.
- Guard memory writes: strip invisible characters, mark provenance, require approval. Missing: stripping invisible and direction-changing characters.
- Measure whether lessons help, including runs with and without them. Missing: the with-and-without comparison.
- Show pull requests and CI failures in the attention inbox. Missing: they appear in the Morning Brief only, not as inbox rows.
- A design token contract that keeps agents on style. Missing: a check that fails on off-spec values.
- A command palette with prefixes, highlighted matches and recency ranking. Missing: prefixes, highlights and ranking.
- Notion sync, and removal of the stub that exists for it. Missing: deleting the stub.
- Set up the Mac mini for unattended 24/7 running under launchd. Missing: running it on the physical Mac mini, including one unattended reboot.
- Give a fresh fixer a per-finding pack (scoped symbols, one neighbouring test, one extra-read request) instead of the whole project-state file. Missing: a red trace (a fresh fixer has none before its red test), the "one additional-read request" step, a compiler-backed symbol map (it reads exports and registered routes with line patterns), and the 1k static preamble (it is about 3.1k tokens).
- Budget attempts by stage and by measured quota, with time and tool limits and a hard stop on quota exhaustion. Missing: a reserve for interactive use and the estimated cost of work in flight, a read-only scout stage, and ceilings calibrated from p90 attempt deltas once there are enough runs with usage on the ledger.
- Seed discovery from observed user journeys, with an optional read-only scout that may return nothing. Missing: naming which user action an observation prevented, and the read-only scout.
- One typed triage inbox in place of several attention surfaces. Missing: one inbox for the Morning Brief card and the lesson review sheet, which are still separate surfaces.
- Split the root App component, keep composer state local, turn on the React Compiler. Missing: the feature split (App.tsx is still about 4,400 lines with composer state at the root) and the React Compiler.
- Keep the prompt prefix stable and mask old tool output in blocks. Missing: saving tool output over 4 KB to files and masking stale blocks. The CLIs own their transcripts, so check what the hub can control first.
- A human-approved ready-for-auto queue, at most three changes a day and a weekly cleanup run. Missing: the QA kit's findings queue without the owner approving each one (he can decline them), and there is no weekly cleanup run.
- Lessons graduate into checks, with a cap, hit counts and pruning. Missing: cap and pruning on file-level.
- OKLCH palette with contrast checks, calm streaming and one-column diffs on phones. Missing: the OKLCH palette and APCA.
- Harden CLI telemetry and evaluate persistent Antigravity. Missing: Phase 5 ACP/stream pooling is parked. Reopen when: live profiling shows a continuity or latency gap that justifies pooling.
- Split project STATE.md into slim active state.md (<=600 tok) plus archive/state-log.md (R1). Missing: splitting STATE.md on disk (now 72 KB) into a slim active file plus archive/state-log.md and surfacing repo ledger rejected rows (an earlier decision, Slice 1).
- Author brain/core.md (800-1,200 tok) with Taste Triplets, Shape-Up No-Gos, Topic Index and a 1,400-tok hard cap (R2). Missing: core.md with Taste Triplets, Shape-Up No-Gos, and Topic Index, plus commit-time and assembler 1,400-token hard caps (an earlier decision, Slice 1; project taste/decisions stay in each repo rather than brain/projects/).
- Run Qwen3.5-9B (4-bit MLX, 32K ctx) on the 16 GB Mac mini serialized after whisper.cpp for local Stage 1/3 extraction (R3). Missing: local Qwen3.5-9B extraction worker via llama-server or mlx-lm serialized with whisper (an earlier decision, Slice 2; an earlier decision / M16 keeps Ollama rejected).
- Implement BELIEFMEM conflict resolver (EXP/REV/DUP/CON/TENSION) and 7-card Weekly Diff Digest (R6). Missing: BELIEFMEM conflict classification (EXP/REV/DUP/CON/TENSION) and a weekly <=7-card batch diff digest (an earlier decision, Slice 3; extends S13).
- Harden CLI permissions (Read(.env), settings/core.md write denies) and block third-party text from automated memory writes (R10). Missing: targeted Read(.env) and settings/core.md write denies, plus source_trust gating to keep third-party text out of automated memory capture (an earlier decision, Slice 4).
- Standardize injection across Claude Code (--append-system-prompt-file + compact hook), Antigravity (AGENTS.md), and Grok ("Copy Grok-Safe Pack") (R11). Missing: --append-system-prompt-file and SessionStart compact hook for Claude Code, generated ~/.gemini/AGENTS.md and thin <=40-line per-repo pointer stubs for Antigravity, and automatic grok_safe redaction before copying to Grok (an earlier decision, Slice 4).
- Add cited_count, last_cited_at, and on-disk cap enforcement to lessons file, plus disable or sync Claude Code auto-memory (R14). Missing: cited_count/last_cited_at hit tracking, on-disk cap enforcement on (B13, an earlier decision Slice 5), and retiring/importing Claude Code's private MEMORY.md notes (currently 5 note files in the hub's personal Claude project memory directory, an earlier decision Slice 4).

### Rejected (re-suggest only with new evidence, and say what changed)

- Upgrade to Node 24 for full-text search: full-text search already works on Node 22.
- Sandbox every agent and deny access to credentials: full access stays on a single-user Mac.
- Persist every run event and run agents detached so restarts lose nothing: event sourcing is overkill. Runs replay from memory and leave checkpoints for a "Continue session" card.
- Full-text and vector hybrid search over the brain: no data to justify it.
- A nightly job that consolidates memory: no data to justify it.
- Remove the keyword router: an earlier decision kept a deterministic router and added quota failover.
- Add a Codex adapter: not a fourth engine.
- An in-browser code editor: On the report's own do-not-build list: pair with real editors.
- No native iPhone or Mac wrappers: Both were built: voice recording with a locked screen needs a native app.
- Multi-user accounts, a server database or shared subscriptions: The report's own do-not-build list: no payoff for one person.
- The local agent only proposes; it never starts the large models itself: it may dispatch Opus or Gemini within a nightly budget, with draft pull requests as the furthest point.
- Prefer Ollama as the runtime: hidden cache memory, a structured-output hang and security flaws.
- Buy the 24 GB machine for larger models: the 16 GB machine is already owned.
- Adopt OpenClaw, the GitHub MCP server or an agent framework: The report advises against all three: security record, injection risk and needless weight.
- Never rotate Google accounts automatically or use two at once on one machine: all three run in parallel, and the risk that Google restricts them is accepted. Confirmed again on 2026-12-09 after reading Google's terms, FAQ and forum replies first-hand: the terms do not mention one person owning several accounts, and the "Not Supported" wording comes from forum replies.
- Pin automated Google work to one identity: an earlier decision and an earlier decision decision 1: the owner chose all three accounts in parallel after reading the terms, the FAQ and the forum replies first-hand, and accepts the risk that Google restricts them (ledger M19 in the Mac mini report stays rejected). Slice 3 keeps the three pools apart and adds per-account headroom. an earlier decision lists a recheck of the terms on 2026-12-14.
- A blocked, safety-adjusted 50-slot comparison of the old and the new loop: . the owner declined running the 50-slot A/B comparison in an earlier decision because arm A would require rebuilding a safety-adjusted legacy baseline and 25 slots per arm only detect gross differences; real cohort yield and cost are tracked directly in OutcomeStore instead.
- Permanent Slack-like channels where agents chat: The report's own skip list: many times the tokens, drift and agreement for its own sake.
- A vector database, semantic retrieval or a knowledge graph: no data to justify it. Plain Markdown in git is faster to audit.
- Heavy spec-driven waterfall toolkits: The report's own skip list: more documentation than code, soon stale.
- A telemetry stack per worktree, or cloud microVMs: The report's own skip list: too much memory and upkeep for one person.
- A trained or model-based router: The report's own skip list: latency and upkeep outweigh the savings at this volume.

### Parked until a trigger

- Upgrade to Claude Max and run background calls on its API credits. Reopen when: Anthropic's own pricing page confirms the credits.
- Rebuild the mascot in Rive. Reopen when: the Rive account leaves the free plan, which adds a splash screen.
- Scan, log and retire installed skills. Reopen when: the hub installs third-party skills.
- Run one resident Qwen3.5-9B on llama-server for triage, summaries and routing. Reopen when: Phase 1 runs on the Mac mini and the brief alone is not enough.
- Contain the local worker: separate macOS user, sandbox runtime, firewall rule, append-only audit log, stop switch. Reopen when: the local model is installed.
- Give the local model no tools and validate every output against a closed schema. Reopen when: the local model is installed.
- Run the router in shadow mode against a golden set of 45 to 50 real cases with injection samples. Reopen when: Phase 2 is stable.
- Search with SQLite full-text search, adding vectors only past several thousand records. Reopen when: plain-file search often misses a decision that exists, or the records pass 5,000.
- Short multi-agent council rooms: blind first round, two rounds at most, human judge. Reopen when: the app split, the review gate and lesson graduation are finished and a decision needs a second model's view.
- Put local inference behind one configurable provider for background jobs. Reopen when: Phase 2 of the Mac mini dispatcher starts.
- Qwen3.5-9B semantic worker. Reopen when: Mac mini 24/7 cutover is complete and eval:handoff --live shows deterministic-only continuity gaps.

### Suggested before, not decided yet

- Scan for secrets and hidden Unicode characters in CI
- Numbered database migrations instead of adding columns on start
- Back up the hub database itself
- Split the large server module into domain modules
- Drive Antigravity through its agent protocol server instead of command flags
- Give Grok read-only GitHub access to the brain and turn its training off
- Shape Up style pitches with appetite and no-gos
- A weekly shipping digest and a deterministic "what next"
- Virtualize long streams and large diffs
- Add mascot states for blocked, rate limited and overnight
- Install a pinned set of third-party agent skills
- Escalate doubtful cases to a cheap cloud model with a hard daily cap
- Block remote images in cards written from untrusted text
- Turn off telemetry in every Antigravity profile
- Give each parallel run its own file scope before it starts
- Add 3-part End-of-Walk Say-Back and ambient provisional auto-filing with 21-day TTL from owner voice only (R4)
- Add derived brain_fts SQLite FTS5 index (title/tags 4x weighted) rebuilt on git commit (R5)
- Add Brainstorm Partner standing instructions (human-first, brain-grounded pushback, devil's advocate, 3-part wrap) (R7)
- Consolidate Antigravity CLI to one personal account and turn off training/telemetry across all three providers (R8)
- Build deterministic Unicode/BiDi/Tag sanitizer, brain/private/ cloud hard-block, and <user_memory_data> wrapper (R9)
- Add weekly Read-Only Local Lint pass (contradictions, >90d staleness, 2-repo promotions, cap checks) (R12)
- Build 40-case blind paired Decision Replay script (exact McNemar's test) and 3-number weekly CUSUM drift script (R13)

### Facts to re-check (they came from earlier research and expire)

- Google's Antigravity terms allow unmodified headless use (agy -p). They do not ban two or more paid accounts on one machine: their pooling clause covers "multiple users", and the penalty is suspension of Antigravity access only, with an appeal path. The ban on concurrent accounts and on automated rotation appears only in forum replies of 16 Nov and 28 Sep (no staff marker on the pages). Read first-hand on Google's own pages (as of 2026-12-09)
- Antigravity's additional terms permit headless use of the unmodified CLI and say nothing about one person owning several accounts; forum replies (28 Sep, 16 Nov, no staff marker) call account rotation and concurrent consumer accounts unsupported (as of 2026-12-09)
- Tailscale versions below 1.98.9 have a local privilege escalation (as of 2026-12-06)
- Claude Max and Ultra plans include monthly API credits. Unverified (as of 2026-12-07)
- agy usage --json lists quota groups with a weekly and a 5-hour window (remaining_fraction, reset_time), and agy -p --output-format stream-json reports usage per step and cumulatively in result.usage (as of 2026-12-09)
- The auto-run model is Gemini 4 Hydrogen at high effort (gemini-4-hydrogen-high); the quota group is found by the model's label in the group description (as of 2026-12-09)
- Anthropic: claude -p draws from the plan's limits when signed in with the plan (as of 2026-10-30)
- Subscription prices and plan limits for Claude, Google, Grok and ChatGPT (as of 2026-12-06)
- Unmodified Claude Code headless use on a personal plan is allowed; the planned separate billing for it is paused, not cancelled (as of 2026-12-07)
- Google Antigravity Additional Terms: Interactions may be human-reviewed and used to improve models unless Telemetry is OFF; deletion requires emailing <email>; section 6(b) bars raw model proxies and section 6(c) bars pooling across multiple users (verified on antigravity.google/terms/) (as of 2026-12-09)
- Claude Code --bare skips CLAUDE.md, auto-memory, hooks and OAuth and may become default for -p, while --append-system-prompt-file continues to work (as of 2026-12-09)
- Antigravity documents an agent protocol server for outside clients (as of 2026-12-06)
- Competing tools that run agents (Happy, Emdash, Zed, Conductor) still have no shared memory across providers (as of 2026-12-06)
- Best resident model for 16 GB is Qwen3.5-9B, with Gemma 4 12B second (as of 2026-12-07)
- llama-server is steadier than Ollama for unattended use (as of 2026-12-07)
- Benchmark and cost figures quoted in the report (task-mix gaps, repair rates, token savings) (as of 2026-12-08)
- Model rankings, prices and benchmark figures quoted for routing and review (as of 2026-12-08)
- Anthropic Consumer Terms (Claude Code Free/Pro/Max/Ultra): training ON retains 5 years, training OFF retains 30 days; /feedback, /bug and /share retain 5 years even with training OFF; EEA/UK/Switzerland Consumer Terms bar commercial use (verified on code.claude.com/docs/en/data-usage) (as of 2026-12-09)
- SpaceXSI Consumer ToS and Grok Bot Terms: Inputs grant an irrevocable, perpetual, sublicensable license; Grok Private Chat queues deletion within 30 days; Grok Bots for the same user share one persistent cloud environment (verified on spacexsi.com/legal/terms-of-service) (as of 2026-12-09)
- Qwen3.5-9B (4-bit MLX, ~6.0 GB) fits a 16 GB Mac mini alongside whisper.cpp (~11.4 GB sequential); head-to-head extraction accuracy vs. Haiku 4.5 / Gemini 3 Flash on messy 15-30 min founder voice walks is unmeasured (as of 2026-12-09)
- Free Apple signing lasts 7 days and cannot send push or update Live Activities remotely (as of 2026-12-08)

## Report format (required)

Write the report with exactly these headings, in this order:

1. **Summary**: at most 10 lines.
2. **Findings**
3. **Recommendations**: a numbered list, most valuable first. Each item is one sentence, then why.
4. **Risks and unknowns**
5. **What would change these conclusions**
6. **Claims**: one Markdown table with exactly these columns:

   | ID | Claim or recommendation | Kind | Confidence | Sources |
   |---|---|---|---|---|
   | C01 | ... | recommendation | high | 3, 7 |

   `Kind` is `fact`, `recommendation` or `risk`. `Confidence` is `high`, `medium` or `low`. `Sources` are numbers from the source list. Every ranked recommendation appears in this table.
7. **Sources**: a numbered list with the title, URL and date of each source.

Put charts in as images with a caption.
