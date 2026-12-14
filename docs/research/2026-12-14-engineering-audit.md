# Luka Hub engineering audit

**14 December 2026 · Read-only · 15 merged PRs · 3 Claude sessions covering 4 substantial PRs**

## Executive verdict

Your suspicion is substantially correct. You are spending too much subscription quota on the engineering process. But the biggest opportunity is slightly different from what the PR line counts suggest.

**You have built a sophisticated quality system, then asked an expensive coding model to operate too much of that system manually.**

The agents repeatedly investigate the repository, construct verification infrastructure, interpret noisy results, maintain overlapping documentation and supervise GitHub. Much of that work is predictable enough to automate.

At the same time, some of your apparently excessive verification has caught serious defects. Removing it indiscriminately would make the product worse.

My recommendation is to target **30–45% less model usage per delivered feature**, initially without removing any meaningful quality gate. That is an engineering target, not a measured saving. I would consider 20% a successful first iteration.

The most concerning discovery is actually a quality problem. **Every successful PR CI run in the sample that included the new Calm audit failed to complete that audit.** GitHub still showed green.

I would fix that before spending more quota expanding the UI test suite.

---

# 1. The biggest quota drains, ranked

These estimates refer to coding-agent subscription consumption, including the work agents perform around checks. They overlap and should not be added together.

| Rank | Quota drain | Estimated saving | Confidence |
|---|---|---:|---|
| 1 | Repeated code investigation and oversized tool output | 10–20% | High |
| 2 | Writing bespoke browser verification for every UI slice | 7–15% | High |
| 3 | Using high-effort premium models for nearly every activity | 5–15% | Medium |
| 4 | Flaky checks, false alarms and repeated diagnosis | 4–10% | High |
| 5 | Reconstructing context and rereading instructions | 4–9% | Medium-high |
| 6 | Maintaining overlapping plans, status and proof | 3–7% | High |
| 7 | Running and supervising duplicate verification | 2–6% | Medium |
| 8 | Oversized changes and concurrent work on shared files | 2–6% | Medium |
| 9 | Manual merge supervision and repetitive handoffs | 1–3% | Medium |

There is one important distinction throughout this report. A ten-minute CI job can consume almost no coding-agent quota if the agent is asleep. A thirty-second investigation that returns 100,000 characters and triggers another reasoning cycle can be considerably more expensive.

I would optimize for **model work per successfully delivered change**, with elapsed time as a separate metric.

## 1.1. Code investigation is the largest measured source of context

I examined usage metadata and tool-result sizes in the personal Claude Code project logs for four recent branches. I processed them locally and did not reproduce conversation contents.

