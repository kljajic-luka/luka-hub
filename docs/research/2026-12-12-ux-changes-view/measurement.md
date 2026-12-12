# Changes view, slice 1 measurement

12 December 2026 · Codex · [Approved plan](../../ideas/2026-12-12-changes-view-plan.md) · [ADR 0058](../../adr/0058-changes-review.md)

**Pass the measurement gate.** Recommend testing private frozen trees in slice 2. With 25 changed files totaling 1,024,000 bytes, frozen capture took 72.94 ms median and 148.62 ms p95. Live took 60.24 and 78.11 ms. Both fit 250 ms. The extra 71 ms at p95 bought a review that can expand an old row after another edit. Frozen body generation took 10.95 ms p95, live 45.42 ms. Production storage remains open. No shipping behavior changed.

## Reproduce

Run from an isolated checkout with Node 22, Python 3.9+, Git and Chrome. The recorded fixture source is `e5a13b0`, including the approved plan on top of `d2a49de`. Newer commits can change timings and fixture counts.

```sh
npm ci
npm run build
node --no-warnings ops/qa/changes/reproduce.mjs
python3 -B ops/qa/changes/verify.py
python3 ops/qa/changes/benchmark.py
```

The [browser probe](../../../ops/qa/changes/reproduce.mjs) asserts **known failures** so it can be rerun before cutover. It boots a new loopback QA Hub per case with inert agents and two linked worktrees from `ensureThreadWorktree`. It opens the real badge, records only metadata from actual responses and reads the rendered All tab after loading. The switch holds delivery of B’s status until the observation. No synthetic response data. Convert the assertions to agreement at cutover.

### One recorded run

The [response trace](trace.jsonl) records milliseconds from document start. A and B are different threads in the same project. Revisions are observed checkout HEADs. The existing responses have no comparison revision, index fingerprint or cache timestamp. Age bounds use the first status request start and response observation as the window for cache insertion, rounded to milliseconds. The original incident lacked a synchronized capture.

| Case and checkout | Response order and failing transition | Age of A’s status at sample | Rendered badge and All |
| --- | --- | --- | --- |
| Commit, A `bf846a6` to `484970f` | Dirty status 289. External commit, independently clean. Status still dirty 568. Disk and index both 905, each with one cached file and **zero patch bytes**. Sample 925. | 636 to 656 ms | 1 file +1 −0 beside “No changes” |
| Switch, A and B `35add82` | A dirty 207. B clean 558 held. B index 1233 and disk 1253 both empty. Sample 1296, then release B status in the same millisecond. Badge disappears. | 1,089 to 1,102 ms | A’s 1 file +1 −0 beside B’s “No changes” |
| Cancellation, A `aeabdcb` | Stage a one-line replacement, restore original on disk. Net Git diff empty. Status 210, disk 865 and index 866. Sample 882. | 672 to 686 ms | 1 file +2 −2 beside two rows for the same path, each +1 −1 |
| New file, A `55cbb6c` | Write 15 LF-terminated lines. Status 197, disk 851 and index 852. Sample 879. | 682 to 696 ms | 1 file +15 −0 beside one row +16 −0 |

[App](../../../apps/web/src/App.tsx) keeps status on same-workspace selection. [Status](../../../apps/server/src/git.ts) caches per real directory for three seconds and sums both staging sides. [ChangesReview](../../../apps/web/src/components/inspector/ChangesReview.tsx) ignores the summaries and parses two independently fetched patches. A terminal newline creates an extra synthetic addition in `getGitDiff`. The switch needs no cache collision. The cancellation and newline failures need no race. Shortening the TTL alone would leave all three.

## Measurement method

Mac mini, Apple M6 arm64, Git 2.56.1, Python 3.9.6. The [benchmark](../../../ops/qa/changes/benchmark.py) exports tracked Hub files excluding environment and private paths into a new local repository. It adds deterministic fixtures, creates a linked Hub checkout with 2,257 tracked paths and alternates which arm runs first. Each arm gets the same file bytes and edit sequence, a fresh worker and a private store outside the checkout. Cold means first measured comparison with fresh candidate state after fixture setup, including a prepared start for Dirty. No OS cache flush. Warm p50 and p95 use nearest ranks 15 and 29 of 30 per cell. All 496 comparisons include parsing, validation, reduction and compact JSON serialization. Fixture construction, independent checks, body reads and cleanup are separate.

