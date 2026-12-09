# Auto-run loop: deep research prompt

- Date: 2026-12-08
- Agent: Claude Code
- Status: Ready to run. Add the report with `npm run research -- add` and fill its ledger (`docs/research/README.md`); decisions go in a new ADR.
- Based on: `2026-12-08-auto-run-loop-audit.md`, the decisions in ADR 0031 and the ledgers in `docs/research/`. Hand-written for this one topic; the report-back format matches `npm run research -- brief`.

## Prompt (copy everything below the line)

---

# Research task: a self-improving loop of small coding agents that ships many small, verified upgrades a day

You have no prior context. Everything you need is below. Research the current state of the art (today is early December 2026; prefer 2026 sources) and design the best loop for my situation.

## 1. What I want

I'm a solo developer with a personal app, an "AI hub" that I use daily to run coding agents: a TypeScript monorepo (Node 22 + Hono server, SQLite, a React web UI, a Mac WebView app and an iPhone app). I want small, cheap models working on their own to make it better in functionality, UI and UX: one small but really meaningful upgrade after another, so that together they become a large improvement every day.

- Each run must be rigorous about its problem: it finds (or is handed) one concrete, reproducible, evidence-backed problem, shows that it exists, solves it as well as it can, and proves it is solved. No fixed themes and no vague "go improve something".
- For now I start runs with a button and choose how many I want that day (0 to 15). Scheduling may come later.
- I want small models at medium reasoning effort that spend little quota and still deliver excellent upgrades.
- The system should get better at this over time, learning from what was merged, reverted, rejected or ignored.

The goal metric is roughly "improvements I keep and notice, per unit of subscription quota and per minute of my attention". Help me define it precisely.

## 2. How it works today

- **Agent:** Google's Antigravity CLI (`agy`), headless with streaming JSON and resumable conversations, running Gemini 4 Hydrogen at high effort. Three of my own Google AI Pro accounts, one run each, in parallel. I also have a personal Claude subscription (Claude Code CLI), used here only for a small pre-merge review (Sonnet, medium effort).
- **A run:** a fresh git worktree from `main`, then ONE long conversation: read repo notes, explore, pick a gap, claim it, build, take screenshots, run typecheck/lint/test/build, commit, write a JSON result.
- **Guidance:** one standing prompt plus one of three fixed "lanes" tied to the account slot: "Day one" (first-time use), "Coming back" (returning user), "On the phone" (phone widths). The agent owns the product decision. Limit: 800 changed lines, 40 files.
- **Coordination:** a per-run "board" file with the other runs' topics and the files they are editing, today's and yesterday's finished topics, and the run's own diff budget.
- **QA kit:** boots a throwaway copy of the app with sample data, takes headless Chrome screenshots at 1440/390/320 px in light and dark, and fails on console errors, HTTP >= 400, horizontal overflow and WCAG AA contrast. The agent CLIs are stubbed there, so flows that need a live agent turn can't be exercised.
- **Merge train:** plain code (not the agent) publishes one run at a time: rebase on `main`, protected-path and size guardrails, local checks, push, PR, wait for the required CI check on that exact commit, squash-merge. If `main` moved, it rebases, force-with-lease updates the same PR and waits again (up to 3 attempts). A conflict, red check or guardrail failure goes back to the same agent conversation as a "repair turn" (max 2), then the run is held for me. GitHub's own merge queue isn't available (private repo on a personal account) and branch rules require an up-to-date branch. CI runs on every PR and again on every push to `main`.
- **Controls:** a live supervisor on Mac and iPhone (watch, stop, steer, revert), a daily cap and a kill switch. Agents can't push or use the GitHub CLI.
- **Learning:** a separate "session retro" proposes lessons from my interactive sessions (a cheap model triages, a bigger one writes, I approve). Auto-runs don't learn from their own outcomes.

## 3. Measured baseline (one day, 8 runs: a small sample)

- Outcomes: 6 merged, 1 held (891 lines, over the 800 cap), 1 closed as a duplicate. Both wasted runs and one of the merged ones chased the same gap in the same lane.
- Wall time: 10 to 22 minutes per run (45 for one I steered twice).
- Per single-turn run: 0.34 to 0.69 M uncached input tokens, 61 to 118 k output tokens, 10 to 21 M cached input tokens. The largest single step carried 275 to 374 k tokens of context. The very first model call is already about 14 k.
- 98 to 156 tool calls per run, of which 54 to 91 are file reads.
- The first code edit comes after 45 to 82% of the steps. Discovery dominates, and every run starts from zero.
- Two files of about 4,200 to 4,500 lines (the server's routes and the web app's root component) get up to 18 read calls each in one run. The project state file that every run reads first is 50 KB.
- Merged runs added 276 to 774 lines each (median about 620), sometimes bundling several changes despite "one improvement". I don't know what the right size is.
- "Solved" is self-reported: the run writes its own acceptance sentence, and the checks only prove nothing broke.
- The pre-merge reviewer sees only the first 12 k characters of the diff (about a quarter of the latest one) and approves by default if it errors, times out or quota is low.
- No verdict on whether a merged change was any good, no revert-rate tracking, no cost per kept improvement.
- Caveat: 7 of the 8 runs happened before the board, the QA kit and repair turns existed. No repair turn has fired yet.

