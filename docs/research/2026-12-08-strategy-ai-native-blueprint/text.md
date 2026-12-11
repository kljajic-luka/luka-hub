

=== page 1 ===
Building a 9.5/10 Personal AI-Native
Company Hub: Architectural,
Model-Leverage, and Craft Blueprint for
Luka Hub
Upgrading Luka Hub from a capable 7.2/10 workbench to a 9.5/10 personal AI-native company
operating system does not require adding more agents, richer dashboards, or longer prompt
files. Across 2025–2026 engineering postmortems from OpenAI, Anthropic, Stripe, Ramp, and
Linear—paired with empirical studies of coding agents in production—the decisive gap comes
down to deterministic harness discipline, asymmetric model routing, cache-stable
context mechanics, and radical surface reduction1
. Because Luka Hub already ships the
hardest local primitives—worktree isolation, APFS copy-on-write dependency cloning, a local
merge train, plain-file two-layer memory, and native macOS/iOS shells—closing the remaining
gap means reversing three silent drag forces: verbose repository docs and uncached context
mutation that raise inference cost while lowering accuracy, unpartitioned autonomous runs
that shift the bottleneck into human review, and UI/runtime sprawl that erodes daily trust.
Every recommendation below is filtered strictly through a solo-builder, single-user, local-first
constraint with minimal or zero API spend across your three Google AI Pro (agy) accounts,
personal Claude Code subscription, Grok personas, local whisper.cpp, and planned 16 GB Mac
mini. Enterprise patterns built for 500-person teams, cloud MicroVM clusters, or
vector-memory infrastructure are explicitly rejected in favor of lean local rails. Where 2026
evidence is contested, comes from preprints, or originates from vendor blogs rather than
independent benchmarks, those caveats are stated plainly so you can calibrate risk before
writing code.
1. Executive Synthesis: Six Shifts From 7.2/10 Hub to
9.5/10 AI-Native OS
Moving Luka Hub into top-tier daily craft rests on six mindset and architectural shifts supported
by 2025–2026 field evidence.
1. Shift from Prompt Engineering to Deterministic Harness Engineering. Prose instructions
in AGENTS.md or CLAUDE.md remain probabilistic suggestions—a 12-model preprint
evaluation (Harness-IF, arXiv:2608.11727) measured pooled instruction compliance at
72.1–85.9%, dropping to 66.1–78.6% whenever a rule opposes model defaults2
.
High-throughput agentic codebases at OpenAI and Stripe stopped asking models to
remember architectural rules or run validation and instead moved hard invariants into
deterministic harness nodes: custom linters whose error messages instruct the agent on the
compliant fix, PreToolUse/Stop hooks, strict diff/file gates, and a hardcoded cap of at most two
CI repair rounds2
.