- **Both** read HEAD, hash the actual index and fingerprint dirty paths including modes, sizes, change times and content before and after capture. Optional Git locks are disabled. Initialize a private index from HEAD, diff with NUL-delimited raw and numstat records, 50% rename detection and Myers, with external diff, text conversion and color disabled. Reject divergent records. A first attempt using a copied index missed changes, including 751 rows for 1,000 expected in a smoke run. Those timings were discarded. Never infer a trustworthy index from a byte copy alone.
- **Frozen** adds the eligible paths into a temporary index backed by a private object directory with the disposable Git objects as a read-only alternate. Write a tree and compare immutable sides. **Live** uses intent-to-add in its private index to include new files in the same named-base diff. Revalidate the version before and after a requested body. Both freeze dirty boundaries. No per-file Git process for new files.
- **Ordinary** replaces all lines in 1, 25, 250 or 1,000 files. First 25 are 40 KiB each, remaining files 1,040 bytes. Rewrite one file with different same-size content per iteration. **New** adds 1,000 nested 1,040-byte files. **Huge** keeps one 8,388,560-byte new file unchanged, counts all 104,857 additions and explicitly declines its body. **Dirty** starts with 25 changed files and one new file, then changes only one. **Race** rewrites one of 25 after diff and before validation on every first attempt. Both discarded the old result and settled on one retry in all 31 trials each.
- **Resources** include worker and child CPU per capture. RSS is separate high-water marks for the worker and its Git children over the workload, including fixture generation and verification. Do not add the peaks. Git counts are direct capture invocations, including retries. Git bytes are stdin plus stdout payloads. JSON is an uncompressed prototype summary. All byte measurements are local. The body is one requested file, including validation and independent hunk counting, without rendering.

### Time and memory

All times in ms. Pairs are p50 / p95 except RSS, which shows worker / Git in MiB.

| Case | Arm | Cold | Warm capture | CPU | Warm body | RSS |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | frozen | 155.94 | 155.48 / 180.11 | 152.76 / 178.48 | 6.19 / 7.47 | 21.5 / 10.6 |
| 1 | live | 235.75 | 55.73 / 97.06 | 56.07 / 91.71 | 36.35 / 65.04 | 21.8 / 16.6 |
| 25 | frozen | 87.3 | 72.94 / 148.62 | 72.96 / 118.15 | 5.76 / 10.95 | 20.7 / 9.5 |
| 25 | live | 261.7 | 60.24 / 78.11 | 62.89 / 74.01 | 36.31 / 45.42 | 20.8 / 16.4 |
| 250 | frozen | 204.61 | 131.32 / 163.31 | 129.42 / 164.05 | 5.95 / 7.27 | 22.1 / 9.5 |
| 250 | live | 847.95 | 108.41 / 166.45 | 111.46 / 167.97 | 65.97 / 100.85 | 22.3 / 18.2 |
| 1000 | frozen | 612.68 | 316.46 / 374.18 | 316.23 / 373.65 | 6.8 / 9.78 | 22.8 / 10.0 |
| 1000 | live | 535.82 | 258.61 / 306.22 | 264.26 / 312.73 | 149.53 / 231.15 | 22.8 / 30.9 |
| new | frozen | 528.63 | 294.97 / 365.04 | 298.66 / 354.65 | 6.26 / 10.54 | 23.0 / 9.8 |
| new | live | 735.36 | 189.09 / 257.85 | 196.12 / 264.5 | 118.16 / 153.57 | 23.0 / 17.0 |
| huge | frozen | 147.99 | 87.23 / 90.71 | 85.54 / 87.92 | Oversized | 58.7 / 26.3 |
| huge | live | 278.67 | 79.47 / 108.78 | 80.86 / 103.47 | Oversized | 55.3 / 30.1 |
| dirty | frozen | 67.75 | 65.1 / 69.78 | 63.91 / 69.64 | 5.43 / 6.29 | 21.6 / 9.5 |
| dirty | live | 265.83 | 65.77 / 90.09 | 69.4 / 94.6 | 43.05 / 61.06 | 21.7 / 16.4 |
| race | frozen | 181.27 | 165.54 / 235.5 | 162.56 / 203.72 | 5.86 / 9.26 | 20.7 / 9.5 |
| race | live | 359.11 | 133.92 / 147.23 | 138.28 / 149.45 | 43.8 / 48.94 | 21.9 / 16.5 |

### Transfer and storage

Git and JSON columns are for the last warm capture. Storage is logical private file bytes after first capture, after all 31, after collecting with pins, and after release. Keep first and latest frozen targets plus any dirty baseline. Delete the scratch index on collection. The live arm has no retained target. Shared objects already in the fixture repository are excluded.

| Case | Arm | Git calls | Git bytes | JSON bytes | First | End | Pinned | Released |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | frozen | 8 | 286 | 332 | 271411 | 1747639 | 98400 | 0 |
| 1 | live | 7 | 245 | 356 | 222172 | 222172 | 0 | 0 |
| 25 | frozen | 8 | 4273 | 1855 | 859115 | 2335570 | 686110 | 0 |
| 25 | live | 7 | 4232 | 1879 | 222172 | 222172 | 0 | 0 |
| 250 | frozen | 8 | 42373 | 15881 | 994355 | 2470733 | 821347 | 0 |
| 250 | live | 7 | 42332 | 15905 | 222172 | 222172 | 0 | 0 |
| 1000 | frozen | 8 | 170623 | 63132 | 1445156 | 2921233 | 1272138 | 0 |
| 1000 | live | 7 | 170582 | 63156 | 222172 | 222172 | 0 | 0 |
| new | frozen | 8 | 204573 | 76053 | 959339 | 2442390 | 699340 | 0 |
| new | live | 7 | 204532 | 76077 | 310172 | 310172 | 0 | 0 |
| huge | frozen | 8 | 302 | 342 | 5198706 | 5198706 | 4976425 | 0 |
| huge | live | 7 | 261 | 366 | 222252 | 222252 | 0 | 0 |
| dirty | frozen | 8 | 1243 | 332 | 908477 | 2385788 | 735421 | 0 |
| dirty | live | 7 | 1202 | 356 | 859204 | 859204 | 636952 | 0 |
| race | frozen | 16 | 8546 | 1855 | 908347 | 3861239 | 686134 | 0 |
| race | live | 14 | 8464 | 1879 | 222172 | 222172 | 0 | 0 |

