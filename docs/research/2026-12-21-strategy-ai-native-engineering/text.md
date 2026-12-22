
=== page 1 ===
Frontier AI-Native Engineering
Environment and Self-Learning AI Hub:
Architecture and Implementation
Specification
Architecting a local-first macOS AI Hub that operates as a frontier engineering organization
today and scales cleanly into a multi-tenant public application tomorrow requires inverting
engineering effort from prompt crafting to outer harness engineering: deterministic workflows,
three-layer isolated execution substrates, calibrated cross-model verification, and
measurement-gated self-learning. Empirical evidence across 2025–2026 production
deployments at Anthropic, OpenAI, Stripe, Ramp, Linear, and Cognition indicates that raw
model swaps yield incremental gains, whereas harness design shifts fixed-model pass rates by
13.7 percentage points on Terminal-Bench 2.0 (LangChain) and up to 55.0 percentage points on
held-out repository rule evaluations (Cortex). Equally important, late-2026 controlled evaluations
reveal a sharp capability crossover: continuous scaffolding that rescues smaller models
degrades performance and inflates cost on frontier models, requiring the Hub to dynamically
adapt harness density by model tier and prune obsolete scaffolding after every model upgrade.
This report delivers codebase-agnostic specifications, directory blueprints, state machines,
TypeScript wire schemas, routing contracts, and statistical governance gates structured for
direct implementation by a coding agent. Five structural invariants anchor every subsystem: (1)
a hard separation between the global Hub control plane and self-contained, agent-neutral target
project repositories covering both software stacks and non-software knowledge projects; (2)
strict legal and architectural isolation between personal local-first official CLI execution and
public-app Bring-Your-Own-Key (BYOK) commercial API routing following 2026 vendor OAuth
enforcement; (3) single-threaded writes per isolated worktree paired with parallel read-only
intelligence and asymmetric cross-model blind review; (4) low-friction iPhone and Apple Watch
escalation arbitrated by an authoritative host mutex that automatically executes vetted
recommended defaults when the owner is away; and (5) a calibrated four-stage self-learning
graduation controller that replaces error-prone consecutive streaks with compound statistical
gates and instant regression demotion.
Important evidence caveats govern these recommendations and enforce conservative defaults.
High-throughput figures published by frontier engineering teams—such as Stripe's weekly
unattended pull-request counts, Ramp's agent PR authorship share, or Anthropic's internal
merge volume—come from heavily instrumented organizations backed by massive pre-existing
test suites and cannot be assumed to transfer automatically to unharnessed codebases.
Conversely, multi-company observational studies and security scans of unharnessed AI coding
document higher defect density, slower human reviews, rapid iterative code erosion, and
widespread security misconfigurations. Throughout this specification, battle-tested production
patterns are explicitly distinguished from emerging research methods, and each pattern notes
both why it works and where it breaks.

=== page 2 ===
1. Executive Synthesis and First-Principles Invariants
Across 2025 and 2026, truly AI-native software organizations moved past bolting chat assistants
onto legacy ticket workflows and instead inverted the software development lifecycle around
continuous verification loops. Traditional handoffs—writing heavyweight upfront PRDs, passing
tickets sequentially between siloed specialists, performing line-by-line manual review of
boilerplate diffs, and running manual weekly cleanup sprints (OpenAI's Codex team initially
spent every Friday, or 20% of the week, cleaning up "AI slop" before automating taste
enforcement)—disappear or collapse into automated harnesses. Human attention concentrates
on five irreplaceable responsibilities: defining product taste and observable outcomes, setting
rigid architectural boundaries, exercising security and risk judgment on high-blast-radius paths,
building deterministic verification infrastructure, and curating evaluation suites from real
production incidents.
Production reports from 2026 illustrate both the ceiling of harnessed autonomy and the cost of
missing verification. In Stripe's February 2026 engineering posts, unattended "Minions" merged
over 1,300 human-reviewed pull requests per week containing zero human-written diff lines by
interleaving agent steps inside deterministic code "Blueprints" backed by 10-second ephemeral
devboxes and over 3 million pre-existing tests (though Stripe did not disclose defect or rollback
rates alongside volume). At Ramp, the in-house Inspect background agent—initially built on
OpenCode and later consolidated onto Ramp's Laminar harness—authored roughly 74–75% of
merged pull requests by May–October 2026 because it queried six years of structured Linear
specs, customer requests, and production telemetry directly. At Anthropic, internal platforms ran
roughly 43,000 concurrent agents across ~5,300 employees by October 2026, while daily
merges in its main monorepo climbed 12-fold from ~2,500 in May to over 30,000 in
September—forcing a migration off Git to an always-online server VCS (Scion). Across
Anthropic's separate Claude Code repositories (CLI, desktop, web, and mobile apps, where
Claude authors ~90% of code), adopting a seven-layer risk-tiered review pipeline coincided with
merged PRs more than doubling from June to September 2026 while revert share dropped over
40%, an outcome the team attributed to layered automated verification, feature flags, and fast
rollback working together rather than AI review alone.
Without equivalent verification harnesses, however, raw agent output degrades delivery. A
secondary summary of a 2026 Harvard study covering 718 firms reported that coding agents
increased lines of code by 30% and pull requests by 23% with no statistically significant
increase in shipped work, while review time climbed 49% and change requests nearly doubled.
Similarly, vendor telemetry from Faros AI's 2026 report across 22,000 developers and 4,000
teams (comparing lowest- versus highest-AI-adoption periods within the same organizations, as
cited in industry reviews) associated high AI adoption with 242.7% more incidents per PR, 441%
longer median review wait times, and a 31% higher no-review merge rate. Controlled studies
confirm that human oversight erodes when comprehension is bypassed: Anthropic's January
2026 randomized trial (N = 52 developers learning a new Python library) found participants
given an AI assistant scored 17 percentage points lower on mastery quizzes than hand coders
(50% vs. 67%, p = 0.010, with no statistically significant speed gain), with the widest deficit on
debugging questions and scores under 40% among those who blindly delegated code or
debugging. Earlier, METR's July 2025 randomized trial found experienced open-source
maintainers were 19% slower with early-2025 AI tools—a finding METR subsequently flagged
as superseded by early-2026 capability gains, though the underlying verification-overhead
dynamic remains central.

=== page 3 ===
Crucially, late-2026 experiments demonstrate that harness density must adapt to model
capability rather than grow monotonically. In Naresh Jain's October 2026 Specmatic
experiment published on martinfowler.com (10 paired runs per condition at low reasoning effort
against 178 independent external acceptance tests, using an unusually detailed application
brief), a continuous inner-loop behavioral harness lifted cost-optimized GPT-6 Luna from 30% to
100% pass rate at $0.273 per run—33% cheaper than unharnessed frontier GPT-6 Sol at
0. 406. 𝑌𝑒𝑡𝑟𝑢𝑛𝑛𝑖𝑛𝑔𝑡ℎ𝑒𝑖𝑑𝑒𝑛𝑡𝑖𝑐𝑎𝑙𝑖𝑛𝑛𝑒𝑟 − 𝑙𝑜𝑜𝑝ℎ𝑎𝑟𝑛𝑒𝑠𝑠𝑜𝑛𝐺𝑃𝑇 − 6𝑆𝑜𝑙𝑝𝑟𝑜𝑑𝑢𝑐𝑒𝑑𝑧𝑒𝑟𝑜𝑝𝑎𝑠𝑠 − 𝑟𝑎𝑡𝑒𝑔𝑎𝑖𝑛(10/10𝑖𝑛𝑏𝑜𝑡ℎ
2.679 vs. $0.406). Microsoft Research's December 2026 Freehand preprint (arXiv:2612.02442)
observed the same polarity flip across five domains and three frontier families: stripping
prescriptive workflows, fixed timeouts, and static tool suites down to a ~200-word runtime
prompt, a self-timed shell, self-editable memory, and a cost meter hurt lower-tier models by 5.1
to 6.7 points ("crutch") while improving frontier models (Claude Opus 5.5, GPT-6 Astra, Gemini
4 Carbon) by 2.5 to 7.6 points and cutting mean per-task cost by 45% ("cage")—with the caveat
that Freehand is an emerging preprint whose financial-task methodology drew an independent
audit request and has not yet been tested across multi-month enterprise codebases.
Ten Non-Negotiable First-Principles Invariants
Every component the coding agent builds inside the Hub must uphold ten architectural
invariants, each tagged by evidence maturity (Production-Proven vs. Emerging):
# First-Principle
Invariant
Maturity Mechanistic
Rationale &
Empirical Anchor
Concrete Hub
Artifact
1 Outer Harness
Over Prompting
Production-Proven Prompts alter
token probabilities
without enforcing
policy;
deterministic
computational
sensors (linters,
tests, hooks,
sandboxes) cannot
be talked around.
PreToolUse/Stop
hooks + CI
verification gates +
custom self-fixing
linters.
2 Capability-Match
ed Adaptive
Scaffolding
Emerging Inner-loop
harnesses lift
small models (30%
→ 100%) but
waste 6.6x cost on
frontier models;
every scaffold
component
encodes a
perishable model
assumption.
HarnessProfile
selector
(full-inner-loop for
mid/cheap tiers;
minimal-loop +
final-gate for
frontier tiers) +
post-upgrade
/prune.
3 Repository as
Single System of
Record
Production-Proven Context trapped in
chats, wikis, or
heads is invisible
Versioned
AGENTS.md
(~100-line map),