## 4. What is decided, and what I only suspect

**Decided (design around these):**
- A change merges on its own only with a check that fails without the change and passes with it. Anything without such a check waits for me.
- The merge train stays. Build on it.
- The size limit is open. Don't treat today's 800 lines as a requirement (question 8).
- Auto-runs are paused until the new loop is designed.

**Hypotheses (challenge them):**
1. Fixed themes should give way to a queue of concrete findings, produced by cheap deterministic detectors and scout agents, with evidence, dedupe and ranking.
2. Separate scout, fix and verify stages with fresh, narrow contexts beat one long conversation on both quality and quota.
3. A medium-effort small model is enough for fixing if localization and context are done well; escalate only on evidence.
4. The loop can improve itself from outcomes, but its prompts, guardrails and checks should change only with my approval.

## 5. What earlier research already covered

**In place (don't recommend again):** the serialized merge train with repair turns; diff and protected-path guardrails outside the model; the screenshot QA kit; a deterministic, quota-aware model router; a session retro built on friction signals, with lessons that can graduate into checks; replay of recorded agent streams in unit tests (not in the QA kit's app).

**Suggested before, not built or only partly (say whether each is worth it):** auto-runs take work only from a queue I approve, each item with a short spec, allowed paths and an objective check; per-run file locks before a run starts; one weekly cleanup run; require the screenshot audit to pass before merging; block when the pre-merge review can't run; split the two oversized files; cap and prune the lessons file using hit counts.

The first of these pulls against my goal: I want agents to find problems themselves. Test both sides and tell me the least approval that still keeps quality high.

**Rejected (re-suggest only with new evidence):** agent frameworks; vector databases, semantic retrieval or knowledge graphs; a trained or model-based router; cloud microVMs; sandboxing the agents; a nightly memory-consolidation job.

**Claims from an earlier report to verify before relying on them:**
- Task type changes how often agent PRs are accepted far more than the choice of agent (29-point gap, arXiv 2602.08915).
- Parallel agent PRs conflict often (27.67%, arXiv 2604.03551).
- Agents raise PR volume much faster than resolved issues, so human review becomes the bottleneck (a 2026 Harvard study of 655 firms).
- Letting an agent rewrite its whole instruction file can collapse what it knows; small incremental edits work better (ACE, arXiv 2510.04618).

## 6. Constraints

- Personal accounts and existing subscriptions only. No new paid API keys or paid services; open source and free tiers are fine. CI minutes on a private repo are finite.
- One machine (a MacBook now, maybe an always-on 16 GB Mac mini). One user and little data: nothing that needs thousands of runs to tune.
- Guardrails are enforced in code, not requested in prompts. Run agents can't edit the runner, guardrails, CI, auth, QA kit, agent adapters, native apps or dependencies.
- Third-party text is untrusted (prompt injection).
- Small, boring pieces that fit the existing runner and merge train beat adopting a big framework.
- Say plainly where a recommendation, or what I do today, breaks a provider's terms.

## 7. Research questions, in priority order

### A. Finding the right problem
1. How do the best current systems source work for autonomous agents without a human writing tasks? Compare deterministic detectors, scout agents that use the app like a user, friction signals from real use, repo signals (flaky or slow tests, repeated fixes, reverted code, TODOs) and direct user feedback. Which yield the most real problems per token with the fewest false or cosmetic ones?
2. For UI and UX: what can be detected reliably without a human today (accessibility, layout, visual diffs, latency, dead ends, broken flows, empty/error/loading states), with which open tools? How good are small vision models at judging screenshots, and where do they hallucinate?
3. How should findings be represented, deduplicated, ranked (impact, frequency, confidence, cost) and expired, so runs never repeat work or flip the UI back and forth?
4. How do I prevent agent slop: trivial churn, scope creep, taste drift, a UI that gets more cluttered with every addition? What filters make a small change meaningful, and how do I make removal and simplification first-class outcomes?

