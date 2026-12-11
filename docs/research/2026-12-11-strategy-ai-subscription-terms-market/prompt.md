# Prompt

- Sent: 2026-12-11T20:45:04.656Z by claude, depth max
- Attached: nothing. The library brief is inside the prompt, under "What earlier research already settled"

---

# Research task: what a workspace over every AI subscription is allowed to do under each vendor's terms, who else is building it, and whether it can become a product

You have no prior context. Everything you need is below. Today is December 2026. Prefer primary sources from 2025–2026: the vendors' terms of service, usage policies, plan pages, documentation and official statements; competitors' own sites, documentation, changelogs and pricing pages; credible reporting on enforcement. Quote the clause whenever terms decide an answer, with its URL and the date of the version you read. Where you rely on inference instead of a source, say so. I'm not asking for legal advice; I'm asking what the documents and the record say.

A separate report covers the engineering, so don't design the system here.

## 1. Who I am and what I want

I'm a solo developer. I build and use daily a personal AI workspace: a Mac app and an iPhone app in front of a small server on my own Mac, which runs AI coding and thinking agents on my projects.

I want to turn it into one product with one idea: **a single environment over every AI subscription a person already pays for.** Claude (Claude Code, and Claude's own apps), OpenAI (Codex and ChatGPT), Google (Antigravity and Gemini), Grok (Grok and its cloud bots). The person picks the engine per thread or per turn and can switch mid-task. Every engine shares one brain (rules, memory, decisions, project state). The workspace adds features no single vendor has, such as compiling a raw prompt into the right shape for the task and the engine.

I build it for myself first. Later, other people should be able to install it on their own machine and sign in with their own subscriptions. I will never pool, share or resell subscriptions, and the product never holds anyone's sign-in tokens.

## 2. How it drives the subscriptions, today and next

An engineering study (December 2026) recommended these routes, and I adopted them. Check the terms against exactly these:

- **Claude Code (Anthropic):** the unmodified `claude -p` command in headless mode with streamed JSON, on my own Mac, signed in with my own Claude subscription. It stays "non-bare" on purpose: as I understand it, the `--bare` mode skips the subscription sign-in and needs an API key, and Anthropic has said `--bare` will become the default for `-p`.
- **Antigravity (Google):** the unmodified `agy` command (`agy -p` with streamed JSON, or `agy acp`, a JSON-RPC server over stdio), with usage read from `agy usage --json`. Up to three of my own Google AI accounts; the workspace suggests a switch when one runs low and I confirm each switch.
- **Codex (OpenAI), next to build:** `codex app-server`, a JSON-RPC server over stdio started by my program, signed in with my own ChatGPT subscription, with usage read from Codex's local log files. The study says OpenAI documents this route for local and open-source apps and bars it for hosted services. I want the clause.
- **Grok Build CLI (SpaceXSI), considered for later:** the open-source `grok-build` command in headless or ACP mode on a paid X subscription. Not built.
- **Grok Bots:** cloud bots with their own persistent computer, woken by a webhook, exchanging files through a private git repository. One of them operates Gemini's Deep Research in the Gemini web app, signed in with my Google account.
- **Content crosses vendors:** one engine's output is given to another engine as context, for review or to continue the work. A shared memory built from my conversations with all of them is compiled into each engine's own instruction files (`CLAUDE.md`, `AGENTS.md`, skills folders).

## 3. An earlier decision I am reopening

I have now decided to build a Codex adapter through `codex app-server`, provided OpenAI's terms allow it; the notes appended below may still list it as undecided. The notes also include claims from the engineering study about vendor terms and plans. Check each of those yourself against primary sources and say where they are wrong or out of date; don't repeat them as settled. The notes also list "multi-user accounts, a server database or shared subscriptions" as rejected. That stays rejected. What is new and open is a different thing: other people installing their own copy and using their own subscriptions.

## 4. What to research

**Go deepest on A and B.**

### A. What each vendor's terms allow
For Anthropic, OpenAI, Google and Grok, on consumer and individual plans (and say where a team or business plan differs), give a verdict of allowed, unclear or prohibited, with the quoted clause, for each of these:

1. Running the vendor's own unmodified tool from my own program, on my own machine, for my own use, through the exact routes in section 2 (`claude -p` non-bare, `agy -p` / `agy acp`, `codex app-server`, `grok-build`).
2. Distributing a program that does the same for other people, where each person installs the vendor's tool and signs in themselves.
3. Any design in which a third-party program handles the subscription sign-in or its tokens. I don't plan this; I want to know exactly where the line is.
4. Unattended and scheduled use: background and overnight runs, several sessions in parallel.
5. One person using several of their own accounts with the same vendor.
6. Operating a vendor's consumer web app through a browser driven by another AI agent (my deep research route).
7. Passing one vendor's output to another vendor's model: as context, for critique, for comparison or benchmarking. Look for clauses about competing products, benchmarking and model development.
8. Building a persistent memory from my conversations and feeding it to other vendors' models.
9. Charging money for a product that sits on top of a customer's own subscription.

Also:
- Anthropic specifically: whether `claude -p` with a subscription sign-in keeps drawing on the subscription, the status of separate billing for headless use, and when `--bare` becomes the default and what that means for subscription sign-ins.
- OpenAI specifically: the clause on local apps using a ChatGPT sign-in through `codex app-server`, what counts as "hosted", and the December 2026 shared ChatGPT and Codex allowance (published limits, if any).
- The record of 2025–2026: policy changes, statements and enforcement against third-party tools that used subscriptions instead of API keys. What happened, to whom, what the vendor said, and what they recommend instead.
- The sanctioned alternatives each vendor offers to a builder like me: agent SDKs, partner or developer programs, API credits bundled with subscriptions, "sign in with" programs. What each costs and allows.
- The training and data-use position for content that flows through each route, and the settings that change it.
- How likely each grey area is to bite in practice: what users report (warnings, rate limits, bans) and how reversible it was.

### B. Who else is building this
- Every product or open-source project that is close: multi-agent orchestrators, agent desktops and editors that run several vendors' agents, aggregator chat apps, harnesses that sit above command-line agents. For each: which subscriptions or keys it drives and how, whether memory is shared across vendors, how switching works, what it adds on top (prompt help, review, routing), pricing, signs of traction, and what users complain about.
- Which of them use subscription sign-ins and which need API keys, and how each explains its position on the vendors' terms.
- The gap: what none of them does well that my three ideas cover (one brain across vendors, switching inside a thread, features above the engines). Say plainly if someone already does all three.

### C. Where the vendors are heading
- Each vendor's direction over the next 12 months, from roadmaps, releases and statements: memory, multi-agent features, support for other vendors' models inside their tools, open protocols, their own desktops and cloud agents.
- Which parts of my idea a vendor is likely to ship itself, and which parts no vendor has a reason to build because they span competitors. What stays valuable for an independent workspace.

### D. From my own tool to a product
- What must be true for other people to install it: local-first, no custody of credentials, setup across four vendors' tools, updates, the security model when agents run with real access, and the support burden for one developer.
- Open source, source-available or closed: what comparable tools chose, and how it affected trust, adoption and income.
- How comparable tools earn money without reselling model access: one-time price, subscription for the app, paid sync or hosting, team features, donations. What people pay and what conversion looks like where it is public.
- Who the first users would be and where they gather. What they say they want, in their own words.

### E. Risks and stop signs
- The ways this fails: a vendor closes the route, terms tighten, the vendors ship it themselves, support load, security incident. For each: early warning signs and what a sensible fallback is.
- The conditions under which I should keep it personal and not make it a product.

## 5. Constraints

- One developer, part-time, with a day job. No funding, no company behind it yet.
- No extra monthly cost for my own use. No paid API keys today.
- I accept some account risk for my own use. I would not accept putting other people's accounts at risk without telling them clearly.

## 6. What the findings must include

Inside the report format given below, make sure the findings contain:

1. **A terms matrix:** vendors down the side, the nine uses of section A across the top, each cell a verdict with the clause and its date.
2. **A competitor table** with the columns named in section B.
3. **The safest design rules** that follow from the terms: what the product must do and must never do to stay inside all four vendors' terms.
4. **Positioning:** two or three one-sentence ways to describe the product, with who each is for and which competitor it is measured against.
5. **A go or no-go list for making it a product,** with the facts that would flip each item.
6. **Open questions only I can decide,** each with your recommended option first.

## What earlier research already settled

### The system

- A single-user personal hub that runs coding agents (Claude Code CLI, Google Antigravity CLI, and a Grok bot over an async webhook and files) from a web UI, wrapped in a native Mac app and a native iPhone app, reached over a private Tailscale network.
- TypeScript monorepo: a Hono server on Node 22 with the built-in node:sqlite, a React and Vite web app, and plain Markdown in git as the shared memory (rules, state, decisions, lessons).
- Personal subscriptions only: unmodified official CLIs, no paid API keys. Up to three of the owner's Google AI accounts. Gemini Deep Research runs in the Gemini web app on a Grok Bot's own cloud computer, not through an API key.
- Agents run with full access on the owner's Mac. That risk is accepted.
- Unattended improvement runs (default three a day) are paused while their loop is redesigned. Until now typecheck, lint, tests, build and a diff-size limit had to pass before one merged; in the redesign a run also needs a check that fails before its change and passes after.
- A Mac mini (M6, 16 GB) is planned as the always-on host. The laptop runs the hub today.
- Direction since 2026-12-11: one product over every AI subscription a person has (Claude, OpenAI, Google, Grok), with any engine per thread or turn and one shared brain. Built for the owner first, so that others could later install their own copy with their own subscriptions. No pooled, shared or resold subscriptions.
- The owner builds this beside a day job. Something earns its place only if it saves time every week; vector databases, agent frameworks and enterprise infrastructure have not.

### Already built (do not recommend these again)

- Private GitHub repos for the hub and the brain, with CI
- Replay recorded agent streams in tests
- Stop asking for lessons at the end of every turn
- Log friction automatically and reflect on demand
- Keep AGENTS.md short and link to detail
- A short handoff brief and one-click review of a diff by a different model family
- Read each project's own state, decision and lesson files without changing their format
- A design token contract that keeps agents on style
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
- Colour tokens v2: OKLCH dark/light scale hued to the iris accent, fill and text accent tones (slice 1)
- Type, spacing and radius tokens: system-ui on Apple's 13/16 scale, tabular numbers, concentric radii (slice 2)
- Mac conventions in CSS: default cursor, non-selectable chrome, hover gating, no keydown beep (slice 3)
- Launch without a flash: inline background, transparent web view, reveal on firstPaint (slice 4)
- Five-state thread status model (Working, Needs you, Done-unreviewed, Error, Idle) (slice 5)
- Sidebar rows v2: no per-project icons, type hierarchy, status slot, trailing meta (slice 6)
- Needs you and Running rows, state bubbling, next-needing-you shortcut, Dock badge (slice 7)
- Sidebar behaviours: pinned, aging, archive, filter, resizable width, auto-hide (slice 8)
- First-run and empty states with a learning cue and one primary action (slice 9)
- Turn anatomy: Thought for Ns, folded activity group, edit chips, run footer, density toggle; prose never folded (slice 10)
- Streaming pipeline: Streamdown, word buffer flushed per frame, memoized finished turns (slice 11)
- Scroll pinning with Jump to latest and content-visibility on old turns (slice 12)
- Waiting timeline (1 s status line, 10 s timer, 60 s stall notice) and completion notifications when away (slice 13)
- Queue, steer, stop in the composer with fixed control positions (slice 15)
- Inspector shell: resizable, per-project persistence, Show Inspector shortcut (slice 16)
- Session overview cards: Changes, Files, Context, Health (slice 17)
- Changes drill-in part 1: Last turn / All / Branch scopes, per-file collapse, viewed count (slice 18)
- Changes drill-in part 2: stage or revert per hunk, batched line comments sent with Cmd-Enter (slice 19)
- Files and Context drill-ins: files by run, context meter by category, editable loaded memory (slice 20)
- Accessibility bridge: Reduce Motion, Reduce Transparency, Increase Contrast flags; focus ring (slice 22)
- Companion v2: event-only pills, rate limit, sits on long runs, On / Quiet / Off (slice 24)
- App icon in Icon Composer: companion head on an iris field with an amber eye (slice 25)

### Partly built (deeper advice on the missing part is welcome)

- Check where requests come from and verify Tailscale identity. Missing: asking Tailscale who the caller is, and per-device tokens.
- Filter proposals hard and turn them into checks before prose. Missing: drafting the lint rule or test itself, and weekly batching.
- Guard memory writes: strip invisible characters, mark provenance, require approval. Missing: stripping invisible and direction-changing characters.
- Measure whether lessons help, including runs with and without them. Missing: the with-and-without comparison.
- Show pull requests and CI failures in the attention inbox. Missing: they appear in the Morning Brief only, not as inbox rows.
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
- Question, approval, file and summary cards with keyboard answers and reserved heights (slice 14). Missing: file card generating/missing states (outputs arrive only at run end).
- Haptic map v2: documented meanings, prepare at touch-down, rate limit (slice 23). Missing: documented meanings, prepare at touch-down, rate limit, Mac alignment haptic (Phase E).
- Native iPhone sheets with detents and Home root (slice 30). Missing: native sheets with detents and the Home list root (an earlier decision, Phase F).

### Rejected (re-suggest only with new evidence, and say what changed)

- Upgrade to Node 24 for full-text search: full-text search already works on Node 22.
- Sandbox every agent and deny access to credentials: full access stays on a single-user Mac.
- Persist every run event and run agents detached so restarts lose nothing: event sourcing is overkill. Runs replay from memory and leave checkpoints for a "Continue session" card.
- Full-text and vector hybrid search over the brain: no data to justify it.
- A nightly job that consolidates memory: no data to justify it.
- Remove the keyword router: an earlier decision kept a deterministic router and added quota failover.
- An in-browser code editor: On the report's own do-not-build list: pair with real editors.
- No native iPhone or Mac wrappers: Both were built: voice recording with a locked screen needs a native app.
- Multi-user accounts, a server database or shared subscriptions: The report's own do-not-build list: no payoff for one person. Confirmed 2026-12-11; other people installing their own copy with their own subscriptions is a separate, open question.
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
- When cloud automations must run remotely, use a persistent external browser profile with a sticky residential proxy or persistent cloud desktop instead of Cursor's Playwright MCP or storageState replay: Rejected 2026-12-11: Costs money every month against the $0 rule, and the bot's persistent computer already keeps the sign-in. Report C03: recommendation, high confidence, sources 1, 3, 23, 24, 27, 29, 36. Not checked against the code yet.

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
- Run Gemini Deep Research locally on the Mac mini (or current laptop hub) using three separate non-default Chrome user_data_dir profiles serialized via the Hono SQLite queue without a heavy agent framework. Reopen when: two bot runs fail on sign-in or browser errors in 30 days, or the Mac mini runs 24/7. Report C01: recommendation, high confidence, sources 22, 27, 28, 29. Not checked against the code yet.
- Demote Grok Bot to a human-supervised live-view fallback rather than the primary unattended Deep Research runner until its playwright-proxy stability improves. Reopen when: a bot run fails on a playwright-proxy or browser error. Report C04: recommendation, medium confidence, sources 7, 8, 9, 10, 11. Not checked against the code yet.
- Trigger a pause-and-notify circuit breaker via existing phone alerts on login, 2FA, or CAPTCHA challenges, closing the profile cleanly instead of scripting logins. Reopen when: the first sign-in or CAPTCHA failure happens. Report C05: recommendation, high confidence, sources 9, 14, 27, 36. Not checked against the code yet.

### Suggested before, not decided yet

- Scan for secrets and hidden Unicode characters in CI
- Numbered database migrations instead of adding columns on start
- Back up the hub database itself
- Split the large server module into domain modules
- Drive Antigravity through its agent protocol server instead of command flags
- Give Grok read-only GitHub access to the brain and turn its training off
- Add a Codex adapter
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
- Isolate the three automated Google AI accounts from any primary personal Google account (Gmail, Drive, Photos, Workspace)
- Start every Deep Research task in a fresh Gemini chat and pace runs around the 5-hour refresh and weekly cap without aggressive auto-retries
- Keep non-Deep-Research unattended Google tasks on unmodified Antigravity CLI rather than automating the Gemini web UI
- Cursor Cloud Agents and Automations boot from mandatory environment Builds on isolated AWS Ubuntu VMs, and cursor-playwright MCP lacks persistent storageState or userDataDir configuration
- Grok Bot provides one persistent cloud computer shared across all Bots on an account, retaining browser sessions even after a Bot is deleted
- Grok Bot users reported playwright-proxy MCP server exited outages, browser-task refusals, and computer-use stalls in November 2026
- Google blocks scripted Playwright logins due to headless checks, Runtime.enable leaks, datacenter IP reputation, and IP/device drift, while Chrome DBSC protects Google authentication cookies
- Google's Terms of Service and Generative AI Prohibited Use Policy bar bypassing protective measures and automated data mining or scraping, and Reddit users report warnings and whole-account bans
- Since May 17, 2026, personal Gemini AI plans use a compute-based 5-hour and weekly meter rather than fixed Deep Research report counts, falling back to Flash-Lite when exhausted
- Google does not publish its exact anti-bot thresholds, DBSC enforcement scope on gemini.google.com, or Deep Research compute formula, leaving low-volume ban probability unquantified
- Any code or agent sharing a Chrome user_data_dir or CDP endpoint can access all authenticated cookies inside that profile
- Add OpenAI Codex first via codex app-server (JSON-RPC 2.0 over stdio) and tail local JSONL logs alongside /status13
- Add SpaceXSI Grok Build CLI (grok-build) second as your fourth local adapter while keeping Grok Bot restricted to async web/research jobs8
- Keep thin per-vendor adapters shaped around an internal canonical Thread/Turn/Item model instead of waiting on ACP alone28
- Run claude \-p non-bare with repo hook/MCP preflight checks, \--permission-mode dontAsk, CLAUDE\_CODE\_DISABLE\_AUTO\_MEMORY=1, and a \--bare-default probe alarm4
- Build deterministic brain compile from Markdown-in-git to native per-engine files plus derived FTS5 and keep vector DBs and graphs rejected1
- Standardize portable skills in.agents/skills/ with minimal frontmatter (name, description, when\_to\_use) and enforce security in hub/CLI permissions rather than hooks11
- Route all in-turn memory writes through a sanitized staging inbox with source\_trust gating and BELIEFMEM weekly review10
- Enforce asymmetric cross-vendor verification—non-author vendor on specs/plans/brain diffs, and same-model fresh or Low-effort merge-blocker scan on code diffs14
- Keep trained routers rejected and route deterministically by mode, live quota, effort escalation, and an OutcomeStore Wilson scoreboard3
- Deterministically harvest expiring 5-hour quota windows above a 25% interactive reserve using p90 mode-burn ceilings13
- Build Pass 2 dialect compilation \+ legacy-habit linting over Pass 1 Intent Cards, paired with universal strict JSON Schemas and 3-stage deterministic repair16
- Implement ContextLedger write-time output masking (\>4 KB file handles) and tail-only handoff placement instead of retroactive transcript editing21
- Add startup doctor probes (probe\_ok), a hot-reloadable models.json role catalog, numbered SQLite migrations, and zero-custody XDG config separation24
- OpenAI documents codex app-server OAuth token sharing as permitted for local and open-source apps while barring hosted or commercial services7
- Anthropic's \--bare flag speeds first-API-request startup by \~14% (secondary report) and is slated to become \-p's default, but skips OAuth/keychain auth and hooks4
- SpaceXSI acquired Cursor in August 2026, consolidated Grok Build and Grok Bot into The X Subscription in October, and renamed Cursor to Grok Build on November 30, 20268
- Wokey's Sept–Dec 2026 coding-terminal telemetry reports 86.2K avg tokens (224.6K Claude Code), 99.0%–99.5% input share, 91%–95% cache hit, and 5.0s–9.7s P50 TTFT ≥128K49
- Editing an earlier system prompt or message destroys exact-prefix KV cache and can trigger HTTP 400 errors on Claude Fable 5.2 preserved\_thinking calls22
- On 150 planted defects (arXiv:2610.01471v1), cross-model review beat same-model review on documents (30.1%–42.1% vs 17.4%–24.5% F1) and raised 2-pass union recall from 42.7% to 56.7% (*p* \= 0.006)15
- In KDD '26 evaluation on LiveCodeBench, Claude Opus 4.7 reviewing Codex GPT-5.5 improved correctness while GPT-5.5 self-review left its 91.4% baseline unchanged14
- When two models both err, 60% of both-wrong pairs produce the same wrong answer (ICML 2025), while agreement correlates weakly with correctness (Spearman ρ \= 0.20–0.59)94
- Letta migrated its agent memory into git-versioned Markdown in February 2026, and Hindsight's AMB Manifesto notes 1M-token windows reduce LoCoMo/LongMemEval discrimination1
- Cross-agent tests across 6 coding CLIs found 8 of 10 SKILL.md skills worked cleanly via.agents/skills/, while hook-based workflows degraded without native hooks11
- ContextLedger write-time file-handle masking achieved a 44.0% reversible reduction in tool-output tokens on OpenCode21
- Destyling untrusted text cut prompt-injection attack success from 61% to 10% (ICML 2026), while 2026 security audits found flaws in 17.3% of skills and 86% of sampled agent repos12
- OpenAI merged ChatGPT Thinking and Codex into a shared token allowance in December 2026, and Plus logs show large cached sessions (238K median) or Astra runs rapidly exhaust 5-hour windows13
- Rapid CLI and model turnover (GPT-5.5 retired Oct 14, Jules ending Dec 31, claude \-p \--bare transition, Grok rebrand) risks adapter breakage without capability probes4
- Unaudited third-party MCP servers (25 of 129 audited servers publishing no source) and OWASP ASI06 memory poisoning risk silent long-term hijacking without source\_trust gating89
- Motion tokens v2 with springs from duration and bounce; keyboard actions never animate (slice 21)
- Native menus and context menus for every command (slice 26)
- Window chrome: unified toolbar, drag region, traffic-light inset (slice 27)
- Native sidebar container with vibrancy hosting web content (slice 28)
- Native iPhone composer (slice 29)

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
- Safari has no prefers-reduced-transparency; corner-shape and interpolate-size are Technology Preview only (as of 2026-12-11)
- WKWebView requestAnimationFrame may be capped at 60 Hz (WebKit bug 173434 open) (as of 2026-12-11)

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