For 25 files the frozen store grew by 1,476,455 bytes over 30 rewrites, about 49 KB per revision. Collection left 686,110 bytes for two targets. Race churn reached 3,861,239 bytes. The unchanged huge input retained 4,976,425 bytes on its own. These results justify collecting superseded copies promptly. They cannot set a safe multi-thread production quota. The spike rejects inputs above 10 MiB per file or 32 MiB total, limits bodies to 1 MiB and checks the private store stayed below 64 MiB at batch end. Those are test bounds. Before persistence, enforce a hard admission budget including temporary writes, never evict required pins and measure concurrent open reviews plus seven-day archive churn.

## Regression results and limits

`node ops/qa/checks.mjs` passed typecheck, lint, 1,690 tests in 181 files, build and craft. Craft exercised the current overview, Changes review and batched comments. The characterization, benchmark and correctness scripts above ran separately.

- The [separate correctness run](../../../ops/qa/changes/verify.py) passed for each arm. A canceled staged replacement kept the staged path in metadata with zero net rows. The extended test exposed a frozen capture failure for a staged addition deleted from disk. Neither HEAD nor disk contains that path. The probe now retains the staging notice and skips that missing path when populating the private index. Both arms passed this case, a real tracked deletion, mixed edits to one line and an index-only restage with unchanged net rows. The fix affects only missing paths, absent from all timed workloads. A dirty tracked file and a 15-line new file were present at turn start. The existing handoff helper saw two dirty paths before commit and zero after. The frozen interval still had one +1 −1 row. Restoring the start removed that row. A second writer forced a retry. A rename with a tab and Unicode, binary, empty and mode-only rows survived. Ignored output stayed absent. An environment-like file, symlink and oversized input failed closed.
- Expected path sets, statuses and totals matched across the benchmark. Each sampled complete body matched its signed counts. Later same-count writes preserved the pinned frozen body byte for byte through collection. Live rejected the old version. Index hashes, refs and the checkout’s object inventory stayed unchanged across reads. Fixture edits and commits were deliberate. No source text or patches are recorded.
- The 1,000-file frozen p95 was 374 ms. Keep capture off the UI thread and reuse existing rows on open. The one-file frozen median was unexpectedly slower than 25. Workloads ran sequentially with filesystem caches and background load uncontrolled. A separate reverse-order run timed each Git command over 30 warm captures per size. The first workload (25) spent a median 61.64 ms per status call versus 9.85 ms for the second (1). There are two status calls per attempt. Order and index freshness may matter. The root cause remains open. The earlier 25-file run reached 124.68 ms frozen and 79.68 ms live at p95. Budget for variability.
- The disposable probe uses a synthetic path allowlist and ordinary Git settings. It does not establish safety for arbitrary repositories, ignored tracked secrets, filter drivers, sparse or conflicted indexes, symlink swaps, submodules or simultaneous checkout replacement. Verify independent object lifetime across user Git pruning, crash recovery, bounded streaming, continuous writes and lease expiry before rollout. Endpoint and client revision checks are still required. No physical iPhone, Tailscale, new UI paint, 500 ms edit-to-visible or long-session watcher measurements in this slice.

## Copy-ready slice 2 kickoff

```text
Work in kljajic-luka/luka-hub. Start from test/changes-s1-verify or its merged equivalent in a new isolated worktree. Read AGENTS.md, docs/LESSONS.md, STATE.md, docs/ideas/2026-12-12-changes-view-plan.md, ADR 0058 and docs/research/2026-12-12-ux-changes-view/measurement.md. Preserve every approved decision.

Implement slice 2 only, One Uncommitted view. Use the measured private frozen candidate for an isolated implementation and prove safe bounds and exact body identity before enabling it. Keep the existing path available until the replacement passes. No persistent history rollout. Resolve checkout identity on the server, fail closed on missing or changed worktrees, use one revision with net rows, separate staging, honest states and lazy exact bodies. Cut over badge, overview, list and commit drawer together. Preserve comments, Stage, Unstage, Revert, guarded eight-second Undo and existing write restrictions. Start folded. Keep the existing renderer. Leave the This thread default and lifecycle for slice 3.

Turn the four characterization cases into agreement tests. Check committed UI updates and animation frames through delayed and reversed responses, commits, same-count rewrites and thread switches. Require zero inconsistent frames, convergence to independent Git truth, no folded body requests, no mixed-hunk regressions and unchanged user index, refs and files on reads. Run node ops/qa/checks.mjs, update the ledger and STATE.md, report actual device and timing evidence, and stop at the slice 2 gate.
```