| PR | Model | Model responses¹ | Tool calls | Text returned by tools | Recorded output tokens |
|---|---|---:|---:|---:|---:|
| [#267](https://github.com/kljajic-luka/luka-hub/pull/267) Calm title bar | Fable 5.2 | 240 | 258 | 688K chars | 208K |
| [#270](https://github.com/kljajic-luka/luka-hub/pull/270) Auto-run card | Fable 5.2 | 231 | 256 | 904K | 250K |
| [#271](https://github.com/kljajic-luka/luka-hub/pull/271) Calm composer | Fable 5.2 | 181 | 193 | 261K | 146K |
| [#272](https://github.com/kljajic-luka/luka-hub/pull/272) Auto-run job page | Opus 5.5 | 105 | 186 | 1,383K | 177K |
| **Total** | | **757** | **893** | **3,235K** | **781K** |

¹ Distinct assistant message IDs with recorded usage. These are API-level responses within the sessions, not 757 messages from you. The records are grouped by active branch, so preparation before branch creation and work after switching branches can fall outside the sample.

I classified the tool results using command patterns. This classification is approximate.

| Activity | Returned text |
|---|---:|
| Source-oriented inspection | 1,346K characters |
| Documentation-oriented inspection | 372K |
| QA code inspection | 368K |
| Other inspection and mixed commands | 642K |
| Recognizable QA execution and check summaries | 71K |
| Waiting and status commands | 37K |
| Other commands | 398K |

**About 84% of the returned text came from inspection-like activity.** That includes legitimate investigation, so it would be wrong to call all of it waste.

But there is room to improve. Across those four branches, 80 inspection calls each returned more than 10,000 characters. I also found approximately 224,000 characters of repeated long lines across separate inspection results.

The codebase makes this expensive.

| File | Lines |
|---|---:|
| `apps/server/src/server.ts` | 10,665 |
| `apps/web/src/App.tsx` | 8,244 |
| `apps/web/src/styles.css` | 4,048 |
| `apps/server/src/autoRun/runner.ts` | 3,466 |
| `ops/qa/craft.mjs` | 1,080 |

`App.tsx` changed in eight of the fifteen PRs.

**Recommendation:** Give agents a short, maintained map of where responsibilities live. Have them locate symbols before reading implementations. Extract cohesive responsibilities when touching those large files. Avoid a standalone architecture rewrite.

A good default would be roughly 100 lines per inspection, with unrestricted expansion when the evidence requires it. Cap routine command output and return filenames, line numbers and the first actionable failure.

You already did this successfully for check execution in [checks.mjs](ops/qa/checks.mjs). Apply the same principle to investigation.

## 1.2. Bespoke browser QA is becoming a second application

The three Calm PRs you identified are revealing.

| PR | Product¹ | Tests | QA scripts | Documents and references | Total additions |
|---|---:|---:|---:|---:|---:|
| #261 Measurement | 183 | 94 | 451 | 25 | 753 |
| #267 Title bar | 483 | 66 | 374 | 1,248 | 2,171 |
| #271 Composer | 725 | 92 | 522 | 45 | 1,384 |
| **Total** | **1,391** | **252** | **1,347** | **1,318** | **4,308** |

¹ Your 234 for #261 includes 51 lines of iOS UI tests. I classified those as tests. Product includes manifests and dependency changes.

Across those PRs, the agents wrote almost as many lines of QA infrastructure as product code.

However, two corrections matter.

- #261 deliberately built reusable measurement and rollback infrastructure. It should have a high QA ratio.
- #267 added 1,201 lines of existing HTML design boards. That accounts for most of its apparent overhead. Those boards are reusable design inputs.

**#271 is the stronger warning.** It added a 302-line browser check, changed the general craft runner, extended the companion rehearsal, altered fixtures and added unit tests.

The [execution plan](docs/ideas/2026-12-13-calm-and-fun-execution-plan.md) explicitly pushes agents in this direction. Every slice must extend the craft gate, produce shared proof and run all five checks.

That rule rewards permanent test infrastructure even when a small extension to an existing scenario would suffice.

My proposed replacement is to require **a demonstrated regression risk and evidence that covers it**. A new permanent script needs an additional reason.

Keep the browser tests. Make new scenarios cheap to express.

## 1.3. Everything is assigned an expensive model

All 21 original Calm kickoff prompts specify high effort. The [Workspace B session protocol](docs/ideas/2026-12-14-home-workspace/sessions/README.md) assigns all twelve replacement sessions to high-effort Opus or Fable.

The model distinction between difficult state management and visual implementation is sensible. The problem is that each model also handles routine work.

Examples include:

- Writing gallery tables.
- Updating ledger references.
- Measuring `STATE.md`.
- Checking branch names.
- Formatting PR bodies.
- Reading the result of a known flaky test.
- Checking whether GitHub has merged.

These should primarily be ordinary programs.

Where a model is genuinely needed, use a cheaper available model or lower effort for bounded, well-specified tasks. Keep premium reasoning for the areas where a wrong answer is expensive.

I would **not** automatically switch models halfway through a productive session. That can disrupt cache reuse, and your account and engine choices remain yours.

## 1.4. Flaky gates are consuming real engineering effort

I found concrete recurring failures across unrelated work.

| Failure | Evidence | Assessment |
|---|---|---|
| `press` | #265 and #272 reported failure under load followed by successful isolated runs | Likely timing-sensitive |
| `liveChanges.test.ts` | #265, #269, #272 | Strong evidence of nondeterminism |
| `thread-open` | #269 PR retry and two observed main failures across the wider CI sample | Individual long-task threshold is noisy |
| Chrome startup | #266 post-merge CI | Infrastructure failure |
| Composer Escape latency | #269, documentation change | Host-sensitive performance result |
| State length | #267, two separate corrective commits | Deterministic, unnecessarily expensive to discover |
| iPhone simulator typing | #268 | Likely simulator or test synchronization problem |
| Historical Calm counts | Every applicable final PR run inspected | Persistent broken measurement |

The most useful numbers come from #269.

The PR changed documentation and design references. Its local Escape measurement was 515 ms, then 369 ms, then 291 ms against a 300 ms maximum. The full verification eventually passed without changing that product behavior.

GitHub then failed the PR because the 500-turn thread produced a **51 ms long task**. The newest turn had appeared in 129 ms against a 500 ms target. The same commit passed when rerun. The corresponding main run failed again on a 52 ms task.

[Failed PR attempt](https://github.com/kljajic-luka/luka-hub/actions/runs/49278602622/attempts/1) · [Post-merge failure](https://github.com/kljajic-luka/luka-hub/actions/runs/49281049867)

A 51 ms task can be real. There is insufficient evidence that this PR introduced a performance regression.

Current practice invites an agent to diagnose the entire application each time.

**Keep the performance targets. Change the measurement method.**

- Use repeated samples and a matched baseline on the same host.
- Keep correctness, selection loss, scroll movement and missing actions as immediate failures.
- Distinguish a Chrome startup failure from an application assertion.
- Give confirmed flaky measurements an owner and an expiry date.
- Never relax a threshold merely to obtain a green result.

## 1.5. The required reading is too broad

The repository instructions themselves are not especially large. Their combined dependencies are.

| Document | Size |
|---|---:|
| `AGENTS.md` | 7.3 KB |
| `CLAUDE.md` | 0.4 KB |
| `STATE.md` | 2.3 KB |
| `docs/LESSONS.md` | 12.9 KB |
| ADR 0066 | 8.3 KB |
| ADR 0067 | 2.9 KB |
| Calm execution plan | 28.6 KB |
| Calm handoff | 20.5 KB |
| Workspace B execution protocol | 5.9 KB |
| Workspace B proof specification | 9.2 KB |
| Workspace B kickoffs | 18.5 KB |
| **Combined** | **116.8 KB** |

That is approximately 28,000 to 35,000 tokens if loaded in full, before the source code, research ledgers, earlier ADRs or screenshots.

The Workspace B protocol already asks for targeted reading in places. That is good. The repeated cross-references still make it easy for an agent to load far more than needed.

The worst rule is `AGENTS.md` rule 9 requiring every session to read all 40 lessons.

A Mac composer change does not need detailed lessons about benchmark isolation, Claude account refresh, voice transcription, iPhone lock-screen polling and shell command safety all at once.

Keep a small universal safety set. Load relevant lessons by area. Make the same change to plans and handoffs.

Also, [task.md](task.md) is historical scaffolding. It contains superseded instructions about the original project, paid Gemini configuration and prohibiting commits. It should be explicitly marked historical and excluded from routine startup.

## 1.6. You have too many places recording the same progress

In fifteen PRs:

- Nine changed `STATE.md`.
- Eight changed the state archive.
- Five changed the Calm execution plan.
- Five changed the Calm research ledger.
- Four changed the auto-run execution plan.

The problem is already visible in the current checkout.

The Calm execution plan introduction says slices 01 and 04 are implemented and 05 is next. Later in the same file, 05 is marked implemented. `STATE.md` says 06 is in flight.

#267 has separate commits `6f77299` and `17740c4` to bring `STATE.md` under its cap, followed by a lesson commit about measuring the cap.

The repository already contains [boundStateSummary](packages/core/src/store/repoHubStore.ts#L218), which handles this mechanically, with tests.

And [ADR 0062](docs/adr/0062-engineering-at-scale.md) already proposes a single writer and per-session handoffs.

**You have already designed the right solution. The remaining problem is adoption.**

I would use one authoritative plan row per slice, one PR receipt and a generated bounded handoff. Stop manually rewriting the same result in three places.

## 1.7. Verification is duplicated, but it is not your largest quota cost

The current workflow is:

1. Run focused unit or browser tests during implementation.
2. Run the five full local checks.
3. Run any additional custom scripts and native rehearsals.
4. Run the five checks in PR CI.
5. Run the same checks on a push to main.

Auto-Runs add another verification pass after integration and have independent proof and review requirements.

There are valid reasons for much of this. Local environments and Linux CI differ. Main can advance during a PR. Real Apple UI cannot be tested by the Ubuntu workflow.

But the mandatory full local pass on every change, including documents, is excessive.

The existing check wrapper is already efficient in terms of successful output. It streams full logs into a file, returns a short summary and stops after failure.

**Keep the wrapper. Give it better selection, diagnostics and classifications.**

## 1.8. The session boundary is sometimes wrong

The original Calm plan has 21 slices. Workspace B replaces six with twelve, bringing the effective plan to 27 PR-sized boundaries.

Some deserve independent reviews. Others repeat the same reading, fixtures, proof and setup costs.

You already made an excellent adjustment by allowing slices 04, 05 and 06 in the same session with separate PRs and stop conditions. The personal Claude records confirm that #267 and #271 shared a session.

Use that pattern more often where ownership, context and model are stable.

The opposite problem is visible in #272. A single PR introduced substantial server logic, UI, actions, tests, fixtures, evidence and merge-related behavior. It added 3,031 lines and required 1.38 million characters of tool output on the observed branch.

I would separate a change like that at its behavioral contracts, particularly where user authorization or merge behavior changes.

---

# 2. What the last 15 PRs actually show

I used Git history at `e572f17`, the merged tip when the audit began, and the GitHub REST API for original PR commits, workflow runs, attempts, job steps, logs and repository rules. #273 merged while I was auditing. I kept the initial sample fixed.

## Diff composition

Numbers are added lines. The deletion column is separate so that removing old functionality does not look like newly written code. Binary screenshots have no meaningful line count.

| PR | Product | Tests | QA | Docs | Proof¹ | Deleted | Commits | PR CI² |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| [258](https://github.com/kljajic-luka/luka-hub/pull/258) Calm handoff | 0 | 0 | 0 | 213 | 0 | 2 | 1 | 5:19 |
| [259](https://github.com/kljajic-luka/luka-hub/pull/259) UX research | 0 | 0 | 0 | 1,463 | 0 | 0 | 1 | 5:44 |
| [260](https://github.com/kljajic-luka/luka-hub/pull/260) Calm decisions | 0 | 0 | 0 | 337 | 0 | 46 | 1 | 5:32 |
| [261](https://github.com/kljajic-luka/luka-hub/pull/261) Calm rollback | 183 | 94 | 451 | 25 | 0 | 37 | 3 | 5:23 |
| [262](https://github.com/kljajic-luka/luka-hub/pull/262) Auto-run hardening | 410 | 443 | 0 | 0 | 0 | 118 | 2 | 5:40 |
| [263](https://github.com/kljajic-luka/luka-hub/pull/263) Endings | 1,404 | 1,064 | 495 | 8 | 0 | 316 | 7 | 5:30 |
| [264](https://github.com/kljajic-luka/luka-hub/pull/264) Dispatcher | 950 | 796 | 43 | 11 | 0 | 111 | 1 | 5:50 |
| [265](https://github.com/kljajic-luka/luka-hub/pull/265) Shutdown fix | 35 | 111 | 0 | 2 | 0 | 22 | 1 | 6:34 |
| [266](https://github.com/kljajic-luka/luka-hub/pull/266) Image preparation | 2,414 | 1,014 | 479 | 10 | 0 | 336 | 11 | 5:28 |
| [267](https://github.com/kljajic-luka/luka-hub/pull/267) Title bar | 483 | 66 | 374 | 1,248 | 0 | 29 | 8 | 6:43 |
| [268](https://github.com/kljajic-luka/luka-hub/pull/268) Claude images | 1,812 | 1,559 | 639 | 8 | 0 | 204 | 8 | 6:54 |
| [269](https://github.com/kljajic-luka/luka-hub/pull/269) Workspace B | 0 | 0 | 55 | 2,344 | 1,100 | 3 | 2 | 6:40 |
| [270](https://github.com/kljajic-luka/luka-hub/pull/270) Auto-run card | 2,088 | 540 | 688 | 71 | 0 | 4,700 | 6 | 6:16 |
| [271](https://github.com/kljajic-luka/luka-hub/pull/271) Composer | 725 | 92 | 522 | 45 | 0 | 209 | 7 | 8:59 |
| [272](https://github.com/kljajic-luka/luka-hub/pull/272) Job page | 1,683 | 625 | 651 | 72 | 0 | 444 | 5 | 9:14 |
| **Total** | **12,187** | **6,404** | **4,397** | **5,857** | **1,100** | **6,577** | **64** | **95:46** |

¹ Explicit machine-generated proof files identified by purpose, including measurements, checksums, gallery and patch material. Design HTML belongs to reference documentation. Additional screenshot proof hosted on the gallery branch is outside the main diff.

² Duration of the final successful `verify` job, excluding queue time and previous attempts.

### Overall composition

```text
Product code      40.7%  ████████████████████
Tests             21.4%  ███████████
QA infrastructure 14.7%  ███████
Documentation     19.6%  ██████████
Generated proof    3.7%  ██
```

Removing the four documentation-led PRs, product code accounts for almost exactly **50% of additions**.

For a system that controls agents, GitHub, personal credentials, private attachments and automatic execution, a substantial test investment is reasonable.

I would not introduce a maximum test-to-code ratio.

#265 is an excellent counterexample. It changed 35 product lines and added 111 test lines. Its regression tests demonstrated that shutdown parked jobs incorrectly and that Start could run a different agent from the one selected. Those tests are worth keeping.

#270 is another counterexample. Its large diff removed 4,700 lines, including obsolete UI and test infrastructure. Overall it made the repository smaller.

## How much work was spent repairing checks?

The 15 PRs contain 64 original commits before squash merging.

I could identify:

- Two explicit state-cap repair commits in #267.
- A rehearsal correction in #263.
- Multiple behavior and fixture fixes in #266.
- A visual alignment correction in #271.
- Several merges from main and a reconciliation commit in #269.
- **Zero commits conclusively attributable to a failed GitHub Actions check in this sample.**

That last result matters.

The one PR CI failure I found passed on the same commit after a rerun. Most expensive check-related work appears to happen before publication, where GitHub history cannot reveal every iteration.

Commit titles also substantially undercount local rework because agents often fix several issues before committing.

## CI performance

The workflow runs Node 22 on Ubuntu, installs dependencies, and runs all five checks sequentially.

| Stage | Median | Total across 15 successful PR jobs |
|---|---:|---:|
| Install | 4 s | 1m 07s |
| Typecheck | 19 s | 4m 43s |
| Lint | 13 s | 3m 12s |
| Vitest | 85 s | 20m 56s |
| Build | 6 s | 1m 23s |
| **Craft** | **226 s** | **61m 54s** |
| Entire job | **350 s** | **95m 46s** |

Craft consumed **64.6% of final PR CI execution time**.

Including additional attempts, cancellations and post-merge checks, the fifteen changes consumed approximately **215 runner minutes**.

The median PR job was 5m 50s. The final two reached roughly nine minutes. That is worrying, although this sample cannot isolate how much was caused by new tests and how much by runner performance.

GitHub's effective ruleset does require `verify`, squash merging, conversation resolution and linear history. It has strict freshness disabled and requires zero approving reviews.

That last detail affects the optimization plan. Removing post-merge checks immediately would leave a real integration gap.

[CI workflow](.github/workflows/ci.yml) · [ADR 0015](docs/adr/0015-github-source-control.md) · [ADR 0062](docs/adr/0062-engineering-at-scale.md)

---

# 3. Which checks earn their keep?

## The checks I would protect

| Check | Evidence of value | Decision |
|---|---|---|
| Regression tests that fail before a fix | #265 reproduced two real execution bugs | Keep mandatory |
| Draft, selection and queue retention | #261 exposed selection loss when using the palette | Keep |
| Native click testing | `LESSONS.md` records a macOS toolbar that looked correct but swallowed clicks | Keep when native overlap can change |
| Realistic event and fallback fixtures | Handoff lesson records a Claude event-shape mismatch missed by fake tests | Keep |
| Attachment privacy and transport tests | #268 checks stdin transport, resume behavior, secret holds and retry behavior | Keep |
| Keyboard, focus, contrast and reduced motion | Direct accessibility contracts, with multiple actual interaction paths | Keep |
| Full iPhone suite when native interactions change | Documented state leakage between tests | Keep |
| Independent Auto-Run proof and review | ADR 0065 records previously incorrect claims that problems were already fixed | Keep |
| Typecheck and lint | Cheap, deterministic, enforce boundaries and catch invalid edits | Keep |
| Research reference integrity | Prevents the decision record from claiming nonexistent implementations | Keep when relevant |

The strongest lesson in your own history is that the most valuable tests exercise **the actual behavior at a boundary**.

The real-engine Tidy rehearsal caught a discrepancy between the evaluated input and the app's real path. The native pinch test discovered that zooming could also open a craft note. The shutdown stress test found lost jobs.

These are excellent uses of engineering quota.

## Checks I would repair or demote

### Critical: Calm audit silently fails

[calmAudit.mjs](ops/qa/craft/calmAudit.mjs#L41) checks historical control counts using strict equality.

In all 11 applicable successful PR jobs I inspected, the first legacy Home sample reported:

```text
note calm-audit  browser run failed: legacy-home-1440-dark
48 !== 40
```

The assertion throws. The audit exits before completing the remaining matrix. [craft/config.mjs](ops/qa/craft/config.mjs) marks the check as report-only until slice 20.

Therefore CI is green even though the intended 24-sample measurement never completes.

Examples include [#261's run](https://github.com/kljajic-luka/luka-hub/actions/runs/49172096094) and [#272's run](https://github.com/kljajic-luka/luka-hub/actions/runs/49290566352).

#271 also explicitly reports a separate historical phone-count mismatch locally.

Other Craft accessibility checks still run. This failure affects the comprehensive Calm matrix.

**Fix:** Split historical reproduction, current accessibility, count measurement and rollout budgets into independent results.

- Historical reproduction runs against a pinned historical fixture and build.
- A baseline discrepancy never aborts current accessibility measurement.
- A missing expected sample fails the measurement-integrity check.
- Budget overruns remain advisory until their scheduled rollout.
- Accessibility violations remain visible and actionable.

Simply changing 40 to 48 would conceal the underlying problem.

### Critical: A misspelled test selection can be green

[checks.mjs](ops/qa/checks.mjs) filters unknown `--only` values out of the selection and then reports success when the list is empty.

[craft.mjs](ops/qa/craft.mjs#L51) similarly skips checks whose IDs are absent from the supplied list.

A typo can produce an apparently successful targeted run that exercised nothing useful.

Craft also records browser checks as passing with a “not run” message when Chrome is unavailable locally. CI handles missing Chrome more strictly.

**Fix:** Unknown identifiers must fail immediately. Zero executed tests must never count as success. Distinguish `passed`, `failed`, `skipped` and `unavailable`.

This becomes especially important if you adopt targeted verification.

### High: Gallery generation is not reliable proof of a successful test

[gallery.mjs](ops/qa/gallery.mjs) calls the screenshot tool with `--no-fail`. It can log a capture problem, retain partial results, generate a table and continue publishing.

[shots.mjs](ops/qa/shots.mjs#L463) already records console errors, HTTP errors, overflow, contrast and script failures.

The distinction is reasonable for collecting evidence of broken behavior. It becomes dangerous when a gallery is treated as a passed gate.

**Fix:** Always preserve failure evidence. Require a complete, successful manifest to label the change verified.

### High: `press` measures a narrow timing window

[craft.mjs](ops/qa/craft.mjs#L223) waits 160 ms after a mouse-down, then samples the release spring 40 ms after releasing it.

A delayed browser scheduler can miss the intermediate frame despite a correct animation.

The unit tests already check the prescribed timing tokens in [motion.test.ts](apps/web/test/motion.test.ts).

**Fix:** Verify the animation trajectory using animation frames or a controlled browser timeline. Preserve the real pointer press and keyboard-instant checks. Remove dependence on hitting one particular wall-clock instant.

### High: Live changes tests depend on scheduler luck

[liveChanges.test.ts](apps/server/test/liveChanges.test.ts#L161) uses actual file-system events followed by fixed sleeps and exact capture counts.

#272 reports one failure in the full run and one failure in five isolated attempts. #265 and #269 also report failures followed by successful repeats.

**Fix:** Separate the deterministic capture/coalescing policy from the operating system watcher integration. Await an observable revision or event with a bounded timeout. Keep a small real watcher test.

Do not make every failed watcher assertion pass by increasing every timeout.

### High: CI logs contain hundreds of ignored errors

I counted **411 occurrences** of the following message across the fifteen successful final PR jobs.

```text
change history recovery failed: Error: database is not open
```

[server.ts](apps/server/src/server.ts#L961) starts recovery asynchronously.

The likely explanation is test teardown racing work that has not finished. I did not establish whether the same lifecycle issue affects production.

**Fix:** Make recovery completion or cancellation observable and await it during teardown. Investigate unexpected asynchronous errors before allowing the suite to normalize them as noise.

### Upcoming conflict: Local Inter versus the webfont rule

ADR 0067 expressly permits bundled local Inter for Workspace B.

The current [webfontsInPage](ops/qa/craft/browser.mjs#L68) check rejects matching font resource requests without distinguishing approved bundled assets from external requests.

This is a foreseeable false alarm.

Amend the check with the implementation to permit specifically approved local assets and retain the external-font prohibition.

---

# 4. Slop audit

I found real low-value material. I did not find evidence that the bulk of the tests are fabricated assertions or that the product is dominated by generic AI-generated scaffolding.

The more common problem is **useful engineering repeated beyond its marginal value**.

| Finding | File or evidence | Action |
|---|---|---|
| Unused web API wrappers | `apps/web/src/api.ts:1853,1947,1988` | Delete after confirming they have no external consumers |
| Unused extractor abstraction | `apps/server/src/handoff/types.ts:111` | Delete if there is no intentional public extension point |
| Unused exported constants | `apps/server/src/autoRun/lanes.ts:28`, `findings.ts:22`, `proof.ts:61` | Remove or use as the actual source of truth |
| Tests repeating literal labels | `apps/web/test/autoRun.test.ts:38,132` | Rewrite around behavior |
| Mock-driven CI repair scenario | `apps/server/test/autoRunDispatcher.test.ts:454` | Strengthen |
| Duplicate browser setup | `ops/qa/craft/calmTitleBar.mjs:27`, `calmMessageBar.mjs:71` | Share the common mechanics |
| Repeated threshold matrices | `usageWarning.test.ts`, `calmTitleBar.mjs` | Keep exhaustive unit cases, reduce duplicated browser permutations |
| Repeated proof | #261, #267 and gallery branch | Reduce routine evidence |
| Redundant status prose | Calm plan, Workspace B session list, STATE, archives | Generate or consolidate |
| Historical task instructions | `task.md` | Archive or prominently mark historical |
| Valuable complex fixtures | Attachment transport, restart, rollback and failover tests | Leave |

### Dead code

The following identifiers had no other tracked references in my search:

```text
discardAutoRun
declineFinding
fetchAutoRunOutcomes
NoopDeterministicExtractor
AUTO_CHAIN
TOMBSTONES
PROOF_FILE_NAME
```

In #270, the previous supervisor components were removed along with their calls to `discardAutoRun` and `declineFinding`. The client wrappers remain.

The `NoopDeterministicExtractor` class has a method that returns an empty array. I found no consumer.

These are credible cleanup candidates. A repository-wide reference search cannot establish every possible external or dynamic consumer, so delete them alongside related work after checking that boundary.

Do not launch a general cleanup campaign just to remove a few dozen lines.

### Tests that restate the implementation

[autoRun.test.ts](apps/web/test/autoRun.test.ts#L132) asserts that four verdict labels equal a literal array. The source contains the same four literal labels.

It would still pass if clicking a label submitted the wrong verdict.

Replace it with a test that establishes the mapping between the visible choice and the submitted value. Keep a literal copy assertion only when that wording is itself a defined product contract.

The two `foundLine` assertions around line 38 have limited value in isolation. They are harmless, but I would avoid paying an agent to write separate tests for every trivial formatting helper.

### Tests that trust their own mocks too much

The [CI repair test](apps/server/test/autoRunDispatcher.test.ts#L454) makes the fake GitHub API return failure twice and success on the third observation.

It verifies that repair records were made. It does not establish that GitHub became green because a corrected commit was pushed.

A stronger fixture would keep the original SHA red until the code submits a different head and would bind the green result to that head.

This is especially valuable for a system capable of merging work automatically.

### Duplicated fixture machinery

The Calm title-bar and message-bar scripts both create a browser page, choose a viewport and theme, inject preferences, open the sample thread, wait for elements and settle the UI.

Those functions also differ in their storage initialization. That is exactly the kind of discrepancy that has already caused failures in `docs/LESSONS.md`.

The existing `openThread.mjs`, `fixtures.mjs`, `calm.mjs` and CDP helpers are good foundations. Extend them with a common initialized Calm fixture and small action helpers.

Avoid introducing a new testing framework or a general-purpose UI scenario language.

### Screenshot proof

#261 embeds 50 images in its PR body. #267 embeds 16. #270 reports 28 picture captures.

I checked the separate gallery branch. Four of #261's 24 matching before/after pairs are byte-identical. Four of #267's 16 matching pairs are also byte-identical.

That does prove some unchanged behavior, but it adds little to a human review once the machine has established equality.

I cannot determine who opened the remaining images. GitHub does not provide that evidence here.

I also found no conventional Vitest snapshot assertion usage in the scanned TypeScript test suites. Your problem is screenshot volume and evidence maintenance, rather than snapshot-test proliferation.

**Keep the approved design assets.** They are meaningful inputs to future sessions. Reduce the generated evidence that nobody is specifically responsible for evaluating.

---

# 5. What current practice suggests

I looked for advice with demonstrated engineering experience behind it. Some of the public examples run at a scale and budget very different from yours.

## Anthropic

| Source | Relevant practice | Application here |
|---|---|---|
| [Claude Code best practices](https://code.claude.com/docs/en/best-practices) | Keep persistent instructions short, provide verification criteria and scope reviews carefully | Shorten universal rules and provide exact acceptance scenarios |
| [How Claude Code works](https://code.claude.com/docs/en/how-claude-code-works) | Context includes tool output, conversation, instructions and loaded resources | Reduce investigation output and load specialized material on demand |
| [Managing costs](https://code.claude.com/docs/en/costs) | Monitor context and choose models and workflows proportionate to the task | Measure usage per PR and try lower effort on routine slices |
| [Prompt caching](https://code.claude.com/docs/en/prompt-caching) | Stable request prefixes improve reuse | Keep standing instructions stable and append task-specific material |
| [Claude memory](https://code.claude.com/docs/en/memory) | Instruction hierarchy and scoped project guidance | Keep shared essentials at the root and load specialist guidance selectively |
| [Effective context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) | Select high-signal context and design efficient tools | Use a concise repository map and bounded diagnostic output |
| [Building a C compiler with parallel Claudes](https://www.anthropic.com/research/building-c-compiler) | Agents need concise feedback, targeted tests and independent correctness references | Reuse deterministic fixtures and prevent unbounded test loops |

One particularly relevant point in Anthropic's guidance is that open-ended reviewers tend to find things to change. Unrestricted review can produce extra abstractions and unrealistic tests.

That matches your concern about slop.

I would ask a reviewer to identify reproducible correctness, safety or contract failures only. Require evidence for every proposed change.

**Hooks and skills:** Skills are appropriate for loading specialized QA instructions. Deterministic hooks can be useful for mandatory checks, but [ADR 0042](docs/adr/0042-personal-second-brain-decisions.md) already records problems with duplicate context injection and guarded hooks. Do not add a new universal Claude hook without checking the existing adapter. A repository command works across all your engines.

**Plan mode:** Use it when the solution is uncertain or changes an architectural boundary. Your approved Calm kickoffs already contain plans. Paying another premium planning pass to rediscover those decisions is unnecessary.

## OpenAI and Codex

- [Codex AGENTS.md guidance](https://developers.openai.com/codex/guides/agents-md/) documents how instructions are discovered and combined. This supports a concise shared entry point and scoped guidance.
- [Codex subagents](https://developers.openai.com/codex/subagents/) explicitly acknowledges that additional agents consume additional model and tool work. They can improve isolation while increasing aggregate quota.
- [Codex usage and pricing](https://developers.openai.com/codex/pricing/) explains that usage depends on model and task complexity. There is no universal conversion from lines changed to subscription consumption.
- [OpenAI's harness engineering report](https://openai.com/index/harness-engineering/) describes an agent-written repository where a compact agent instruction file points to deeper repository knowledge, while architectural constraints and verification are enforced mechanically.

OpenAI's experience is particularly relevant because its engineering team encountered the same temptation to grow a giant instruction manual.

The part I would adopt is the compact navigation and executable constraints. I would defer continuous background code-cleanup agents until there is evidence they save more quota than they consume.

## Teams shipping agent-written code

**Stripe's Minions** combine deterministic operations with model-guided work. They use targeted linting and tightly bounded CI repair cycles. Their [technical implementation](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2) is probably the closest public match to your desired workflow.

Adopt the bounded repair loop and mechanical handling of routine operations. Stripe's infrastructure investment would be excessive here.

**[StrongDM's Software Factory](https://factory.strongdm.ai/)** uses independent end-to-end scenarios to evaluate generated implementations. The useful idea for you is to keep some acceptance scenarios outside the implementation agent's control.

Your existing Auto-Run frozen proof is already a version of this approach.

I would retain human oversight for risky changes despite StrongDM's more autonomous model. Their results are a first-party account, not proof that removing human review is safe for Luka Hub.

## Testing practice

- [Vitest's CLI documentation](https://vitest.dev/guide/cli.html) supports affected-file testing through `--changed` and `related`. Static dependency discovery has limitations, particularly for dynamic dependencies.
- [Martin Fowler's deployment pipeline](https://martinfowler.com/bliki/DeploymentPipeline.html) explains the rationale for fast feedback followed by comprehensive verification.
- [Fowler on nondeterministic tests](https://martinfowler.com/articles/nonDeterminism.html) recommends controlling quarantine so unreliable tests cannot quietly accumulate.
- [Google's testing guidance](https://testing.googleblog.com/2021/03/test-flakiness-one-of-main-challenges.html) discusses synchronization, isolation and avoiding arbitrary timing delays.
- [Spotify's flakiness investigation](https://engineering.atspotify.com/2019/11/test-flakiness-methods-for-identifying-and-dealing-with-flaky-tests) provides practical experience measuring and handling inconsistent tests.

These practices are well established. Their precise savings in this repository remain unmeasured.

---

# 6. The leaner rules I recommend

These are proposed replacements only. I have changed nothing.

## 6.1. AGENTS.md

I would keep the account, authority and safety boundaries intact. Replace the procedural parts with a much shorter set of operational rules.

### Reading

**Before**

> Read `docs/LESSONS.md` at session start and follow it.

**After**

> Read the current task, relevant handoff and safety rules. Search lessons and decision ledgers for the affected area. Load the applicable ADR sections, implementation and tests. Avoid rereading unchanged material already in context. Historical plans are references unless the kickoff explicitly activates them.

### Verification

**Before**

> Before pushing, run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run craft`.

**After**

> During implementation, run the smallest check that can disprove the change. Before pushing, run the repository's affected-check command. It must include relevant regression, contract and UI checks. Unknown scope falls back to full verification. GitHub verifies the integration candidate before merge. Changes to credentials, permissions, privacy, persistence, execution or merge logic require full verification and their applicable safety checks.

### Proof

**Before**

> Include checks and proof in the PR. UI changes must include the published gallery table.

**After**

> Demonstrate the changed behavior. A bug fix includes a regression that fails before the fix or an explanation of why reproduction is unavailable. Visual changes include a compact comparison of the affected surface. Motion changes include a recording. Report missing device coverage. Reuse existing fixtures and scenarios. Add permanent infrastructure only for a distinct recurring risk.

### Documentation and handoff

**Before**

> Update STATE.md at the end of a work session. Update the plan, archive and relevant ledgers.

**After**

> Record the result once in the authoritative plan or session receipt. Update affected ledger dispositions and significant architectural decisions. Generate the bounded shared handoff and archive mechanically. Add a lesson only when an incident reveals a reusable rule.

### Merging

**Before**

> Enable auto-merge immediately. Do not poll CI.

This conflicts in practice with the lesson requiring agents to watch until the PR actually merges.

**After**

> For eligible PRs, enable auto-merge and register a completion watcher. Verify mergeability immediately. Sleep until GitHub reports a state change or timeout. Diagnose a failure once before repairing. Never report a PR as merged until GitHub confirms its merged state. Preserve explicit review gates and all existing authorization rules.

This resolves the conflict without requiring continuous agent supervision.

## 6.2. CLAUDE.md

`CLAUDE.md` is already short. There is almost nothing to save here.

I would reduce it to the following, provided the full account rule remains in `AGENTS.md`.

```markdown
@AGENTS.md

Use Luka's personal Claude profile only.
Follow the shared verification and handoff policy.
```

Preserve the first line. [repoHubStore.test.ts](packages/core/test/repoHubStore.test.ts#L114) checks it.

## 6.3. Shared checks for UI slices

Your existing blanket proof instruction is the rule I would change most aggressively.

### Before

> Capture before and after at Mac 1440×900 and iPhone 390×844, dark first. Check light, text selection, keyboard, VoiceOver, Reduce Motion and contrast. Record motion. Open the images and inspect the actual frames.

### After

> Classify the affected surfaces and risks before implementation. Reuse the shared fixtures. Verify the changed interaction and its nearest regression paths.
>
> - Visual layout changes require before and after on affected surfaces, dark and light checks, and a smoke check on the unchanged surface.
> - Shared styling, layout primitives and responsive changes require both viewport classes.
> - Interaction changes require keyboard, focus, accessible name and applicable touch checks.
> - Motion changes require reduced motion, interruption and a recording of the affected interaction.
> - Native boundary changes require a real shell interaction check. Simulator evidence must be identified as such.
> - Changes affecting drafts, selection, approvals, agent choice, delivery or rollback require the corresponding retention and recovery scenarios.
> - Reuse the full cross-device acceptance matrix at integration milestones and before rollout. A missing required check blocks completion.

That keeps meaningful coverage while removing irrelevant evidence work from individual slices.

## 6.4. CI

### Before

```text
All PRs and every push to main
  install
  typecheck
  lint
  full Vitest
  build
  full Craft
```

### Proposed first stage

```text
Every PR
  classify affected files
  validate required checks exist

Documentation-only changes
  documentation integrity
  state and lessons limits
  ledgers and referenced files
  relevant design-package verification

Product and verification changes
  typecheck
  lint
  full Vitest
  build
  full Craft

All changes
  required verify result
```

A genuine documentation-only change must exclude runtime prompts, executable examples, fixtures, workflow changes, QA scripts, manifests and design verification code unless separately verified.

Keep `verify` running on every PR. Perform classification inside the workflow so a required status is always produced.

The first stage should retain the existing main verification for product changes.

### Proposed second stage, after measurement

```text
Ordinary PR development
  affected local tests and fast checks

Proposed integration result
  full verification
  applicable native and contract evidence

Merged main
  reuse exact verified integration evidence when valid
  otherwise run full verification
```

This aligns with ADR 0062.

Your current GitHub configuration does not guarantee an exact verified integration result after main advances. Do not remove the post-merge protection until that is solved.

### Potential CI saving

The four documentation-led PRs alone consumed approximately 23 minutes of successful final PR CI. Their browser gate consumed about 14 minutes.

A similar amount of work occurred after merging. #269 also had extra attempts.

A reliable documentation path would save a useful amount of runner time immediately. The bigger quota benefit would be eliminating unrelated browser and watcher investigations.

---

# 7. The recommended session workflow

## Stage A. Kickoff

The agent receives a small task description containing:

- The intended user-visible outcome.
- The relevant decision IDs.
- The ownership boundary.
- The acceptance and stop conditions.
- Applicable models and existing authorization boundaries.

A machine-generated context index should provide relevant files, tests and current status.

A routine implementation should not begin with a general audit of the entire repository.

For example, a future Calm reply slice could start with:

```text
Implement Calm 06 under ADR 0066.

Scope
Finished reply metadata, Copy, More and Hand off.
Keep the existing feature flag and rollback.

Read
The 06 acceptance criteria and relevant ledger rows.
The current finished-reply components and existing
focus-ring, changes-review and stream-shift scenarios.

Prove
Older actions remain keyboard reachable.
Text selection and reading position survive updates.
Files and Hand off remain reachable.
iPhone actions retain 44 pt targets.

Reuse existing QA helpers.
Stop on lost access, lost selection or displaced reading.
Run affected verification and the required merge workflow.
Report the visual comparison and any unverified device behavior.
```

No new design decisions are implied by that example.

## Stage B. Choose the model once

| Work | Recommended allocation |
|---|---|
| Git operations, counts, logs, PR formatting, evidence collection | Plain scripts |
| Narrow maintenance, simple test cases, documentation corrections | Smaller available model or lower effort |
| Ordinary implementation with a settled contract | Standard coding model, medium effort where supported |
| Concurrency, authorization, privacy, state recovery, difficult native interactions | Strongest suitable model, high effort |
| Visual implementation requiring judgment | Your preferred visual model |
| Independent risk review | Fresh reviewer context when justified |

No account switching, automatic Codex selection or new paid APIs.

I would first benchmark lowering effort on straightforward slices while preserving the same model. That isolates the effect and avoids attributing differences to a completely different model.

## Stage C. Implement and check incrementally

An affected-check selector can be a small Node script built around Git, Vitest and your existing Craft registry.

| Changed area | Local verification |
|---|---|
| Markdown and ledgers | Documentation integrity, caps and affected references |
| Pure utility | Direct tests and affected callers |
| Web component | Web typecheck, affected tests, relevant Craft scenarios |
| Shared CSS or motion | Static Craft checks, affected interaction checks, cross-surface smoke |
| Server endpoint | Server and core typecheck, endpoint and contract tests |
| Attachment or agent adapter | Transport, privacy, retry and compatibility tests |
| Native shell | Relevant native build and interaction suite |
| Auto-Run merge or permission code | Full verification, frozen proof and independent review |
| Unknown or cross-cutting scope | Full verification |

Use Vitest's affected-file support as an input to selection. Maintain explicit mappings for CSS, QA scripts, runtime data files, dynamically accessed code and native shells.

Initially keep CI comprehensive for product changes. Compare what the selector would have run with what the full suite actually caught.

## Stage D. Handle failures predictably

```text
Failure
  Capture the exact failing assertion and environment

  Deterministic application failure
    Reproduce, fix, rerun the affected check

  Known infrastructure failure
    Retry the failed operation once

  Timing-sensitive failure
    Compare repeated samples with the base

  Unknown failure
    Investigate once with focused diagnostics
    Escalate if still unresolved
```

Never send a premium model into a fresh repository-wide investigation because Chrome failed to start.

The existing [Auto-Run runner](apps/server/src/autoRun/runner.ts#L2857) already limits CI repairs to two. Good.

Its repair path currently obtains `gh pr checks` output, which can provide a check status without the actionable assertion. Improve that path by retrieving the failed step's relevant log excerpt and classifying it before spending a repair turn.

That is a small, high-value improvement.

## Stage E. Keep proof compact

For an ordinary UI PR, I would expect:

- One clear statement of the behavior that changed.
- One meaningful before/after comparison.
- One additional comparison if the second platform changed materially.
- One recording for motion or streaming changes.
- A short list of exercised contracts.
- The verification result and explicit gaps.

The full gallery may remain available behind one link when justified. The PR should show the evidence a reviewer actually needs to make a decision.

For nonvisual changes, no screenshot requirement.

## Stage F. Review only where it pays

| Risk | Review |
|---|---|
| Routine copy, styling or isolated helper | Automated verification and author self-review |
| Cross-component behavior or important user interaction | Focused independent review when the risk warrants it |
| Credentials, account selection, private data, destructive actions or merging | Independent review and applicable human approval |
| Autonomous agent changes | Preserve the existing proof and review rules |
| Explicit visual milestone | Luka reviews the comparison |

A second agent should receive the contract, diff and relevant test results. Avoid making it reconstruct the entire implementation session.

Its output should contain reproducible findings with severity, location and a failing scenario. Zero findings is a valid result.

## Stage G. Merge and hand off

The agent enables auto-merge where permitted, verifies mergeability and waits through a deterministic watcher. It resumes only if intervention is necessary.

After the actual merge, one writer updates the shared handoff from structured results.

This is the right place to build on the existing integration observer. A new orchestration framework would be unnecessary.

---

# 8. Rules I would explicitly preserve

I would treat the following as mandatory throughout this optimization.

**Personal data and account protection**

- Personal credentials only.
- No secret exposure, private notes or raw voice material sent to cloud engines.
- No silent account switching.
- No additional paid services without approval.
- Explicit engine authority and Codex selection.
- Scratch fixtures isolated from the daily hub and real home-directory configuration.

**Repository and execution safety**

- No direct changes to main.
- Required GitHub verification.
- Protected paths, bounded change policies and existing Auto-Run authorization.
- Independent autonomous review and frozen proof.
- Exact-head validation where required.
- Honest distinction between merged, pending and failed.
- No unapproved deployment or irreversible operation.

**Product quality**

- Draft, queue, selection and attachment preservation.
- Correct delivery to the intended project, thread, engine and account.
- Keyboard, touch, focus, contrast and assistive technology access.
- Reduced motion and truthful status.
- Real native checks at native boundaries.
- Rollback and rollout stop conditions, including the 14-day observation gate.
- Explicit human visual review milestones.
- Disclosure of unverified behavior.

**Shared knowledge**

- The bounded state file and archive.
- The lessons limit.
- Relevant ADRs and research ledger integrity.
- Existing rejection decisions and their reopening conditions.

The optimization changes how these are carried out.

---

# 9. Implementation plan

I would do this in four reversible slices.

## Slice 1. Make verification trustworthy

**Highest priority.**

- Separate historical Calm baseline discrepancies from the active accessibility matrix.
- Fail unknown or empty check selections.
- Correct skipped-browser reporting.
- Make gallery manifest failures explicit.
- Add a fast state, lesson and ledger preflight.
- Distinguish infrastructure errors from application failures.
- Investigate the asynchronous database recovery warnings.

**Stop condition:** No existing accessibility or safety coverage is lost, and every expected Calm sample either completes or produces an explicit failure.

Estimated quota impact by itself is modest. It makes the rest of the optimization safe.

## Slice 2. Reduce investigation and verification overhead

- Extend `checks.mjs` with affected-check selection.
- Return compact structured diagnostics.
- Add a small repository responsibility map.
- Share Calm page initialization, fixtures and interaction helpers.
- Run the proposed selector in observation mode against full verification.
- Establish a deterministic waiting and retry policy.

**Stop condition:** The selector misses a genuine failure that full verification detects. Correct the mapping before relying on it.

This is where I expect the largest direct savings.

## Slice 3. Simplify instructions and handoffs

- Replace blanket reading with targeted guidance.
- Introduce the risk-based proof policy.
- Remove repeated plan-status updates.
- Reuse the existing bounded state writer.
- Update the kickoff prompts and PR template together.
- Consolidate adjacent sessions where appropriate.

**Stop condition:** A fresh agent cannot identify its task, relevant decisions, verification obligations or current implementation status from the new instructions.

## Slice 4. Optimize model allocation and CI

> Built 2026-12-14. Measurements and decisions: [ADR 0069](../adr/0069-docs-only-ci-and-effort.md). The affected-check selector is still in observation.

- Benchmark lower effort on comparable routine work.
- Introduce the documentation-only CI path.
- Preserve full product verification.
- Measure the integration observer's agreement with actual GitHub results.
- Decide whether exact integration verification can eventually replace redundant main runs.

**Stop condition:** More escaped defects, more repair work, weaker integration evidence or lower first-pass acceptance.

I would leave autonomous architectural enforcement under ADR 0062's existing explicit approval requirement.

---

# 10. What I would measure before deciding

Your repository already has useful pieces of the measurement system. ADR 0057 and the usage ledger describe cache events, first-request tokens and cache-break causes.

Extend that existing instrumentation where appropriate rather than creating another analytics platform.

For each coding PR, collect the following locally.

| Metric | Why it matters |
|---|---|
| Model and effort | Compare equivalent tasks |
| Fresh input, cache writes, cache reads and output | Separate actual generation from reused context |
| Tool calls and returned text size | Identify investigation overhead |
| Check runs by category | Identify duplicated work |
| Failed check and classification | Distinguish defects from infrastructure |
| Repair turns | Attribute expensive rework |
| PR and integration wait time | Separate latency from quota |
| Proof artifacts and human review | Establish whether evidence is useful |
| Regressions within seven days | Protect quality |
| Reverts, lost drafts, access failures and account mistakes | Detect unacceptable outcomes |

Do not collect raw command payloads, prompts or transcript contents for this purpose.

### Proposed experiment

Use the next 20 comparable personal coding PRs.

- Establish the existing baseline for ten.
- Apply the lean workflow to ten.
- Compare medians within similar change types.
- Keep full product CI during the experiment.
- Investigate every missed regression individually.

My proposed success criteria are:

| Measure | Target |
|---|---:|
| Median model usage per comparable PR | At least 25% lower |
| Inspection output | 35% lower |
| Check-related repair turns | 50% lower |
| Routine proof-generation effort | 50% lower |
| Escaped material regressions | No increase |
| Privacy, approval or accessibility regressions | Zero |

Twenty PRs will provide directional evidence. It will not establish statistical certainty for rare defects.

## One optimization I would leave parked

Prompt-cache keep-alive.

Your own [agents usage ledger, AU06](docs/research/2026-12-12-agents-usage-auto-runs/ledger.md) already records approximately 1% input-side spend attributed to Claude idle expiry, with a reopening condition of 3% or more after the observation window.

The four observed branch records also show substantial cache reuse, with roughly 190 million cache-read tokens against 3.19 million cache-created tokens in their accumulated usage counters.

A large cached-token total does not mean equivalent fresh-input consumption. It reflects repeated use of long contexts. Those counters cannot be directly converted into subscription percentages.

Respect the existing decision. The better opportunity is reducing how much the agents need to read, generate and reconsider.

---

# 11. Limitations of this audit

I verified the repository rules, configurations, relevant implementation paths, Git history, PR descriptions and original commits, GitHub Actions durations and failures, gallery metadata, and available personal Claude session usage records.