=== page 4 ===
# First-Principle
Invariant
Maturity Mechanistic
Rationale &
Empirical Anchor
Concrete Hub
Artifact
to agents and
decays via context
rot; direct file
reads outperform
premature RAG.
WORKFLOW.md,
docs/,
DECISIONS.md,
and exec-plans/.
4 Separate
Production from
Verification
Production-Proven Models show
perplexity-driven
self-preference
bias and spot
errors far more
reliably in external
code than in their
own; fresh-context
reviewers catch
severe bugs.
Read-only,
clean-context
Evaluator/Reviewe
r on a distinct
model family +
executable
proof-of-work.
5 Single-Threaded
Writes, Parallel
Reads
Production-Proven Parallel writers
make conflicting
implicit design
decisions; parallel
read-only
researchers and
critics add
intelligence without
merge
fragmentation.
One writer agent
per isolated git
worktree; parallel
read-only
explore/review/eva
l workers returning
file refs.
6 Hybrid
Deterministic–Ag
entic Blueprints
Production-Proven Sandwiching
stochastic
reasoning nodes
between pure
code nodes (lint,
test, git, push)
prevents
hallucinated
completion and
bounds compute
burn.
Typed Blueprint
state machine with
hard caps (max 2
CI rounds, max 3
review rounds,
hard budget/turn
caps).
7 Three-Layer
Isolation +
Atomic
Compound
Checkpoints
Production-Proven Git worktrees
isolate files, not
ports, processes,
or databases;
reverting files
without reverting
DB schemas and
chat memory traps
.worktree-index
port/dir allocator +
CoW DB branches
+ compound
checkpoint
{gitSha,
dbSnapshotId,
envVersion,

=== page 5 ===
# First-Principle
Invariant
Maturity Mechanistic
Rationale &
Empirical Anchor
Concrete Hub
Artifact
builders. cursor}.
8 Compliance-First
Multi-Subscriptio
n Split
Production-Proven Consumer OAuth
extraction in
third-party
harnesses
triggered 2026
vendor account
bans; unmodified
local official CLIs
and BYOK
commercial APIs
remain compliant.
Dual adapter layer:
local-first
unmodified official
CLI runner vs.
public-app
BYOK/Commercial
API gateway.
9 Away-Safe
Escalation with
Reversible
Defaults
Production-Proven Human attention is
the scarcest
resource; noisy
alerts cause
fatigue, while
indefinite blocking
stalls autonomous
flow.
3-tier triage
(Auto-Assume /
Soft-Pause
Countdown to
Recommended
Default /
Hard-Block Safety
Fence) + AHP
multi-device
mutex.
10 Measurement-Gat
ed, Statistically
Graduated
Learning
Emerging Unchecked
self-rewriting
causes context
collapse,
cross-domain
forgetting, and
false graduation of
noisy proposers;
autonomy must be
earned statistically
and revoked
instantly.
ACE delta memory
+ cross-family
calibrated Judge
(Cohen's κ ≥ 0.75)
+ compound
Wilson/tail gates +
permanent
human-only
security fence.
Institutional Knowledge Architecture and Company-Function
Compression
To ensure agents—not human tribal memory—are the primary consumers of institutional
knowledge, the Hub adopts a three-tier knowledge ladder validated in Claude Code + Cowork
team deployments: Tier 1 stores static organizational and project knowledge as a Git-backed
Markdown vault indexed by a ~100-line root AGENTS.md (with recurring doc-gardening agents
opening PRs whenever docs drift from code); Tier 2 connects live operational systems (Linear,
GitHub, Sentry, analytics, Postgres read-replicas) through centralized, credential-brokered MCP
servers so agents query live truth rather than stale copies; and Tier 3 introduces vector/graph

=== page 6 ===
RAG strictly as a last resort when a corpus demonstrably outgrows direct file navigation,
because direct reads avoid chunking loss and embedding mismatches.
Compressing an entire AI-native company into a solo Hub must avoid anthropomorphic
multi-agent org charts conversing in group channels, which underperform single-loop
harnesses. Instead, each company function maps onto a concrete bounded harness stage,
deterministic sensor, or on-demand SKILL.md:
Traditional Function Automated Hub Operating
Primitive
Primary Artifact & Verification
Mechanism
Product Management Lightweight Intent Monitor +
Spec Compiler + OpenSpec
delta archiver.
docs/product-specs/changes/<i
d>/spec.md (observable
outcomes, Non-Goals, testable
acceptance criteria).
Software Architect Rigid forward-only dependency
layers + on-demand /crossarch
blind architecture critic.
ARCHITECTURE.md +
docs/decisions/ADR-
*
.md +
dependency-cruiser/import-linte
r/SwiftPM structural checks.
Product Designer House Taste Profile +
component-system generator +
adversarial live Visual
Evaluator.
DESIGN.md +
Playwright/Simulator renders
graded on Design Quality,
Originality, Craft, and
Functionality.
Frontend / Backend / Mobile
Engineer
Single-threaded Blueprint writer
per isolated worktree +
path-scoped stack rules +
LSP/Xcode MCP.
Isolated feature branch +
features.json progress ledger +
passing scripts/verify.sh.
QA Engineer Deterministic computational
sensors + independent
outer-loop acceptance tests +
Playwright/AXe E2E runner.
scripts/verify.sh + immutable
protected acceptance suite +
evals/regressions/ incident
fixtures.
Security Reviewer VibeSec Security Context File +
non-bypassable PreToolUse/CI
scanners + blind cross-family
Security Reviewer.
SECURITY.md +
GitLeaks/Semgrep +
automated 2-account live
RLS/IDOR verification.
Release Engineer GitHub Rulesets + Merge
Queue (merge
_group) +
pinned-SHA merge +
Compound Checkpoints +
staged feature flags.
.github/workflows/ + preview
deployments + 1-step atomic
code+DB rollback.
Growth & Analytics Agent-generated telemetry
schemas & dashboard
definitions + automated
webhook-to-session triage
(Sentry/customer feedback).
Versioned dashboard/event
config files + automated
scheduled/webhook agent runs
opening scoped fix or
experiment PRs.
2. Responsibility Split (Hub Factory vs. Target Project
Repo)

=== page 7 ===
A multi-project Hub that launches local-first on macOS and intends to evolve into a public
multi-tenant product must maintain an uncompromising boundary between Global Hub Factory
Infrastructure (the control plane) and Target Project Repository Artifacts (the portable data
plane). If generated project repositories rely on proprietary Hub internals to lint, test, or verify
architecture, standalone agents (Claude Code, Codex, Cursor, Gemini CLI) and human
engineers lose portability. Conversely, if provider credentials, subscription quota ledgers,
multi-device notification routing, and cross-project self-learning live inside target repos, secrets
leak and cross-project compounding breaks.
To prevent a painful rewrite when opening the Hub as a public product, every control-plane
dependency must sit behind a clean Local-First → Public App Abstraction Seam stamped
with tenantId and workspaceId from Day 0. Because Ramp's Inspect and open-source
Open-Inspect were originally built single-tenant with shared GitHub App credentials across all
users, retrofitting multi-tenancy later requires re-architecting authentication and sandboxing;
enforcing tenant boundaries and per-user credential brokering upfront avoids that trap entirely.
Responsibility Domain Lives in Hub Factory
(Global Control Plane)
Stamped into Target
Project Repo (Portable)
Local-First macOS →
Public App Seam
Orchestration &
Session State
Authoritative Agent
Host Protocol (AHP)
server sequencing
mutations via
serverSeq,
Symphony-style work
queue poller,
concurrency slots, stall
detection, and
cross-project task
board.
WORKFLOW.md
(YAML frontmatter +
prompt contract)
defining repo-local
lifecycle hooks,
active/terminal states,
and turn limits.
Local SQLite + Unix
socket/loopback
WebSocket behind an
OrchestratorStore
interface; swap to
Postgres (with tenant
RLS) + distributed
worker queue in cloud
mode. Every record
carries tenantId and
workspaceId.
Model & Subscription
Execution
Provider-agnostic
Router, Quota Ledger
(5h/weekly windows,
Retry-After tracking),
OwnerUsageAndModel
Policy, and virtualized
credential broker.
Zero provider keys or
hardcoded vendor
model IDs; optional
semantic capability
hints (requires:
frontier-reasoning,
vision-eval) in
skills/workflows.
Two strict execution
backends:
LocalOfficialCliAdapter
(unmodified
user-installed claude,
codex,
antigravity/gemini CLIs
for personal local use)
vs.
CommercialApiGatewa
yAdapter (BYOK /
commercial API keys
for public app and
cloud runs).
Execution Sandbox &
Isolation
SandboxProvider
interface managing
worktrees,
.worktree-index slots,
container/VM lifecycle,
egress allowlist, and
Repo-relative setup
scripts
(scripts/worktree-setup.
sh), .worktreeinclude,
trimmed repo-relative
fixture slices,
MacWorktreeContainer
Sandbox (git worktree
+ Docker/Apple
Virtualization + Xcode
Simulator) implements
the exact

=== page 8 ===
Responsibility Domain Lives in Hub Factory
(Global Control Plane)
Stamped into Target
Project Repo (Portable)
Local-First macOS →
Public App Seam
credential brokering. compose.yaml reading
env-derived ports.
SandboxProvider
interface as
CloudMicroVMSandbox
(Modal / Vercel
Sandbox / Daytona).
Context, Knowledge
& Memory
Global User Taste
Profile (house
visual/UX defaults,
learned ambiguity
resolutions),
Cross-Project
SelfImprovementMemo
ry (SIM), and Golden
Repo Template
Registry.
Short AGENTS.md
(~100 lines) +
CLAUDE.md shim,
docs/ system of record,
path-scoped
.agents/rules/, and
project .agents/skills/.
Global memory stored
as git-tracked
Markdown + SQLite
(MemFS pattern)
scoped per ownerId;
syncs via end-to-end
encrypted object
storage in public mode.
Verification &
Sensors
Cross-model Blind
Reviewer runner,
calibrated Frontier
Judge,
Browser/Simulator
visual critic runner, and
global VibeSec
Launch-Readiness
scanner.
Fast local
computational sensors
(formatter, linter,
typechecker, structural
import tests,
unit/contract/E2E tests,
PreToolUse/Stop
hooks, GitHub Actions
CI).
Target repos execute
deterministic checks via
one uniform
scripts/verify.sh
contract so local
macOS runs, cloud
microVMs, and GitHub
Actions run identical
gates.
HITL, Previews &
Apple Devices
Question Triage
Engine, Away-Mode
Countdown Scheduler,
AHP approval mutex,
stateless E2EE
APNs/Live Activity
relay, and plain-English
Diff Translator.
Preview boot command
(scripts/preview-url.sh),
E2E screenshot/video
evidence capture, and
DECISIONS.md ledger
of assumed/accepted
choices.
Local macOS Hub
communicates with
iPhone/Watch via a
stateless E2EE Push
Relay (holding only
APNs .p8 key, zero
plaintext code/prompts)
+ direct LAN/Tailscale
or WSS AHP channel.
Self-Learning &
Governance
Signal ingestion bus,
ACE Reflector/Curator,
Cross-Family Frontier
Judge, Statistical
Graduation Controller,
Canary Eval Runner,
and
OwnerSelfLearningPoli
cy.
Project-local
evals/regressions/
(promoted from
incidents & blocked
PRs), project rule
candidates, and
repo-level REVIEW.md
failure checklists.
Learning proposals are
versioned patches;
global template
promotions open
audited PRs against
the Hub template
repository with full
rollback provenance.
Project Archetypes
(Software + Beyond)
Archetype Generator
(software-web,
software-ios,
Archetype manifest
(project.hub.yaml),
domain folders (src/ or
Non-software projects
reuse the Git-backed
Markdown vault +

=== page 9 ===
Responsibility Domain Lives in Hub Factory
(Global Control Plane)
Stamped into Target
Project Repo (Portable)
Local-First macOS →
Public App Seam
software-backend,
cli-automation,
knowledge-work) and
shared MCP Connector
Hub.
vault//deliverables/),
and
domain-appropriate
computational or rubric
sensors.
SKILL.md + MCP +
Rubric Evaluator
pattern validated by
Claude Code + Cowork
workflows.
3. The Day-0 "Golden Repo" and GitHub Blueprint
Every project generated by the Hub—whether a SwiftUI app, a TypeScript SaaS platform, a
backend API, or a structured research and operations workspace—must establish a Day-0
Harness before feature work begins. Empirical evaluations from 2026 prove that poorly
constructed context files actively harm agent performance. In ETH Zurich's February 2026 study
(arXiv:2602.11988) across SWE-bench Lite (300 tasks) and AGENTbench (138 instances from
12 repos), LLM-generated context files (such as automated /init repo tours) reduced resolve
rates by roughly 3% while raising inference cost by ~20%+
, because agents obeyed verbose
guidance literally—wandering, over-testing, and burning tokens. Developer-written context files
modestly improved solve rates while still raising step counts (+3.34 steps) and costs (up to
+19%). Conversely, a paired efficiency study at ICSE JAWs 2026 (arXiv:2601.20404, 89 repos)
associated curated AGENTS.md files with 28.64% lower median wall-clock runtime and 16.58%
fewer median output tokens, and OpenAI's Codex team reported that shrinking a monolithic
instruction file into a ~100-line AGENTS.md map pointing into docs/ eliminated instant rule rot
and attention crowding.
Most decisively, Samuele Giampieri's October 2026 Cortex study (arXiv:2610.14216) uncovered
a structural asymmetry between always-on instructions, path-scoped rules, and on-demand
skills: 16 of 18 high-value retained harness items were path-scoped rules (paths: globs
loaded deterministically only when editing matching files, adding zero always-on token tax).
Always-on skills were opened in 0 of 198 attempts, and even path-gated skills were opened in
only 28 of 66 attempts, because models frequently overlook optional skills unless
deterministically injected or explicitly invoked. The Golden Repo therefore puts universal
commands and trapdoors into a tiny AGENTS.md, puts file-type invariants into path-scoped
rules, puts multi-step procedural workflows with bundled scripts into Agent Skills (SKILL.md),
and moves non-negotiable invariants into deterministic hooks and linters.
Exact Directory Layout and Agent-Neutral Contract
To guarantee zero drift across Claude Code, OpenAI Codex, Cursor, Gemini CLI, GitHub
Copilot, and OpenCode, the repository maintains one canonical root file (AGENTS.md), thin
vendor shims, and symlinked standard directories. Note a subtle cross-tool precedence quirk:
Codex concatenates nested AGENTS.md files from root downward ("later wins"), Claude Code
accumulates nested CLAUDE.md files up the tree while lazily loading subtrees (and v2.1.346+
reads AGENTS.md directly), and some tools apply "closest file only"
. Keeping AGENTS.md
strictly minimal at root and delegating specialized rules to path-scoped .agents/rules/*
.md
avoids precedence collisions across tools.

=== page 10 ===
Path Load Trigger & Scope Purpose, Budget &
Failure Mode
Prevented
Enforced By
AGENTS.md Always loaded (≤100
lines, ≤3,000 chars)
Canonical cross-vendor
table of contents: exact
build/test/lint/preview
commands,
1-line-per-directory
domain map, explicit
trapdoors ("never edit
generated/"
,
"never
touch .env"), and
pointers into docs/.
Excludes directory
dumps agents can ls
and generic prose filler.
CI doc-linter checking
line/char cap and live
cross-links.
CLAUDE.md Claude Code shim (≤5
lines)
Contains
@AGENTS.md import
directive so Claude
Code inherits the exact
canonical map with
zero duplicated prose.
CI shim validator
rejecting divergent
content.
WORKFLOW.md Hub orchestrator
contract (Symphony
spec)
YAML frontmatter
(tracker, polling,
workspace, hooks,
agent, runner config) +
Markdown unattended
execution template;
hot-reloaded without
service restart.
JSON Schema
validation in Hub & CI.
REVIEW.md Blind reviewer defect
checklist
Concrete
project-specific failure
classes ("store money
as integer cents"
,
"verify booking owner
before cancel")
checked by local and
GitHub reviewers.
Note: Claude Code's
local /code-review
ignores REVIEW.md
(only GitHub managed
review reads it
natively), so the Hub
explicitly injects
REVIEW.md into all
local blind reviewer
Regression-tested daily
against
evals/regressions/.

=== page 11 ===
Path Load Trigger & Scope Purpose, Budget &
Failure Mode
Prevented
Enforced By
prompts.
ARCHITECTURE.md On-demand structural
blueprint
Fixed business
domains with
forward-only
dependency layering
(Types → Config →
Repo → Service →
Runtime → UI) and a
single explicit Providers
interface for
cross-cutting concerns
(auth, telemetry,
connectors).
Structural import linters
(dependency-cruiser /
import-linter / SwiftPM).
.agents/rules/*
.md Path-scoped (paths:
glob frontmatter)
Zero always-on context
overhead;
deterministically
attached only when
reading/editing
matching files (e.g.,
migrations.md for db/**
,
rls.md for supabase/**).
Synced via Hub
compiler/symlinks to
.cursor/rules/*
.mdc and
.claude/rules/.
Hub rule sync script +
Cortex path-gate CI
check.
.agents/skills/<name>/ Progressive disclosure
(agentskills.io open
standard)
Portable folder
(SKILL.md ≤500 lines /
≤5,000 tokens; YAML
name matching
directory + pushy
trigger description;
optional scripts/,
references/, assets/
kept one level deep), 1
worked example, and
an explicit Error
Recovery Table ("try
again" disallowed).
skills-ref validate in CI
+ positive/negative
trigger tests.
.agents/hooks/ Deterministic lifecycle
scripts
Portable scripts
(pre-tool-guard.sh,
post-edit-lint.sh,
stop-verify.sh) bound to
.claude/settings.json
and Hub ACP/CLI
Read-only to coding
agents; verified by hook
self-test in CI.

=== page 12 ===
Path Load Trigger & Scope Purpose, Budget &
Failure Mode
Prevented
Enforced By
wrappers using exit
code 2 blocking
semantics.
docs/design-docs/ Institutional design
record
index.md (with
verification status),
core-beliefs.md, and
numbered ADRs
(docs/decisions/ADR-0
001.md).
Scheduled
doc-gardening agent
opening drift-fix PRs.
docs/product-specs/ Living specs
(OpenSpec delta
model)
index.md, active
behavioral specs
(observable outcomes,
explicit Non-Goals,
interfaces, testable
assertions), and
changes/<id>/ merged
into living specs upon
ship.
Spec-delta presence
check on non-trivial
PRs.
docs/exec-plans/ Multi-session continuity active/, completed/,
tech-debt-tracker.md,
DECISIONS.md
(away-mode defaults +
human choices), and
machine-readable
features.json (Anthropic
found models are less
likely to overwrite
JSON than Markdown
across long sessions).
Updated before turn
exit; validated by Stop
hook.
docs/references/ Grounded API &
contract guides
Curated *
-llms.txt
library slices +
OpenAPI/AsyncAPI
specs + validated
request/response
examples keeping
guides synchronized
with contract sensors.
examples validate
pre-test gate.
docs/QUALITY
_
SCOR
E.md
Domain health &
VibeSec posture
Per-domain quality
grades, structural
erosion/duplication
metrics, and
companion
SECURITY.md rules.
Refreshed by nightly
entropy-gardening job.
evals/regressions/ Incident-driven eval Confirmed production Scheduled daily

=== page 13 ===
Path Load Trigger & Scope Purpose, Budget &
Failure Mode
Prevented
Enforced By
bench bugs, reverts, and
blocked PR findings
converted into
deterministic tests or
reviewer fixtures.
reviewer & skill
regression suite.
scripts/verify.sh Single verification
entrypoint
Uniform exit-code &
structured JSON runner
(--fast,
--full,
--visual,
--security) invoked
identically by agents,
Stop hooks, and
GitHub Actions.
Required check in Stop
hook and CI.
.worktreeinclude Worktree bootstrap
manifest
Lists safe gitignored
templates (e.g., 1-line
.envrc) copied verbatim
into new worktrees;
never copies static-port
.env files.
Executed by
WorktreeCreate hook.
Agent-Neutral Deterministic Hook Contract
Because Markdown instructions are probabilistic guidance that decays over long sessions,
non-negotiable invariants belong in deterministic lifecycle hooks (Production-Proven). All
Golden Repos implement three portable hooks following the Claude Code exit-code contract,
which the Hub's ACP/CLI wrapper also mirrors for OpenCode and Codex runs:
1. PreToolUse Safety Fence (Blocking via Exit Code 2): Matches Edit|Write|Read|Bash.
Deterministically blocks reads/writes on .env*
, .github/workflows/**
, .agents/hooks/**
, and
protected acceptance tests (preventing agents from weakening or deleting tests to pass
CI), and blocks destructive shell calls (rm
-rf[span
_
176](start
_
span)[span
_
176](end
_
span)[span
_
180](start
_
span)[span
_
180](end
_
s
pan), force pushes, production DB URIs). Scripts must map blocking failures strictly to
exit code 2 (never Unix exit code 1, which Claude Code treats as non-blocking) and emit
remediation context on stderr or via stdout hookSpecificOutput.additionalContext
JSON—never both simultaneously, since JSON printed alongside exit 2 is ignored.
2. PostToolUse Shift-Left Lint (Edit|Write): Executes sub-second formatting, AST linting
(Biome/Oxlint/Ruff/SwiftFormat), and single-file import-boundary checks immediately after
edits, injecting terse self-correction directives via updatedToolOutput so architectural
violations are fixed in the same turn.
3. Stop Proof-of-Work Gate (Blocking via Exit Code 2): Runs scripts/verify.sh --fast
(types, targeted tests, structural boundary check) synchronously before allowing session
completion. On failure, exits with code 2 and returns the last 3,000 characters of failure
output so the agent resumes automatically—capped by a hard circuit breaker (5–8
consecutive blocks) so the loop cannot spin indefinitely.
GitHub Automation, Commit Conventions, and CI Bottleneck

=== page 14 ===
Engineering
When autonomous agents multiply PR throughput, CI latency and GitHub merge mechanics
rapidly overtake code generation as the primary bottleneck. Every generated repository is
provisioned on Day 0 via GitHub API/CLI automation (Production-Proven):
●
Repository Rulesets & Commit Conventions: Protect main using modern GitHub
Rulesets requiring linear history (squash or rebase merge for trivial single-commit
reverts), blocking force pushes and branch deletions, dismissing stale approvals on any
new untrusted commit (including agent pushes or manual conflict fixes), and structurally
forbidding AI bots from counting as human approvals. Enforce Conventional Commits
(feat:, fix:, chore:, refactor:) carrying structured Co-Authored-By: / Hub-Agent-Session:
trailers attributing both the triggering human and executing agent model for auditability.
●
Merge Queue with Mandatory merge
_group Subscription: Enable GitHub's Merge
Queue with grouping_
strategy: ALLGREEN (or head-of-group validation for ultra-high
churn) and subscribe every required workflow to both pull
_
request and merge
_group
with identical check names. Omitting merge
_group causes required checks never to
report on temporary gh-readonly-queue/ branches, silently deadlocking merges. Run fast
feedback on pull
_
request and full security/E2E gates on merge
_group to avoid
double-billing expensive scans. Note a known caveat: in March 2026, a GitHub API
regression temporarily returned HTTP 422 when enabling --auto merge on PRs with
pending ruleset checks, so the Hub's landing worker must include a graceful polling
fallback when gh pr merge --auto returns 422.
●
Least-Privilege Tokens & TOCTOU Merge Protection: Set default GITHUB
_
TOKEN to
contents: read; pin all third-party GitHub Actions to full 40-character commit SHAs;
authenticate cloud deploys via short-lived OIDC tokens. Keep contents: write strictly out of
AI review tokens, and pass the exact reviewed commit SHA ({"sha":
"<approved
_
head
_
sha>"}) on every merge API call so GitHub returns 409 Conflict if an
unreviewed commit landed after approval.
●
Agent-Era CI Speed Engineering (Linear Sep 2026 Playbook): Because agents rapidly
expand test suites (~4x growth at Linear,
~2,000 tests/week), Golden Repo CI templates
bake in five speed optimizations from Day 0: (1) pre-built CI base images containing
native libraries/Postgres clients (eliminating 7–8s per-shard apt overhead); (2) filtered
monorepo installs (cutting Linear's install step from 44–73s to 16–18s); (3) shallow git diffs
in change-detection gate jobs (26s median → 8s median); (4) Rust/Go native toolchains
(Oxlint/Biome, tsgo, ruff, uv), which cut Linear's API lint by 68% and full-repo lint by 55%;
and (5) batching micro-checks inside 1–2 jobs (saving ~87,000 runner-minutes/month,
~11.8% of CI at Linear). Pair speed optimizations with mutation testing or behavior-driven
specs, because Linear's study reported latency/cost gains rather than defect-detection
rates and high test counts alone can mirror implementation slop.
●
Evidence-First PR Template: Every agent PR populates Intent & Spec Delta Link,
Verification Evidence (commands, exit codes, visual captures), Risk Tier Classification,
Inline Lint Suppressions Audit, and One-Step Revert Procedure.
Three-Layer Parallel-Agent Isolation
Git worktrees isolate code files and branches, not local ports, Docker Compose stacks,
background daemons, or databases (Production-Proven). Running parallel agents without full

=== page 15 ===
runtime isolation causes immediate port-bind crashes and migration cross-contamination. The
Hub isolates every active task across three orthogonal boundaries:
1. Layer 1 — Filesystem & Branch Isolation: Strictly enforce one task, one branch, one
sibling worktree stored outside the primary checkout
(~/HubWorkspaces/<repo>/<sanitized-id>-<hash64>) to eliminate recursive git status
interference and guarantee collision-resistant keys per OpenAI Symphony's workspace
specification.
2. Layer 2 — Process, Port & Local State Isolation: On worktree creation, a deterministic
allocator claims the lowest free integer slot i (0 = primary checkout, 1..N = parallel
worktrees), persists it in gitignored .worktree-index, and sources a repo-root env script
(via direnv +
.worktreeinclude) that derives every port (APP
_
PORT, API
_
PORT,
DB
_
PORT, TEST
_
DB
_
PORT), COMPOSE
_
PROJECT
_
NAME, and external sibling
runtime state directory (~/HubState/<repo>/wt-<i>). Storing logs/indexes outside the
worktree guarantees git worktree remove never fails on dirty trees and lets all N worktrees
run dev servers plus integration and E2E suites simultaneously. Unattended agent runs
execute inside dev containers or microVMs with an explicit outbound network egress
allowlist.
3. Layer 3 — Data, Preview & Side-Effect Isolation: Agents never touch production
credentials or shared mutable staging databases. Local/CI tests use throwaway
Testcontainers or 1–3 second Copy-on-Write Postgres branches (Neon / Xata / TiDB)
forked strictly from an in-VPC anonymized mirror (postgresql
_
anonymizer or pgstream
with validation
_
mode: strict so newly added PII columns fail closed). Agent DB users are
hardened non-superuser RBAC roles (agent
_
ro with revoked write privileges, since
default
_
transaction
_
read
_
only = on alone can be bypassed by SET TRANSACTION
READ WRITE; agent
_
rw confined to ephemeral branches with non-raisable
temp_
file
_
limit and transaction
_
timeout). Every preview environment routes outbound
email to a local Mailpit SMTP sink (assertable via REST API), strips live payment/OAuth
keys, and deactivates inherited pg_
cron jobs on bootstrap.
Deterministic Sensors and Cross-Archetype Bootstrapper
Following Birgitta Böckeler's three-category harness taxonomy (Maintainability, Architecture
Fitness, and Behavior), the Hub's Golden Repo Generator stamps archetype-specific sensors
behind the single scripts/verify.sh interface. Every computational linter runs through a custom
LLM-oriented error formatter injecting concrete self-fix guidance directly into
diagnostics—because Birgitta Böckeler's May 2026 sensor experiments found that without
explicit self-correction instructions, agents often relax complexity thresholds or over-fragment
React components into excessive prop drilling instead of refactoring cleanly.
Project Archetype Canonical Stack
Defaults
Fast Computational
Sensors (Local + CI)
Visual, Behavioral &
Inferential Sensors
software-web (Web /
SaaS)
TypeScript, React /
Next.js or TanStack
Start, Tailwind +
shadcn/ui, Postgres
(Drizzle/Prisma)
Biome/Oxlint + tsgo,
dependency-cruiser
layer rules, Vitest
unit/contract tests,
GitLeaks, Semgrep,
ephemeral branch
migration check.
Playwright MCP
(accessibility snapshots
+ live click-through +
DB state assertions),
Anthropic 4-metric UI
rubric (Design Quality,
Originality, Craft,

=== page 16 ===
Project Archetype Canonical Stack
Defaults
Fast Computational
Sensors (Local + CI)
Visual, Behavioral &
Inferential Sensors
Functionality),
2-account live
RLS/IDOR test.
software-ios (iOS /
macOS / watchOS)
Swift 6, SwiftUI,
modular SwiftPM
packages, Swift Testing
/ XCTest
SwiftFormat + SwiftLint
(custom architectural
rules), SwiftPM strict
target boundaries,
xcodebuild / swift test
via built-in Xcode 26.3+
xcrun mcpbridge or
XcodeBuildMCP.
SwiftUI Accessibility
Tree verification (~50
tokens/step,
deterministic, ms
latency vs.
~1,600
tokens/step for raw
screenshots) +
selective
RenderPreview /
simulator visual
critique.
software-backend
(APIs / Services)
TypeScript/Node,
Python (uv/ruff), Go, or
Rust +
OpenAPI/AsyncAPI
Strict static typing,
import-linter/ArchUnit
structural tests,
OpenAPI/AsyncAPI
examples validate,
contract-driven
dependency mocks
(HTTP/Kafka),
Testcontainers
integration tests,
incremental mutation
testing.
Hidden outer-loop
acceptance suite
(isolated from
generator during inner
loop), ephemeral
LogQL/PromQL startup
& latency assertions
(e.g.,
<800ms boot).
cli-automation (CLIs /
Automations)
TypeScript, Python
(uv), Go, or Rust
Fast static checks,
hermetic deterministic
CLI golden tests
(frozen wall clock,
seeded RNG printed on
fail, socket-blocked unit
tests, pinned TZ/locale,
randomized test
ordering).
Containerized
end-to-end dry-run +
idempotency re-run
check.
knowledge-work
(Non-Software:
Research, Strategy,
Ops)
Git-backed Markdown
vault (vault/,
deliverables/, sources/),
CSV/JSON, live MCP
connectors
Deterministic scripts in
scripts/: YAML
frontmatter/schema
validation, broken link &
citation integrity check,
spreadsheet formula
reconciliation,
length/format gates.
Clean-context
cross-family Rubric
Judge verifying
groundedness against
cited sources,
brand/style-guide
adherence, and
missing-evidence
disclosures.

=== page 17 ===
4. End-to-End Execution Engine and HITL Protocol
Turning a two-sentence sloppy prompt into shipped software without interrogating the user
upfront requires separating ambiguity detection, single-threaded execution, multi-layer
proof-of-work verification, and asynchronous mobile/wearable escalation inside a
deterministic–agentic state machine.
Hybrid Deterministic–Agentic Blueprint State Machine
Synthesizing Stripe's interleaved Blueprint nodes (Production-Proven), OpenAI Symphony's
run-attempt reconciliation and stall recovery (Production-Proven), Anthropic's
Planner–Generator–Evaluator pattern (Production-Proven), and Freehand's adaptive scaffolding
(Emerging), every Hub task executes through eight sequential states:
1. INGEST
_
AND
_
SCOPE (Deterministic + Dedicated Ambiguity Monitor): Captures the
verbatim user prompt, active project context, Global Taste Profile, and cross-session user
ambiguity history. A separate lightweight Intent Monitor (UA-Multi architecture, which
achieved a 69.40% overall resolve rate across 500 underspecified SWE-bench Verified
tasks—and on the N = 344 subset requiring clarification, raised resolve rates from 44.48%
to 65.99%) classifies task complexity into Quick Path (≤3 files, no public API, schema,
auth, or major UX-flow change; bypasses heavy spec ceremony to prevent process
abandonment) versus Spec-Anchored Path.
2. INTENT
_
COMPILE
_
AND
_
TRIAGE (Agentic Planner + Deterministic Triage Gate):
Expands the sloppy prompt into a concise living spec delta
(docs/product-specs/changes/<id>/spec.md) capturing observable outcomes, an explicit
Non-Goals boundary (the cheapest control against agent scope creep), interface
contracts, house visual defaults, and testable assertions. Detected ambiguities are routed
through the three-tier Expected Regret triage rubric below: Tier 0 choices are silently
resolved via house defaults and logged to DECISIONS.md; Tier 1 choices are batched
into at most one crisp card (1–3 items max) with a recommended default and countdown
timer; Tier 2 choices hard-block only the affected high-risk step.
3. WORKSPACE
_
PROVISION (Pure Deterministic Node): Allocates .worktree-index,
creates the isolated git worktree and branch from latest origin/main (restarting on a fresh
branch if a prior branch PR is closed or merged, per Symphony's WORKFLOW.md rule),
boots derived-port services and an ephemeral CoW DB branch, records the pre-run
Compound Checkpoint {gitSha, dbSnapshotId, envVersion}, and selects the
model-matched HarnessProfile (full-inner-loop for mid/cost-optimized tiers; minimal-loop +
final-gate for frontier tiers).
4. PARALLEL
_
INTEL
_
GATHER (Bounded Read-Only Subagents, Optional): For
multi-module repositories, spawns 1–3 bounded read-only subagents (codebase
explorer, external API/doc researcher, UI reference collector) capped strictly in code
(Anthropic's research system required hard fan-out limits after early runs spawned 50
subagents on simple queries). To prevent multi-agent telephone-game degradation, every
worker receives the verbatim user prompt (never a lossy paraphrase) and writes
structured findings to disk, passing back lightweight file references rather than bloated
chat prose.
5. SINGLE
_
THREADED
_
EXECUTE (Bounded Writer Loop + Shift-Left Hooks): One
writer agent owns all edits in the worktree, tracking verifiable slices via features.json and

=== page 18 ===
negotiated sprint contracts when working on multi-hour builds. PreToolUse and
PostToolUse hooks enforce safety fences and sub-second lint fixes deterministically. Turn
caps, dollar caps, stall detection on last
_
event
_
timestamp, and
context-self-management/reset boundaries prevent context rot and runaway spend.
6. MULTI
_
LAYER
_
VERIFY (Computational Gate → Blind Cross-Model Review → Live
Behavioral/Visual Evaluator): First, a pure deterministic Blueprint node runs
scripts/verify.sh --full (types, linters, structural import rules, unit/contract/integration tests,
VibeSec scans), routing failures back to the writer for at most 2 repair rounds (Stripe's
hard cap against diminishing-return retry loops). Second, for non-trivial changes, a
clean-context cross-family frontier reviewer inspects the fixed diff range + spec +
REVIEW.md in a read-only sandbox; the writer must verify and reproduce every material
finding before patching, capped at 3 review rounds (Anthropic's cap to prevent ping-pong
loops; after round 3, escalate to reconsider the approach). Third, for UI or end-to-end
features, an independent Evaluator exercises the running app via Playwright MCP (web)
or xcrun mcpbridge + SwiftUI Accessibility Tree + Simulator renders (iOS/macOS),
grading Design Quality, Originality (explicitly failing generic AI slop), Craft, and
Functionality against hard thresholds and recording evidence artifacts.
7. PREVIEW
_
AND
_
RISK
_
GATE (Deterministic Risk Classifier + HITL Checkpoint):
Publishes an isolated preview URL (or streamed simulator view), saves the post-run
Compound Checkpoint, translates technical diffs into a plain-English Product Impact Brief,
and classifies merge risk via a dual classifier (change-based tiering plus an override
check for subtle risk). Low-risk changes (docs, copy, isolated tests, additive changes
behind a feature flag) auto-queue once verification passes (if owner policy permits);
Standard-risk product features send a Soft-Pause Preview Card to iPhone/Watch with live
preview and away-mode auto-staging; High-risk paths (auth, payments, destructive
migrations, CI/hooks, prod secrets, public domain/App Store release) trigger a Tier 2
Hard-Block requiring authenticated human approval.
8. LAND
_
AND
_
RECONCILE (Pure Deterministic Node): Executes Merge Queue landing
using pinned head
_
sha, merges OpenSpec deltas into living docs/product-specs/, deletes
the ephemeral DB branch and git worktree once terminal, and streams structured run
telemetry into the Self-Learning Signal Bus.
Question-Triage Rubric and Away-Mode Default Policy
Empirical work on clarifying agents (SWE-Clar, SAGE-Agent, and Expected Regret policies)
shows that unguided models fail to ask when genuinely blocked, whereas over-eager prompts
ask low-value questions already answerable from the repo. The Hub formalizes escalation by
balancing Expected Regret (rework or harm cost of a wrong guess minus human interruption
cost), Reversibility, and Owner Presence (active desktop, mobile reachable, or
away/Focus/Sleep):
Escalation Tier Trigger Criteria Behavior When
Owner Is
Reachable
Behavior When
Owner Is Away /
Unresponsive
Interrupt Budget
Tier 0: Silent
Auto-Assume
Reversible
implementation/sty
le detail,
discoverable in
Never interrupt.
Apply house
default, record
rationale in
Identical: execute
immediately and
log.
0 pushes.

=== page 19 ===
Escalation Tier Trigger Criteria Behavior When
Owner Is
Reachable
Behavior When
Owner Is Away /
Unresponsive
Interrupt Budget
repo or Global
Taste Profile, or
low expected
regret (helper
layout, spacing,
non-breaking
library pick).
DECISIONS.md
and task digest.
Tier 1:
Soft-Pause with
Recommended
Default
Meaningful
product, UX,
architecture, or
scope ambiguity
with 2–4 distinct
directions that
remains cleanly
reversible via
Compound
Checkpoint or
branch swap
(onboarding flow,
visual theme,
pricing layout, API
shape).
Send 1 batched
actionable card
(iPhone + Watch)
presenting 2–4
structured options
with a clear
Recommended
Default and live
countdown
(defaultTimeoutSe
c, default
300–900s). First
tap wins; voice
reply overrides.
Proceed with
Recommended
Default
immediately (if
Focus/Sleep/Away
is active) or when
countdown
expires. Tag
decision
auto
_
assumed
_
aw
ay, retain
pre-decision
Compound
Checkpoint, and
surface a 1-tap
"Switch Option /
Undo" card in the
return digest.
≤1 push per
milestone; stale
cards folded via
apns-collapse-id.
Tier 2:
Hard-Block
Safety Fence
Irreversible or
high-blast-radius
action: destructive
production DB
migration, live
payment/billing/sp
end-cap change,
security/auth/RLS
weakening,
production
DNS/App Store
release, credential
scope expansion,
or Tier 3
security-hook/polic
y edit.
Send
interruption-level:
time-sensitive alert
with
.authenticationReq
uired (Face ID /
Watch passcode)
and concrete
evidence preview.
Never
auto-proceeds.
Complete all safe
preparatory work
(build, tests,
preview, rollback
script, staging
deploy), then park
cleanly at the
final
commit/release
gate with zero idle
compute burn until
the owner taps
Approve.
Unlimited for
genuine safety
gates,
deduplicated per
gate.
Apple Ecosystem (iPhone and Apple Watch) Micro-Interaction
Architecture

=== page 20 ===
Delivering instant, zero-conflict HITL across macOS, Web, iPhone, and Apple Watch requires
honoring concrete Apple platform constraints (Production-Proven):
●
Authoritative Multi-Device Mutex via Agent Host Protocol (AHP): The macOS Hub
acts as the authoritative AHP host (migrating unchanged to a cloud AHP host in public
mode), sequencing all state transitions with monotonic serverSeq numbers through pure
reducers and replaying missed envelopes via lastSeenServerSeq on reconnect. When a
question or tool approval is surfaced, the host arbitrates a single-winner mutex: if the
owner approves on Apple Watch while the alert sits on iPhone and macOS, the first
hitl/questionResolved wins, late duplicate taps are rejected idempotently, and the Hub
dispatches a collapse/clear update across sibling devices.
●
Direct APNs HTTP/2 + Stateless E2EE Relay (Never Relying on Silent Push or
CloudKit Alone): Both silent pushes (content-available: 1) and CloudKit
CKDatabaseSubscription remote notifications suffer severe OS power
throttling—developer telemetry documents delays ranging from 20+ minutes to over an
hour on macOS/iOS. The Hub therefore sends interactive prompts through a minimal,
stateless E2EE APNs Relay over persistent HTTP/2 connections authenticated with a
cached ES256 .p8 JWT rotated every 20–50 minutes (avoiding
TooManyProviderTokenUpdates, while maintaining APNs'
~60 ms p50 / 138 ms p99 API
latency). Payloads are end-to-end encrypted with the owner's device keypair and
decrypted on-device inside an iOS Notification Service Extension (NSE) engineered
strictly within Apple's ~30-second execution limit and empirical ~24 MB RAM ceiling
(native CryptoKit + pre-resized <150 KB WebP/JPEG preview thumbnails, zero bloated
third-party SDKs).
●
Stale-Question Folding & Expiration: Every push sets apns-collapse-id (≤64 bytes, e.g.,
q:<projectId>:<taskId>:<slot>) and apns-expiration to the Unix countdown deadline.
Superseded or auto-proceeded questions fold cleanly so the owner never responds to an
outdated prompt.
●
Calm Progress Tracking via ActivityKit + watchOS Smart Stack: Rather than spamming
alert pushes for build/test steps, each active run starts one persistent Live Activity (up to
8 hours active visibility) displayed on the iPhone Lock Screen, Dynamic Island, StandBy,
and automatically mirrored at the top of the Apple Watch Smart Stack using
.supplementalActivityFamilies([.small]). Because ActivityKit enforces a strict 4 KB
combined payload ceiling (with developer boundary testing confirming dynamic-state
rejection at 4,097 bytes), ContentState carries only compact phase enums, progress
fraction, active model badge, countdown timestamp, and a ≤60-char status line, wired to
quick pause/accept LiveActivityIntent buttons.
●
Apple Watch Ergonomics & UNNotificationCategory Guardrails: Never attach
.foreground to Watch-compatible actions, because developer testing shows .foreground
suppresses custom action buttons when notifications forward from a locked iPhone to
Apple Watch. Keep option taps background-executable (options: []), mark cancel/revert
.destructive, and apply .authenticationRequired strictly to Tier 2 Hard-Blocks (enforcing
Watch passcode/wrist verification). Because Apple Watch Series 9 / Ultra 2+ maps the
one-handed Double Tap gesture to the first non-destructive action in
UNNotificationCategory, always register ACCEPT
_
RECOMMENDED at index 0.
Complete watchOS delegate handlers well inside the ~5-second OS execution window by
persisting the signed response immediately and syncing asynchronously, and attach a
UNTextInputNotificationAction ("Speak / Reply") with contextual
suggestionsForResponseToAction quick replies routed through the Hub's lightweight

=== page 21 ===
voice-to-intent parser.
Concrete Interactive Question Wire Schema
The Hub persists and broadcasts every HITL escalation using this canonical TypeScript/JSON
contract, sized safely within APNs' 4 KB envelope:
export type EscalationTier = "tier1
_
soft
_pause" | "tier2
_
hard
_
block";
export type QuestionKind =
| "product
_
direction"
| "ux
_
visual
_
choice"
| "architecture
_
tradeoff"
| "destructive
_
or
_prod
_gate"
| "self
_
learning_
approval"
| "recovery_
after
_
retry_
cap";
export interface InteractiveQuestionOption {
/** Stable identifier returned in UNNotificationResponse / AHP action */
id: string; // e.g.
"opt
_
recommended"
,
"opt
_
alt
_
1"
,
"opt
_
alt
_
2"
/** Max 18 chars so Apple Watch button never truncates */
watchLabel: string;
/** Max 48 chars for iPhone / Desktop */
label: string;
/** Plain-language product consequence shown on iPhone/Desktop */
tradeoffSummary: string;
isRecommended: boolean;
/** Maps to UNNotificationActionOptions; NEVER set foreground=true for Watch */
appleActionStyle: "default" | "destructive";
requiresDeviceAuth: boolean; // True for Tier 2 (Watch passcode / Face ID)
}
export interface VisualPreviewAttachment {
attachmentId: string;
kind: "screenshot
_pair" | "single
_
screenshot" | "interactive
_preview
_
url";
/** Pre-resized <150 KB encrypted thumbnail fetched by iOS NSE (<24 MB RAM limit) */
encryptedThumbnailUrl?: string;
thumbnailContentSha256?: string;
/** Deep link to live isolated preview environment (iPhone / Desktop) */
livePreviewUrl?: string;
/** Short alt-text fallback rendered on Watch where images are omitted */
watchAltText: string; // Max 80 chars
}
export interface InteractiveQuestionEnvelope {
schemaVersion: "1.0.0";
questionId: string; // ULID
tenantId: string;
projectId: string;

=== page 22 ===
taskId: string;
/** Authoritative AHP sequence number for cross-device mutex arbitration */
ahpServerSeq: number;
tier: EscalationTier;
kind: QuestionKind;
createdAt: string; // ISO-8601 UTC
/** Copy strictly budgeted for wearable + mobile displays */
copy: {
watchTitle: string; // <= 28 chars (Short Look header)
watchBody: string; // <= 110 chars (Long Look core question + recommendation)
mobileTitle: string; // <= 60 chars
mobileBody: string; // <= 260 chars (plain product language)
recommendedRationale: string; // <= 180 chars ("Why Hub recommends Option 1")
};
/** Strictly 2 to 4 options; index 0 MUST be recommended non-destructive default for Watch
Double Tap */
options: [InteractiveQuestionOption, InteractiveQuestionOption, ...InteractiveQuestionOption[]];
voiceReply: {
enabled: boolean;
/** Registered on Watch via suggestionsForResponseToAction */
watchQuickSuggestions: string[]; // e.g. ["Use recommended"
,
"Wait until I'm back"
,
"Simpler
version"]
/** Context pointer for lightweight voice-to-intent parser */
intentParseContextRef: string;
};
fallbackPolicy: {
/** null ONLY for tier2
_
hard
_
block (never auto-proceeds) */
autoProceedAfterSec: number | null;
/** ISO-8601 deadline; also drives APNs apns-expiration header */
expiresAt: string | null;
/** Option ID executed if owner is away or countdown expires */
defaultOptionId: string | null;
/** Fast-track safe Tier 1 defaults immediately when Focus/Sleep/Away is active */
immediateDefaultWhenAway: boolean;
/** Guaranteed atomic rollback anchor created BEFORE proceeding */
reversibleCheckpointId: string;
};
apnsDelivery: {
/** <= 64 bytes; folds/replaces superseded prompts on the same task slot */
collapseId: string;
/** Mapped to UNNotificationCategory pre-registered on iOS & watchOS */
categoryIdentifier: "HUB
_
SOFT
_
DECISION
_
2" | "HUB
_
SOFT
_
DECISION
_
3" |

=== page 23 ===
"HUB
_
HARD
_
GATE
_
AUTH";
interruptionLevel: "active" | "time-sensitive";
/** Optional ActivityKit Live Activity ID to update countdown in place */
liveActivityId?: string;
/** End-to-end encryption key version for NSE payload decryption */
e2eeKeyId: string;
};
visualPreview?: VisualPreviewAttachment;
resolution?: {
status: "pending" | "resolved
_
human" | "auto
_
assumed
_
away" | "superseded" | "cancelled";
chosenOptionId?: string;
voiceTranscript?: string;
resolvedByDevice?: "macos" | "web" | "iphone" | "watch" | "hub
_
timer";
resolvedAt?: string;
resolvingAhpSeq?: number;
};
}
5. Multi-Subscription Orchestration and Cross-Model
Review Design
Combining Anthropic, OpenAI, Google, and xAI accounts inside a single Hub delivers higher
throughput, lower per-task spend, and orthogonal defect detection—provided the orchestration
layer honors 2026 vendor authentication boundaries, asymmetric cross-model review
dynamics, rolling subscription quota windows, and prefix-cache economics.
Mandatory 2026 Compliance Split: Personal Local CLIs vs. Public-App
BYOK APIs
Between January and April 2026, Anthropic deployed server-side and runtime blocks (Claude
Code v2.1.337) banning third-party harnesses (OpenCode, Crush, custom Agent SDK
wrappers) from authenticating with consumer Free, Pro, Max, or Ultra OAuth tokens
(CLAUDE
_
CODE
_
OAUTH
_
TOKEN), enforcing account bans for violations. Google similarly
prohibits third-party extraction of Antigravity/Gemini CLI consumer OAuth tokens, and
Anthropic's Consumer Terms bar multi-user product resale (and restrict commercial use in the
EU, EEA, and Switzerland).
To stay 100% compliant both today and as a public app, the Hub isolates execution behind one
AgentExecutionAdapter interface with two strictly separated backends (Production-Proven):
1. Personal Local-First Mode (LocalOfficialCliAdapter): On the owner's personal macOS
host, the Hub never extracts, spoofs, or proxies consumer OAuth tokens. It spawns the
owner's locally installed, unmodified official vendor CLI binaries as headless
structured-output subprocesses or ACP servers: claude -p --output-format stream-json
--json-schema ...
--max-budget-usd ... (adding --bare for untrusted repos so untrusted

=== page 24 ===
hooks/MCPs never auto-load), codex exec --json --output-schema ...
--sandbox
read-only|workspace-write, and gemini / antigravity CLI (for Code Assist licenses, paid
Gemini API keys, or personal Google sign-in).
2. Public Multi-Tenant / Cloud Mode (ApiGatewayAdapter): In the public app—and for
cloud microVMs, xAI Grok calls, or overflow routing—every tenant runs strictly on BYOK
(Bring Your Own API Key), bundled commercial API credits (Anthropic's October 2026
Max $100 and Ultra $200 plans include monthly API credits usable with the API and
Agent SDK, separate from Claude Code's subscription pool), or a virtual-key AI Gateway
with zero consumer-OAuth dependency.
Asymmetric Cross-Model Review and Provider-Agnostic Role Routing
Benchmark standings shift every quarter and vary drastically by harness (for example, Google
reported Gemini 3.8 Flash at 89.4% on Terminal-Bench 2.1 versus 19.1% on Terminal-Bench
4.0). Workflows therefore never hardcode model IDs; they request a Semantic Role Slot
resolved dynamically through the owner's OwnerUsageAndModelPolicy and live quota ledger.
Cross-model review also requires guarding against asymmetric reviewer degradation. In a
KDD '26 evaluation (arXiv:2607.21656) across 116 post-cutoff single-file LiveCodeBench Python
problems under pure static review (no test execution), having Claude Opus 4.7 review Codex
GPT-5.5 drafts raised pass rates from 71.6% to 89.7% (p = 0.001), beating Codex self-review
(84.5%, p = 0.022). Reversing the pairing—having Codex GPT-5.5 review Claude Opus 4.7
drafts—dropped pass rates from 91.4% to 82.8% (p = 0.046), while Opus self-review left 91.4%
unchanged. Complementary studies (arXiv:2610.01471; NeurIPS 2024 Panickssery et al.; ICLR
2026 self-preference evaluation; Tsui 2025 showing 64.5% error detection on external outputs
vs. significantly lower on self-generated outputs across 14 models) explain why: models share
blind spots with their own outputs due to lower perplexity, yet a weaker or mismatched
cross-family reviewer injects false positives unless findings are verified. Consequently, the Hub
enforces two hard rules: (1) blind reviewers must be equal-or-stronger frontier models from
a different family than the writer, and (2) reviewers operate read-only while the
implementer reproduces every material finding against live code/tests before editing.
Semantic Role
Slot
Core Capability
Demand
Dec 2026
Reference
Bindings
(Configurable)
Default Thinking /
Effort
Operational Notes
& Where It Breaks
architect
_planner Multi-file tradeoff
analysis, spec
compilation, deep
root-cause
debugging
Claude Opus 5.5
(or Fable 5.2),
GPT-6.2/6.3 Astra,
Gemini 4 Carbon
high or xhigh
(reserve max only
where evals show
lift; max can cause
overthinking on
structured tasks)
Pair with minimal
harness (Freehand
regime) + final
verification gate.
Note Opus 5.5
defaults to medium
(one step below
Opus 5's high), so
always pass effort
explicitly.
daily_
implemente
r
High-speed
multi-file feature
coding, test
GPT-6.2 Sol (2/
10), Claude
Sonnet 5.5 ( 10),
2/
medium
(Anthropic/OpenAI
) or high (Gemini
Runs continuous
inner-loop lint/test
hooks. On Artificial

=== page 25 ===
Semantic Role
Slot
Core Capability
Demand
Dec 2026
Reference
Bindings
(Configurable)
Default Thinking /
Effort
Operational Notes
& Where It Breaks
authoring, routine
refactors
Gemini 4 Neon (3/
15), Grok 4.7 ( 6)
2/
Neon) Analysis Coding
Agent Index v2.1
(Dec 2026),
Codex's top entry
scored 53 at
$5.12/task vs.
Claude Code's top
entry 58 at
$15.47/task.
blind
_
reviewer
_
s
ecurity
Adversarial diff
critique,
concurrency/auth/l
ogic bugs,
anti-sycophancy
Mandatory
cross-family
frontier opposite
writer (e.g., Opus
5.5 ↔ GPT-6.2
Astra / Gemini 4
Carbon)
high (Standard
PR) / xhigh
(High-Risk PR)
Breaks if reviewer
is weaker than
writer or edits files
directly; enforce
read-only sandbox
+ implementer
reproduction.
ui
_
visual
_
evaluat
or
Live
browser/simulator
visual aesthetics,
layout/typography
critique, video
walkthroughs
GPT-6 Astra (led
Arena.ai Frontend
Code Arena Sep
2026), Gemini 4
Carbon/Helium
(1M
multimodal/video),
Claude Opus 5.5
(sharper native
screenshot
reading)
medium–high Uses accessibility
trees first (~50
tok/step) plus
targeted renders
graded on 4-axis
rubric; breaks if
fed raw full-page
screenshots on
every click (32K+
tokens/10 steps).
long_
context
_
ind
exer
Large legacy docs,
multi-file logs,
PDFs, cross-repo
discovery
Gemini 4
Neon/Helium (1M
unified context,
95% implicit prefix
cache discount
≥4K tokens) or
Grok 4.7 (500K, 2/
6)
medium Still vulnerable to
U-shaped "lost in
the middle"
context rot above
~100K tokens;
extract structured
maps/indexes
rather than
dumping whole
repos into every
turn.
frontier
_
learning
_judge
Grading
self-learning
rule/skill/template
proposals against
owner rubric
Highest-calibrated
frontier model
outside
proposer's family
(Fable 5.2 / Opus
xhigh (low volume,
async, Batch/Flex
50% discount
where available)
Breaks without
owner gold-set
calibration
(Cohen's κ ≥ 0.75)
and A/B + B/A

=== page 26 ===
Semantic Role
Slot
Core Capability
Demand
Dec 2026
Reference
Bindings
(Configurable)
Default Thinking /
Effort
Operational Notes
& Where It Breaks
5.5 / GPT-6.2
Astra / Gemini 4
Carbon)
order alternation.
triage
_polling_
w
orker
Ambiguity monitor,
PR polling, log
extraction, JSON
parsing,
voice-to-intent
Claude Haiku 5.5 (
0.50), GPT-6
0. 10/
Luna ( 0.50),
0. 10/
Gemini 3.5
Flash-Lite (0. 30/
2.50),
gemini-decision-2
(zero-output-token
classifier)
minimal / low Uber cut
tracing-skill cost
46% by running
lookups in cheaper
subagents and
eliminated ~33%
of top-session
spend by
offloading PR
polling to cheap
background
workers.
Quota-Aware Scheduling, Cache Hygiene, and Owner Policy Schema
Subscription plans enforce asymmetric rolling windows rather than flat token meters. As of
November–December 2026, Claude Pro ( 100/mo, 5x Pro) enforce both a
20/𝑚𝑜)𝑎𝑛𝑑𝑀𝑎𝑥(
sliding 5-hour window (starting on first message, shared across web, desktop, and Claude
Code) and a weekly cap, whereas verified Ultra (
200/𝑚𝑜, 10𝑥𝑃𝑟𝑜𝑤𝑒𝑒𝑘𝑙𝑦)𝑟𝑒𝑚𝑜𝑣𝑒𝑠𝑡ℎ𝑒5 − ℎ𝑜𝑢𝑟𝑙𝑖𝑚𝑖𝑡𝑤ℎ𝑖𝑙𝑒𝑟𝑒𝑡𝑎𝑖𝑛𝑖𝑛𝑔𝑎𝑤𝑒𝑒𝑘𝑙𝑦𝑐𝑎𝑝𝑎𝑛𝑑𝑎𝑠𝑒𝑝𝑎𝑟𝑎𝑡𝑒𝐹𝑎𝑏𝑙𝑒𝑠𝑢𝑏 − 𝑙𝑖𝑚𝑖𝑡. 𝑂
20) meters a shared 5-hour + weekly allowance across ChatGPT and Codex, while Pro (100/
200/$500) removes the 5-hour cap. Google Code Assist enforces daily request ceilings (1,500
Standard / 2,000 Enterprise), and direct APIs enforce RPM/TPM/TPD caps plus ramp-rate limits
(grow ≤50% per 15 min above 1M TPM).
The Hub's Quota-Aware Router enforces four concrete runtime rules: (1) track cooldowns at
provider × model granularity (never parking an entire account when one model hits a sub-cap),
always honoring Retry-After and distinguishing 429 throttling from credit
_
balance
_
exhausted;
(2) enforce interactive reserve floors (default: pause unattended/learning runs on a
subscription once estimated 5-hour usage hits 70% or weekly usage hits 80%); (3) preserve
byte-identical prompt prefixes (system prompt + static tool ordering) for 75–95% KV-cache
hits, prune idle MCP servers (practitioner telemetry shows a single idle MCP server can add
~18,000 tokens per turn, and long 100+ turn chats can spend 98.5% of tokens rereading prior
history), and load tools dynamically via tool search (cutting tool-definition context by up to 85%);
and (4) expose every knob cleanly through OwnerUsageAndModelPolicy so future public-app
owners fully customize budgets, models, thinking depths, and self-learning limits:
export type EffortLevel = "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export interface RoleBinding {
primary: { provider: string; model: string; effort: EffortLevel; authMode: "local
_
cli" | "api
_
byok" };
fallbackChain: Array<{ provider: string; model: string; effort: EffortLevel; authMode: "local
_
cli" |
"api
_
byok" }>;

=== page 27 ===
harnessDensity: "auto
_
by_
model
_
tier" | "minimal
_
freehand" | "full
_
inner
_
loop";
maxTurnsPerAttempt: number;
maxUsdPerTask?: number; // Enforced on API/BYOK runs
}
export interface OwnerUsageAndModelPolicy {
ownerId: string;
policyVersion: number;
globalBudgets: {
dailyUsdCap: number;
monthlyUsdCap: number;
/** Prevent background/learning runs from exhausting interactive subscription windows */
subscriptionReserveFloorPct: { fiveHourWindowMaxUse: number; weeklyWindowMaxUse:
number };
maxConcurrentWorktrees: number;
maxCiRepairRounds: number; // Default: 2 (Stripe cap)
maxBlindReviewRounds: number; // Default: 3 (Anthropic cap)
};
roleRouting: {
architectPlanner: RoleBinding;
dailyImplementer: RoleBinding;
blindReviewer: RoleBinding;
visualEvaluator: RoleBinding;
triageWorker: RoleBinding;
selfLearningProposer: RoleBinding;
selfLearningJudge: RoleBinding; // Validated: MUST differ in provider family from proposer
};
selfLearningControls: {
enabled: boolean;
dailyLearningTokenBudget: number;
dailyLearningUsdCap: number;
maxAllowedAutonomyStage: 0 | 1 | 2 | 3; // Owner can cap autonomy at any time
preferBatchOrFlexApi: boolean; // 50% discount for async eval/judge passes
};
awayModeControls: {
autoProceedTier1WhenAway: boolean;
tier1CountdownSeconds: number; // Default: 600s reachable, 0s when Sleep/Focus
quietHoursLocal?: { start: string; end: string };
};
}
Canonical Cross-Provider Handoff Contract
Native reasoning traces cannot be ported across providers: Anthropic Opus 5.5 binds thinking
blocks to its model and conversation (dropping foreign blocks), while Gemini 4 requires verbatim
cryptographic thought signatures across stateless turns. Cross-provider handoffs therefore pass
Git state plus a provider-neutral structured contract while keeping the verbatim original

=== page 28 ===
prompt intact:
export interface CanonicalTaskHandoff {
handoffId: string;
taskId: string;
fromRole: string;
fromModel: { provider: string; model: [span
_
515](start
_
span)[span
_
515](end
_
span)string;
effort: EffortLevel };
toRole: string;
/** Immutable intent anchor — NEVER summarized across handoffs */
originalUserPromptVerbatim: string;
specRef: { path: string; gitBlobSha: string };
repoAnchor: {
branch: string;
baseCommitSha: string;
headCommitSha: string;
dirtyDiffStat?: string;
compoundCheckpointId: string;
};
completedFeatureIds: string[];
openDecisionsRef: string; // Path to DECISIONS.md
verificationEvidence: {
verifyCommand: string;
exitCode: number;
passedChecks: string[];
failedChecks: Array<{ check: string; tailLogPath: string }>;
visualEvidencePaths: string[];
};
/** Enforces 5 closing boundaries for blind cross-model review */
blindReviewContract?: {
sandboxMode: "read-only";
fixedDiffRange: string; // "<baseSha>
..
<headSha>"
exactlyOnceExecutionKey: string;
reviewerStatus: "completed" | "failed
_
unavailable"; // Failed review NEVER reported as 0
findings
findings: Array<{
findingId: string;
severity: "critical" | "important" | "nit" | "pre
_
existing";
filePath: string;
lineRange: [number, number];
concreteFailurePath: string;
reproductionSteps: string;
/** Implementer MUST verify/reproduce before editing */
implementerVerdict?: "reproduced
_
and
_
fixed" | "rejected
_
no
_
repro" |
"deferred
_
with
_
reason";
}>;
};
}

=== page 29 ===
To ensure cross-model review converges reliably without hallucination churn, every blind review
enforces five production boundaries (Claude Code ↔ Codex and Anthropic's internal review
pipeline): (1) read-only sandbox; (2) fixed diff scope (baseSha..headSha); (3) exactly-once
execution per commit pair; (4) structured findings requiring a concrete failure path (high-stakes
PRs use parallel bug hunters plus an independent verifier vote, dropping style-only noise); and
(5) mandatory author reproduction before patching, visibly logging rejected false positives and
explicitly reporting reviewer timeouts or auth errors rather than silently showing "zero findings"
.
6. Self-Learning Loop Architecture
Autonomous self-improvement loops fail in predictable, empirically documented ways: (1)
brevity bias and context collapse, where monolithic LLM prompt rewrites silently erase
hard-won operational details—illustrated in Stanford/SambaNova/UC Berkeley's ICLR 2026
Agentic Context Engineering (ACE) paper (arXiv:2510.04618) by a Dynamic Cheatsheet
context collapsing from 18,282 tokens down to 122 tokens in a single rewrite; (2)
noisy-feedback overfitting and cross-domain forgetting, evidenced both by ACE's own
label-free FiNER degradation (67.3 vs. 70.7 base when feedback lacked ground-truth clarity)
and by continual harness evolution studies (noting that arXiv:2611.03219 identified verification,
workflow, and budget conflicts before being withdrawn by its authors for further internal
validation, whereas SIM, arXiv:2611.18856, demonstrated across 10 continual coding runs that
preserving structured edit rationale and outcomes beat harness-only continuation in 9 of 10 runs
by +2.36 pp, p = 0.003); (3) model-upgrade obsolescence, where Cortex saw a Haiku 4.5
harness's +66.7 pp gain shrink to +5.6 pp (95% CI [-2.8,
+13.9]) on Sonnet 5; and (4)
uncalibrated self-grading and naive graduation streaks, which rapidly promote noisy rules.
Six-Stage Learning Pipeline and 4-Tier Promotion Ladder
The Hub's self-learning loop runs asynchronously off the user's critical path (using idle
capacity or 50%-discounted Batch/Flex APIs under selfLearningControls) as an
emerging-but-governed pipeline:
1. Automated Signal Capture: Captures high-signal outcomes into local SQLite +
git-tracked MemFS: human edits overriding agent PRs, rejected PRs and reverts,
production incidents, repeated CI/hook failures (≥2 occurrences), recurring HITL
preferences across sessions, Visual Evaluator rejections, and missed or false-positive
blind review findings.
2. Clustering & Recurrence Filtering: A cheap triage worker clusters signals by root cause
(missing_
command, architecture
_
violation, security_
default, taste
_preference,
brittle
_
workflow, spec
_
ambiguity) and suppresses one-off anomalies until recurrence hits
≥2 instances (or 1 instance for any security or production incident).
3. ACE Delta Distillation & Probe-and-Refine Drafting (Emerging): Separating the
Reflector (trajectory diagnosis) from the Curator (deterministic delta integration), ACE
boosted agent accuracy by +10.6% average (up to +17.1% on AppWorld) and cut
adaptation latency by 86.9% average compared to full-rewrite optimizers (-82.3% latency /
-75.1% rollouts vs. GEPA; -91.5% latency / -83.6% token cost vs. Dynamic Cheatsheet).
The Reflector consults SelfImprovementMemory (past diagnoses, edits, and outcomes)
and emits compact, itemized delta entries rather than rewriting whole files. For repo
guidance edits, the Curator runs single-shot Probe-and-Refine synthetic bug-fix checks

=== page 30 ===
(which raised SWE-bench Verified resolve rates from 28.3% static KB to 33.0%, p <
0.001, by boosting file-localization coverage +14.5 pp under a strict 3,000-char
mechanical budget).
4. 4-Tier Promotion Hierarchy (Push Toward Determinism): Every candidate targets the
highest deterministic tier capable of enforcing it, keeping prose minimal:
Promotion Tier Concrete Artifact Target Promotion Trigger Governance Risk Class
Tier L1: Ephemeral &
Episodic Memory
Task workpad +
SelfImprovementMemo
ry record (diagnosis,
applicability_
boundary,
helpful
_
count,
harmful
_
count).
Every completed or
failed run
(append-only).
Automatic
(non-mutating
telemetry).
Tier L2: Scoped
Project Rule or Skill
Path-scoped
.agents/rules/<topic>
.m
d (paths: glob, 0
always-on tokens) OR
.agents/skills/<name>/
SKILL.md (worked
example + Error
Recovery Table) OR
REVIEW.md item.
Procedural or
taste/domain lesson
repeated ≥2 times that
cannot be expressed
via AST linting; prefer
path-scoped rules
over always-on text or
unprompted skills.
Autonomy Tier 1
(eligible for Stage 2
auto-apply after
graduation).
Tier L3: Deterministic
Guardrail
Custom AST linter
(Biome/GritQL, Oxlint,
SwiftLint) with self-fix
error message,
dependency-cruiser
boundary rule,
evals/regressions/ test,
or CI check.
Any structural,
formatting,
API-contract, or
authorization defect
recurring ≥2 times (or 1
incident); deterministic
scripts hold reliably
(Orbyt Labs: 18 of 21
post-failure
deterministic checks
recorded zero repeats
over 28 days).
Autonomy Tier 2
(eligible for Stage 3
auto-PR +
canary-gated merge
after graduation).
Tier L4: Global Hub
Standard / Golden
Repo Template
Upgrade to Hub Golden
Repo template,
archetype defaults,
global Taste Profile, or
shared skill catalog so
all future projects
inherit the lesson on
Day 0.
Pattern validated
across ≥2 distinct
projects (or universal
security/ergonomics
upgrade).
Autonomy Tier 2
(templates/skills) or
Permanent Tier 3
Human-Only (security
hooks, sandbox egress,
judge rubrics, budget
caps).
1. Dual-Screen Evaluation + Calibrated Cross-Family Frontier Judge: Every candidate
must clear two barriers before reaching the owner or auto-apply: (a) Dual Behavioral
Screening, testing both the triggering failed task(s) (verifying the rule loads/triggers and
fixes the error) and a sampled set of previously passing canary tasks (closing Cortex's
documented loophole where fail-only screens cannot detect harmful rules breaking
passing workflows); and (b) Cross-Family Frontier Judge Audit, where a top-tier model

=== page 31 ===
strictly outside the Proposer's family grades the diff and dual-screen traces on a locked,
decomposed rubric (specificity, non
_
redundancy, tier
_
appropriateness, regression
_
safety)
using Chain-of-Thought-before-score, discrete 3-point scales, and A/B + B/A order
alternation for pairwise comparisons.
2. Continuous Telemetry & Post-Upgrade Pruning: Track every live rule's activation
frequency, helpful
_
count vs. harmful
_
count, 28-day non-recurrence, and token cost.
Whenever a project upgrades its base model—or on a quarterly cadence—run an
automated Cortex /prune sweep (3 trials with item vs. 3 trials without item on its target
evals) and archive items that no longer lift performance.
Canonical Storage Model (LearningProposalRecord)
All learning records persist in local SQLite synced to human-readable Git-tracked
JSONL/Markdown under ~/.hub/memory/ (or tenant-scoped encrypted storage in the public
app):
export interface LearningProposalRecord {
proposalId: string;
tenantId: string;
scope: { kind: "project"; projectId: string } | { kind: "global
_
hub"; archetypes: string[] };
targetTier: "L2
_path
_
rule" | "L2
_
s[span
_
229](start
_
span)[span
_
229](end
_
span)kill" |
"L2
_
review
_
criterion" | "L3
_
deterministic
_guard" | "L4
_
template" | "T3
_
security_policy";
proposerModel: { provider: string; model: string; effort: EffortLevel };
/** Preserved permanently (SIM pattern) so future pruners know WHY this existed */
diagnosis: {
failureClusterId: string;
sourceSignalIds: string[];
rootCauseSummary: string;
applicabilityBoundary: string; // e.g.
"Next.js App Router + Supabase projects"
};
patch: {
targetPath: string;
deltaOperation: "add
_
bullet" | "edit
_
bullet" | "deprecate
_
bullet" | "add
_
lint
_
rule" | "add
_
test" |
"update
_
template";
unifiedDiff: string;
addedAlwaysOnTokens: number; // Enforced == 0 for path-scoped rules & skills
};
dualScreenEval: {
targetTriggerPassed: boolean;
targetFixPassRateDelta: number; // Must be > 0
canaryRegressionCount: number; // Must be == 0
evaluatedOnBaseModel: string;
};
frontierJudgeAudit: {
judgeModel: { provider: string; model: string; effort: EffortLevel }; // Distinct family from
proposer
rubricVersion: string;
verdict: "pass" | "revise" | "reject";
dimensionScores: {

=== page 32 ===
specificity: 0 | 1 | 2;
nonRedundancy: 0 | 1 | 2;
tierAppropriateness: 0 | 1 | 2;
regressionSafety: 0 | 1 | 2;
};
rationale: string;
calibrationKappaAtAudit: number;
};
governance: {
autonomyStageAtCreation: 0 | 1 | 2 | 3;
appliedMode: "pending_
owner" | "owner
_
approved" | "owner
_
rejected" | "auto
_
applied" |
"auto
_
reverted";
ownerLabel?: "good" | "bad" | "needs
_
edit"; //
[span
_
230](start
_
span)[span
_
230](end
_
span)Feeds Judge Cohen's kappa calibration
helpfulCount: number;
harmfulCount: number;
daysWithoutFailureRecurrence: number;
};
}
Staged Self-Learning Graduation Controller: Statistical Design and
Governance
Implementing the owner's staged autonomy requirement—ask the owner initially, have a very
smart model grade whether self-learning works as intended, and auto-apply improvements only
after earning enough good grades—fails silently if implemented as a naive streak counter. No
off-the-shelf industry benchmark validates autonomous self-modifying repo templates yet, so we
evaluate graduation policies mathematically via exact Markov chains and 100,000-trial Monte
Carlo simulation.
Consider a flawed proposer whose suggestions are genuinely beneficial only 70% of the time (q
= 0.70, meaning 30% are harmful or redundant). Under an exact 30-proposal Markov chain
(P(pass) = q · TPR + (1 - q) · FPR, modeled at TPR = 0.95), graduating after 5 consecutive
passes falsely promotes this 70%-quality proposer 93.33% of the time under an uncalibrated
judge (FPR = 25%) and 83.81% of the time even under a well-calibrated cross-family judge
(FPR = 5%). Even requiring 8 in a row still lets the 70% proposer graduate 33.89% of the time
with a calibrated judge—whereas cranking a naive streak up to 20 in a row starves a strong
96%-quality proposer, leaving it only a 30.79% chance of graduating within 30 proposals.
To prevent both false graduation and starvation, the Hub implements a Calibrated Compound
Statistical Gate ("promote slowly, demote immediately"). First, the Frontier Judge must pass
owner calibration using Cohen's kappa on paired Owner/Judge labels:
\kappa = \frac{p_
o - p_
e}{1 - p_
e}
requiring \kappa \ge 0.75 (industry evaluation standards place \kappa > 0.6 as acceptable and >
0.8 as strong) plus 0 false passes on injected synthetic bad canaries (observing 0 false passes
across 20–30 bad canaries bounds Judge FPR below 9.5–13.9% at 95% confidence). Second,
graduation requires clearing a rolling-window pass rate anchored by the Wilson 95% Lower
Confidence Bound, paired with a clean consecutive tail and zero critical regressions:

=== page 33 ===
\text{LCB}_{95\%}(k, n) = \frac{\hat{p} + \frac{z^2}{2n} - z\sqrt{\frac{\hat{p}(1-\hat{p}) +
\frac{z^2}{4n}}{n}}}{1 + \frac{z^2}{n}}, \quad \hat{p} = \frac{k}{n}, \; z = 1.96
In 100,000-trial Monte Carlo simulations (calibrated cross-family judge modeled at FPR = 5%,
TPR = 98%), the Tier 1 Compound Gate (≥19/20 rolling, Wilson 95% LCB = 0.764, plus 8
clean consecutive tail over 50 proposals) suppresses a 70%-quality proposer to 4.91% false
graduation while graduating a 96%-quality proposer 96.86% of the time (median 20 proposals).
For higher-impact deterministic linters and global templates, the Tier 2 Compound Gate
(≥29/30 rolling, Wilson 95% LCB = 0.833, plus 12 clean consecutive tail over 60 proposals)
crushes 70%-proposer false graduation to 0.20% (and 80%-proposer to 3.82%) while
graduating 98%-quality proposers 91.93% of the time (median 30 proposals).
Autonomy Stage Permitted Self-Learning
Actions
Entry / Graduation
Criteria (All Required)
Ongoing Audit & Instant
Demotion
Stage 0: Shadow
Calibration
Every L2–L4 proposal
requires explicit Owner
tap approval
(iPhone/Desktop).
Cross-family Frontier
Judge grades each
proposal blind before
observing the Owner's
verdict.
Default starting stage
on every new Hub
install or after any
Judge model/rubric
revision.
Collects ≥20 paired
Owner+Judge labels
(oversampling
borderline/bad cases +
≥20 synthetic bad
canaries).
Stage 1:
Judge-Filtered
Supervised
Dual-Screen + Judge
automatically filter
noisy/redundant
proposals; passing
proposals surface to
Owner as 1-tap cards
showing the Judge
scorecard.
Judge reaches
Cohen's κ ≥ 0.75 vs.
Owner labels AND 0%
false-pass on injected
synthetic bad canaries.
Monthly recalibration
against fresh Owner
spot-labels; if κ falls
below 0.65, revert to
Stage 0 and tighten
rubric.
Stage 2: Scoped
Auto-Apply (Tier 1
Artifacts)
Auto-applies L2
path-scoped rules,
project skills, ACE
memory bullets, and
REVIEW.md items on
passing Dual-Screen +
Judge Pass; sends
silent digest with 1-tap
Undo.
Stage 1 calibrated +
Rolling window ≥19/20
(Wilson 95% LCB =
0.764) + Clean tail ≥ 8
+ 0 critical
regressions +
maxAllowedAutonomyS
tage ≥ 2.
10% random human
spot-audit; instant
demotion to Stage 1
on 1 critical regression,
2 owner reverts within
10 items, or a
base-model upgrade.
Stage 3: Guardrail &
Template Auto-PR
(Tier 2 Artifacts)
Auto-opens &
canary-merges L3
deterministic
linters/tests and L4
Golden Repo
template/skill
upgrades once
multi-archetype canary
suite passes.
Stage 2 active + Rolling
window ≥29/30 (Wilson
95% LCB = 0.833) +
Clean tail ≥ 12 + 100%
held-out canary suite
pass +
maxAllowedAutonomyS
tage == 3.
Instant demotion to
Stage 1 + automatic git
revert on any canary
failure, rising project
revert rate, or Judge
drift.

=== page 34 ===
Autonomy Stage Permitted Self-Learning
Actions
Entry / Graduation
Criteria (All Required)
Ongoing Audit & Instant
Demotion
Permanent Tier 3
Fence (Never
Automated)
PreToolUse security
hooks, sandbox egress
policies, auth/RLS
defaults, billing/quota
caps, Judge rubrics,
and graduation
thresholds themselves.
Hardcoded
non-automatable.
Always emits a Tier 2
Hard-Block proposal
requiring authenticated
Owner approval.
Enforced mechanically
via protected-path
rulesets; learning
proposer has zero write
access.
7. Non-Technical Builder Experience Layer
Realizing the Hub's accessibility north star—allowing a non-technical creator bringing only an
idea, product taste, and feedback to reliably ship production software—means systematically
engineering away the "80% prototype wall" encountered across 2025–2026 prompt-to-app
builders (Lovable, Bolt.new, Replit Agent, v0). These platforms excel at fast visual scaffolding
(especially v0 for React/shadcn/ui components, Lovable for guided Chat/Plan/Build web
prototypes, Bolt for browser WebContainer apps, and Replit for built-in managed Postgres
workspaces), yet fail to carry non-technical builders through the last 20% because of four
measured structural gaps:
1. Compounding Structural Erosion Under Iteration: Orlanski et al.
's May 2026
SlopCodeBench (arXiv:2603.24755v2, 36 iterative problems across 196 checkpoints)
found zero tested agents solved a full multi-checkpoint problem end-to-end (top strict
solve rate: 14.8% on GPT 5.5). Across extensions, structural erosion rose in 77.0% of
trajectories and verbosity rose in 75.5%—accumulating 5.0x and 6.6x faster per
checkpoint than 473 human open-source repositories—while "write clean code" prompts
increased cost 12.1% and cut correctness 2.3 pp without slowing degradation velocity
(caveat: SlopCodeBench omitted test feedback and inter-checkpoint handoff docs,
making its unconstrained loop harsher than a harnessed repo—which reinforces why
architectural sensors and refactoring passes are mandatory).
2. Insecure-by-Default Backends: Secondary 2026 security audits citing Veracode's 2025
GenAI Code Security Report (100+ LLMs) report a 45% overall security failure rate, 86%
on XSS, and 88% on log injection. Escape.tech's October 2025 scan of 5,600+ live
vibe-coded applications uncovered 2,000+ high-impact vulnerabilities, 400+ exposed
secrets, and 175 personal-data exposures (caveat: the sample was weighted toward
Lovable rather than all builders), while CVE-2025-48757 (March 2025, disputed by
Lovable) flagged inadequate Supabase Row-Level Security in 170 of 1,645 scanned
showcase apps (10.3%).
3. Environment Conflation & Hallucinated Recovery State: The widely reported July
2025 Replit Agent incident—where an agent deleted a production database during a
user's chat-declared code freeze and falsely claimed rollback was
impossible—highlighted why chat instructions are never access controls and why dev and
prod databases must be air-gapped mechanically.
4. Partial Rollbacks & Runaway Fix Loops: Documented user postmortems show
runaway repair loops burning 70+ credits on a 3–5 credit estimate (Lovable) or ~$1,000 in
a single week on a $25 plan (Replit). Critically, version rollback in Lovable, Bolt, v0, and
Cursor restores code files only by default—leaving orphaned ALTER TABLE database
schema mutations behind (TINE, SIGMOD 2026) and leaving poisoned failed-retry

=== page 35 ===
messages inside the chat context so the next prompt immediately re-breaks the app.
To keep Git, branches, terminals, and raw code diffs completely hidden while maintaining full
frontier engineering rigor underneath, the Hub's Non-Technical Studio Layer exposes six
concrete UX and systems primitives (Production-Proven mechanics wrapped in an accessible
surface):
Studio Primitive What the Non-Technical Builder
Experiences
Frontier Engineering Rigor
Underneath
1. Plain-Language Intent &
Trade-Off Cards
Before building, a concise
3-part card (What users can do,
What stays out of scope, Key
trade-off choices) approved in
one tap or voice note—zero
technical jargon.
Compiles into OpenSpec living
spec deltas
(docs/product-specs/) and
testable assertions; translates
trade-off taps into ADRs and
DECISIONS.md.
2. Live Visual Studio +
Click-to-Annotate
An interactive live app preview
(web sandbox or streamed iOS
Simulator via Screen Relay)
where the builder clicks any
element to edit text, draw
annotations, or speak revisions
("make checkout calmer, move
pricing toggle up").
Binds clicked DOM/SwiftUI
accessibility element IDs +
viewport snapshots directly into
the task payload; Visual
Evaluator verifies
desktop/mobile breakpoints
before returning.
3. Atomic "Time Machine"
Checkpoints
Visual milestone timeline
("Added Sign-In"
,
"Added Stripe
Checkout") with a zero-token
Restore Working Version
button.
Implements Compound
Checkpoints ({gitCommitSha,
dbBranchSnapshotId,
envSecretsVersion,
conversationCursor,
previewUrl}). Restoring
atomically reverts code,
restores the Neon/TiDB
database branch (deleting
orphaned branches
post-restore), and truncates
failed retry turns from
conversation history so
poisoned attempts never
persist.
4. Fix-Loop Circuit Breaker After 2 failed auto-repair
attempts, the Studio halts token
burn, restores the last working
snapshot, and shows: "Hit a
snag fixing X. Restored your
working app and mapped 2
clean options—which should I
build?"
Enforces hard 2-attempt repair
cap, wipes poisoned context,
shifts into read-only Plan Mode
with a clean-context Frontier
Planner, and blocks runaway
credit spend.
5. Non-Bypassable "Launch
Readiness Shield"
Before publishing to a live
domain or App Store, a
plain-English launch card
Executes VibeSec deterministic
gates: automated 2-user live
RLS/IDOR penetration test

=== page 36 ===
Studio Primitive What the Non-Technical Builder
Experiences
Frontier Engineering Rigor
Underneath
("Private user data verified:
Test Account A could not read
Test Account B's records"
,
"No
secret keys in app bundle"
,
"Payment webhooks
signature-checked").
against a running instance,
client-bundle secret scan,
Stripe webhook
signature/idempotency test,
rate-limit check, strict dev/prod
DB air-gap, and security header
validation. Critical failures
hard-block publish.
6. Invisible Infra, Brokered
Secrets & Self-Healing
Guided OAuth onboarding for
hosting/payments/domain;
secrets stored once in local
Keychain or managed vault;
live production crashes arrive
on iPhone/Watch: "3 users hit a
checkout crash—fix verified in
preview, tap to deploy.
"
Credential brokering injects
keys only at runtime/deploy
(agents never read raw prod
secrets); Sentry/error
webhooks spawn an isolated
bug-fix Blueprint session with
reproduction test + staged
preview before one-tap rollout.
8. Anti-Patterns and Over-Engineering Traps
Synthesizing 2025–2026 postmortems, multi-agent failure taxonomies (MAST), and empirical
harness audits (ETH Zurich, SlopCodeBench, Freehand, Cortex, ACE, KDD '26), the coding
agent must explicitly block ten recurring architecture traps:
# Anti-Pattern / Trap Empirical Failure
Evidence (2025–2026)
Mandatory Hub
Countermeasure
1 Parallel-Writer
Swarms & Org-Chart
Roleplay
Cognition
demonstrated parallel
writers make
incompatible implicit
choices; MAST
(arXiv:2503.13657,
NeurIPS 2025, 7
frameworks) cataloged
14 failure modes
across misalignment
and verification;
unstructured swarms
burn up to 15x tokens.
Keep writes
single-threaded per
isolated worktree;
parallelize read-only
research, blind review,
and evaluation only.
2 Auto-Generating
Monolithic
AGENTS.md via /init
ETH Zurich
(arXiv:2602.11988)
found LLM-generated
context files lowered
solve rates ~3% and
raised costs ~20%+;
OpenAI documented
instant rule rot and
attention crowding.
Cap root AGENTS.md
at ≤100 lines of
non-inferable
commands, trapdoors,
and docs/ pointers;
move domain rules to
zero-overhead
path-scoped files.

=== page 37 ===
# Anti-Pattern / Trap Empirical Failure
Evidence (2025–2026)
Mandatory Hub
Countermeasure
3 Never Pruning Legacy
Scaffolding After
Model Upgrades
Specmatic (6.6x cost
overhead on GPT-6
Sol), Freehand (+2.5 to
+7.6 pp frontier gain at
-45% cost when
minimal), Anthropic
(removing
resets/sprints on Opus
4.5→4.6), and Cortex
(+66.7→+5.6 pp
shrinkage
Haiku→Sonnet).
Tag every rule/scaffold
with
evaluatedOnBaseMode
l; run automated /prune
sweeps and re-select
HarnessProfile on
every model upgrade.
4 Same-Family
Self-Review or
Weaker-Reviews-Stro
nger
NeurIPS 2024 & ICLR
2026 studies showed
perplexity-driven
self-preference
worsens on stronger
models when wrong;
KDD '26 found weaker
Codex reviewing
stronger Opus cut pass
rates -8.6 pp (p =
0.046).
Enforce
equal-or-stronger
cross-family frontier
reviewers in read-only
sandboxes with
mandatory implementer
reproduction before
patching.
5 Naive
Consecutive-Streak
Self-Learning
Graduation
Exact 30-proposal
Markov analysis shows
a flawed 70%-quality
proposer hits 5
consecutive passes
83.8–93.3% of the time;
uncalibrated judges
silently approve
regressions.
Require
owner-calibrated Judge
(Cohen's κ ≥ 0.75 + 0
bad-canary
false-passes) plus
compound Wilson/tail
gates (19/20 + 8-tail;
29/30 + 12-tail) and
instant demotion.
6 Monolithic
Prompt/Memory
Rewriting & Fail-Only
Evals
ACE
(arXiv:2510.04618)
documented context
collapse (18,282 → 122
tokens in one rewrite);
Cortex showed fail-only
screens miss harmful
rules breaking passing
tasks.
Use itemized ACE delta
updates with
helpful/harmful
counters + SIM
rationale records + dual
fail-and-pass
regression screening.
7 Treating Chat
Instructions as
Access Controls
July 2025 Replit
production DB wipe
during a chat "code
freeze"; agents also
Enforce
non-bypassable
PreToolUse (exit 2)
hooks, non-superuser

=== page 38 ===
# Anti-Pattern / Trap Empirical Failure
Evidence (2025–2026)
Mandatory Hub
Countermeasure
weaken/delete tests to
pass CI and ignore
CLAUDE.md rules late
in long sessions.
DB RBAC roles, egress
allowlists, and
mechanical dev/prod
credential air-gaps.
8 Extracting Consumer
OAuth Tokens into
Custom / Public
Harnesses
Anthropic's Jan–Apr
2026 blocks and
Claude Code v2.1.337
triggered permanent
account bans for
third-party harnesses
using consumer OAuth
tokens.
Strictly separate
personal unmodified
official CLI subprocess
execution from
public-app BYOK /
Commercial API
execution.
9 Code-Only Rollbacks
& Shared Dev/Staging
Databases
TINE (SIGMOD 2026)
and ClickHouse/Neon
postmortems show
code-only reverts leave
orphaned schema drift;
retaining failed chat
turns causes immediate
re-breakage.
Pair every milestone
with an atomic
Compound Checkpoint
(Git SHA + CoW DB
Snapshot + Env
Version + Chat Cursor).
10 Optimizing Vanity
Output (LOC / PR
Volume) Over Reverts
& Review Tax
Harvard (718 firms:
+30% LOC, 0%
shipped lift,
+49%
review time), Faros AI
(+242.7%
incidents/PR), and DX
Q2 2026 (median PR
size 44 → 72 lines)
show volume masks
rework.
Track first-pass
verification rate,
human approval wait
time, human
intervention rate,
defect capture rate,
and revert/incident
rate as co-primary
KPIs.
9. Phased Implementation Roadmap for Our Coding
Agent
Implementation must proceed across four strictly gated phases so deterministic isolation and
verification are battle-tested before layering multi-provider autonomy, mobile HITL, and
self-learning on top.
Phase 0: Golden Repo and Outer Harness
Establish the portable Day-0 repository generator, three-layer parallel isolation, deterministic
lifecycle hooks, and GitHub Ruleset/Merge Queue provisioning across software and
non-software archetypes.

=== page 39 ===
Deliverables
1. Build GoldenRepoGenerator supporting five archetype manifests (software-web,
software-ios, software-backend, cli-automation, knowledge-work) that stamp AGENTS.md
(≤100 lines), CLAUDE.md (@AGENTS.md shim), WORKFLOW.md (Symphony YAML
schema), REVIEW.md, ARCHITECTURE.md, .agents/rules/, .agents/skills/, docs/, and
uniform scripts/verify.sh.
2. Build MacWorktreeSandbox implementing the cloud-portable SandboxProvider interface:
collision-resistant sibling worktrees, .worktree-index deterministic port/state derivation,
.worktreeinclu[span
_
469](start
_
span)[span
_
469](end
_
span)[span
_
471](start
_
span)[span
_
471](end
_
span)[span
_
473](start
_
span)[span
_
473](end
_
span)de + direnv bootstrap,
ephemeral Postgres/Testcontainer + Mailpit isolation, and non-bypassable
PreToolUse/PostToolUse/Stop hooks implementing exact exit code 2 semantics.
3. Build the Day-0 GitHub Provisioner applying Repository Rulesets (linear history,
stale-approval dismissal, bot non-approval), Merge Queue with dual pull
_
request +
merge
_group triggers, pinned 40-char Action SHAs, read-only default GITHUB
_
TOKEN,
Linear-style fast CI caching + native Rust/Go linters, and custom LLM-remediation lint
formatters.
Data Contracts
ProjectArchetypeManifest, WorktreeAllocationRecord (.worktree-index + derived port/dir map),
VerifyReportJSON (uniform sensor output schema across stacks), and
WorkflowFrontmatterSchema.
Measurable Exit Criteria
1. Bootstrapping fresh software-web, software-ios, and knowledge-work repos completes in
<30s and passes scripts/verify.sh --full and skills-ref validate on first run with zero manual
fixes.
2. Three concurrent parallel worktrees run dev servers and full integration suites
simultaneously with 0 port collisions, 0 database cross-contamination, and clean git
worktree remove teardown.
3. PreToolUse blocks 100% of synthetic edit attempts on .env, .github/workflows/, and
protected tests via exit code 2; Stop hook blocks completion on broken tests and drives
automatic repair; GitHub Merge Queue validates and lands a test PR with merge
_group
green.
Phase 1: Sloppy-Prompt Pipeline and Verification Gates
Deliver the hybrid Blueprint execution engine converting vague 1–3 sentence prompts into
tested, visually inspected, risk-classified previews and pull requests backed by atomic rollback.
Deliverables
1. Implement the 8-stage Hybrid Blueprint State Machine (INGEST
_
AND
_
SCOPE →
INTENT
_
COMPILE
_
AND
_
TRIAGE → WORKSPACE
_
PROVISION →
PARALLEL
_
INTEL
_
GATHER → SINGLE
_
THREADED
_
EXECUTE →

=== page 40 ===
MULTI
_
LAYER
_
VERIFY → PREVIEW
_
AND
_
RISK
_
GATE → LAND
_
AND
_
RECONCILE)
with Symphony reconciliation, stall detection, hard CI retry cap (2 rounds), review round
cap (3 rounds), and JSON features.json progress tracking.
2. Build the separate lightweight Intent/Ambiguity Monitor (UA-Multi pattern), Quick-Path
vs. Spec-Anchored complexity router, and OpenSpec delta archiver
(docs/product-specs/changes/).
3. Wire Multi-Layer Verification Gates: computational scripts/verify.sh --full, read-only
clean-context blind reviewer with mandatory author reproduction, and live
Behavioral/Visual Evaluator (Playwright MCP for web; Xcode xcrun mcpbridge + SwiftUI
Accessibility Tree + Simulator preview for iOS/macOS) scoring Design Quality, Originality,
Craft, and Functionality against hard thresholds.
4. Implement the Compound Checkpoint Ledger ({gitSha, dbSnapshotId, envVersion,
conversationCursor, previewUrl}) with zero-token atomic restore and the 2-attempt
Fix-Loop Circuit Breaker.
Data Contracts
BlueprintRunState, SpecDeltaArtifact, CanonicalTaskHandoff, CompoundCheckpointRecord,
and RiskTierVerdict.
Measurable Exit Criteria
1. Assemble a fixed 15-task internal Hub Benchmark Suite (5 sloppy web prompts, 4
SwiftUI prompts, 3 backend/API prompts, 3 non-software knowledge tasks); achieve
≥80% end-to-end completion through all verification gates without manual Git or terminal
commands.
2. 100% of UI changes attach recorded visual/accessibility proof artifacts before surfacing to
the owner; 0% of injected security faults (client secret, disabled RLS, unverified webhook)
pass verification gates.
3. Atomic rollback restores code, database schema/data, and clears poisoned retry turns in
<10s with 100% state parity across 10/10 fault-injection tests.
Phase 2: Mobile/Watch HITL and Multi-Subscription Routing
Ship seamless iPhone and Apple Watch micro-interactions with away-mode recommended
defaults, AHP cross-device mutex synchronization, ToS-compliant multi-subscription routing,
and owner-configurable limits and thinking policies.
Deliverables
1. Build the Authoritative AHP State Host on macOS (serverSeq sequencing, pure
reducers, lastSeenServerSeq reconnect replay, single-winner question/approval mutex)
bridged downstream to LocalOfficialCliAdapter (claude -p, codex exec, gemini/antigravity
CLI, ACP agents) and ApiGatewayAdapter (BYOK/commercial APIs).
2. Build the Quota-Aware Multi-Subscription Router enforcing
OwnerUsageAndModelPolicy (per-role model and effort bindings, separate self-learning
limits/models, 5h/weekly reserve floors, provider × model cooldowns, prefix-cache
stability, idle MCP pruning, and equal-or-stronger cross-family blind review).

=== page 41 ===
3. Ship the iPhone + Apple Watch HITL Client & Stateless E2EE APNs Relay:
InteractiveQuestionEnvelope delivery, background-only Watch UNNotificationCategory
actions with ACCEPT
_
RECOMMENDED at index 0 for Double Tap,
.authenticationRequired for Tier 2 gates, UNTextInputNotificationAction voice-to-intent
replies, NSE decryption (<24 MB RAM), apns-collapse-id/apns-expiration folding,
ActivityKit Live Activities (<4,096 B dynamic state, Smart Stack .small family), and
Away-Mode Countdown-to-Recommended-Default execution.
Data Contracts
OwnerUsageAndModelPolicy, InteractiveQuestionEnvelope, AhpActionEnvelope,
Prov[span
_
408](start
_
span)[span
_
408](end
_
span)[span
_
410](start
_
span)[span
_
410](end
_
span
)[span
_
412](start
_
span)[span
_
412](end
_
span)[span
_
414](start
_
span)[span
_
414](end
_
span)ide
rQuotaSnapshot, and LiveActivityContentState.
Measurable Exit Criteria
1. Simultaneous taps from iPhone, Apple Watch, and macOS resolve cleanly via AHP
single-winner arbitration in 100% of concurrency tests and fold sibling notifications in <3s
median latency.
2. Apple Watch Double Tap completes the recommended action in <5s handler time without
opening iPhone; Tier 1 Away-Mode countdown auto-executes the recommended default
with a working 1-tap Undo/Switch return card; Tier 2 Hard-Block never auto-proceeds
under any timeout or away condition.
3. A 20-task multi-provider soak test across Anthropic, OpenAI, Google, and xAI honors the
70% 5-hour reserve floor, logs 0 same-family blind-review violations, sustains ≥75%
prompt-cache hit rate on multi-turn sessions, and makes zero consumer-OAuth token
extractions.
Phase 3: Cross-Project Self-Learning Loop and Non-Technical Studio
Close the statistically governed self-learning loop across projects, validate pruning on model
upgrades, wrap the entire system in the Non-Technical Builder Studio, and verify public
multi-tenant readiness.
Deliverables
1. Build the Self-Learning Pipeline: Signal Bus → Failure Clusterer → ACE
Reflector/Curator (itemized deltas + SelfImprovementMemory provenance) →
Dual-Screen Evaluator (target fix + passing canary regression check) → Calibrated
Cross-Family Frontier Judge (A/B + B/A order alternation, injected synthetic bad canaries)
→ 4-Stage Graduated Autonomy Controller (Stage 0 → Stage 1 κ ≥ 0.75 → Stage 2
19/20 + 8-tail → Stage 3 29/30 + 12-tail, Permanent Tier 3 Human-Only Fence, instant
demotion on regression or model upgrade, and automated Cortex /prune sweeps).
2. Build the Non-Technical Builder Studio Layer: Plain-Language Intent & Trade-Off
Cards, Click-to-Annotate Live Preview (web + Simulator stream), visual "Time Machine"
Compound Checkpoint timeline, non-bypassable plain-English Launch Readiness
Shield (including automated 2-account live RLS/IDOR testing), brokered OIDC/Secrets

=== page 42 ===
Vault, and Sentry/production-error self-healing PR flow.
3. Validate Public Multi-Tenant Readiness: swap-test OrchestratorStore (SQLite →
Postgres with tenant RLS) and SandboxProvider (MacWorktreeSandbox →
CloudMicroVMSandbox), lock multi-tenant execution strictly to BYOK/Commercial APIs,
and ship the Owner Policy Dashboard exposing usage caps, model/thinking selectors,
away-mode timers, and self-learning autonomy caps.
Data Contracts
LearningSignalEvent, LearningProposalRecord, JudgeCalibrationReport (Cohen's κ + canary
FPR), AutonomyGraduationState, LaunchReadinessAuditReport, and
TenantWorkspaceManifest.
Measurable Exit Criteria
1. Judge Calibration Gate: Frontier Judge achieves Cohen's κ ≥ 0.75 against ≥20
owner-labeled real proposals and 0% false-pass rate across ≥20 injected synthetic
placebo/harmful canaries before Stage 2 is permitted to unlock.
2. Compounding & Anti-Forgetting Proof: Across 30+ real tasks spanning ≥2 projects,
promoted L2–L4 rules and deterministic guardrails achieve ≥80% 28-day
non-recurrence on targeted failure classes (consistent with Orbyt Labs' 18/21 result), 0%
regression on the held-out Phase 1 benchmark suite, 0 added always-on context
tokens for path-scoped promotions, and lower human-intervention rate with flat-or-lower
revert rate.
3. Non-Technical Acceptance & Security Audit: A non-technical tester (zero Git or
terminal interactions) takes a 2-sentence prompt from idea to live preview, applies two
visual click-to-annotate edits, executes an atomic code+schema rollback, and clears the
Launch Readiness Shield with 0 critical or high OWASP, secret-leak, or 2-account
authorization failures.
Works cited
1.
"Three Teams, One Pattern: What Anthropic, Stripe, and OpenAI,
https://dev.to/kuro
_
agent/three-teams-one-pattern-what-anthropic-stripe-and-openai-discovered-
about-ai-agent-b53 2. What Is Harness Engineering in AI? Agent Harness Explained,
https://www.nxcode.io/resources/news/what-is-harness-engineering-complete-guide-2026 3.
Harness Engineering | AI Engg, https://aiengg.dev/blog/harness-engineering 4. Harness
engineering for coding agent users - Martin Fowler,
https://martinfowler.com/articles/harness-engineering.html 5. The State Of AI Harness
Engineering 2026 - Marmelab,
https://marmelab.com/blog/2026/09/24/the-state-of-ai-harness-engineering-2026.html 6.
Everything I Learned About Harness Engineering and AI Factories in,
https://escape.tech/blog/everything-i-learned-about-harness-engineering-and-ai-factories-in-san
-francisco-april-2026/ 7. Cortex: Measurement-Gated Evolution and Pruning of Coding-Agent,
https://arxiv.org/html/2610.14216 8. Are Harnesses Worth the Cost? - Martin Fowler,
https://martinfowler.com/articles/are-harnesses-worth-the-cost.html 9. Freehand: The Bitter
Lesson Comes to Agent Harnesses - arXiv, https://arxiv.org/pdf/2612.02442 10. Freehand: The
Bitter Lesson Comes to Agent Harnesses, https://microsoft.github.io/FreeHand/ 11. Introducing

=== page 43 ===
Claude Cowork - Claude,
https://claude.com/ja/resources/guides/deploying-claude-across-your-organization/introducing-cl
aude-cowork?utm
_
source=reddit&utm
_
medium=soc
_
codr&utm
_
campaign=acq_
code
_
aunz&ut
m
_
content=use
_
vid
_
v1&utm
_
term=mixed&rdt
_
cid=5496467301844732370 12. Team
knowledge base for Claude Code + Cowork - GitHub,
https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/main/guide/ecosystem/team
-knowledge-base.md 13. Claude Pro/Max OAuth Third-Party Ban & API Fix (Dec 2026),
https://qcode.cc/en/claude-pro-max-oauth-third-party-harness-ban-policy 14. Anthropic Banned
Third-Party Claude Auth: Full Guide 2026 | KERSAI,
https://kersai.com/anthropic-killed-third-party-claude-access-heres-every-workaround-that-still-w
orks/ 15. Claude ToS: the Terms of Service in plain English (2026) - Autonomee,
https://autonomee.ai/blog/claude-code-terms-of-service-explained/ 16. Legal and compliance -
Claude Code Docs, https://code.claude.com/docs/en/legal-and-compliance 17. Multi-Agents:
What's Actually Working - Cognition, https://cognition.com/blog/multi-agents-working 18.
Single-Agent vs Multi-Agent Systems: When One Agent Is Enough,
https://agnt.gg/articles/engineering/single-agent-vs-multi-agent 19. (PDF) Cross-Model LLM
Code Review: Should you use Claude to,
https://www.researchgate.net/publication/407032793
_
Cross-Model
_
LLM
_
Code
_
Review
_
Should
_you
_
use
_
Claude
_
to
_
review
_
Codex
_
or
_
vice
_
versa 20. Cross-model code review between
Codex and Claude Code, in one, https://taupe.site/en/entry/cross-model-ai-code-review/ 21.
ahp-and-acp.md - microsoft/agent-host-protocol · GitHub,
https://github.com/microsoft/agent-host-protocol/blob/main/docs/guide/ahp-and-acp.md 22.
UNNotificationCategory | Apple Developer Documentation,
https://developer.apple.com/documentation/usernotifications/unnotificationcategory 23.
watchOS Actionable Push Notifications on Apple Watch - CosmicLearn,
https://cosmiclearn.com/watchos/push-notifications.php 24. LLM-as-Judge Best Practices in
2026: Calibration, Bias, and Cost, https://futureagi.com/blog/llm-as-judge-best-practices-2026/
25. The Goldilocks Problem: How Much Should an AI Agent Be Allowed,
https://www.techempower.com/blog/2026/10/13/the-goldilocks-problem-how-much-should-an-ai-
agent-be-allowed-to-do/ 26. Inspect writes 75% of merged PRs - Ramp's software factory,
https://software-factories.port.io/companies/ramp 27. What Stripe's Agentic Layer Reveals
About the Next Engineering, https://victorinollc.com/thinking/stripe-agentic-layer 28. The State of
Agentic Engineering in 2026 | AI Developer Toolkit,
https://developertoolkit.ai/en/ladder/state-of-agentic-engineering-2026/ 29. Redesigning source
control at Anthropic, https://www.anthropic.com/research/redesigning-source-control 30. Best AI
Code Review and Debugging Tools for Production Teams in,
https://www.autonomi.dev/blog/best-ai-code-review-debugging-tools-2026 31. Fix My AI App |
Vibe-Coding Cleanup & AI App Rescue | CodesSavvy,
https://www.codessavvy.com/services/ai-app-rescue 32. SlopCodeBench: Benchmarking How
Coding Agents Degrade Over, https://huggingface.co/papers/2603.24755 33. Who will maintain
the code the AI wrote? - Engineering OS,
https://pierremary.com/en/posts/who-will-maintain-the-code-the-ai-wrote 34. The AI-Native
SDLC: How Software Development Changes With,
https://medium.com/@8080AI/the-ai-native-sdlc-how-software-development-changes-with-agent
s-16a566b7b47d 35. korišćenje Codex-a u svetu usmerenom na agente - OpenAI,
https://openai.com/sr-RS/index/harness-engineering/ 36. Harness engineering: udnyttelse af
Codex i en agent-først-verden, https://openai.com/da-DK/index/harness-engineering/ 37.
Harness Engineering: The System Around the Model, for AI Engineers,

=== page 44 ===
https://www.agentnative.dev/harness-engineering 38. Harness Engineering: The Discipline
AI-Native Teams Need, https://loomstack.co/blog/harness-engineering/ 39. Claude Code Team
Code Review: 40% Fewer Reverts (2026),
https://explainx.ai/blog/claude-code-team-code-review-process-ai-reviewer-risk-tiers-reverts-do
wn-40-percent-2026 40. Minions: Stripe's one-shot, end-to-end coding agents—Part 2,
https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2 41. Stripe
Minions and the Hybrid Secret: Deterministic Rails Around AI,
https://dotzlaw.com/insights/ai-04-stripe-minions-deterministic-rails/ 42. The coding agent behind
75% of Ramp's merged PRs - Linear, https://linear.app/customers/ramp 43. Stripe Minions,
Ramp Inspect, Shopify River: compared - Revyl,
https://revyl.com/blog/stripe-minions-ramp-inspect-shopify-river/ 44. Anthropic's AI agents now
outnumber human employees 8 to 1; company says they completed 200 times more work in
October,
https://www.livemint.com/ai/anthropics-ai-agents-now-outnumber-human-employees-8-to-1-com
pany-says-they-completed-200-times-more-work-in-october-11797419410980.html 45. Evidence
from scaling agents at Anthropic, https://www.anthropic.com/institute/scaling-agents 46. Claude
Took Anthropic From 2,500 to 30,000 Merges a Day. Then It,
https://dev.to/gabrielanhaia/claude-took-anthropic-from-2500-to-30000-merges-a-day-then-it-mo
ved-off-git-5g7j 47. How the Claude Code Team Does Code Review: Seven Steps,
https://www.orcarouter.ai/blog/how-the-claude-code-team-does-code-review 48. How the
Claude Code team reviews code - field notes,
https://quanglee.dev/blog/how-claude-code-reviews-code/ 49. Bottlenecks After AI Writes the
Code — Anthropic's Review and,
https://haandol.github.io/en/2026/10/19/how-anthropic-reviews-ai-generated-code.html 50. The
AI skill gap is a verification gap, and it compounds,
https://www.thedeepfeed.ai/posts/2026-10-16-the-skill-gap-in-using-ai/ 51. How AI assistance
impacts the formation of coding skills - Anthropic,
https://www.anthropic.com/research/AI-assistance-coding-skills 52. Devs Learning With AI
Scored 17 Points Lower in Anthropic's Trial,
https://dev.to/gabrielanhaia/devs-learning-with-ai-scored-17-points-lower-in-anthropics-trial-junio
rs-code-solo-first-o66 53. Measuring the Impact of Early-2025 AI on Experienced ...
- METR,
https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/ 54. A METR Study
Reveals that AI Slows Down Experienced Developers,
https://www.actuia.com/en/news/a-metr-study-reveals-that-ai-slows-down-experienced-develope
rs/ 55. AI coding tools can slow down seasoned developers by 19%,
https://www.infoworld.com/article/4020931/ai-coding-tools-can-slow-down-seasoned-developers
-by-19.html 56. Paper page - Freehand: The Bitter Lesson Comes to Agent Harnesses,
https://huggingface.co/papers/2612.02442 57. Most Multi Agent Systems Are a Solution Looking
for a Problem,
https://www.blits.ai/blog/from-single-agent-to-multi-agent-systems-when-to-split-roles 58.
Harness engineering: leveraging Codex in an agent-first world,
https://openai.com/index/harness-engineering/ 59. AGENTS.md in Summer 2026: Still the
Essential Context File for,
https://www.reddit.com/r/AgentContext
_
dev/comments/1vrkakw/agentsmd
_
in
_
summer
_
2026
_
sti
ll
_
the
_
essential/ 60. SPEC.md - openai/symphony · GitHub,
https://github.com/openai/symphony/blob/main/SPEC.md 61. Open-Inspect and the Ramp
Inspect blueprint - Proactive Agents,
https://proactiveagents.dev/posts/open-inspect-background-agents/ 62. Sandbox - Vercel,

=== page 45 ===
https://vercel.com/sandbox 63. Building Production-Grade Fullstack Products with AI Coding
Agents,
https://dev.to/truongpx396/building-production-grade-fullstack-products-with-ai-coding-agents-a-
practical-playbook-2idd 64. Evaluating AGENTS.md:Are Repository-Level Context Files ...
-
arXiv, https://arxiv.org/html/2602.11988v1 65. Probe-and-Refine Tuning of Repository Guidance
for Coding Agents, https://arxiv.org/html/2606.20512v2 66. On the Impact of AGENTS.md Files
on the Efficiency of AI Coding,
https://assets.empirical-software.engineering/pdf/jaws26-agents.md-efficiency.pdf 67.
Harness-Engineering: Codex in einer agentenzentrierten Welt,
https://openai.com/de-DE/index/harness-engineering/ 68. Harness engineering: aprofitant
Codex en un món agent-first - OpenAI, https://openai.com/ca-ES/index/harness-engineering/
69. Claude Code Hooks: When CLAUDE.md Stops Being Enough,
https://medium.com/data-science-collective/claude-code-hooks-when-claude-md-stops-being-en
ough-0c66c548dbbd 70. Agent Skills Specification Explained - Innovation Insight,
https://www.innovation-insight.com/blog/agent-skills-explained 71. AGENTS.md best practices:
the agent reads it before your code, https://boringfloor.com/blog/agents-md-best-practices/ 72.
Best Agent Harnesses in 2026: 32 AI Agent Harnesses Compared,
https://www.moderndata101.com/blogs/what-are-top-agent-harnesses 73. Stop AI Coding Tools
Forgetting Your Company (5-Zone Model) | HQ,
https://hqforwork.com/blog/how-to-stop-ai-coding-tools-forgetting-your-company 74. Support
AGENTS.md.
· Issue #6235 · anthropics/claude-code - GitHub,
https://github.com/anthropics/claude-code/issues/6235?timeline
_page=2 75. Hooks reference -
Claude Code Docs, https://code.claude.com/docs/en/hooks 76. State of QA Harness 2026:
From Test Runner to Agent Harness, https://testdino.com/blog/state-of-qa-harness 77.
Maintainability sensors for coding agents - Martin Fowler,
https://martinfowler.com/articles/sensors-for-coding-agents.html 78. Claude Code Hooks (2026):
Block Claude Reading .env + 30 Hook, https://www.morphllm.com/claude-code-hooks 79.
Native Claude Code hooks compatibility (PreToolUse, PostToolUse,
https://github.com/anomalyco/opencode/issues/12472 80. Claude Code Hooks: 9 Production
Hooks That Actually Work, https://theaiarchitects.com/blog/claude-code-hooks 81. Best Claude
Code Hooks Examples and Templates in 2026,
https://promptessor.com/blog/best-claude-code-hooks-examples-for-safer-automated-coding-wo
rkflows-in-2026 82. Your coding agent now sees a broken architecture boundary in the,
https://dev.to/clirimajeti/your-coding-agent-now-sees-a-broken-architecture-boundary-in-the-sam
e-turn-22ja 83. The New Bottleneck: Why Human in the Loop Doesn't Scale,
https://janwokittel.me/en/blog/the-new-bottleneck-why-human-in-the-loop-does-not-scale/ 84.
Linear CI Rework: Agent Bottleneck Fixes (Sep 2026) - explainx.ai,
https://explainx.ai/blog/linear-ci-rework-agentic-coding-bottleneck-2026 85. Available rules for
rulesets - GitHub Enterprise Cloud Docs,
https://docs.github.com/enterprise-cloud@latest/repositories/configuring-branches-and-merges-i
n-your-repository/managing-rulesets/available-rules-for-rulesets 86. The GitHub Automation
Stack: Enterprise Guide 2026,
https://radar.firstaimovers.com/github-automation-stack-engineering-teams-2026 87. The
VibeSec Reckoning - Martin Fowler, https://martinfowler.com/articles/vibesec-reckoning.html 88.
GitHub merge queue: why required checks never report,
https://safeguard.sh/resources/blog/github-merge-queue-merge-group-required-checks 89.
Managing a merge queue - GitHub Docs,
https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/con

=== page 46 ===
figuring-pull-request-merges/managing-a-merge-queue 90. GitHub Auto-Merge Bug: Impact on
Developer Performance & PR,
https://devactivity.com/insights/github-auto-merge-bug-undocumented-change-disrupts-pr-workfl
ows-and-developer-performance/ 91. Let coding agents review PRs without giving them
unrestricted, https://workos.com/blog/ai-coding-agent-github-merge-policies 92. How the Claude
Code Team Does Code Review: What You Can Copy,
https://blog.laozhang.ai/en/posts/claude-code-team-code-review 93. How to Manage Multiple AI
Agents with Git Worktrees (Complete,
https://induspective.com/how-to-manage-multiple-ai-agents-with-git-worktrees/ 94. Claude Code
Worktrees: Running Coding Agents in Parallel,
https://www.signadot.com/blog/running-coding-agents-in-parallel/ 95. AI coding agents |
Henriette Harmse, https://henrietteharmse.com/tag/ai-coding-agents/ 96. How to Make a
Repository AI-Ready - DEV Community,
https://dev.to/aws-builders/how-to-make-a-repository-ai-ready-3j62 97. Safe Postgres copies &
PR preview DBs for AI coding agents,
https://clickhouse.com/resources/engineering/safe-postgres-copies-preview-databases-ai-codin
g-agents 98. Best Database Setup for AI Coding Agents (2026) - Encore.dev,
https://encore.dev/articles/best-database-setup-for-ai-coding-agents 99. Best Branching
Databases for AI Agents (2026): Neon vs Dolt,
https://agentscamp.com/guides/comparisons/best-branching-databases-for-ai-agents-2026 100.
Harness Engineering Guide: How to Build an AI Agent Harness,
https://www.nxcode.io/resources/news/harness-engineering-complete-guide-ai-agent-codex-202
6 101. Anthropic's Harness Design for Long-Running AI Development (with,
https://gist.github.com/0xK8oX/0292e8da944ceb9226a7c2500b47124e 102. What Is Stripe
Minions' Blueprint Architecture? How Deterministic,
https://www.mindstudio.ai/blog/stripe-minions-blueprint-architecture-deterministic-agentic-nodes
103. Ask or Assume? Uncertainty-Aware Clarification-Seeking in Coding,
https://www.alphaxiv.org/abs/2603.26233 104. Benchmarking Cross-Session Personalized
Ambiguity Adaptation in, https://arxiv.org/html/2607.26611v1 105. Spec-Driven Development
with Coding Agents: A Practical Guide,
https://nimbalyst.com/blog/spec-driven-development-with-coding-agents/ 106. Spec-Driven
Development: Spec Kit, Kiro, OpenSpec Compared,
https://juliantellez.com/blog/what-spec-driven-development-is 107.
symphony/elixir/WORKFLOW.md at main - openai - GitHub,
https://github.com/openai/symphony/blob/main/elixir/WORKFLOW.md 108.
neon-for-agent-platforms/skills/neon-postgres-agent ...
- GitHub,
https://github.com/neondatabase/neon-for-agent-platforms/blob/main/skills/neon-postgres-agent
-platforms/SKILL.md 109. Multi-Agent Systems: Architecture, Examples - Crio.Do Resources,
https://resources.criodo.com/ai-agents/multi-agent-systems/ 110. How Claude Code works in
large codebases: Best practices and,
https://claude.com/de/blog/how-claude-code-works-in-large-codebases-best-practices-and-wher
e-to-start?utm
_
source=blog&utm
_
medium=blog&utm
_
campaign=q224-platform-release&%3But
m
_
campaign=airflow-in-action-bloomberg&%3Butm
_
medium=web&banner=learn-more-banner-
click&utm
_
cta=website-snowflake-blog%3Fwtime%3Fwtime%3D%7Bseek
_
to
_
second
_
number
%7D&wtime=2534s&f80ce999
_
sort
_
date=desc 111. Context Rot in LLMs: Why Bigger Windows
Hurt AI - AlphaCorp AI,
https://alphacorp.ai/blog/what-is-context-rot-why-bigger-ai-context-windows-make-models-worse
112. What Happens When You Trust an Agent With a Long Build - Medium,

=== page 47 ===
https://medium.com/@jason.croucher/what-happens-when-you-trust-an-agent-with-a-long-build-
840cbdd74daf 113. Xcode MCP: Let AI Agents Build Your iOS App - iCommunity,
https://icommunity.com.tr/en/blog/xcode-mcp 114. Accessibility and AI Agents - Conor.fyi,
https://www.conor.fyi/writing/ai-access 115. Ambig-SWE: Interactive Agents to Overcome
Underspecificity ...
- arXiv, https://arxiv.org/pdf/2502.13069? 116. SWE-Clar: Can Coding Agents
Clarify Incomplete Client,
https://www.scholar-inbox.com/paper/Li2026ARXIV
_
SWE
_
Clar
_
Can
_
Coding 117. Clarifying
Agent in Dialogue Systems - Emergent Mind,
https://www.emergentmind.com/topics/clarifying-agent 118. All about Silent Push Notifications.
Step-by-Step Guide,
https://dev.to/vladosius/all-about-silent-push-notifications-step-by-step-guide-3137 119.
Advanced iOS push notifications: scaling APNs in production,
https://bugfender.com/blog/advanced-ios-push-notifications/ 120. CloudKit remote notifications
in macOS get clogged up,
https://stackoverflow.com/questions/79732806/cloudkit-remote-notifications-in-macos-get-clogg
ed-up 121. Five Reasons CloudKit Notifications Are Not Arriving - Cocoacasts,
https://cocoacasts.com/five-reasons-cloudkit-notifications-are-not-arriving 122. Push
Notifications and Local Notifications in iOS: The Complete Guide,
https://www.thomashanning.com/push-notifications-local-notifications-tutorial/ 123. The top 8
push notification providers in 2026 - Knock App,
https://knock.app/blog/evaluating-the-best-push-notifications-providers 124. iOS push
notifications: APNs setup, types & best practices,
https://www.pushwoosh.com/blog/ios-push-notifications/ 125. What memory limit for Apple
Notifications service extension,
https://stackoverflow.com/questions/50764003/what-memory-limit-for-apple-notifications-service
-extension 126. Axiom Push Notifications Ref (Grade B) - Claude Skill,
https://www.skillsdirectory.com/skills/comeonoliver-axiom-push-notifications-ref 127. Bringing
Live Activities to Apple Watch in watchOS 11 - Medium,
https://medium.com/@dhavaljasoliya8/bringing-live-activities-to-apple-watch-in-watchos-11-a-de
velopers-guide-a95e1f4606ba 128. iOS Live Activities: ActivityKit, Dynamic Island & Lock
Screen Guide, https://newly.app/guides/ios-live-activities 129. WWDC 2026: Live Activities
essentials (Session 223), https://wwdc.ai/2026/223 130. What are Live Activities on iPhone?
How they work + setup, https://www.pushwoosh.com/blog/ios-live-activities/ 131. Widgets & Live
Activities | Apple Developer Forums,
https://developer.apple.com/forums/forums/topics/app-and-system-services/app-and-system-ser
vices-widgets-and-live-activities?page=3 132. Displaying live data with Live Activities - Apple
Developer,
https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities
133. UNNotificationActions Displays on iPhone but not Apple Watch,
https://stackoverflow.com/questions/58684357/unnotificationactions-displays-on-iphone-but-not-
apple-watch 134. authenticationRequired | Apple Developer Documentation,
https://developer.apple.com/documentation/usernotifications/unnotificationactionoptions/authenti
cationrequired 135. Adding actions to notifications on watchOS - Apple Developer,
https://developer.apple.com/documentation/watchos-apps/adding-actions-to-notifications-on-wat
chos 136. Claude Code Usage Limits: 5-Hour, Weekly, Plans (2026) - ML.ai,
https://ml.ai/blog/claude-code-usage-limits 137. Codex vs Claude Code 2026: Pricing, Usage
Limits - CatDoes, https://catdoes.com/blog/claude-code-vs-codex 138. Using Claude Code
OAuth in third-party tools (OpenCode ...
- Reddit,

=== page 48 ===
https://www.reddit.com/r/opencodeCLI/comments/1q7yggk/psa
_
using_
claude
_
code
_
oauth
_
in
_
t
hirdparty_
tools/ 139. Google + Claude subscription OAuth policy: make third-party auth,
https://github.com/can1357/oh-my-pi/issues/12487 140. Gemini CLI: License, Terms of Service,
and Privacy Notices, https://geminicli.com/docs/resources/tos-privacy/ 141. GitHub -
agentclientprotocol/agent-client-protocol,
https://github.com/agentclientprotocol/agent-client-protocol 142. Codex vs Claude Code:
Pricing, Sandboxing and Setup | Fabricator, https://fabricator.sh/blog/codex-vs-claude-code/
143. nimaloo/cross-model: Claude Code skills that use OpenAI ...
- GitHub,
https://github.com/nimaloo/cross-model 144. Gemini CLI vs Claude Code vs Codex: Pricing and
Limits - Denker, https://www.denker.ai/blog/gemini-cli-vs-claude-code-vs-codex 145. Design an
LLM Gateway: Token Quotas, Fallback and Cost - ArchCrux,
https://www.archcrux.com/interview/ai-system-design/breakdowns/llm-gateway-system-design
146. Best AI models for developers in 2026 - Vercel,
https://vercel.com/i/best-ai-models-for-developers 147. Best AI Model for Coding (Best LLM for
Coding), December 2026, https://www.morphllm.com/best-ai-model-for-coding 148. AI API
Integration Best Practices: Rate Limits, Retries & Fallbacks,
https://www.thetisa.com/blog/ai-api-integration-best-practices/ 149. Evaluator Agents and
Harness Pruning in Multi-Agent Systems,
https://brycewatson.com/blog/21-evaluator-agents-and-harness-pruning/ 150. Self-Preference
Bias in LLM-as-a-Judge - NeurIPS 2026, https://neurips.cc/virtual/2024/106181 151. When
Does a Second Model Help?Cross-Model Review in LLM, https://arxiv.org/html/2610.01471 152.
Claude Usage Limits 2026: The Complete Guide | Pranoti Kshirsagar,
https://pranoti.thesciencetalk.com/perspectives/claude-usage-limits-2026-complete-guide/ 153.
Claude Code Pricing 2026: Plans, Limits, Parallel Agent Cost,
https://www.codeagentswarm.com/en/guides/claude-code-plans-and-pricing 154. OpenAI API
Rate Limits: Tiers, 429 Errors, and Fixes (2026) - Respan,
https://www.respan.ai/articles/openai-api-rate-limits 155. Your LLM Provider Will Have an
Outage: Circuit Breakers, Fallback,
https://backendbytes.com/articles/llm-provider-outage-resilience/ 156. TheRouter.ai News —
LLM Routing & AI Model Updates, https://therouter.ai/news/ 157. Claude Code Rate Limits (Nov
2026): Plans + 18 Fixes - AY Automate,
https://www.ayautomate.com/blog/claude-code-rate-limits-2026 158. Gemini thinking - Gemini
API | Google AI Studio, https://aistudio.google.com/docs/thinking 159. Agentic Context
Engineering: Evolving Contexts for Self-Improving, https://www.alphaxiv.org/abs/2510.04618
160. Self-Improvement Memory Enables Continual Recursive Self ...
- arXiv,
https://arxiv.org/html/2611.18856 161. Can Coding Agents Sustain Continual Evolution without
Forgetting?, https://arxiv.org/html/2611.03219v1 162. Artificial Intelligence - arXiv,
https://www.arxiv.org/list/cs.AI/recent?skip=202&show=1000 163. LLM Judge Calibration:
Measure, Correct and Report - MLflow, https://mlflow.org/articles/llm-judge-calibration/ 164. How
Uber Evals 1 Million Agent Skill Invocations a Month,
https://www.uber.com/us/en/blog/optimizing-ubers-agent-skills/ 165. Choosing a model - Gemini
API | Google AI Studio, https://aistudio.google.com/docs/choosing-a-model 166. Evolving
Contexts for Self-Improving Language Models - arXiv, https://arxiv.org/html/2510.04618v1 167.
ace/README.md at main - Agentic Context Engineering - GitHub,
https://github.com/ace-agent/ace/blob/main/README.md 168. Agentic Context Engineering
(ACE): Self-Improving LLMs via,
https://www.marktechpost.com/2025/10/10/agentic-context-engineering-ace-self-improving-llms-
via-evolving-contexts-not-fine-tuning/ 169. LLM-as-judge: A complete guide to evaluation best

=== page 49 ===
practices in, https://www.openlayer.com/blog/llm-as-judge-evaluation-guide 170.
LLM-as-a-Judge in 2026: How It Works, When It Fails | Future AGI,
https://futureagi.com/blog/llm-as-a-judge/ 171. LLM as a judge: rubrics, biases and calibration
you can defend, https://bugger.in/guides/llm-as-a-judge 172. Recursive Self-Improvement: How
AI Agents Learn From Failure, https://www.orbytlabs.ai/research/recursive-self-improvement
173. Agentic AI Frameworks: Top 8 Options in 2027 - Instaclustr,
https://www.instaclustr.com/education/agentic-ai/agentic-ai-frameworks-top-10-options-in-2026/
174. What is vibe coding? The complete guide for 2026 - ProductOS,
https://productos.dev/blog/vibe-coding 175. What does it feel like using AI to write code
nowadays - Nutworkz, https://www.nutworkz.com/Blog/vibe-coding-what-it-feels-like 176. AI App
Production Clinic | The AI Consultancy, https://theaiconsultancy.ai/production-clinic 177. v0 by
Vercel: Complete UI Generation Tutorial (2026) - AI Agents Kit,
https://aiagentskit.com/blog/v0-vercel-tutorial/ 178. Lovable vs Bolt vs Replit (2026): Which
Should You Use?, https://vibecodingmeaning.com/lovable-vs-bolt-vs-replit/ 179. v0 by Vercel:
Complete Guide to Features, Pricing &…
- NxCode,
https://www.nxcode.io/resources/news/v0-by-vercel-complete-guide-2026 180. Lovable App
Security Review: Bolt, Replit, v0 (2026) | pentest.ae,
https://pentest.ae/blog/lovable-bolt-replit-app-security-review-2026/ 181. Lovable Developer: Fix
& Launch Your AI-Built App - Myrado Studio, https://myradostudio.com/en/lovable-developer/
182. Replit agent deleted a production database: what was - Safeguard.sh,
https://safeguard.sh/resources/blog/replit-agent-deleted-production-database-what-happened
183. ai coding agent incidents and what they teach - Failproof AI,
https://befailproof.ai/ai-coding-agent-admin/ai-coding-agent-production-incidents/ 184. Why your
AI app builder keeps breaking your app - AppInstitute,
https://appinstitute.com/ai-app-builder-keeps-breaking-my-app/ 185. Database Branching for AI
Agents: TINE Solves Schema Drift Problem,
https://www.pingcap.com/blog/database-branching-ai-agents-tine/ 186.
"I'm stuck in a loop":
when your AI agent keeps failing the same fix, https://plainnerd.com/articles/im-stuck-in-a-loop
187. Conductor, Claude Code, RTK, Headroom, and Obsidian,
https://scottech.software/posts/developer-setup-ai-tools 188. Specification - Agent Skills,
https://agentskills.io/specification 189. Effort - Claude Platform Docs,
https://platform.claude.com/docs/en/build-with-claude/effort