=== page 2 ===
2. Replace "More Context" with Lean Indexing, Progressive Disclosure, and Cache-Stable
Prefixes. Empirical experiments from ETH Zurich and LogicStar.ai (Gloaguen et al.,
arXiv:2602.11988) found that verbose LLM-generated AGENTS.md files lowered task success
by 2–3% while inflating inference cost by 20–23%, whereas Vercel's Next.js 16 vendor
evaluation showed a compact 8 KB documentation index raising pass rates from 53% to 100%3
.
At runtime, prompt-cache stability is the highest-leverage efficiency lever: concatenating
volatile metadata (live git status, timestamps, workspace drift) above static system instructions
or editing mid-conversation tool outputs every turn can collapse cache reuse and inflate cost
up to 2.64×11
.
3. Optimize for Accepted-Patch Yield and Asymmetric Review, Not Cheap Tokens. On
tightly scoped tickets backed by deterministic checks, fast/lightweight tiers (Gemini 4
Hydrogen, Gemini 3.8 Flash, Claude Haiku 5.5 under 100K tokens) approach frontier pass rates;
on ambiguous architecture or long-horizon terminal debugging, they collapse and burn quota
in retry loops15
. A controlled 2026 cross-model review study (Xiang et al., Agentic SE @ KDD'26)
found review pairings to be strongly asymmetric: having a stronger model review a weaker
model's draft lifted pass rates by +18.1 percentage points (71.6% to 89.7%), whereas letting a
weaker model rewrite a stronger model's draft dropped accuracy by 8.6 percentage points19
.
The solo multiplier is frontier spec + deterministic harness + cheap parallel execution +
stronger-model review gate.
4. Graduate Prose Lessons Into Executable Checks—Then Retire the Prose. Append-only
LESSONS.md files degrade into bloated markdown graveyards, while naive whole-file
summarization triggers "context collapse"
—documented in Stanford and SambaNova's ICLR
2026 ACE paper collapsing an 18,000-token playbook down to 122 tokens in one rewrite22
.
Compounding learning loops treat prose rules as temporary quarantine: atomic delta bullets
carry hit and recency metadata, repeatable failures graduate into a linter rule, hook, or
regression test, and the graduated prose is deleted immediately24
.
5. Collapse Eight Attention Surfaces Into Linear's "One Triage Inbox + Focused
Workspaces" Model. A November 2026 Harvard study of 655 firms (Chen & Stratton) found
that AI coding agents increased pull requests by 35.7% yet lengthened PR approval time by
56.1%, confirming that human attention—not code generation—is now the binding bottleneck6
.
Luka Hub's eight overlapping surfaces amplify that exact friction. Collapsing Morning Brief,
finished auto-run reviews, blocking decision cards, and Retro lessons into one keyboard-driven
Inbox (Triage) surface (Accept, Edit, Snooze, Drop), while modeling future multi-agent
brainstorming as ephemeral 1–2 round Council Rooms rather than permanent Slack
channels, restores Apple/Linear calm26
.
6. Treat Mechanical Speed and Native Shell Stability as First-Class Trust Features.
Premium feel breaks down when a 4,000-line App.tsx re-renders on every keystroke,
~250
background git spawns contend for .git/index.lock, node:sqlite runs without timeout or BEGIN
IMMEDIATE, or ad-hoc macOS builds silently reset TCC privacy permissions after every
self-update30
. Isolating composer state, switching to event-driven SSE and lock-free batched
git queries, signing Mac rebuilds with a free self-signed Keychain certificate, and hardening iOS
Tailscale/audio/provisioning flows shift perceived quality from side-project prototype to native

=== page 3 ===
daily tool32
.
2. Deep Findings by Pillar
Pillar 1: What Actually Makes a Project AI-Native From Day 1
1.1 Anatomy of an AI-Native Day-1 Harness: What Earns Its Keep vs. Dead Docs
In February 2026, OpenAI engineer Ryan Lopopolo formalized harness engineering (a term
coined earlier that month by Mitchell Hashimoto) after a small OpenAI team of three to seven
engineers shipped roughly 1 million lines of code across ~1,500 merged pull requests over five
months—averaging 3.5 merged PRs per engineer per day in roughly one-tenth the estimated
hand-coding time—without manually typing application code1
. Their most relevant lesson for a
solo builder was what broke first: a monolithic AGENTS.md encyclopedia failed immediately
because it crowded out task context, flattened priority so every rule looked equally urgent,
rotted as the repo changed, and could not be mechanically verified8
. They replaced it with a
~100-line AGENTS.md serving strictly as a table of contents linking into a structured docs/
tree so agents load domain context lazily through progressive disclosure, while moving every
architectural pattern and decision inside git so nothing critical lives outside the repository1
.
Early 2026 empirical research clarified why lean indexing succeeds where verbose context
dumps backfire. An ETH Zurich and LogicStar.ai study (Gloaguen et al., arXiv:2602.11988, testing
four models across 438 tasks on two benchmarks) reported that LLM-generated repository
context files—such as raw /init outputs—decreased task success rates by 2–3% while raising
inference cost by 20–23% and adding 2.45–3.92 extra steps per task3
. Human-written files
delivered a modest +4% success lift on AGENTbench while still adding 19–23% inference cost3
.
Execution traces explained the mechanism: agents faithfully obeyed instructions (triggering
1.6–2.5× more repo-specific tool calls, +27% test runs, and +22% grep searches), yet directory
overviews and style summaries duplicated what models already discover effortlessly from
source code3
. Removing all other repository documentation flipped LLM-generated files
positive (+2.7%), pointing squarely to redundancy rather than context files themselves9
. Nuance
matters here: later reviews noted that Gloaguen et al. tested human-written files only on
AGENTbench, while Lulla et al. (arXiv:2601.20404) associated AGENTS.md with 28.64% lower
median runtime and 16.58% fewer output tokens across 124 PRs in 10 repositories (with
comparable completion), and Khatri (arXiv:2607.27250) saw no measurable correctness
difference on a small 17-task sample40
. Meanwhile, in a January 2026 vendor evaluation on
Next.js 16, Vercel reported that an 8 KB AGENTS.md docs index lifted pass rates from 53% to
100%, beating both default on-demand skill retrieval (53%) and explicitly prompted skills
(79%)9
.

=== page 4 ===
Anthropic's official 2026 Claude Code documentation and its July 2026 Claude 5
context-engineering update converge on the same minimalism2
. Anthropic reportedly shrank
Claude Code's own system prompt by 80% through six shifts: trading rigid prose rules for
judgment cues, replacing verbose examples with cleaner interfaces, using progressive
disclosure via deferred tool loading, cutting repetition, delegating runtime preferences to
auto-memory, and pointing to rich reference files rather than pasting manuals upfront43
. Most
importantly, Anthropic draws a strict operational line between non-deterministic instructions
(prompts, CLAUDE.md, AGENTS.md, skills—which a model may overlook) and deterministic
controls (hooks, deny rules, typechecks, linters, tests, CI, and human merge gates—which the
harness executes every time regardless of model behavior)2
.
In practice, what earns its keep on Day 1 is narrow and concrete: a compact root AGENTS.md
(starting under 80 lines, hard-capped at 120 lines, well inside Anthropic's 200-line memory
ceiling) containing only non-inferable project facts—exact build/unit-test/lint invocations with
flags, forbidden paths, required env vars, and links into docs/; a one-line CLAUDE.md adapter; a
single-page Charter declaring explicit Non-Goals and testable v1 criteria; one fast
deterministic verify script (typecheck && lint && test:unit) plus a minimal regression/fixture
smoke test so agents have an objective oracle; one "golden path" canonical module pattern per
￼

=== page 5 ===
repo using boring, composable libraries; and starter architectural lint rules (eslint
no-restricted-imports, oxlint, or dependency-cruiser) whose error messages instruct the agent
how to fix boundary violations2
. Conversely, auto-generated directory maps, generic style
essays ("write clean code"), and heavy Level-3 Spec-Driven Development (SDD) waterfalls turn
into dead weight—one documented November 2025 SDD run produced 2,577 lines of
Markdown to generate 689 lines of code, and Thoughtworks analyst Birgitta Böckeler noted
that heavy spec-as-source toolkits stalled in 2026 while lightweight "spec-first" plans (SPEC.md
written before a fresh implementation session) were simply folded into normal coding-agent
workflows10
.
1.2 One Brain vs. Repo Memory: Preventing Context Rot and Context Amputation
Luka Hub's current bug—where adding a repo-level AGENTS.md disconnects Global Brain
Layer 1—mirrors an exact precedence gotcha in 2026 CLI harnesses. As of Claude Code
v2.1.277 (shipped September 18, 2026), Claude Code reads repository AGENTS.md natively
alongside Codex, Antigravity, and Cursor49
. However, Claude Code applies an explicit
precedence check: if any CLAUDE.md, .claude/CLAUDE.md, or CLAUDE.local.md exists in the
working directory or any parent directory, Claude loads those files instead of AGENTS.md
unless CLAUDE.md explicitly imports @AGENTS.md (or the Project instructions setting is
overridden)49
. Meanwhile, user-level ~/.claude/CLAUDE.md, managed policies, and
path-scoped .claude/rules/*
.md (using YAML paths: frontmatter) continue loading alongside
AGENTS.md49
. One subtle quirk reported by practitioners is that reading AGENTS.md directly
without a CLAUDE.md wrapper skips /memory, /context visibility, and InstructionsLoaded
hooks50
.
Preventing both context amputation (dropping your personal Global Brain whenever a project
defines AGENTS.md) and context rot (Anthropic's observation that transformer attention
stretches thin across n² pairwise token relationships as context grows52) requires a strict,
additive three-tier contract rather than an if/else fallback:
Memory
Layer
Exact
Location
Loading
Behavior
Permitted
Content
Strictly
Forbidden
Layer 1:
Global Brain
~/.lukahub/brai
n/PROFILE.md
+ RULES.md
(symlinked/syn
ced to
~/.claude/CLA
UDE.md and
prepended as
static prefix for
agy)
Always
loaded first as
an immutable,
cache-stable
prefix across
every repo45
Personal taste
defaults (Quiet
Studio
monochrome,
boring tech,
zero-ORM
bias), universal
safety rules,
proven
cross-project
lessons (≤60
Repo-specific
commands,
active task
plans, project
history,
dynamic
timestamps

=== page 6 ===
lines)
Layer 2: Repo
Root Index
./AGENTS.md
(+ 1-line
./CLAUDE.md
with
@AGENTS.md
for full Claude
hook//memory
parity)
Always
loaded
second
alongside
Layer 1—never
replaces it49
Exact
build/test/lint
commands
with flags, hard
boundaries
("never edit
generated/"),
links to
CHARTER.md,
STATE.md,
docs/decisions
/ (start ≤80
lines, hard cap
120 lines)
Directory
trees, prose
essays, generic
style advice,
completed
task logs
Layer 3:
Scoped &
On-Demand
./subdir/AGENT
S.md,
.claude/rules/*
.
md (paths:
frontmatter),
docs/decisions
/ADR-
*
.md,
STATE.md
Loaded lazily
only when
touching
matching file
globs or
opened
explicitly42
Module-specifi
c invariants
(e.g., SQLite
BEGIN
IMMEDIATE
rule scoped to
apps/server/**)
, active ADRs
including
Rejected
Alternatives,
live working
state
Global
preferences,
unindexed
scratchpads
Two lightweight conventions lock this contract in place. First, because Claude Code loads
user-level instructions before project instructions without deterministic conflict
resolution—meaning conflicting rules leave the model picking unpredictably49
—Global Brain
Layer 1 must carry one explicit precedence line: "When repo AGENTS.md contradicts Global
Brain defaults, follow repo AGENTS.md.
" Second, collapse Luka Hub's overlapping Decisions
vs. ADRs into one mechanism: treat ADRs in docs/decisions/ as executable architectural
constraints carrying a mandatory Rejected Alternatives line so agents stop re-proposing
discarded architectures53
. Ephemeral session choices stay inside the thread or STATE.md; only
durable architectural boundaries become numbered ADRs.
1.3 Self-Improving Learning Loops That Actually Compound
The central challenge of Luka Hub's Session Retro loop is preventing docs/LESSONS.md and

=== page 7 ===
AGENTS.md from swelling into ignored markdown graveyards. Two 2026 findings explain why
naive self-learning degrades over time. First, SWE Context Bench (arXiv:2602.08316) showed
that selectively filtered past experience improves both accuracy and cost, whereas unfiltered
accumulated history hurts performance3
. Second, Stanford and SambaNova's ACE (Agentic
Context Engineering, ICLR 2026, arXiv:2510.04618) documented two failure modes when
agents periodically rewrite their own instruction files: brevity bias (summarizing away the
concrete edge case that fixed the bug) and context collapse (in one AppWorld trajectory,
whole-file rewriting shrank an 18,000-token playbook down to 122 tokens in a single step,
collapsing accuracy below baseline)22
. ACE avoided both by separating three roles—Generator
(executes the task), Reflector (critiques the trace against real test/tool outcomes in an
independent pass, never grading its own homework), and Curator (applies small, incremental
delta additions or retirements to atomic bullets tagged with date added, times helped, and last
fired)—producing +10.6% benchmark gains on AppWorld, +8.6% on finance, 86.9% lower
adaptation latency, and 91.8% KV-cache reuse (-82.6% billed input cost)22
.
Luka Hub's existing Retro pipeline (deterministic friction extraction → cheap triage → Sonnet
writer → user card deck) already mirrors ACE's split-role structure, missing only atomic
metadata, mechanical graduation, and systematic retirement. Upgrade it into a Four-Stage
Lesson Graduation Ladder:
1. Stage 0 — Deterministic Friction Capture (Zero Tokens): Record structured execution
traces only when real friction occurs—repeated test failures, lint errors, user corrections,
merge conflicts, or reverted hunks25
. Skip uneventful green runs entirely.
2. Stage 1 — Atomic Delta Quarantine: Draft a 1–2 line positive instruction ("Wrap every
node:sqlite write transaction in BEGIN IMMEDIATE"
, following Anthropic's 2026 finding
that positive targets outperform negative "don't" rules44) stamped with id, added
_
at,
hit
_
count, and last
_
fired25
. Cap docs/LESSONS.md strictly at 25 active bullets and never
append unvetted lessons to root AGENTS.md.
3. Stage 2 — Mechanical Graduation (Enforce, Don't Remind): Follow OpenAI's harness
engineering philosophy and 2026 tooling like Flow-Next's Harden path, which explicitly
stops writing CLAUDE.md/AGENTS.md prose for any lesson a deterministic check can
enforce2
. During triage, ask whether an ESLint/oxlint rule, PreToolUse hook, Stop gate, or
regression unit test can catch the failure mechanically (e.g., banning fs.readFileSync
inside SSE handlers or bare git status without --no-optional-locks). When yes, generate
the check instead of prose.
4. Stage 3 — Pruning & Scheduled Hygiene: Once a lesson graduates into a deterministic
check, delete the prose bullet immediately so it stops burning tokens. Every ~20
sessions (or monthly), run a read-only audit modeled on Claude Code's /doctor
prompt-audit and its community-documented Auto Dream consolidation (which prunes
bloated ~280-line memory files down to ~140 lines under a 200-line ceiling) to drop dead
file paths, contradictory rules, and zero-hit lessons older than 30 days2
.
To verify that lessons genuinely reduce repeat mistakes instead of creating documentation
theater, track three lightweight SQLite counters per project: Repeat Friction Rate (percentage
of sessions hitting a previously recorded friction signature—aiming toward the "Zero Repeat

=== page 8 ===
Regressions" operational standard57), Autonomous First-Pass Verification Rate (share of runs
passing verify before any repair turn57), and Graduation Ratio (share of accepted Retro
proposals converted into deterministic checks/tests versus lingering markdown).
Pillar 2: High-Efficiency Leverage From Cheaper Models and Tiered
Subscriptions
2.1 Frontier vs. Cheap Model Division of Labor (Late-2026 Reality)
Across late-2026 API catalogs (August–December 2026 snapshots; note that vendor models
and prices shift roughly monthly58), token costs span roughly 30–200× across tiers—from
0.50 per million tokens for Claude Haiku 5.5 (prompts ≤100K) up to 10 for Sonnet 5.5,
0. 10/ 2/
20 for Opus 5.5, and 40– 50 for the Claude Fable 5 family15
. Even on fixed consumer
4/ 8/ 10/
subscriptions, that multiplier maps directly to quota exhaustion speed: one sprawling Opus or
Gemini 4 Neon session consumes the headroom of ten to twenty Hydrogen or Haiku runs.
Late-2026 benchmarks reveal a sharp split by task horizon, not a uniform quality penalty. On
contained, well-specified coding benchmarks, cheap/fast tiers nearly match flagships: on
DeepSWE v1.1, Gemini 3.8 Flash ties Claude Opus 5 at 74% (±1 pp vs. ±4 pp)18; on Scale's
SWE-bench Pro V2, Claude Haiku 5.5 scores 87.2 against Sonnet 5.5's 95.816; and on third-party
aggregator BenchLM's December 6, 2026 composite index (BenchAlign v6.0), Google's
lightweight Gemini 4 Hydrogen scores 79.1—trailing frontier leaders Claude Fable 5.2 (93.3),
Gemini 4 Neon (92.1), GPT-6.2 Astra (90.9), and Claude Opus 5.5 (82.6), yet holding its own
against mid-tier Claude Sonnet 5.5 (77.6)62
. On open-ended, long-horizon terminal
engineering, however, the frontier pulls far ahead: on Terminal-Bench 4.0, Claude Opus 5.5
leads at 64.8–64.9% and Sonnet 5.5 reaches 61.8%, whereas Haiku 5.5 drops to 39.2%,
DeepSeek V4.1 Flash sits at 42.3% (vendor-reported October 17 update, up from 31.2%), and
Gemini 3.8 Flash falls to 19.1%16
. Likewise, on end-to-end backend service generation
(BackendForge, arXiv:2607.11042), even top models drop from 55.4% on base checks to 28.6%
under strict final oracles7
.
Evaluating models by the accepted-patch budget (quota consumed per merged diff plus
human review minutes15) draws a crisp division of labor. Cheap/fast models (Gemini 4
Hydrogen, Haiku 5.5 ≤100K, local 9B–12B) deliver 90–100% frontier quality on scoped
execution against explicit specs and failing tests, unit/integration test authoring, mechanical
refactors (renames, module splits, Tailwind token updates), UI/CSS fixes paired with
headless-Chrome screenshot and accessibility verification, bounded git conflict repair, /btw
read-only codebase Q&A, log compression, and friction triage15
. Conversely, cheap models
generate negative ROI—wasting multiple retry loops and 15+ minutes of human cleanup—on
ambiguous system architecture, cross-cutting refactors spanning >5–8 tightly coupled files,
long-horizon debugging where errors compound past step 4–5, long multi-condition prompts
(>2,000 tokens of nuanced constraints), novel visual taste/craft, and security or migration
boundaries15
.
16 GB Mac mini M4 Local Dispatcher Reality Check: Because macOS reserves roughly
one-third of 16 GB unified memory for the OS and system services, your practical
model-plus-KV-cache budget sits around 10–11 GB65
. November 2026 local benchmarks

=== page 9 ===
identify two leading open-weight candidates65: Qwen 3.5 9B (~5.1 GB at Q4
_
K
_
M,
~6.3 GB at
Q5
_
K
_
M, 4-bit MLX) leads on coding (53.2 vs. 44.2 for Gemma 4 12B on SWE-bench Verified,
per the Ornith-1.0-9B model card), leverages a 3:1 Gated DeltaNet hybrid attention
architecture for fast long-sequence generation, and excels at single tool calls, triage, and
summaries—though long chained tool calls degrade at Q465
. Gemma 4 12B QAT
(gemma4:12b-it-qat,
~6.6 GB weights plus 1–3 GB KV cache for 8K–32K context) runs at 30–50
tokens/sec at Q4 on M2/M3 MacBook Pros (Mac mini M4 offers 120 GB/s memory
bandwidth68), carries strong Google-reported general reasoning scores (77.2% MMLU Pro,
78.8% GPQA Diamond, 77.5% AIME 2026), and sustains multi-step reasoning and long
chained tool calls more reliably than Qwen 3.5 9B67
. Default the Mac mini dispatcher to Qwen
3.5 9B (Q5
_
K
_
M / 4-bit MLX) for instant background triage, async turn summaries, and
Morning Brief extraction—leaving generous RAM for Node, whisper.cpp, and headless
Chrome—and invoke Gemma 4 12B QAT only if a local workflow needs multi-step tool
chains65
.
2.2 Maximizing Leverage via "Spec + Harness + Verification" Amplification
A defining empirical result of 2026 is that the harness moves success rates more than the
underlying model: on Terminal-Bench 2.0, the exact same model swings 30 to 50 percentage
points depending on the wrapper loop around it64
. Three orchestration patterns let a narrow
slice of Opus/Neon quota multiply the output of your three Google Pro Hydrogen accounts:
1.
The Architect–Editor Split: Following Aider's architect pattern and 2026 tiered-agent
stacks, spend ~10–15% of session quota on Claude Opus 5.5 or Gemini 4 Neon to
inspect the repository, write a tight execution plan specifying exact allowed file paths,
architectural invariants, and a failing acceptance test (or visual assertion), then delegate
implementation and self-repair to Hydrogen High or Haiku 5.5 (≤100K context)16
. The
frontier model re-enters only if deterministic checks stay red after two repair turns5
.
2. Stripe Minions' Hybrid Blueprints (Deterministic Rails Around Agentic Nodes):
Stripe's unattended Minions—reported in Stripe's February 2026 engineering posts as
shipping 1,300+ human-reviewed PRs/week (with later 2026 third-party profiles citing
much higher weekly totals)—orchestrate runs through Blueprints that alternate
LLM-driven agentic nodes with hardcoded deterministic code nodes (devbox setup,
Toolshed MCP tool prefetch cutting ~500 tools to ~15 task-relevant tools, lint/typecheck,
tests, PR creation)5
. The model is never asked whether to run validation; the harness runs
it unconditionally and caps automated CI loops strictly at at most two rounds before
handing back to a human5
. Ramp's Inspect—growing from ~30% of merged PRs in
January 2026 to ~74–75% by May 2026 according to company talks and case
profiles—pairs snapshot-restored Modal sandboxes with closed-loop visual browser
previews77
. Moving Luka Hub's preflight, verify, screenshot/axe QA, and diff-budget gates
into hardcoded TypeScript blueprint nodes inside packages/core ensures no cheap
worker can rationalize skipping checks.
3.
Asymmetric Cross-Model Review Gates (Stronger Model Reviews Cheap
Drafts—Never Reversed): A controlled KDD'26 study by Xiang, Zhang, Zhang, and Xu
(arXiv:2607.21656, testing 116 medium/hard LiveCodeBench Python problems where

=== page 10 ===
reviewers inspect code without running tests) uncovered a sharp reviewer hierarchy19
.
Having Claude Opus 4.7 review Codex GPT-5.5 drafts raised pass rates by +18.1
percentage points (71.6% → 89.7%, delivering 26 fixes with only 5 regressions), beating
Codex self-review (84.5%)20
. Reversing the roles hurt badly: Codex reviewing Claude
drafts lowered accuracy from 91.4% to 82.8% (-8.6 pp), fixing 3 failures while breaking 13
passing solutions20
. Complementary 2026 evidence adds nuance: Song's October 2026
preprint (30 artifacts, 150 planted bugs) found that two different model families detected
56.7% of planted errors versus 42.7% for two passes of the same family, and practitioner
data from Astralab showed Claude accepting 93% (682/731) of assessed Codex PR
comments when Claude remained in control82
. Rule for Luka Hub: Use Claude
Sonnet/Opus (or Gemini 4 Neon) as a pre-merge review gate on autonomous Hydrogen
diffs; never allow a weaker model or @grok-critic to directly rewrite a frontier Opus/Neon
patch—restrict peer/weaker critics strictly to non-destructive advisory comments.

=== page 11 ===
2.3 Token, Context, and Subscription Quota Optimization
Even with flat consumer subscriptions, token efficiency directly controls how long your quota
lasts and how fast agents respond—because Anthropic enforces independent RPM, ITPM, and
OTPM rate limits where prompt-cache hits reclaim input-token headroom directly, and
Google's rolling 5-hour and weekly consumer quotas weight prompt complexity and
conversation length83
. Four runtime mechanics capture the bulk of the gains:
1. Engineer Strictly for Prefix / KV-Cache Stability. Manus identifies KV-cache hit rate as "the
single most important metric for a production agent"11
. On Claude Opus 5.5 and Sonnet 5.5,
cache reads cost 0.05× base input (a 95% discount, or 2.5–10% across recent Claude tiers)
across a 20-block lookback window obeying the strict invalidation hierarchy tools → system →
￼

=== page 12 ===
messages59
. A real-world 2026 OpenClaw bug (#49700) showed the exact cost of violating this
rule: concatenating volatile runtime values (time, workspace state) into a monolithic system
prompt caused 96% of requests (138/143) to trigger full ~118K-token cache writes while
only 10.5% read from cache14
. Similarly, Claude Code issue #14963 and community profiling
confirmed that placing live working-directory git status ahead of static tool definitions forces
~6,415 tokens of prefix cache rewrites on file changes13
. Freeze Luka Hub's prompt layout
strictly as [Static Tool Definitions] → [Static Global Brain Layer 1] → [Static Repo AGENTS.md],
keep conversation history append-only, mask unavailable tools rather than mutating tool
schemas mid-session91
, and move dynamic STATE.md, timestamps, and git state to the end of
the latest user turn (or let the agent read them on demand).
2. Use Periodic Block Observation Masking—Not Per-Turn Editing or Flagship
Summarization. In multi-step coding sessions, most context growth is verbose command
output the agent never consults again; 21,000 tokens of raw test logs can push a 9-token
constraint out of effective attention93
. Anthropic's context-editing tool-result clearing shrank a
worked example from 70,000 to 25,000 tokens (-64%)86
, and JetBrains' "The Complexity Trap"
(Lindenbauer et al., NeurIPS 2025 DL4C, arXiv:2508.21433) showed that simple observation
masking matched or slightly exceeded LLM summarization solve rates at roughly half the
uncached cost (-52%)3
. However, because JetBrains' original study did not price prompt
caching, a 2026 cache-aware simulation (GetNadir, pricing cache reads at 0.1× input) revealed
a crucial operational trap12: mutating old tool outputs on every single turn invalidates the KV
cache tail, spiking 40-turn cost to 2.64× raw (89% cache writes) and more than doubling prefill
latency (85.9s vs. 40.0s). Running LLM summarization on the flagship model every 10 turns also
ran +16% more expensive than doing nothing over 40 turns12
. The winning strategy is periodic
block masking every 10–20 turns (replacing stale observations older than the last ~10 tool
calls or ~40K tokens with 1-line externalized log paths), paired on long 60–100-turn runs with a
cheap-model summary every 20 turns (-37% simulated cost at 100 turns)12
. Finally, respect
Claude Haiku 5.5's sharp 100K-token pricing/quota cliff ( 0.50 ≤100K vs. 2.50
0. 10/ 0. 50/
>100K) by keeping Haiku subagents and /btw calls strictly below 100K tokens16
.

=== page 13 ===
3. Cap Fan-Out and Pass Condensed Results, Never Transcripts. Anthropic's June 2025
multi-agent research post measured its multi-agent system consuming roughly 15× the
tokens of a single chat turn (~70,000–80,000 tokens for a supervisor plus 3 subagents vs.
~5,000 tokens for one agent) due to repeated prefixes and full-transcript handoffs86
. Enforce
result-only handoffs (structured conclusions, file paths, and diff stats rather than raw
transcripts), cap concurrent subagent spawns via a hard semaphore tuned to your three
accounts, and keep dense, tightly coupled code edits inside a single agent window—a domain
Anthropic explicitly flags as a poor fit for multi-agent splitting84
.
4. Simple Quota-Aware Routing & Zero Blocking Background Calls. Because Google ended
consumer AI Pro/Ultra access in Gemini CLI on June 18, 2026 and routed consumer plans
through Antigravity CLI (agy) with rolling weekly/5-hour limits plus per-minute rate caps83
,
Luka Hub needs a lean deterministic admission router—not a heavyweight ML router (which
￼

=== page 14 ===
2026 routing analyses warn costs more to maintain than it saves below 10M monthly tokens100).
Route on static metadata heuristics (task class, touched file count, red-test status) combined
with live account health64: separate "Usage limit reached" (stamp cooldown
_
until and fail over
immediately to the next Google Pro account) from transient "high demand" / 429 bursts
(exponential backoff)83; run a fail-closed preflight quota check before unattended auto-run
batches102; and eliminate Luka Hub's 12-second blocking end-of-turn summary call by
computing deterministic diff/tool summaries in 0ms in Node and firing any prose summary
asynchronously on your local Qwen 3.5 9B model after unlocking the composer61
.
2.4 Autonomous Background Runs Without "AI Slop"
Large-scale 2026 empirical studies expose the exact failure modes that turn unattended agent
fleets into busywork machines. First, human review becomes the true bottleneck: Chen &
Stratton's November 2026 Harvard study of 655 firms found that AI coding agents increased
opened PRs by +35.7% and commits by +36.0%, yet resolved Jira issues rose only +13.7%
(marginally insignificant) while time from PR submission to approval jumped +56.1% (from a
3.56-day baseline) and comments per PR climbed +38.6%6
. Only 62.7% of incremental agent
PRs merged (versus 86.1% baseline), shifting developer effort out of coding (-22.7%) and into
review (+43.4%)6
. An NBER study of 500,000+ GitHub developers (Demirer, Musolff & Yang)
observed a similar compression: +240% commits translated to +30% releases6
. Second,
uncoordinated parallel agents collide constantly: AgenticFlict (Ogenrwot & Businge, AIware
2026, arXiv:2604.03551) measured a 27.67% merge conflict rate across 107,000+ agent PRs,
while Xu, Subramanian & Karthik (arXiv:2607.04697) replayed three-way merges across 747
co-active pairs and recorded 41.7% textual conflicts for cross-agent pairs versus 19.8% for
same-agent pairs, with 79.4% of agent PRs overlapping temporally7
. Third, task selection
dominates model choice: a task-stratified MSR'26 study (Pinna et al., arXiv:2602.08915) found
a 29 percentage point acceptance gap across task categories, far exceeding differences
between rival coding agents105
.

=== page 15 ===
Luka Hub's existing auto-run harness (isolated worktrees, serialized rebase merge train, max
two self-repair turns, <800 lines / <40 files, green CI, headless-Chrome screenshots) already
tracks industry best practices5
. Four surgical additions close the remaining slop vectors:
restrict auto-run strictly to a human-curated ready-for-auto queue (never letting
background workers invent speculative refactors)29; enforce pre-flight disjoint path
soft-locks on the run board so Accounts 1–3 never edit overlapping directories concurrently7;
allocate at most one weekly slot to OpenAI-style continuous garbage collection (dead code,
stale doc pointers, test flakes, WCAG contrast regressions)8; and gate every green Hydrogen
diff behind a single read-only Claude Sonnet 5.5 pre-merge review (explicitly checking for
weakened assertions, Martin Fowler's noted risk when AI authors both code and tests108) while
capping daily autonomous output to ≤3 merge-ready diffs so evening review stays under 15
minutes6
.
Pillar 3: Seamless, Calm, Premium Multi-Agent UX on Mac and iPhone
￼

=== page 16 ===
3.1 Unifying the Three Modern Agent Paradigms—And the Evidence on
Multi-Agent Rooms
By late 2026, agentic developer UX settled around three distinct primitives: Prioritized Triage &
Inbox led by Linear (dedicated Triage queue cleared with 1 accept / 2 decline / 3 duplicate / H
snooze, Priority Inbox, Cmd+K, and Linear for Agents keeping the human primary assignee
accountable while delegating to AI contributors)29; Parallel Worktree Workspaces exemplified
by Conductor (Mac + iOS wrapping Claude Code, Codex, and Cursor in per-task worktrees)
and OpenAI's Codex desktop workspace (project-grouped parallel threads, worktrees, inline
diff review side panel, Skills, and Automations)113; and Ephemeral Multiplayer Agent Channels
introduced by Slack Code (August 20, 2026), which spawns a temporary task-scoped channel
displaying live diffs, previews, and approvals, and auto-archives once complete specifically to
avoid permanent channel clutter and "crazy bot land"28
.
Before adding Slack-like multi-agent brainstorming rooms to Luka Hub, weigh the 2024–2026
empirical evidence on Multi-Agent Debate (MAD), because unconstrained LLM group chat
frequently underperforms a single strong model. An ACL 2026 study by AWS researchers
found that conditional on flipping an endorsed answer during debate, models were ~2.4×
more likely to abandon a correct answer than converge on one while burning ~5× the
tokens of greedy decoding and ~3× majority voting; debate proved net-harmful at 8B scale
and only turned net-positive at 70B+ frontier scale121
. Wynn, Satija & Hadfield
(arXiv:2509.05396) and Bertalanič & Fortuna (2026) likewise documented severe sycophantic
conformity and isolated self-correction beating unguided homogeneous debate121
. Practitioner
syntheses of 2024–2026 MAD papers highlight five recurring failure modes—clone agents
losing to simple self-consistency (Huang et al., ICLR 2024), peer conformity up to 85.5%,
plurality voting discarding correct minority answers (oracle gaps up to 32 points), problem drift
across 76–89% of generative tasks (EACL 2026), and over-convergence across long rounds (in
a controlled trading backtest summarized in 2026, 1–2 rounds cut max drawdown from 9.73%
to 5.33%—risk management rather than alpha—whereas a 4-agent, 5-round debate flipped
negative at -0.27%)26
. Crucially, Zheng et al. (EMNLP 2024, arXiv:2311.10054) found that
cosmetic system-prompt personas do not improve factual accuracy (and occasionally hurt it),
sharpening tone rather than truth124
—whereas mixing distinct model families (Zhang et al.,
arXiv:2502.08788) paired with distinct evaluation rubrics consistently helps26
.
The product verdict for Luka Hub is clear: unify brainstorming inside Luka Hub rather than
building a separate app, because decisions locked in deliberation must flow with one click
into repo ADRs (docs/decisions/) and scoped execution worktrees with zero manual context
transfer. Do not model it as a persistent Slack channel tree. Model it as a bounded,
ephemeral "Council Room" thread type governed by five evidence-based rails:
1.
Blind Independent Round 1: Selected heterogeneous agents (Claude Opus + Gemini 4
Neon + @grok-critic) answer the problem brief in parallel without seeing each other's
responses, blocking anchoring bias26
.
2.
Distinct Rubrics Over Theatrical Personas: Assign structural lenses (Codebase
Feasibility & Constraints vs. Simplicity & UX Craft vs. Edge Cases & Failure Modes) instead
of flavor-text roleplay26
.

=== page 17 ===
3.
Max 1–2 Structured Rebuttal Rounds: Instruct agents to revise only by citing a specific
unrefuted counter-argument and explicitly reward holding a valid minority position26
.
4.
Human Judge Over Majority Vote: Present a concise Divergence Matrix (Agreements,
Unresolved Trade-offs, Strongest Minority Objection) so you adjudicate directly rather
than letting conformity vote away a subtle catch26
.
5.
Terminal Graduation & Auto-Archive: Close every Council Room via Lock Decision →
ADR and/or Spawn Execution Worktree, immediately auto-archiving the room like Slack
Code so your sidebar remains calm28
.
3.2 Eliminating Surface Sprawl and Designing One-Handed 375px/390px iPhone
Flows
Calm, high-craft tools—Linear, Raycast, and single-user planners like Things 3—stay effortless
by obeying surface budgeting (5–9 items on the default screen, matching human
working-memory capacity of 4–7 chunks127) and strictly separating "doing" from
"analyzing"129
. Linear's default view shows only active work with minimal chrome while moving
telemetry to Insights, centralizing all incoming interruptions into one keyboard-driven
Inbox/Triage queue, and making Cmd+K the universal escape hatch for secondary controls128
.
Applying that exact discipline to Luka Hub collapses its eight overlapping attention surfaces
(detailed in Section 5.1): every Morning Brief digest, completed auto-run review, blocking
decision card, and Retro lesson proposal lands in one Inbox (Triage) queue; duplicated thread
banners, Distill, and empty Global Brain hero cards are deleted from primary real estate; and up
to seven stacked composer strips shrink into one clean composer row plus one quiet
metadata strip ([Model/Account] · [Context Ring] · [/btw]).
On a 375px/390px iPhone, walking sessions are short, interruptible, and thumb-driven127
.
Collapse desktop header clutter into a minimal ≤44pt title bar with a single right-side
Settings/Account sheet icon (making iOS Settings immediately discoverable) and anchor a
bottom-third thumb-zone layout with a 3-tab bottom bar (Inbox, Workspaces, Voice
Capture) plus draggable bottom sheets for primary actions (Approve & Merge, Steer / Redirect,
Pause Run)131
. When steering an active agent from your phone, expose a compact bottom
sheet offering three immediate thumb actions (Pause, Send Steering Note, Inspect Latest Tool)
rather than forcing you to scroll through raw streaming logs. For walking AirPods capture, pipe
whisper.cpp transcripts through a fast model (Qwen 3.5 9B or Haiku 5.5) to produce a
Structured Capture Card (Title, Target Repo, Spec Bullets, 1-Tap Start Worktree / Open
Council / Save to Backlog) landing in Inbox. Finally, for mobile diff review, a May 2026
engineering write-up from Code on the Go confirmed that side-by-side split diffs shrink to
20–30 characters per column on a 6-inch portrait phone and become unreadable134; default
iPhone diffs strictly to a unified vertically stacked diff with collapsible file headers,
bottom-bar hunk jumps, and seamless landscape rotation for wide TypeScript or Swift lines134
.
3.3 Visual Polish, Contrast Discipline, Motion, and Zero-Jank Streaming
Elevating Luka Hub's monochrome "Quiet Studio" aesthetic to Apple/Linear craft requires four
disciplined design-system upgrades. First, adopt Linear's LCH/OKLCH 3-input theme
architecture: Linear replaced 98 hand-maintained variables with a perceptually uniform LCH

=== page 18 ===
generator driven by just base color, accent color, and contrast (30–100), restricting blue tint in
neutrals and driving hierarchy via brightness/opacity steps rather than extra borders or font
sizes—embodying its 2026 principle that "structure should be felt, not seen"4
. Pair Inter Display
(headings) with regular Inter (body/UI), reserving monospace strictly for code, diffs, and
numeric counters rather than decorative tech styling4
.
Second, fix subtle-gray contrast failures permanently using a WCAG 2.1 AA + APCA
"belt-and-suspenders" policy140
. Contrast fails on 83.6% of audited websites (per a 2026
AdaGuard report), and inverting light themes frequently breaks dark mode140
. Anchor dark
mode on deep charcoal (#121212–#181818) rather than pure #000000 (avoiding halation eye
strain)140
, and test light and dark tokens independently against both WCAG AA (≥4.5:1
normal/secondary text, ≥3:1 large text, icons, focus rings, and interactive borders) and
polarity-aware APCA (Lc 75+ body text, Lc 60+ placeholders—replacing common failing light
grays like #999 on #FFF at 2.85:1 with at least #767676 at 4.54:1 or #595959 at 7:1 AAA)140
. Add
an automated Playwright axe-core contrast check to your headless-Chrome QA kit so auto-run
never introduces regressions.
Third, enforce Emil Kowalski / Apple HIG motion and optimistic-UI discipline: keep standard
transitions under 300ms (ease-out for responsive entries, ease for calm toasts); prefer CSS
transitions over @keyframes so interactions stay interruptible mid-flight (with spring physics
on mobile sheets); animate strictly transform and opacity on the GPU compositor; never
animate keyboard-initiated or high-frequency actions like Cmd+K or Inbox triage keys;
apply optimistic state updates and quiet skeletons on local mutations (Linear's hallmark of
perceived instant speed143); and honor @media (prefers-reduced-motion: reduce) with gentle
opacity fades145
.
Fourth, engineer zero-jank streaming and calm live presence: render streaming markdown
via an atomic-block renderer like Vercel's open-source Streamdown (rendering unclosed code
fences immediately as code blocks and locking completed paragraphs under stable React keys
so finished blocks never reflow)146; buffer incoming SSE deltas in a useRef and flush on a
50–100ms debounce or requestAnimationFrame inside a contain: layout container147;
implement the Three-State Scroll Anchor (auto-scroll only within ~100px of bottom,
immediately yield if the user scrolls up and display a subtle "Jump to latest" pill, resume only on
pill tap or scroll return)147; wire client AbortController directly to server CLI termination so Stop
halts quota burn instantaneously147; and replace busy spinners with a single quiet,
low-amplitude presence dot on active runs.
Pillar 4: Local-First Optimization and Native Mac + iOS Shell
Excellence
4.1 Local-First Web + Node/SQLite Performance Patterns
Every bottleneck flagged in Luka Hub's 7.2/10 performance audit responds to compact,
well-proven local-first patterns.
Eliminating React 19 Render Storms (Decomposing the 4,000-Line App.tsx): The primary
lever in React performance is physical state isolation before memoization: holding 73
useState hooks and controlled composer text in a root component forces the entire tree to

=== page 19 ===
reconcile on every keystroke149
. A P0 performance postmortem in OpenHands (#20324)
documented an identical cascade: a debounced draft-save hook broadcast a coarse storage
event that re-rendered unrelated file viewers, triggering synchronous Prism re-tokenization
over 70,000+ DOM nodes while a CSS-hidden right panel (w-0 opacity-0) held 130 MB of
active heap churn31
. Split App.tsx into isolated feature boundaries (Inbox, Workspace,
Composer, DiffDrawer, AppShell), move <ThreadComposer /> to an isolated leaf component
using local state or an uncontrolled useRef textarea with silent per-thread 400ms debounced
draft writes, unmount collapsed side panels completely instead of hiding them with CSS, enable
the React 19 Compiler for automatic reference stabilization, and virtualize long message lists
and diffs31
. For large code diffs, evaluate the open-source @pierre/diffs (CodeView) library,
engineered specifically for zero-blanking WebKit/browser diff rendering via its Inverse Sticky
virtualization, Web Worker syntax highlighting, Shadow DOM container pooling, and shared
O(1) options state153
.
Vite Bundle Splitting & Stale-Shell-Free Service Worker: Luka Hub's 951 KB eager bundle is a
classic symptom of overly broad manualChunks pulling lazy modules back into the entry
script155
. Remove broken manualChunks, wrap heavy secondary views (Diff Viewer, Settings,
Brain Editor, Retro Deck, Syntax Highlighter) in React.lazy(), and eliminate post-update blank
screens with a three-layer contract: serve /index.html with Cache-Control: no-cache and
hashed /assets/* with public, max-age=31536000, immutable; configure Hono to return a real
HTTP 404 (never a 200 text/html SPA fallback) for missing /assets/*
.js files so browsers never
hit JS MIME errors; and register a window.addEventListener('vite:preloadError'
, ...) reload
handler at the top of main.tsx guarded by a sessionStorage cooldown timestamp to prevent
reload loops156
. For a local-first PWA backed by an exit-code-75 self-updating server, use
NetworkFirst for navigation HTML or registerType: 'prompt' rather than aggressive precache
shells that trap tabs on deleted chunk hashes159
.
Node 22 node:sqlite Concurrency, Indexing, and Checkpointing: Node's built-in node:sqlite
defaults timeout to 0 milliseconds, throwing instant SQLITE
_
BUSY on any concurrent write,
while plain BEGIN defaults to DEFERRED—triggering unrecoverable SQLITE
_
BUSY
_
SNAPSHOT
(code 517) on read-modify-write races where busy_
timeout cannot retry32
. Initialize
connections on Node v22.16.0+ with new DatabaseSync(dbPath, { timeout: 5000 }) (or
PRAGMA busy_
timeout = 5000), run PRAGMA journal
_
mode = WAL; PRAGMA synchronous =
NORMAL; PRAGMA temp_
store = memory; PRAGMA foreign
_
keys = ON;, wrap every write or
read-modify-write sequence in BEGIN IMMEDIATE ... COMMIT, and never hold write
transactions across CLI, HTTP, or disk I/O32
. Inspect hot queries (inbox
_
items, threads,
retro
_
signals) with EXPLAIN QUERY PLAN to add covering composite indexes, and execute
PRAGMA wal
_
checkpoint(TRUNCATE); PRAGMA optimize; on idle or clean shutdown so .db-wal
stays bounded162
.
Replacing 600ms Disk-Polling SSE and ~250 Git Subprocess Spawns: Replace the 600ms
synchronous disk-polling SSE loop with an in-memory Node EventEmitter fed by explicit server
mutation handlers plus debounced node:fs.watch listeners on repo plain files (STATE.md,
AGENTS.md), removing every fs.readFileSync call from SSE ticks165
. To eliminate the
~250-subprocess git storm—and prevent background git status calls from opportunistically

=== page 20 ===
creating .git/index.lock files that break concurrent agent commits, a bug documented across
Zed, Claude Code (#47721), Mare (#231), and Gitbox (#171)33
—apply four concrete rules:
1.
Pass --no-optional-locks (or GIT
_
OPTIONAL
_
LOCKS=0 in the child environment) on
every background read-only git probe (git --no-optional-locks status --porcelain=v2
--branch) so observation never writes .git/index.lock33
.
2. Collapse branch, worktree-path, and ahead/behind inspection across every worktree in a
repo into one batched subprocess via git --no-optional-locks for-each-ref
--format=
"%(refname:short)|%(worktreepath)|%(ahead-behind:main)" refs/heads/172
.
3.
Enable Git's built-in index accelerators once per repo: git config core.untrackedCache
true, git config core.fsmonitor true (Git's built-in macOS FSEvents daemon), and git
config fetch.writeCommitGraph true (which Git Tower benchmarked reducing git log
from ~11s to 0.13s; keep .gitignore clean so fseventsd does not churn on massive
untracked build directories)173
.
4. Cache per-worktree status in memory and re-probe only when fs.watch fires on
.git/index, .git/HEAD, or .git/refs/ (or on turn completion), dropping steady-state
workspace refresh from ~250 spawns to zero on cache hits and 1–2 batched calls per
modified repo.
4.2 Making Hybrid WKWebView Mac and iOS Apps Feel Indistinguishable From
Native
macOS Shell (Swift + WKWebView): Move Node server spawning, crash recovery, health
checks, and exit-code-75 restarts off @MainActor into a dedicated Swift actor178
. Drain
stdout/stderr asynchronously via readabilityHandler or FileHandle.bytes (an unread 64 KB pipe
buffer deadlocks child processes), never call Process.waitUntilExit() on @MainActor, and bridge
terminationHandler using withCheckedContinuation178
. Eliminate dark-mode white launch
flashes by setting webView.setValue(false, forKey: "drawsBackground"), syncing
webView.underPageBackgroundColor and NSWindow.backgroundColor to your Quiet Studio
canvas, and inlining background CSS in <head>179
. Bridge UNUserNotificationCenter notification
clicks, Dock badge counts, and lukahub:// custom URL schemes (validated via URLComponents
in application(
_
:open:)) directly into the warm WKWebView router via evaluateJavaScript so
clicking a Morning Brief or decision alert jumps straight to the target Inbox card without
reloading182
. For the Menu Bar, avoid SwiftUI's MenuBarExtra—a documented macOS 26 bug
causes apps to silently fail to launch if "Allow in Menu Bar" is toggled off in System
Settings—and instead hold a manual NSStatusItem in AppDelegate with a template icon,
compact status menu (Inbox (3), New Voice Note, Pause Fleet, Open Hub), and a 0.5-second
statusItem.isVisible == false fallback that restores .regular Dock activation183
.
Most critically for macOS self-updates, ad-hoc code signing (codesign --sign -) binds macOS
TCC grants (Microphone, Accessibility, Automation) to a per-build binary cdhash, silently
revoking permissions on every rebuild even while System Settings displays the switch as
enabled30
. Fixing this locally requires no paid Apple Developer ID: create a free self-signed
Code Signing certificate ("Luka Hub Local Signing") in Login Keychain (via Keychain Access
Certificate Assistant or OpenSSL using -legacy for PKCS#12 compatibility; probe with security
find-identity -p codesigning omitting -v) and sign every rebuild with codesign --force --deep

=== page 21 ===
--sign "Luka Hub Local Signing"
--timestamp=none30
. Because the Designated Requirement
anchors to identifier + certificate leaf hash, TCC permissions survive every self-update
indefinitely185
. Swap bundles atomically by staging on the same volume via
FileManager.default.url(for: .itemReplacementDirectory, appropriateFor:
Bundle.main.bundleURL, create: true), verifying integrity with SecStaticCodeCheckValidity,
calling FileManager.default.replaceItemAt(..., options: .usingNewMetadataOnly), and
relaunching through a detached /bin/sh PID-wait script (while kill -0 "
1")187
.
0"2 > /𝑑𝑒𝑣/𝑛𝑢𝑙𝑙; 𝑑𝑜𝑠𝑙𝑒𝑒𝑝0. 2; 𝑑𝑜𝑛𝑒; 𝑜𝑝𝑒𝑛"
iOS Shell (SwiftUI + WKWebView over Tailscale): Pair NWPathMonitor (detecting Wi-Fi,
cellular, and Tailscale transitions) with SwiftUI's @Environment(\.scenePhase) (pinging
/api/health on .active) and
WKNavigationDelegate.webView(
_
:decidePolicyFor:navigationResponse:) casting to
HTTPURLResponse to intercept 502/503/504 (Mac asleep or restarting) and 401 before WebKit
displays an error page, presenting a calm native SwiftUI reconnect sheet that auto-reloads
once /api/health returns 200190
. Register lukahub:// in CFBundleURLTypes, validate every route
via URLComponents, and forward both .onOpenURL and notification taps directly into the
warm WKWebView182
. For your 30-minute locked-screen AirPods recordings, work around two
well-documented Apple AVAudioRecorder behaviors: calling record() after an audio
interruption overwrites the existing file instead of appending, and
AVAudioSession.InterruptionType.ended is not guaranteed to fire while backgrounded35
. Switch
to segmented recording—observing interruptionNotification and routeChangeNotification
(catching .oldDeviceUnavailable when AirPods disconnect), closing segment
_
01.m4a cleanly on
interruption begin, opening segment
_
02.m4a on interruption end or foreground return, and
stitching segments via AVMutableComposition (or transcribing sequentially) on final stop35
.
Finally, confront the hard platform trade-off on Live Activities for active agent runs and
7-day free provisioning. Under Apple's free Personal Team signing, apps expire every 7 days
(maximum 3 apps/device) and cannot enable remote Push Notifications (APNs)36
. Although
local ActivityKit Live Activities launch on a free team, iOS suspends app timers seconds after
backgrounding unless an active audio session is running, and BGTask delivery is
unscheduled—meaning you cannot reliably push live step-by-step agent updates
("Running tests · 2/4 files") to the Lock Screen or Dynamic Island while locked without
APNs (leaving only static labels plus system-driven Text(timerInterval:) timers)198
. Enrolling in
the $99/year Apple Developer Program is the single highest-leverage non-code upgrade for
daily mobile use: it extends profiles to one full year, unlocks real APNs push notifications with
lukahub:// deep links, and enables server-pushed ActivityKit Live Activities (apns-push-type:
liveactivity) with negligible battery cost36
. If you stay on free provisioning, read
Bundle.main.url(forResource: "embedded"
, withExtension: "mobileprovision") at launch to parse
ExpirationDate, show a subtle banner starting on Day 5, and schedule a local
UNUserNotificationCenter alert on Day 6 evening so your iPhone app never locks you out
mid-walk202
.
3. The Cheap-Model and Subscription Multiplier

=== page 22 ===
Playbook
3.1 Task-Routing Matrix (3× Google AI Pro + Claude Code + Grok + 16
GB Mac mini)
Keep model aliases in a single JSON/TS config file rather than hardcoded in code so monthly
vendor updates take a 1-line edit58
.
Task Class Primary Route Escalation /
Review Gate
Why This Wins
(Quota & Quality
Math)
Architecture, v1
Charter, Spec &
Acceptance Test
Authoring
Claude Opus 5.5
or Gemini 4 Neon
(agy pool)
Optional 1-round
Council critique
from opposing lab
(Neon ↔ Opus +
@grok-critic)
Ambiguous plans
create
compounding
downstream errors
on cheap tiers;
late-2026
Terminal-Bench 4.0
and BenchLM data
confirm frontier
leverage here16
.
Hard Multi-File
Refactor (>5 Files)
/ Root-Cause
Debugging
Claude Sonnet 5.5
(escalate to Opus
5.5 if blocked)
Deterministic verify
suite only (never let
a weaker model
auto-edit frontier
code)
Claude leads
multi-file agentic
refactoring
(61.8–64.9%
Terminal-Bench
4.0); weaker
reviewers introduce
regressions when
editing strong
drafts16
.
Scoped Execution
Against Crisp
Spec + Failing Test
Gemini 4
Hydrogen High
(quota-aware
round-robin across
3× Google Pro agy
accounts)
Deterministic verify
(≤2 repair turns) →
Claude Sonnet 5.5
read-only review
gate
Hydrogen scores
79.1 on BenchLM
and Flash-class
models tie frontier
on scoped SWE
work; 3 accounts
maximize
throughput while

=== page 23 ===
stronger-model
review lifts pass
rates18
.
UI/CSS Polish,
Contrast Fixes &
Responsive Layout
Tweaks
Gemini 4
Hydrogen High +
headless-Chrome
screenshot +
axe-core check
Human visual
glance on Inbox
card
Visual +
accessibility
assertions close the
loop
deterministically
without spending
Opus/Neon quota8
.
Unit Tests,
Mechanical
Renames,
Doc-Gardening,
Rebase Repair
Gemini 4
Hydrogen or
Claude Haiku 5.5
(strictly ≤100K
context)
Deterministic verify
pass
Preserves 100% of
frontier quota;
keeps Haiku 5.5
below its 100K
pricing/quota cliff16
.
/btw Read-Only
Side Questions &
Codebase Lookup
Claude Haiku 5.5
or Gemini 4
Hydrogen
None (read-only) Sub-second
latency; keeps
exploratory noise
out of the active
coding thread's
context window45
.
Session Retro
Friction Triage &
Delta Lesson
Drafting
Local Qwen 3.5 9B
(triage) → Claude
Sonnet 5.5 (only if
novel friction
passes filter)
Human Accept /
Graduate / Drop
card in Inbox
Eliminates cloud
burn on routine
sessions while
keeping atomic
rules sharp25
.
Turn Summaries,
Voice Structuring,
Morning Brief
Aggregation
Deterministic
TypeScript
(diff-stat) + Async
Local Qwen 3.5 9B
(Gemma 4 12B
QAT if chained
tools)
Zero frontier spend Removes the
12-second blocking
post-turn stall and
uses zero cloud
subscription
quota61
.
Product / Risk
Adversarial
@grok-critic /
@grok-pm
Human judge Adds cross-family
blind-spot

=== page 24 ===
Critique (structured async
rubric pack)
detection without
granting direct
code-modification
authority26
.
3.2 Prompt-Cache, Context, and Quota Efficiency Checklist
1.
Lock Static Prefix Order: Send [Tool Schemas] → [Global Brain Layer 1] → [Repo
AGENTS.md] byte-identically on every turn; never place timestamps, git status, or live
STATE.md ahead of the cache breakpoint13
.
2.
Externalize Large Tool Outputs Immediately: Write any command, test, or grep output
larger than ~4 KB to .lukahub/tmp/tool-<id>.log, returning only the error tail/summary plus
file path to context94
.
3. Compact on a 10–20 Turn Block Cadence: Protect the latest ~40K tokens / ~10 tool
observations; batch-mask older tool results every 10–20 turns (never every turn), and
invoke a cheap-model anchored summary only near ~70% fill12
.
4.
Enforce Haiku's 100K Cap: Keep every Haiku 5.5 subagent and /btw context strictly
below 100K tokens to avoid its 5× step cliff16
.
5.
Prune Idle MCP Tools & Auto-Loaded Skills: Disable unused MCP servers and
auto-invoked skill descriptions per session so dead schemas do not tax every turn2
.
6.
Differentiate Quota Limits From Transient 429s: On agy errors, map "Usage limit
reached" to account cooldown + immediate failover, and "high demand" to jittered retry;
run preflight quota checks before unattended runs83
.
7.
Remove Blocking Post-Turn Summaries: Unlock the composer immediately on stream
completion; compute diff/tool stats deterministically in Node and run any prose recap
asynchronously on the local Mac mini model61
.
3.3 Anti-Slop Autonomous-Run (auto-run) Playbook
1.
Triage-Gated Intake Only: auto-run executes strictly from a human-approved
ready-for-auto queue where every item defines a 3–5 line spec, explicit allowed
_paths
globs, and an objective verification check29
.
2.
Disjoint Path Soft-Locks at Dispatch: Before launching Accounts 1–3 concurrently,
verify zero overlap across their allowed
_paths on the coordination board; serialize any
conflicting tasks so you prevent the 41.7% cross-agent merge-conflict rate before
writing code7
.
3.
Deterministic TypeScript Blueprint Rails: Run every autonomous worker through
hardcoded orchestration nodes outside LLM control: Preflight Quota & Git Check →
Worktree + APFS CoW Setup → Hydrogen Execution → Hard Verify (typecheck + lint +
unit tests + screenshot/axe check) → Max 2 Repair Turns → Diff-Budget Gate (<800 lines,
<40 files, zero forbidden paths) → Serialized Rebase Merge Train5
.
4.
Asymmetric Pre-Merge Review Gate: Run one read-only Claude Sonnet 5.5 diff audit
on every green Hydrogen branch—checking for architectural drift, silent test
weakening108
, and edge-case bugs—and attach its verdict to the Inbox review card.

=== page 25 ===
5.
Daily Review Cap & Weekly Garbage-Collection Slot: Cap unattended runs to ≤3
merge-ready diffs per workday so evening review stays under 15 minutes, reserving
one weekly slot for mechanical OpenAI-style garbage collection (dead code, stale doc
pointers, contrast regressions, test flakes)6
.
4. The Day-1 AI-Native Project Kickoff Standard
Every project kicked off from one sentence in Luka Hub should scaffold minimal, mechanically
verified infrastructure that makes Turn 1 high-craft across Claude Code, Antigravity, and
future CLI agents—without generating redundant documentation that taxes every session by
+20%9
.
4.1 The Minimal High-Leverage Day-1 Repo Kit (7 Artifacts)
Artifact Purpose & Strict Size Cap Why It Earns Its Keep
AGENTS.md Start ≤80 lines (hard cap
120 lines) table of contents:
exact
dev/build/test:unit/lint/verify
commands, hard forbidden
paths, stack invariants, and
links to CHARTER.md,
STATE.md, docs/decisions/.
Open standard read
natively by Codex,
Antigravity, Cursor, and
Claude Code v2.1.277+;
keeps passive context lean
and well inside Anthropic's
200-line ceiling2
.
CLAUDE.md 1 line: @AGENTS.md Thin adapter ensuring
Claude Code /memory,
/context, and
InstructionsLoaded hooks
operate seamlessly without
ever duplicating or drifting
from AGENTS.md49
.
CHARTER.md ≤60 lines: 1-sentence
problem, target user, 3–5
testable v1 Done Criteria,
and explicit Non-Goals (v1
will NOT build…).
Prevents autonomous
agents from
scope-creeping into
bloated features; anchors
Council Rooms and
auto-run prioritization.
STATE.md ≤40 lines: Active milestone,
current blockers, next 3
concrete tasks, last verified
Survives context
compaction and drives
Morning Brief drift checks

=== page 26 ===
commit SHA. without polluting the static
AGENTS.md cache prefix14
.
scripts/verify.sh (or
package.json verify)
Single deterministic
command executing
typecheck && lint &&
test:unit (target runtime <15
seconds) plus 1 starter
smoke/fixture test.
Gives every agent a binary
objective completion
check; without one,
"looks
done" replaces verification2
.
Architectural Lint Seed Starter eslint.config or oxlint
rule blocking forbidden
cross-layer imports (e.g.,
packages/core importing
apps/web) with an
actionable custom
remediation message.
Enforces architectural
boundaries mechanically
from commit 1 rather than
relying on probabilistic
prose8
.
docs/decisions/ +
docs/LESSONS.md
Empty decisions/ directory
with a 10-line
000-template.md
(including Rejected
Alternatives) + empty
capped LESSONS.md (max
25 atomic bullets).
Unifies Decisions and ADRs
from Day 1 and provides a
clean quarantine store for
the Retro graduation
ladder25
.
4.2 The Upgraded Day-1 Kickoff Flow (3 Steps)
1.
Input (1 Sentence or Walking Voice Note): Luka Hub initializes the git repo with the
7-artifact kit above, enables core.untrackedCache true and core.fsmonitor true173
, and
writes the initial commit.
2.
Architect Interview Turn (Claude Opus 5.5 or Gemini 4 Neon): The frontier planner
returns at most 3 blocking questions (rendered as clickable Inbox decision cards)
alongside a draft CHARTER.md (v1 scope, explicit Non-Goals, and 3 concrete vertical
slices with acceptance criteria)44
.
3.
Lock & Execute: Clicking Accept writes CHARTER.md and STATE.md, scaffolds one
canonical "golden path" module plus its first failing smoke test, and presents a single
button: Start Slice 1 in Isolated Worktree.
4.3 What to Omit on Day 1
Omit auto-generated directory trees and codebase overviews (empirical studies show
agents navigate fine without them while directory listings add +20% cost and rot immediately)3
.
Omit multi-document SDD waterfalls that write thousands of Markdown lines before code

=== page 27 ===
compiles48
. Omit local vector databases or semantic RAG stacks (for a solo builder's
plain-file repos, git + progressive disclosure + ripgrep/code intelligence + capped atomic
lessons are simpler, deterministic, and auditable)2
. Finally, omit per-worktree
Docker/LogQL/PromQL observability stacks—valuable for OpenAI's multi-engineer 1M-LOC
codebase8
, excessive overhead on a single personal Mac where fast verify, headless-Chrome
screenshots, and structured logs cover the essential feedback loop.
5. The Unified UX and Information Architecture
Blueprint
To make Luka Hub feel like a serene synthesis of Linear, Raycast, Conductor, and Apple's
native apps across both macOS and a 375px/390px iPhone—while leaving an effortless seam
for future multi-agent brainstorming—collapse the entire app into two core workspaces plus
one ephemeral room type anchored by a 3-item navigation model.
5.1 Surface Collapse Map (Eight Overlapping Surfaces → Two Core
Surfaces + One Ephemeral Room)
Current Luka Hub Surface New Unified Home Concrete Simplification
Rule
Home + Empty Global Inbox (Triage) (Default Remove Global Brain from
Home completely; open
￼

=== page 28 ===
Brain Card Landing View) Global Brain via Cmd+K →
Brain & Settings or a quiet
sidebar footer gear.
Landing screen holds only
actionable items (target
5–9 max)128
.
Morning Brief (Home +
Duplicated in Threads)
1 Pinned Daily Digest Card
at Top of Inbox
Delete thread-level
Morning Brief banners
entirely. Show one
collapsible Morning Brief
card per day in Inbox,
dismissible with
Backspace/D.
Blocking Agent Decision
Cards
Priority Inbox Item + Inline
in Thread
Blocking agent questions
pin to the top of Inbox and
fire a deep-linked push
(lukahub://inbox/<id>).
Answering inline unblocks
the worker without opening
the full transcript.
Autonomous Fleet
(auto-run) Progress & Live
Updates
Finished Runs → Inbox
Review Card; Running
Fleet → Single Quiet
Sidebar Pill
Remove duplicated live
progress panels. While
active, show one calm
sidebar counter (Fleet · 2/3
running, expandable on
click); once verified and
Sonnet-reviewed, emit one
Inbox card (Approve &
Update, Inspect Diff,
Reject).
4 Competing Learning
Flows (Decisions vs.
ADRs, Distill vs. Retro)
1 Unified Retro Filter in
Inbox + 1 docs/decisions/
ADR Store
Delete Distill as a
standalone flow. Friction
triage emits at most 2
atomic proposals into
Inbox's Lessons filter with
three clear actions: Add
Rule, Graduate to Check,

=== page 29 ===
Drop.
Up to 7 Stacked
Composer Strips
1 Single-Line Composer +
1 Quiet Meta Strip
Lock composer height to 1
input line + 1 compact strip
([Model/Account] · [Context
Ring] · [/btw]). Move
attachments, branch
pickers, and queued
prompts into popovers or
Cmd+K.
1:1 Worktree Coding
Threads
Workspaces (Grouped by
Project)
Mirrors Conductor and
Codex desktop clarity114:
left rail lists Projects →
active Worktree Threads
with calm presence dots
(idle / running / needs-you /
ready) and an on-demand
slide-over Diff & Checks
panel.
Future Slack-Like
Multi-Agent
Brainstorming
Council Room (Ephemeral
Thread Type Under Any
Project)
Launched via + New
Council Room inside a
Project (never a separate
app or permanent channel
list). Runs blind Round 1 →
max 2 rounds → human
Divergence Matrix → Lock
ADR / Spawn Worktree →
Auto-Archive26
.
5.2 Keyboard and Mobile Ergonomics Contract
On macOS, adopt Linear/Raycast keyboard velocity with zero animation delay on shortcut
triggers: Cmd+K opens the fuzzy command palette (jump to project, edit Global Brain, switch
agy account, start Worktree or Council Room); G then I jumps to Inbox; G then W jumps to
Workspaces; inside Inbox, J/K navigates while 1 (Accept/Merge), 2 (Open/Edit), 3 (Graduate to
Check), H (Snooze), and Backspace (Drop) clear pending items in seconds29
.
On iPhone (375px/390px), keep the top bar ≤44pt with just the screen title and one
Settings/Account sheet trigger, placing a fixed 3-tab bottom bar (Inbox with priority badge,
Workspaces, and a prominent thumb-reachable Voice Capture button) in the bottom third131
. All
mobile diffs open in unified vertical mode with collapsible files, bottom-bar Prev/Next Hunk +
Approve buttons, and automatic landscape expansion, while active runs expose a one-tap

=== page 30 ===
bottom sheet to Pause or send a steering note mid-walk134
.
6. Master Evaluation Table: Do We Have This? Should
We Implement This?
Every architectural pattern from Pillars 1–4 is classified ruthlessly for a single-user personal
hub. Execute Must-Have items first to lift Luka Hub from 7.2/10 to 9.5/10; add tiny structural
hooks for Future Enabler items without building premature UIs; and skip every enterprise
Over-Engineering trap outright.
Capability /
Pattern
Bucket Core
Question to
Check
Against the
Current
Codebase
Expected
Impact
Simplicity
Guardrail
Unified Inbox /
Triage Surface
(Collapsing 8
Attention
Surfaces)
Must-Have Are Morning
Brief, finished
auto-run
updates,
blocking
decision cards,
and Retro
lessons split
across 4+
separate UI
containers
instead of one
typed Triage
queue?
UX / Speed
(eliminates
surface sprawl
& review
fatigue)
Single
inbox
_
items
SQLite table +
4 filter pills +
1/2/3/H/Drop
hotkeys; delete
thread-level
Morning Brief
banners and
Distill view
completely.
Composer &
State Isolation
(Decomposin
g 4,000-Line
App.tsx)
Must-Have Does typing in
the composer
or receiving a
token
re-render the
root App tree
or
synchronously
write
sessionStorage
on every
Speed / UX
(eliminates
typing lag &
streaming jank)
Split into 5
feature
modules
(Inbox,
Workspace,
Composer,
DiffDrawer,
AppShell),
isolate
composer
state locally,

=== page 31 ===
keystroke? unmount
hidden panels,
enable React
19 Compiler.
Event-Driven
SSE +
Lock-Free
Batched Git
Status
(--no-optional
-locks)
Must-Have Does SSE
synchronously
read disk every
600ms, and
does
workspace
refresh spawn
~250 git status
processes
without
--no-optional-l
ocks?
Speed /
Reliability (kills
CPU spikes &
.git/index.lock
races)
Replace
600ms disk
polling with an
in-memory
EventEmitter;
batch refs via
git
for-each-ref;
always pass
GIT
_
OPTIONAL
_
LOCKS=0;
cache per
worktree and
refresh via
fs.watch.
Node 22
node:sqlite
Hardening
(timeout,
WAL, BEGIN
IMMEDIATE,
Indexes)
Must-Have Does new
DatabaseSync(
) omit {
timeout: 5000
}, PRAGMA
synchronous =
NORMAL,
BEGIN
IMMEDIATE on
writes, or
composite
indexes on hot
queries?
Speed /
Reliability
(eliminates
SQLITE
_
BUSY
& code 517
lock failures)
15-line DB
bootstrap
helper +
withWriteTx()
using BEGIN
IMMEDIATE +
idle
wal
_
checkpoin
t(TRUNCATE)
and PRAGMA
optimize.
Fix Layer 1
Global Brain
Disconnection
+ Lean 7-File
Day-1 Kickoff
Kit
Must-Have Does adding
./AGENTS.md
disconnect
Global Brain
Layer 1, and
does Day-1
Quality /
Quota
Leverage
(fixes context
amputation &
doc bloat)
Always
compose
Global Brain →
Repo
AGENTS.md;
start

=== page 32 ===
kickoff omit
CLAUDE.md
(@AGENTS.md
),
CHARTER.md,
verify, and
starter lint
rules?
AGENTS.md
≤80 lines (cap
120); ship 7-file
kit with zero
auto-generate
d directory
maps.
Prompt-Cach
e Prefix
Stability +
Periodic Block
Observation
Masking
Must-Have Is volatile state
(git status,
timestamps,
STATE.md)
prepended
before static
tools/rules, or
are old tool
outputs edited
every single
turn?
Quota
Leverage /
Speed (high
cache-read
reuse;
-25–37%
long-turn cost)
Freeze static
prefix order;
externalize tool
outputs >4 KB
to temp log
files;
block-mask
stale outputs
every 10–20
turns rather
than every
turn.
Eliminate 12s
Blocking
End-of-Turn
Summary Call
Must-Have Does the
server block
turn
completion
waiting for an
LLM summary
before
unlocking the
composer?
Speed / Quota
Leverage
(saves 12s/turn
& cloud quota)
Generate
deterministic
diff/tool
handoff
summary in
0ms; optionally
run async
prose recap on
local Qwen 3.5
9B after
returning
control.
Quota-Aware
Multi-Accoun
t Router +
Asymmetric
Cross-Model
Review Gate
Must-Have Does routing
ignore live agy
cooldowns/qu
otas, or let
weaker models
directly
Quality /
Quota
Leverage
(+18pp draft
review lift; zero
wasted quota
<50-line
metadata +
quota router
(no ML router);
Claude Sonnet
reviews

=== page 33 ===
overwrite
frontier diffs?
runs) Hydrogen
auto-run diffs
read-only;
weaker critics
stay strictly
advisory.
Pre-Flight
File-Scope
Soft Locks +
Deterministic
Blueprint
Gates for
auto-run
Must-Have Can
concurrent
auto-run
workers edit
overlapping
directories or
skip
verification/diff
limits via
prompt drift?
Quality
(prevents
41.7%
co-active
conflicts & slop
PRs)
Enforce
disjoint
allowed
_paths
before
dispatch; run
verify, diff-size,
and
screenshot/axe
gates in
TypeScript
outside LLM
control; cap ≤3
runs/day.
Lesson
Graduation
Ladder
(Atomic ACE
Deltas →
Deterministic
Checks)
Must-Have Does Retro
only append
prose to
LESSONS.md
without
hit/recency
metadata, a
Graduate to
Check option,
or stale-rule
pruning?
Quality
(compounding
fixes; zero
markdown
graveyards)
Cap
LESSONS.md
at 25 atomic
bullets with
{hit
_
count,
last
_
fired};
prefer
lint/hook/test
graduation and
delete prose
once enforced.
OKLCH
Contrast
Audit (WCAG
AA + APCA) +
Zero-Jank
Streaming +
Unified Mobile
Diffs
Must-Have Do subtle
grays fail 4.5:1 /
APCA Lc 75,
does
streaming fight
user scroll, or
do diffs split
into narrow
UX
(Apple/Linear
polish &
effortless
mobile review)
Generate
monochrome
palette in
OKLCH; add
axe-core
contrast check
to QA kit; use
3-state scroll

=== page 34 ===
columns on
375px iPhone?
anchor +
rAF/Streamdo
wn + unified
vertical diff (or
@pierre/diffs).
Vite Code
Splitting +
Stale-Chunk
Reload Guard
(vite:preloadE
rror)
Must-Have Is ~951 KB JS
eagerly loaded
upfront, and
can
exit-code-75
self-updates
leave open
tabs stranded
on missing
chunks?
Speed /
Reliability
(fast boot &
zero
post-update
blank screens)
Lazy-load
diff/settings/edi
tor; return real
404 for
missing
/assets/*; set
index.html
no-cache; add
cooldown-gua
rded
vite:preloadErr
or handler in
main.tsx.
macOS Shell
Hardening:
Self-Signed
Keychain Cert
+ Actor
Supervision +
Manual
NSStatusItem
+ Notification
Deep Links
Must-Have Does Mac
self-rebuild
use ad-hoc
signing
(codesign -s -),
block
@MainActor
on Node, flash
white on
startup, or use
buggy
MenuBarExtra?
UX / Reliability
(TCC grants
survive
updates;
zero-flash
native feel)
Free
self-signed
Keychain cert
+ atomic
replaceItemAt;
move Process
+ async pipe
drain into a
Swift actor; set
drawsBackgro
und = false;
use manual
NSStatusItem +
lukahub://
bridge.
iOS Shell
Hardening:
Tailscale
Reconnect
(NWPathMoni
Must-Have Can an
incoming call
overwrite a
30-minute
AirPods note,
UX / Reliability
(bulletproof
walking voice &
mobile triage)
Segment audio
files on
interruptionNo
tification/route
ChangeNotific

=== page 35 ===
tor + 502
Trap),
Segmented
AVAudioRecor
der, lukahub://
Deep Links
does a
Tailscale 502
render raw
WebKit HTML,
or do push
taps drop
target routes?
ation and stitch
on stop;
intercept
502/401 in
decidePolicyFo
r; route
lukahub:// via
URLComponen
ts.
Paid Apple
Developer
Account
($99/yr) for
APNs + Live
Agent
Activities (or
embedded.m
obileprovision
Countdown)
Must-Have (if
iPhone is daily)
Are weekly
7-day
re-signing and
missing
background
Lock Screen
agent progress
hurting daily
iOS reliability?
UX (1-year
signing + live
Lock Screen
agent progress
+ real APNs
push)
Enroll ($99/yr)
to solve all
three cleanly; if
staying free,
parse
embedded.mo
bileprovision
ExpirationDate
for a Day-6
local alert and
keep Live
Activities
timer-only.
Thread-Type
Schema
(execution vs.
council) +
Ephemeral
Archive
Lifecycle
Future Enabler Does SQLite
threads
assume a
single agent
_
id
per thread,
blocking future
multi-agent
Council
Rooms?
UX / Quality
(cleanly
unlocks
bounded
brainstorming
later)
Add a
thread
_
kind
column and
participants
JSON field
now (~20 LOC)
without
prematurely
building the
room UI.
Bounded
Multi-Agent
Council
Rooms (Blind
Round 1 →
Max 2 Rounds
Future Enabler Do you have a
structured,
non-sycophant
ic flow for
Claude + Neon
+ Grok to
Quality
(surfaces
architectural
blind spots &
trade-offs)
Build after
Must-Haves;
enforce blind
Round 1,
distinct rubrics
across

=== page 36 ===
→ Lock ADR) critique
high-stakes
architecture
before coding?
heterogeneous
labs, 2-round
cap, human
judge, and
auto-archive
on ADR lock.
Local 16 GB
Mac mini
Always-On
Dispatcher
(Qwen 3.5 9B
/ Gemma 4
12B QAT)
Future Enabler Are
background
Morning Brief,
async
summaries,
and voice
structuring
cleanly
decoupled
behind a local
OpenAI-comp
atible provider
config?
Quota
Leverage /
Speed (zero
cloud spend
for
background
loops)
Keep local
inference
behind one
config-driven
HTTP provider;
default to
Qwen 3.5 9B
(Q5 / 4-bit
MLX) and swap
to Gemma 4
12B QAT only
for multi-step
chained tool
workflows.
Permanent
Slack-Like
Multi-Channel
Workspace
with
Open-Ended
Agent Chat
Skip /
Over-Engineeri
ng
Are we
tempted to
build persistent
multi-agent
chat rooms
where bots
freely
converse for
5+ rounds?
Negative ROI
(5× token burn,
76–89% drift,
sycophancy)
Skip entirely;
2025–2026
MAD research
shows
unconstrained
peer chatter
degrades
accuracy and
creates
channel
sprawl.
Vector
Database /
Semantic RAG
/ Knowledge
Graph
Memory
Layer
Skip /
Over-Engineeri
ng
Are we
considering
Qdrant/Chrom
a/graph
embeddings to
replace
plain-file
Negative ROI
(stale indexes,
sync bugs,
opaque
retrieval)
Skip; plain
Markdown in
git +
ripgrep/code
intelligence +
capped atomic
lessons are

=== page 37 ===
Two-Layer
Brain memory?
faster,
auditable, and
zero-maintena
nce for one
builder.
Heavy
Spec-Driven
Development
(SDD)
Waterfall
Toolkits
Skip /
Over-Engineeri
ng
Are we
generating
multi-docume
nt 2,000+ line
Markdown
specs before
writing v1
code?
Negative ROI
(4:1
markdown-to-
code bloat,
stale docs)
Skip; stick to
1-page
CHARTER.md +
failing
acceptance
test + Claude
Plan Mode.
Per-Worktree
Telemetry
Stack (LogQL
/ PromQL /
TraceQL) or
Cloud
MicroVMs
Skip /
Over-Engineeri
ng
Are we
replicating
OpenAI/Ramp
multi-engineer
cloud
telemetry
clusters on a
single personal
Mac?
Negative ROI
(massive RAM
& ops drag for
1 person)
Skip; APFS
CoW
worktrees +
deterministic
verify +
headless-Chro
me
screenshots +
SQLite/file logs
already cover
the local
feedback loop.
Custom ML /
Learned
Meta-Router
Model
Skip /
Over-Engineeri
ng
Are we
building a
trained
classifier or
LLM-as-router
before every
single prompt?
Negative ROI
(extra latency
& maintenance
exceed savings
at solo volume)
Skip;
deterministic
task-class +
touched-file +
live-quota
rules capture
nearly all
routing
leverage in <50
lines of
TypeScript.

=== page 38 ===
Цитирани радови
1. Harness engineering: leveraging Codex in an agent-first world,
https://openai.com/index/harness-engineering/
2. Best practices for Claude Code - Claude Code Docs,
https://code.claude.com/docs/en/best-practices
3. Context Engineering Papers: What 20+ Studies Actually Say,
https://www.iwoszapar.com/p/agents-md-do-context-files-help
4. Linear: redesigning a dense dark UI - Front End Design Basics,
https://frontenddesignbasics.vercel.app/docs/cases/linear-redesign
5.
https://dotzlaw.com/insights/ai-04-stripe-minions-deterministic-rails/
6. AI Coding Agents Productivity 2026: +36% PRs, +56% Review Time,
https://beevr.ai/blog/ai-coding-agents-productivity-study
7. Why vibe coding breaks down on a serious build - BtSavvy,
https://www.btsavvy.com/insights/why-vibe-coding-breaks-down/
8. What OpenAI Learned Building a Product with Zero Handwritten Code,
https://daita.io/en/blog/harness
_
engineering_
zero
_
handwritten
_
code/
9. Your AI context files are either helping or hurting. Here's how to tell.,
https://contextbridge.ai/blog/your-ai-context-files-are-either-helping-or-hurting/
10. AGENTS.md: Best Practice or Expensive Myth? - Karan Bhalodiya,
https://karanftd.com/blog/agents-md-best-practice-or-myth/
11. Context Engineering for AI Agents: Lessons from Building Manus,
https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Buildin
g-Manus
12.
https://getnadir.com/blog/mask-dont-summarize-agent-context-cache-cost
13. How to Reduce Claude Code's Initial Context and Avoid Prompt,
https://dev.to/fogel/how-to-reduce-claude-codes-initial-context-and-avoid-pro
mpt-cache-breaks-12fg
14. System prompt dynamic content invalidates Anthropic prompt caching,
https://github.com/openclaw/openclaw/issues/49700
15. Best Low Cost AI Models for Coding Agents 2026 | Omid Saffari,
https://omidsaffari.com/blog/best-low-cost-ai-models-for-coding-agents-2026
16. Best Model for Aider (Oct 2026): Sonnet 5.5, Opus, GPT-6.1,
https://standardcompute.com/best-ai-model/for/aider
17. Best LLM for Coding in 2026: 9 Models Ranked - DataCamp,
https://www.datacamp.com/blog/best-llm-for-coding
18. LLM Leaderboard 2026 - Comparison of AI models from OpenAI,
https://llmleaderboard.com/
19. Should you use Claude to review Codex or vice versa? - arXiv,
https://arxiv.org/abs/2607.21656
20. Should you use Claude to review Codex or vice versa? - arXiv,
https://arxiv.org/html/2607.21656
21. Should you use Claude to review Codex or vice versa? - alphaXiv,
https://www.alphaxiv.org/abs/2607.21656

=== page 39 ===
22. Self-Improving Agents: How AI Gets Better Without Retraining,
https://upsolve.ai/blog/self-improving-agent
23. Self-Improving Agents: Rewrite the Harness or Grow the Knowledge?,
https://yuvalmerhav.com/posts/2026-10-12-agentic-self-improvement/
24. Changelog | Flow-Next, https://flow-next.dev/releases/changelog/
25. Self-Improving AI Agents: Stanford ACE Method 2026,
https://www.kunalganglani.com/blog/self-improving-ai-agents-stanford
26. The multi-agent debate papers found 5 specific failure modes,
https://www.reddit.com/r/LLMDevs/comments/1uwree5/the
_
multiagent
_
debate
_p
apers
_
found
_
5
_
specific/
27. Multi-Agent Debate Trading — Research, Roles and Limits,
https://aitoaihub.com/guides/multi-agent-debate-trading
28. Slack Code: Where Your Team and Agents Build Together,
https://slack.com/blog/news/slack-code-channels-for-agents
29. Linear Triage: Rules, AI Suggestions and Shortcuts (2026),
https://www.issuelinker.com/blog/linear-triage
30. TCC pins your Accessibility grant to a cdhash. Every rebuild breaks it.,
https://nick-liu.com/posts/tcc-cdhash-trap/
31. conversation UI freezes, DOM bloat, and interaction lag · Issue #20324,
https://github.com/OpenHands/OpenHands/issues/20324
32.
https://dev.to/gabrielanhaia/sqlite-says-database-is-locked-at-4-writers-wal-bus
ytimeout-and-begin-immediate-39a5
33. [BUG] Claude Code should use --no-optional-locks for all internal git,
https://github.com/anthropics/claude-code/issues/47721
34. macOS Self-Signed Code Signing Certificate: Keep App Permissions,
https://evoleinik.com/posts/macos-dev-signing-preserve-permissions/
35. How to resume a recording using AVAudioRecorder? - Stack Overflow,
https://stackoverflow.com/questions/5086849/how-to-resume-a-recording-using
-avaudiorecorder
36. Apple Developer Program explained: free vs paid - Expo,
https://expo.dev/blog/apple-developer-program-explained-free-vs-paid
37. Best Agent Harnesses in 2026: 32 AI Agent Harnesses Compared,
https://www.moderndata101.com/blogs/what-are-top-agent-harnesses
38. OpenAI's Agent-First Codebase Learnings | Blog - Alex Lavaee,
https://alexlavaee.me/blog/openai-agent-first-codebase-learnings/
39. Claude.md Don't Work: ETH Zurich Study Shows Context Files,
https://medium.com/@reliabledataengineering/claude-md-dont-work-eth-zurich
-study-shows-context-files-reduce-success-rates-by-3-1518cac80929
40. claude-code-ultimate-guide/guide/core/memory-systems.md at main,
https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/
core/memory-systems.md
41. New ETH Zurich Study Proves Your AI Coding Agents are Failing,
https://www.marktechpost.com/2026/02/25/new-eth-zurich-study-proves-your-
ai-coding-agents-are-failing-because-your-agents-md-files-are-too-detailed/
42. Claude Code best practices: clear instructions and verified work,

=== page 40 ===
https://www.iwoszapar.com/p/claude-code-best-practices
43. The New Rules of Context Engineering for Claude 5 Models,
https://www.developersdigest.tech/blog/context-engineering-claude-5-new-rule
s-2026
44. How to Prompt Claude the Right Way in 2026 | MindStudio,
https://www.mindstudio.ai/blog/claude-prompting-best-practices-2026
45. CLAUDE.md & Context Management Best Practices (2026 Guide),
https://preporato.com/blog/claude-md-context-management-best-practices-20
26
46. How to enforce module boundaries for AI coding agents - Kousigan A,
https://www.kousigan.com/blog/code-boundaries-ai-coding-agents/
47. Harness Engineering: Building Deterministic Software with Non,
https://chetanhirapara.medium.com/harness-engineering-building-deterministic-
software-with-non-deterministic-agents-1edf61a2a972
48. Spec-driven development: promised benefits, measured costs,
https://www.brokenrobot.xyz/blog/spec-driven-development-promised-benefits
-measured-costs/
49. How Claude remembers your project - Claude Code Docs,
https://code.claude.com/docs/en/memory
50. Claude Code and AGENTS.md: how AI agent instruction files work,
https://www.eesel.ai/blog/claude-code-agents-md
51. CLAUDE.md, Rules, and Memory | Developing with AI Tools,
https://stevekinney.com/courses/ai-development/claude-dot-md
52. Effective context engineering for AI agents - Anthropic,
https://www.anthropic.com/research/effective-context-engineering-for-ai-agent
s
53. Living Architecture Documentation for AI Coding Agents - ceaksan,
https://ceaksan.com/en/ai-agent-living-architecture-documentation
54. Context Engineering Research: 2026 Papers and Benchmarks,
https://www.iwoszapar.com/p/context-engineering-research-2026
55. Agentic Context Engineering: Evolving Contexts for Self-Improving,
https://mit-mi.github.io/how2ai-course/fall2026/schedule/context
_guest.pdf
56. Turning AI Agent Slop Into Gold: A Practical Guide to Agent Trust,
https://blog.alexrusin.com/turning-ai-agent-slop-into-gold-trust-model/
57. Zero Repeat Regressions: The Golden Metric & The Future of,
https://dev.to/gde/zero-repeat-regressions-the-golden-metric-the-future-of-age
ntic-trust-4857
58. Frontier Models Compared 2026: GPT, Gemini, Claude, Grok,
https://www.truefoundry.com/blog/frontier-models-compared-2026
59. Claude Model Pricing (2026): Opus, Sonnet, Haiku Costs,
https://vibecoderjournal.com/claude-model-pricing/
60. Anthropic Models, API and Pricing | TokenHot,
https://tokenhot.ai/models/anthropic
61. When to Use Frontier Models vs Cheap Models in Your Agent Stack,
https://www.mindstudio.ai/blog/ai-model-routing-frontier-vs-cheap-models-age

=== page 41 ===
nt-stack
62. BenchLM: LLM Leaderboard & AI Model Benchmarks — Dec 2026,
https://benchlm.ai/
63. The Best Cheap AI Models for Coding in 2026: 4 Strong Alternatives,
https://origami.sa/en/blog/best-cheap-ai-coding-models-2026/
64. The Best LLMs for Agentic Coding in 2026 (Real-World, Not Just,
https://dev.to/danishashko/the-best-llms-for-agentic-coding-in-2026-real-world-
not-just-benchmarks-96n
65. Best Local LLM for 16GB VRAM (2026): GPU and Mac Picks,
https://threatfrontier.com/articles/best-local-llm-16gb-vram-rtx-5060-ti-mac-mi
ni-m4
66. Best Local LLM for Mac: Mac mini to Mac Studio (2026) - VDF.AI,
https://vdf.ai/blog/best-local-llm-for-mac/
67.
https://www.betterclaw.io/blog/gemma-4-12b-vs-qwen-3-5-9b
68. Run Qwen 3.5 9B on M4 - LLMCheck,
https://llmcheck.net/models/qwen-35-9b-on-m4/
69. The Best AI Coding Agents in 2026 (Claude Code vs Cursor vs,
https://aiengineerinsights.com/blog/best-ai-coding-agents/
70. Claude Code Alternatives (2026): 11 Tested, 3 That Beat It ...
- Morph,
https://www.morphllm.com/comparisons/claude-code-alternatives
71. How Stripe and Ramp Built Self-Driving Codebases — Ona,
https://ona.com/files/background
_
agents
_
white
_paper.pdf
72.
Lesson library - int8ai, https://int8ai.com/blogs/
73. What Is a Software Factory? The In-Depth Guide,
https://software-factories.port.io/what-is-a-software-factory
74. Minions: Stripe's one-shot, end-to-end coding agents—Part 2,
https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-par
t-2
75. Minions: Stripe's one-shot, end-to-end coding agents—Part 2,
https://daily.dev/posts/0rtfdzvv1
76. Five In-House Platforms Converged on the Same Architecture,
https://www.wallfacer.ai/guide/landscape/in-house-convergence
77. Ramp AI Strategy: Agents, AI Spend Tools and Who Leads It,
https://www.bankingnewsai.com/fintech/ramp/ai-strategy
78. Ramp Builds Internal Coding Agent That Powers 30% of ...
- InfoQ,
https://www.infoq.com/news/2026/01/ramp-coding-agent-platform/
79. Inspect writes 75% of merged PRs - Ramp's software factory,
https://software-factories.port.io/companies/ramp
80. Ramp Inspect: get the same background agent in Slack,
https://opencomputer.dev/inspect/
81.
Inspect — Waitlist - early.tools, https://www.early.tools/inspect
82. Should a different model review the code your agent wrote? - Astralab,
https://astralab.co/insights/cross-model-code-review
83. Gemini CLI free tier limits 2026: requests per day - SwarmPane,
https://swarmpane.com/blog/gemini-cli-limits/

=== page 42 ===
84. LLM API Rate Limits for AI Agents: Guaranteed Concurrency Guide,
https://www.spheron.network/blog/llm-rate-limits-for-ai-agents-guaranteed-con
currency-for-too/
85. Google Seriously Ruined Gemini With These New Limits : r/GeminiAI,
https://www.reddit.com/r/GeminiAI/comments/1tifb0d/google
_
seriously_
ruined
_g
emini
_
with
_
these
_
new/
86. Anthropic's Multi-Agent Research System Uses 15x the Tokens - Nadir,
https://getnadir.com/blog/multi-agent-orchestration-15x-token-cost/
87. Context engineering: components, costs and failure metrics - Kleio,
https://www.kleio.ai/article/context-engineering
88. context-engineering, AI Coding Skill for Claude Code, skills-hub.ai,
https://skills-hub.ai/skills/openrig-context-engineering
89. Prompt caching - Claude Platform Docs,
https://platform.claude.com/docs/en/build-with-claude/prompt-caching
90. Prompt Caching Inefficiency - Dynamic Variables Placed Before,
https://github.com/anthropics/claude-code/issues/14963
91. Prompt-Cache Keys: Stable Prefix, KV-Cache Hit Rate - Mnemoverse,
https://mnemoverse.com/docs/research/agents/kv-cache-context-engineering
92. Context Engineering for AI Agents: Key Lessons from Manus - Medium,
https://medium.com/@contextspace/context-engineering-for-ai-agents-key-less
ons-from-manus-319ab68e4370
93. Context Compaction for Long-Running AI Agents - Medium,
https://medium.com/@vasanthank29/why-agents-forget-step-3-by-step-17-cont
ext-compaction-strategies-for-long-running-agents-37c1d864ab8a
94. Context Compaction Techniques for Coding Agents,
https://www.harpaljadeja.com/articles/agent-context-management
95. Context Compaction - Metavert, https://metavert.io/context-compaction
96. The Complexity Trap: Simple Observation Masking Is as Efficient as,
https://tobias.lindenbauer.me/publication/2025-12-01-complexity-trap
97. Context Compaction Research: Claude Code, Codex ...
- GitHub Gist,
https://gist.github.com/badlogic/cd2ef65b0697c4dbe2d13fbecb0a0a5f
98. Best Multi-Agent Frameworks in 2026 - Rework,
https://resources.rework.com/tools/ai-agents/best-multi-agent-frameworks-202
6
99. Parallel AI Coding Agents: Handle 429 Rate Limits,
https://parallelcode.app/blog/parallel-ai-agent-rate-limits/
100. AI Model Routing Strategies for Cost-Effective Coding in 2026,
https://www.developersdigest.tech/blog/model-routing-strategies-cost-effective
-coding-2026
101. GitHub - decolua/9router: Unlimited FREE AI coding. Connect,
https://github.com/decolua/9router
102. Gemini CLI Free Tier Limits: What You Get in 2026 - Activepieces,
https://www.activepieces.com/blog/gemini-cli-free-tier-limits-what-you-get-in-2
026
103. GitHub - aws-samples/sample-autonomous-cloud-coding-agents,

=== page 43 ===
https://github.com/aws-samples/sample-autonomous-cloud-coding-agents
104. 2026 Agentic Software Engineering: A Terminology and Literature,
https://wal.sh/research/2026-agentic-software-engineering/
105. Comparing AI Coding Agents: A Task-Stratified Analysis of Pull,
https://davejjwilliams.github.io/assets/papers/MSR
_
Challenge
_
2026
_
ComparingAg
ents.pdf
106. Handling Git Merge Conflicts in Multi-Agent Worktrees - RayLabs,
https://raylabs.app/articles/handling-git-merge-conflicts-in-multi-agent-worktre
es/
107. fak/INDEX.md at main · anthony-chaudhary/fak - GitHub,
https://github.com/anthony-chaudhary/fak/blob/main/INDEX.md
108.
2026 - Martin Fowler, https://martinfowler.com/tags/2026.html
109. Linear CEO Karri Saarinen: "Our customer base is quite powerful"
,
https://www.runtime.news/linear-ceo-karri-saarinen-our-customer-base-is-quite
-powerful/
110. Priority inbox – Changelog - Linear,
https://linear.app/changelog/2026-09-03-priority-inbox
111.
Inbox – Linear Docs, https://linear.app/docs/inbox
112. Linear AI (2026): Agent, Triage, Loops and Pricing - Sentra.app,
https://www.sentra.app/articles/linear-ai
113. Best cloud coding agents in 2026 - boxes.dev,
https://boxes.dev/guides/best-cloud-coding-agents
114. Conductor - Run a team of coding agents in the cloud,
https://www.conductor.build/
115. Best Codex GUI and Desktop Apps in 2026: 11 Compared - Agentastic,
https://www.agentastic.dev/compare/best-codex-gui
116. Codex Studio — A Project-Centric Engineering Workspace for,
https://community.openai.com/t/codex-studio-a-project-centric-engineering-wo
rkspace-for-agentic-software-development/1408219
117. OpenAI Codex in 2026: Models, Pricing and My Honest Take,
https://webtk.dev/blog/openai-codex-guide
118. Slack Code and the Rise of Multiplayer AI Coding Agents,
https://contracollective.com/blog/slack-code-multiplayer-ai-coding-agents-2026
119. Announcing Slack Code - Slack Developer Docs,
https://docs.slack.dev/changelog/2026/08/20/slack-code
120. Slack has a new channel type - but only agents can create one,
https://thenewstack.io/slack-code-agent-channels/
121. The Flip-Test: A Behavioral Diagnostic for Multi-Agent Debate Failures,
https://aclanthology.org/2026.insights-1.8.pdf
122. Proposal Supply and Verification-Aware Readout in Multi-Agent,
https://www.scholar-inbox.com/paper/Zhao2026NeurIPS
_
When
_
Debate
_
Helps
_
Pr
oposal
123. Understanding Failure Modes in Multi-Agent Debate - arXiv,
https://arxiv.org/abs/2509.05396
124. Personas in System Prompts Do Not Improve Performances of Large,

=== page 44 ===
https://arxiv.org/abs/2311.10054
125. Personas in System Prompts Do Not Improve Performances of Large,
https://askrally.com/paper/when-a-helpful-assistant-is-not-really-helpful-persona
s-in-system-prompts-do-not-improve-performances-of-large-language-models
126. Persona Prompting: Does It Work? Templates + Research (2026),
https://prompt-architects.com/blog/45-persona-prompting-make-chatgpt-think-
like-an-expert
127. Progressive Disclosure in Mobile UX: Reduce User Overload,
https://www.digia.tech/post/progressive-disclosure-mobile-ux/
128. 35 SaaS Dashboard Design Examples, Trends and Patterns (2026),
https://www.925studios.co/blog/saas-dashboard-design-examples-2026
129. 20 SaaS dashboard design examples that actually work (2026),
https://pixelean.com/blog/20-saas-dashboard-design-examples-that-actually-w
ork-2026/
130. 15 Web App Design Examples and Why They Work,
https://www.anoda.mobi/ux-blog/5-examples-of-good-web-app-design
131. Mobile-First UX: Designing Interfaces for One-Handed Use,
https://jaipurtech.in/blog/mobile-first-ux-one-hand-rule
132. Mobile UX Design: 15 Best Practices for 2026,
https://www.mobileviewer.io/blog/mobile-ux-best-practices
133. Mobile App Design Best Practices | UI/UX for iOS & Android,
https://gegobyteapps.com/resources/mobile-app-design-best-practices
134.
https://appdevforall.org/building-git-for-touch-screens-inside-code-on-the-g
os-mobile-first-git-ui/
135. Collapse/expand individual file diffs · Issue #331 - pierre - GitHub,
https://github.com/pierrecomputer/pierre/issues/331
136.
Pierre Diffs — now with edit, https://diffs.com/edit
137. Decoding Linear UI: How One of Software's Most Admired Teams,
https://medium.com/@shreysampat/linear-and-the-architecture-of-feels-right-c
bfff9922e6c
138. How we redesigned the Linear UI (part Ⅱ),
https://linear.app/now/how-we-redesigned-the-linear-ui
139. Frontend Design: Free Claude Code Skill, skills-hub.ai,
https://skills-hub.ai/skills/tech-leads-club-frontend-design
140. Dark Mode Accessibility: WCAG Contrast Requirements 2026,
https://www.adaguard.io/dark-mode-accessibility-wcag-contrast
141. WCAG vs APCA: Complete Contrast Guide 2026 - PaletaColor Pro,
https://paletacolorpro.com/en/wcag-vs-apca-guide
142. Color Contrast WCAG Requirements: Testing and Fixing Guide 2026,
https://web-accessibility-checker.com/en/blog/color-contrast-wcag-guide
143. Naresh Shan - Director of Design & Program Management,
https://www.naresh-shan.com/
144. Design Principles for Software Engineers - Blake Crosley,
https://blakecrosley.com/guides/design
145.
https://emilkowal.ski/ui/great-animations

=== page 45 ===
146. GitHub - vercel/streamdown: A drop-in replacement for react,
https://github.com/vercel/streamdown
147.
https://thepromptbench.com/ai-product-ux/streaming-ui-patterns-that-dont-
break/
148. Building a Smooth 60fps AI Streaming Hook in React & TypeScript,
https://dev.to/phu
_
ho
_
30ccfbf48f3a1966d7/stop-re-rendering-every-token-buildi
ng-a-smooth-60fps-ai-streaming-hook-in-react-typescript-3m65
149. React Performance and Preventing Unnecessary Re-renders,
https://aspnetzero.com/blog/react-performance-and-preventing-unnecessary-re
nders
150. Improve the Performance of your React Forms,
https://www.epicreact.dev/improve-the-performance-of-your-react-forms
151. React 19 Killed Half My Optimization Code - DZone,
https://dzone.com/articles/react-19-optimization
152. React Uncontrolled Inputs: Avoid Re-renders with useRef | Sentry,
https://sentry.io/answers/uncontrolled-inputs-react/
153.
Diffs, from Pierre, https://diffs.com/
154.
https://pierre.computer/writing/on-rendering-diffs
155. Don't preload all dynamic imports? · vitejs vite · Discussion #8617,
https://github.com/vitejs/vite/discussions/8617
156. Fixing React Lazy Load Chunk Errors with Vite and Cloudflare Pages,
https://ard.ninja/blog/2026-05-16-react-lazy-vite-cloudflare-pages-stale-chunk-
errors/
157. Vite 'Failed to Fetch Dynamically Imported Module' After Deploy - Relia,
https://tryrelia.com/blog/vite-failed-to-fetch-dynamically-imported-module-after
-deploy
158. Vite: Failed to fetch dynamically imported module - Maaz Zindani,
https://www.maazzindani.com/fix/vite-failed-to-fetch-dynamically-imported-mod
ule/
159. Automatic reload | Guide - Vite PWA - Netlify,
https://vite-pwa-org.netlify.app/guide/auto-update
160. Updating Service Workers: Algorithm and Patterns,
https://progressivewebapps.com/service-workers/updating/
161. Service Worker always serves cached index.html even with,
https://stackoverflow.com/questions/79810473/service-worker-always-serves-ca
ched-index-html-even-with-networkfirst-runtimecac
162. SQLite performance tuning,
https://phiresky.github.io/blog/2020/sqlite-performance-tuning/
163. How to Fix Slow SQLite Queries - DB Pro Blog,
https://www.dbpro.app/blog/how-to-fix-slow-sqlite-queries
164. 40 SQLite Interview Questions & Answers with Code - GoodSpace AI,
https://goodspace.ai/interview-questions/sqlite
165.
Feature Inventory — Omnislash docs, https://omnislash.ai/docs/features/
166. API for stream consumers | Node.js 26.10.0 Documentation,
https://beta.docs.nodejs.org/stream/api-for-stream-consumers.html

=== page 46 ===
167. Fixing the Git Blame Beachball — Zed's Blog,
https://zed.dev/blog/git-blame-beachball
168. Disable optional index locks for background statusline Git probes #231,
https://github.com/signalridge/mare/issues/231
169. [Phase 2] --no-optional-locks on every background status read #171,
https://github.com/LuisPalacios/gitbox/issues/171
170. Git - git-status Documentation, https://git-scm.com/docs/git-status/2.45.0
171. git: add --no-optional-locks option · 27344d6a6c - PowerEL Git System,
https://git.powerel.org/kernel/git/commit/27344d6a6c8056664966e11acf674e5da
6dd7ee3?style=split&whitespace=show-all&show-outdated=
172. git-for-each-ref Documentation - Git,
https://git-scm.com/docs/git-for-each-ref
173. Chapter 7: The Index as a Performance Structure,
https://gitperf.com/chapter-07.html
174. How to Improve Performance in Git: The Complete Guide - Git Tower,
https://www.git-tower.com/blog/git-performance
175. git-fsmonitor--daemon Documentation - Git,
https://git-scm.com/docs/git-fsmonitor--daemon
176. Improve Git monorepo performance with a file system monitor,
https://github.blog/engineering/infrastructure/improve-git-monorepo-performan
ce-with-a-file-system-monitor/
177. macOS fseventsd grew to 24 GB (800x Apple's budget) and never,
https://github.com/talkstream/fseventsd-runaway
178. NSTask/Process + NSPipe + NSFileHandle in Modern Swift,
https://stackoverflow.com/questions/77381519/nstask-process-nspipe-nsfilehandl
e-in-modern-swift-concurrency
179. underPageBackgroundColor | Apple Developer Documentation,
https://developer.apple.com/documentation/webkit/wkwebview/underpagebackg
roundcolor
180. Transparent background WKWebView (NSView) - Stack Overflow,
https://stackoverflow.com/questions/27211561/transparent-background-wkwebvi
ew-nsview
181. How can I give WKWebView a colored background - Stack Overflow,
https://stackoverflow.com/questions/27655930/how-can-i-give-wkwebview-a-co
lored-background
182. Defining a custom URL scheme for your app - Apple Developer,
https://developer.apple.com/documentation/xcode/defining-a-custom-url-schem
e-for-your-app
183. A Strange Bug Caused by SwiftUI + macOS 26 - Akring,
https://blog.akring.com/posts/a-strange-bug-caused-by-swiftui--macos-26/
184. Self-updating a macOS app without losing its permissions,
https://mafham.dev/blog/macos-self-updating-app-permissions.html
185. Why macOS permissions vanish every time you rebuild your app,
https://barkeepmac.com/macos-permissions-lost-after-rebuild
186. Every update of the released app makes macOS ask for its privacy,

=== page 47 ===
https://github.com/ijun17/centralu/issues/220
187. How my Mac apps update themselves from GitHub Releases,
https://daily.dev/posts/how-my-mac-apps-update-themselves-from-github-relea
ses-dkmyvaxhk
188. replaceItem(at:withItemAt:backupItemName:options,
https://developer.apple.com/documentation/foundation/filemanager/replaceitem(
at:withitemat:backupitemname:options:resultingitemurl:)
189.
https://flaviocopes.com/mac-app-updates/
190. Out of sync · Tailscale Docs,
https://tailscale.com/docs/reference/messages/client/not-in-map-poll
191. webView(
_
:decidePolicyFor:decisionHandler:) - Apple Developer,
https://developer.apple.com/documentation/webkit/wknavigationdelegate/webvie
w(
_
:decidepolicyfor:decisionhandler:)-19mn2
192. WKWebView catch HTTP error codes with Swift 4 - Stack Overflow,
https://stackoverflow.com/questions/49321823/wkwebview-catch-http-error-cod
es-with-swift-4
193. How to get server response code for each request in WebView,
https://stackoverflow.com/questions/36597224/how-to-get-server-response-cod
e-for-each-request-in-webview
194. iOS AVAudioSession interruption notification not working as expected,
https://stackoverflow.com/questions/31806155/ios-avaudiosession-interruption-n
otification-not-working-as-expected
195. interruptionNotification | Apple Developer Documentation,
https://developer.apple.com/documentation/avfaudio/avaudiosession/interruption
notification
196. Managing Audio Interruption, and Route Change in iOS Application,
https://medium.com/@mehsamadi/managing-audio-interruption-and-route-chan
ge-in-ios-application-8202801fd72f
197. How far you can get with Expo on iOS before Apple asks for $99,
https://dev.to/expo/how-far-you-can-get-with-expo-on-ios-before-apple-asks-f
or-99-dhb
198. Displaying live data with Live Activities - Apple Developer,
https://developer.apple.com/documentation/activitykit/displaying-live-data-with-li
ve-activities
199. How to continuously update iOS LiveActivity without push,
https://stackoverflow.com/questions/77887074/how-to-continuously-update-ios-
liveactivity-without-push-notifications
200. Creating Real-Time News Experience with iOS Live Activities,
https://schibsted-vend.pl/blog/creating-real-time-news-experience-with-ios-live-
activities/
201. Starting and updating Live Activities with ActivityKit push notifications,
https://developer.apple.com/documentation/activitykit/starting-and-updating-live
-activities-with-activitykit-push-notifications
202. Reading iOS Provisioning Profile in your Swift App - ProcessOne,
https://www.process-one.net/blog/reading-ios-provisioning-profile-in-swift/

=== page 48 ===
203. Knowing when your iOS app's provisioning profile is going to expire,
https://chris-mash.medium.com/knowing-when-your-ios-apps-provisioning-profi
le-is-going-to-expire-4689d03d0d5
204. Best AI Model for Coding: A Developer's 2026 Guide - Techiehub,
https://techiehub.blog/best-ai-model-for-coding/