### B. Fixing it cheaply and well
5. Which architecture suits small models best: one long agent, a fixed pipeline (localize, reproduce, fix, validate), planner/executor, orchestrator with sub-agents, or best-of-N with a selector? Give measured quality-versus-token comparisons.
6. What cuts discovery cost: repo maps, symbol indexes, per-finding context packs, prompt-cache-friendly prefixes, progress files, tool-output trimming, splitting oversized files? What savings have been measured?
7. Which model and effort per stage (Gemini tiers in `agy`; Claude Haiku or Sonnet for review)? When does lower effort cost more through retries? Give an escalation rule.
8. Should a run have a maximum number of changed lines at all? If yes, what number, on what evidence, should it vary by change type or risk, and do tests count? If no, what should bound a run instead (one finding, one failing check, a token or time budget, files touched, blast radius, a reviewer)? Do agents treat a cap as a target? What unit of work gives small models reliably high success? End with one clear recommendation.

### C. Proving it
9. How do I make the fail-then-pass gate real? How should plain code, not the agent, verify it (for example by running the new check against both the base commit and the new one)? What does such a check look like for UI and UX, performance, removal and refactoring, where a unit test doesn't fit (scripted browser assertions, measurable metrics, visual comparison, scripted or record-and-replay agents for LLM-dependent flows)? How do leading systems handle flaky checks, and what share of worthwhile changes can't have such a check at all?
10. How does that gate get gamed, and how do I stop it: a check that fails before only because the new code doesn't exist yet, a check that tests the implementation instead of the user's problem, weakened existing tests, special-casing, self-graded claims? Is an independent reviewer model worth its cost on top, and how do I keep it from rubber-stamping?

### D. Getting better over time
11. Which self-improvement mechanisms have real evidence (lesson and memory files, skill libraries, reflective prompt optimization, agentic context engineering, self-modifying scaffolds, keep-or-revert experiment loops, tournaments between prompt variants)? Which work with tens of runs? Which decay or poison memory?
12. How do I turn outcomes (merged, reverted, held, repaired, my thumbs up or down, whether a feature gets used) and an eval set built from my own past runs into safe changes to the loop?

### E. Throughput with the merge train
13. At 10 to 15 small runs a day, what breaks first: conflicts, CI wait, CI minutes or my attention? Compare batching several changes per CI run with bisect-on-failure, speculative checks, file or area leases, conflict-aware scheduling and risk tiers (auto-merge versus wait for me).
14. When do parallel runs actually beat sequential ones?

### F. Tools and rules
15. What does the Antigravity CLI offer today that I'm not using (sub-agents, skills, hooks, rules files, compaction, trimming the tool list, quota readout)? What are the Claude Code CLI / Agent SDK equivalents?
16. Check the current terms for unattended use of consumer subscription CLIs. I run three of my own paid Google accounts in parallel and have accepted the risk that Google restricts them, but the terms were never read first-hand. An earlier report says, second-hand, that Antigravity's 30 November 2026 terms allow unmodified headless use but ban account rotation and two or more paid consumer accounts on one machine. Read the primary text, quote it, state the consequences, and show how the loop works with a single account.

### Starting leads (verify them; find newer and better ones)
Anthropic's posts on effective agents, context engineering and long-running agent harnesses; OpenAI's "harness engineering"; Agentless and mini-SWE-agent; the "Ralph" loop; Karpathy's autoresearch; Meta's TestGen-LLM and "assured" LLM changes; Darwin Gödel Machine; GEPA; Agentic Context Engineering (ACE); published background-agent write-ups from companies such as Stripe, Spotify and Ramp; proactive task features in current coding agents.

## 8. What to deliver

1. **Answer first** (one page at most): the recommended loop, the three changes with the highest expected gain, your verdict on a size limit, and the expected cost per kept improvement with your uncertainty.
2. **Loop design:** a short text diagram, then a table per stage: script or model, model and effort, input, output schema, tools, token budget, stop condition.
3. **Ready-to-adapt prompts** for the model stages (scout, fixer, reviewer): short, each with its output schema.
4. **Finding-source catalog:** signal, how it is detected, expected precision, running cost, build effort.
5. **The merge gate by change type** (UI, behavior, performance, refactor, removal): what the fail-then-pass check is, how plain code runs it, and which cases must wait for me.
6. **Self-improvement design:** what happens automatically and what needs my approval.
7. **Metrics and an experiment plan** I can run with about 50 runs (current loop versus new), saying honestly what difference is detectable with so few.
8. **Rollout** in slices of one to two days, each with a "stop here if" check. The first slice must be buildable this week.
9. **What not to build.**
10. **Evidence table:** claim, link, date, type (independent measurement, vendor claim, practitioner anecdote), and where sources disagree.

Number every recommendation (R1, R2, …), one change each, so I can track it. For each give: what it saves or protects, effort, the smallest version worth building, and one question I can answer by reading the code ("does X already do Y?").

Rules: write in English, in Markdown. Cite only pages you actually opened; never invent or placeholder a link. Separate verified facts from your judgment. Say "unknown" where public evidence doesn't exist. Prefer primary sources. Skip enterprise-scale material that doesn't transfer to one person.
