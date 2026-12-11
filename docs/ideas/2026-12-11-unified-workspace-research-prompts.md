# One workspace over every AI subscription: two Deep Research prompts

- Date: 2026-12-11
- Agent: Claude Code
- Status: Run 1 sent at Max depth and landed 2026-12-11 (`docs/research/2026-12-11-strategy-unified-ai-workspace/`, decisions in [ADR 0051](../adr/0051-unified-workspace-engineering-decisions.md)). Run 2 was sharpened with run 1's routes, sent at Max and landed 2026-12-11 (`docs/research/2026-12-11-strategy-ai-subscription-terms-market/`, decisions in [ADR 0052](../adr/0052-unified-workspace-terms-and-open-core.md)).
- Decisions: [ADR 0050](../adr/0050-one-product-over-every-ai-subscription.md), [ADR 0051](../adr/0051-unified-workspace-engineering-decisions.md), [ADR 0052](../adr/0052-unified-workspace-terms-and-open-core.md)
- Based on: Luka's brief (2026-12-11). The hub and the brain become one product that unifies the big AI products (Claude Code, Codex, Antigravity, Grok Bot, Claude's own apps) by combining every subscription a person has into one environment: any engine per thread or inside the same thread, shared data, one brain. He named Tidy up as the kind of feature no vendor has.
- Luka's answers (brainstorm, 2026-12-11):
  - **Who it is for:** me first, built so others can install it later.
  - **Engines:** every major subscription: Claude, Codex and ChatGPT, Antigravity and Gemini, Grok.
  - **Deepest on:** all four offered. One brain every engine reads natively; sanctioned ways to drive each subscription, with the terms quoted; cross-vendor intelligence (critique, councils, quota portfolio); competitors and where the vendors are heading.
  - **How it runs:** two runs, engineering first, then market and terms.
- What the hub adds when it sends: the library brief (`npm run research -- brief`, without its own question) and the report format. Neither is in the prompts below. The brief is built from the main checkout, so it shows the Codex adapter as undecided only after this file's PR is merged and the hub's folder is updated; section 3 of each prompt covers both cases.

| Run | Title | Area | Topic | Parent |
|---|---|---|---|---|
| 1 | Unified AI workspace: how to build one thread and one brain over every AI subscription | `strategy` | `unified-ai-workspace` | none |
| 2 | AI subscription terms and market: what a workspace over every AI subscription may do, and who else is building it | `strategy` | `ai-subscription-terms-market` | none |

## Run 1: engineering (copy everything between the lines)

---

# Research task: one workspace over every AI subscription a person pays for (one thread, one brain, any engine), and the most advanced sound way to engineer it in late 2026

You have no prior context. Everything you need is below. Today is December 2026. Prefer primary sources from 2025–2026: vendor documentation and changelogs, protocol specifications, engineering posts by the teams that build these tools, source code of open-source harnesses, and papers with measured results. Where you rely on inference instead of a source, say so.

This report is about engineering. A second report will cover the vendors' terms of service in depth, competitors and the business side, so don't spend effort there. Do flag any design choice that depends on a terms question.

## 1. Who I am and what I want

I'm a solo developer. I build and use daily a personal AI workspace: a Mac app and an iPhone app in front of a small server on my own Mac, which runs AI coding and thinking agents on my projects.

I want to turn it into one product with one idea: **a single environment over every AI subscription a person already pays for.** Claude (Claude Code, and Claude's own apps), OpenAI (Codex and ChatGPT), Google (Antigravity and Gemini), Grok (Grok and its cloud bots), and whatever comes next. In it:

- I pick the engine per thread or per turn, and can switch inside the same thread, mid-task, without re-explaining anything.
- Every engine shares one brain: the same rules, memory, decisions, taste, project state and files, so it feels like one mind with several bodies.
- The workspace adds things no single vendor offers. An example that already works: one button turns my raw, rambling prompt into a well-formed prompt shaped for the task type and for the engine that will read it.
- It is as seamless, smart, efficient and current as it can be made. I want the most advanced design that is sound, and I want to know which parts are bold bets and what they cost.

I build it for myself first. It should be designed so other people could later install it on their own machine and sign in with their own subscriptions.

## 2. What exists today (verified in the code)

- **Stack:** TypeScript monorepo. A Hono server on Node 22 with the built-in SQLite, a React and Vite web app inside thin native Mac and iPhone shells, reached over a private network. Shared memory is plain Markdown in git: rules, live state, decision records, lessons, and a research library with a ledger of every past recommendation and its status.
- **Engines today:** Claude Code and Google Antigravity, each driven as the vendor's unmodified official command-line tool in headless mode with streamed JSON events, signed in with my own subscription. No paid API keys. The hub never reads or stores subscription sign-in tokens. Grok is reached through cloud bots that have their own persistent computer, woken by a webhook, exchanging files through a private git repository. There is no OpenAI Codex adapter.
- **Switching inside a thread:** built. On a switch, code (no model call) compiles a 900–1,400 token handoff ledger from git evidence, answered question cards, verification receipts and digests of the last turns. A session cursor per engine decides whether the receiving engine can resume its old session or must start fresh. Files changed since its cursor are marked for re-reading. Three intents: Continue, independent Critique, Unstick.
- **Thread state:** every agent turn ends with a typed card (act, confidence, artifacts, next speaker, state operations). The operations maintain a versioned per-thread state: goal, decisions, plan, open questions, last handoff. Agents can pass a baton to each other for a capped number of autonomous turns.
- **Routing and quota:** a small deterministic router (rules, live quota, cooldowns). Real usage bars per account from each tool's own numbers (5-hour and weekly windows). When one account runs low the hub suggests a switch and I confirm it.
- **Prompt compiler:** built in part. Pass 1 extracts an intent card (mode: execute, debug, plan, brainstorm, research or review; goal; ambition; my uncertainties; facts that must survive). Pass 2 renders the prompt. A deterministic check catches invented files and dropped facts. Per-engine prompt dialects are designed, not built.
- **Second brain:** designed, not built. An always-loaded core of about 1,000 tokens plus on-demand topic files in Markdown; typed records (principle, decision, killed idea, goal, open question) with provenance and review dates; full-text search in SQLite; delivered to each engine through its native mechanism (a system prompt file and hooks for Claude Code, a generated rules file for Antigravity).
- **Other pieces:** deep research runs sent from a thread, landing as a report plus decision cards; unattended improvement runs that must pass a proof check before merging; recorded agent streams replayed in tests.

## 3. An earlier decision I am reopening

The notes appended below this prompt may list "Add a Codex adapter" as rejected or as undecided. Treat it as open: the new goal is every major subscription, and I want your view on which engines to add and in what order.

Everything else listed there as rejected stays rejected unless you bring new evidence, and then say what changed (for example vector databases, agent frameworks, a trained router).

## 4. What to research

Go wide on how the best systems do each of these today, then narrow to what fits mine. "Use a common interface" is not an answer; I want named mechanisms, measured results where they exist, and what breaks. **Go deepest on C and D, then A.**

### A. Driving each subscription through an interface the vendor supports
For Anthropic, OpenAI, Google and Grok:
- Every official way to run the agent without its own interface: headless command-line modes, agent SDKs, app-server or editor protocols, cloud agents with webhooks. For each: the streaming event format, session persistence and resume, model and reasoning-effort selection, permissions and sandboxing, usage and quota telemetry, and how stable the interface has been over the last year.
- For each interface, one line on whether the vendor documents it as supported for use from another program with a subscription sign-in. Leave the legal detail to the second report.
- Which open protocols could replace per-vendor adapters: Agent Client Protocol, Model Context Protocol, agent-to-agent protocols, the shared rules-file and skills conventions. Which vendors support which, at what depth, and whether one protocol can be the hub's single agent interface or whether thin per-vendor adapters stay the better design.
- Capabilities that exist only inside a vendor's own app with no programmatic route (deep research, image and video generation): the supported options, if any.

### B. One thread, many engines
- The best design for a provider-neutral thread: a canonical event log owned by the workspace, with each vendor session treated as a disposable projection of it. Who has built this, what schema they use for messages, tool calls, diffs and artifacts, and what is lost in translation between vendors.
- Switching cost: what it costs in tokens, cache and latency to bring a second engine up to speed, and the best known techniques to cut it (resumable sessions, cache-aware prefixes, compiled ledgers versus summaries versus transcript replay, converting one vendor's session file into another's). Evidence on which preserves task continuity best.
- Several engines on one task at once: isolated working copies, merging, conflict handling, and when parallel work helps or hurts.

### C. One brain every engine reads natively
- The state of the art in agent memory in 2026 that holds up in practice, not only in papers: what to store, how to retrieve it, how to keep it true over months, and how to prove it helps.
- How each vendor's own memory and customization works (memory files, automatic memory, rules files, skills, hooks, projects, saved knowledge), and whether an outside tool can read it, write it, feed it or turn it off. The goal is one source of truth that each engine receives in the form it reads best.
- The delivery choices compared: generating each engine's native files from one source; one memory server that every engine mounts over a tool protocol; injecting a prefix into every prompt. For each: cost in tokens and cache, freshness, and which engine honours which.
- Portable skills, rules and hooks: how far one definition can run on every engine today, and what a build step from one source to every engine's format looks like.
- Learning from outcomes: turning corrections, accepted and rejected proposals, and review results into memory without it rotting or flattering me.
- Memory that the engines write to during a turn: how to let any engine add to the shared brain safely, with provenance, conflict handling and my approval where it matters.

### D. Intelligence only a multi-subscription workspace can have
- Routing by task type, live quota and my own measured results per engine. What works at one person's volume, and whether new evidence changes the earlier conclusion that a trained router isn't worth it.
- Cross-vendor checking: one vendor's model reviewing or verifying another's work. Evidence on whether a different vendor catches more than the same model reviewing itself, and the best protocol for it.
- Councils and ensembles: when several models on one question beat the single best model, when they only cost more, and the designs with real results (independent drafts then synthesis, debate, plan with one and build with another).
- Subscriptions as a capacity portfolio: flat-rate plans with rolling windows that expire unused. Scheduling background work into spare capacity, forecasting limits, and choosing which plan tier to buy from measured use.
- Anything else a workspace sitting above several vendors can do that none of them can do alone. Be inventive here and separate the proven from the speculative.

### E. Better input and better output than any single vendor gives
- Prompt compilation per engine: what each vendor's current guidance says a good prompt looks like for its models, where they differ, and how to render one intent into each dialect without drifting from what the user meant.
- Output contracts that hold across engines: typed turn endings, question cards, artifacts, verification receipts. How reliably each engine follows them, and repair strategies.
- Evaluation a solo developer can run to prove that a change in prompts, memory or routing helped.

### F. Efficiency
- Prompt caching, context limits, compaction and context editing rules per vendor, and how to order what the workspace injects so every engine's cache stays warm.
- Where the tokens go in a multi-engine thread, and the highest-yield savings.

### G. Staying alive when vendors change things
- How harnesses survive tool updates, renamed models, changed event formats and removed features: capability probing, recorded-stream tests, an adapter conformance suite, graceful loss of one engine.
- What "built so others can install it later" requires of the architecture now, so I don't build myself into a corner: per-user sign-in with no custody of credentials, configuration that isn't tied to my machine, an adapter boundary others could extend.

## 5. Constraints

- One developer, part-time. Recommendations must fit small slices on the existing TypeScript, SQLite and Markdown-in-git base. Prefer extending what exists over rewrites, unless you clearly argue for rewriting one part.
- Subscriptions only: official unmodified tools, no paid API keys, no extra monthly cost, never holding sign-in tokens. If the best design needs an exception, name it and its price.
- I confirm every account switch; nothing pools or rotates accounts silently.
- It runs on an always-on Mac mini with 16 GB of memory, with a small local model available for background jobs.
- A feature earns its place only if it saves time every week or makes input or output clearly better.

## 6. What the findings must include

Inside the report format given below, make sure the findings contain:

1. **A target architecture** for the unified workspace, drawn as layers (engines, sessions, thread log, brain, router, compilers, interface), marking what is new and what I already have.
2. **A per-vendor interface matrix:** supported interfaces, session and resume, telemetry, memory hooks, protocol support, stability, and the recommended way to drive each one.
3. **The boldest sound version** of each of B, C and D next to the conservative version, with what the bold one costs and what would make it fail.
4. **A ranked backlog** of 15–25 changes in slices of about a day each, with acceptance checks I can run, ordered by value against effort, including the order in which to add engines.
5. **Anti-patterns:** what similar projects tried and dropped, and why.
6. **Open questions only I can decide,** each with your recommended option first.

---

## Run 2: market and terms (copy everything between the lines)

Sharpened with run 1's findings (2026-12-11): section 2 names the routes run 1 recommends and ADR 0051 adopted, and section 4 A asks about them by name.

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

---
