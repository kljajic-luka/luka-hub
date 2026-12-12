# Changes view, slice 1 measurement

12 December 2026 · Codex · [Approved plan](../../ideas/2026-12-12-changes-view-plan.md) · [ADR 0058](../../adr/0058-changes-review.md)

**Pass the measurement gate.** Recommend testing private frozen trees in slice 2. With 25 changed files totaling 1,024,000 bytes, frozen capture took 75.43 ms median and 124.68 ms p95. Live took 63.97 and 79.68 ms. Both fit 250 ms. The extra 45 ms at p95 bought a review that can expand an old row after another edit. Frozen body generation took 8.54 ms p95, live 52.69 ms. Production storage remains open. No shipping behavior changed.

## Reproduce

Run from an isolated checkout with Node 22, Python 3.9+, Git and Chrome. The recorded source is `d2a5650`, including the approved plan on top of `d2a49de`. Newer commits can change timings and fixture counts.

```sh
npm ci
npm run build
node --no-warnings ops/qa/changes/reproduce.mjs
python3 -B ops/qa/changes/verify.py
python3 ops/qa/changes/benchmark.py
```

The [browser probe](../../../ops/qa/changes/reproduce.mjs) asserts **known failures** so it can be rerun before cutover. It boots a new loopback QA Hub per case with inert agents and two linked worktrees from `ensureThreadWorktree`. It opens the real badge, records only metadata from actual responses and reads the rendered All tab after loading. The switch holds delivery of B’s status until the observation. No synthetic response data. Convert the assertions to agreement at cutover.

### One recorded run

Times are milliseconds from document start. A and B are different threads in the same project. Revisions are observed checkout HEADs. The existing responses have no comparison revision, index fingerprint or cache timestamp. Age bounds use the first status request start and response observation as the window for cache insertion, rounded to milliseconds. The original incident lacked a synchronized capture.

| Case and checkout | Response order and failing transition | Age of A’s status at sample | Rendered badge and All |
| --- | --- | --- | --- |
| Commit, A `3569979` to `36368eb` | Dirty status 399. External commit, independently clean. Status still dirty 579. Disk and index both 915, each with one cached file and **zero patch bytes**. Sample 936. | 537 to 562 ms | 1 file +1 −0 beside “No changes” |
| Switch, A and B `42bf2e5` | A dirty 192. B clean 559 held. B index 1238 and disk 1259 both empty. Sample 1300, then release B status in the same millisecond. Badge disappears. | 1,108 to 1,121 ms | A’s 1 file +1 −0 beside B’s “No changes” |
| Cancellation, A `1b73bf5` | Stage a one-line replacement, restore original on disk. Net Git diff empty. Status 209, both patches 855. Sample 878. | 669 to 682 ms | 1 file +2 −2 beside two rows for the same path, each +1 −1 |
| New file, A `ee6ef91` | Write 15 LF-terminated lines. Status 196, disk and index 857. Sample 877. | 681 to 696 ms | 1 file +15 −0 beside one row +16 −0 |

[App](../../../apps/web/src/App.tsx) keeps status on same-workspace selection. [Status](../../../apps/server/src/git.ts) caches per real directory for three seconds and sums both staging sides. [ChangesReview](../../../apps/web/src/components/inspector/ChangesReview.tsx) ignores the summaries and parses two independently fetched patches. A terminal newline creates an extra synthetic addition in `getGitDiff`. The switch needs no cache collision. The cancellation and newline failures need no race. Shortening the TTL alone would leave all three.

## Measurement method

Mac mini, Apple M6 arm64, Git 2.56.1, Python 3.9.6. The [benchmark](../../../ops/qa/changes/benchmark.py) exports tracked Hub files excluding environment and private paths into a new local repository. It adds deterministic fixtures, creates a linked Hub checkout with 2,252 tracked paths and alternates which arm runs first. Each arm gets the same file bytes and edit sequence, a fresh worker and a private store outside the checkout. Cold means first measured comparison with fresh candidate state after fixture setup, including a prepared start for Dirty. No OS cache flush. Warm p50 and p95 use nearest ranks 15 and 29 of 30 per cell. All 496 comparisons include parsing, validation, reduction and compact JSON serialization. Fixture construction, independent checks, body reads and cleanup are separate.

- **Both** read HEAD, hash the actual index and fingerprint dirty paths including modes, sizes, change times and content before and after capture. Optional Git locks are disabled. Initialize a private index from HEAD, diff with NUL-delimited raw and numstat records, 50% rename detection and Myers, with external diff, text conversion and color disabled. Reject divergent records. A first attempt using a copied index missed changes, including 751 rows for 1,000 expected in a smoke run. Those timings were discarded. Never infer a trustworthy index from a byte copy alone.
- **Frozen** adds the eligible paths into a temporary index backed by a private object directory with the disposable Git objects as a read-only alternate. Write a tree and compare immutable sides. **Live** uses intent-to-add in its private index to include new files in the same named-base diff. Revalidate the version before and after a requested body. Both freeze dirty boundaries. No per-file Git process for new files.
- **Ordinary** replaces all lines in 1, 25, 250 or 1,000 files. First 25 are 40 KiB each, remaining files 1,040 bytes. Rewrite one file with different same-size content per iteration. **New** adds 1,000 nested 1,040-byte files. **Huge** keeps one 8,388,560-byte new file unchanged, counts all 104,857 additions and explicitly declines its body. **Dirty** starts with 25 changed files and one new file, then changes only one. **Race** rewrites one of 25 after diff and before validation on every first attempt. Both discarded the old result and settled on one retry in all 31 trials each.
- **Resources** include worker and child CPU per capture. RSS is separate high-water marks for the worker and its Git children over the workload, including fixture generation and verification. Do not add the peaks. Git counts are direct capture invocations, including retries. Git bytes are stdin plus stdout payloads. JSON is an uncompressed prototype summary. All byte measurements are local. The body is one requested file, including validation and independent hunk counting, without rendering.

### Time and memory

All times in ms. Pairs are p50 / p95 except RSS, which shows worker / Git in MiB.

| Case | Arm | Cold | Warm capture | CPU | Warm body | RSS |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | frozen | 157.14 | 155.37 / 187.66 | 153.28 / 181.81 | 5.95 / 8.34 | 21.6 / 10.6 |
| 1 | live | 232.93 | 46.02 / 52.28 | 48.0 / 55.75 | 29.01 / 35.95 | 21.7 / 16.5 |
| 25 | frozen | 90.5 | 75.43 / 124.68 | 74.5 / 105.46 | 5.44 / 8.54 | 21.8 / 9.5 |
| 25 | live | 269.97 | 63.97 / 79.68 | 67.18 / 80.02 | 39.66 / 52.69 | 21.0 / 16.5 |
| 250 | frozen | 207.71 | 128.74 / 165.46 | 130.29 / 160.18 | 6.12 / 8.95 | 22.0 / 9.5 |
| 250 | live | 806.14 | 118.61 / 192.41 | 121.4 / 182.65 | 74.58 / 149.72 | 20.5 / 17.1 |
| 1000 | frozen | 721.85 | 322.41 / 389.63 | 328.49 / 379.71 | 6.46 / 7.8 | 22.8 / 10.0 |
| 1000 | live | 408.09 | 258.49 / 277.54 | 264.84 / 281.44 | 150.12 / 209.64 | 23.0 / 30.9 |
| new | frozen | 554.37 | 262.77 / 318.68 | 263.61 / 313.8 | 6.22 / 7.8 | 22.9 / 9.8 |
| new | live | 614.64 | 181.95 / 247.19 | 188.98 / 247.2 | 113.81 / 137.93 | 23.1 / 17.1 |
| huge | frozen | 177.04 | 88.13 / 98.36 | 85.68 / 97.78 | Oversized | 58.6 / 26.3 |
| huge | live | 624.89 | 70.73 / 85.28 | 72.36 / 88.28 | Oversized | 58.6 / 30.1 |
| dirty | frozen | 76.75 | 65.3 / 67.29 | 63.86 / 65.91 | 5.28 / 5.79 | 21.6 / 9.5 |
| dirty | live | 271.88 | 64.27 / 88.91 | 68.42 / 93.31 | 41.86 / 56.07 | 21.6 / 16.3 |
| race | frozen | 173.83 | 151.18 / 185.36 | 149.02 / 189.28 | 5.27 / 6.79 | 21.8 / 9.5 |
| race | live | 332.74 | 127.75 / 130.12 | 131.52 / 133.55 | 41.36 / 42.57 | 21.8 / 16.4 |

### Transfer and storage

Git and JSON columns are for the last warm capture. Storage is logical private file bytes after first capture, after all 31, after collecting with pins, and after release. Keep first and latest frozen targets plus any dirty baseline. Delete the scratch index on collection. The live arm has no retained target. Shared objects already in the fixture repository are excluded.

| Case | Arm | Git calls | Git bytes | JSON bytes | First | End | Pinned | Released |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | frozen | 8 | 286 | 332 | 270881 | 1747063 | 98396 | 0 |
| 1 | live | 7 | 245 | 356 | 221644 | 221644 | 0 | 0 |
| 25 | frozen | 8 | 4273 | 1855 | 858585 | 2334998 | 686106 | 0 |
| 25 | live | 7 | 4232 | 1879 | 221644 | 221644 | 0 | 0 |
| 250 | frozen | 8 | 42373 | 15881 | 993826 | 2470158 | 821344 | 0 |
| 250 | live | 7 | 42332 | 15905 | 221644 | 221644 | 0 | 0 |
| 1000 | frozen | 8 | 170623 | 63132 | 1444626 | 2920659 | 1272134 | 0 |
| 1000 | live | 7 | 170582 | 63156 | 221644 | 221644 | 0 | 0 |
| new | frozen | 8 | 204573 | 76053 | 958809 | 2441810 | 699337 | 0 |
| new | live | 7 | 204532 | 76077 | 309644 | 309644 | 0 | 0 |
| huge | frozen | 8 | 302 | 342 | 5198177 | 5198177 | 4976424 | 0 |
| huge | live | 7 | 261 | 366 | 221724 | 221724 | 0 | 0 |
| dirty | frozen | 8 | 1243 | 332 | 907946 | 2385215 | 735417 | 0 |
| dirty | live | 7 | 1202 | 356 | 858675 | 858675 | 636951 | 0 |
| race | frozen | 16 | 8546 | 1855 | 907816 | 3860625 | 686131 | 0 |
| race | live | 14 | 8464 | 1879 | 221644 | 221644 | 0 | 0 |

For 25 files the frozen store grew by 1,476,413 bytes over 30 rewrites, about 49 KB per revision. Collection left 686,106 bytes for two targets. Race churn reached 3,860,625 bytes. The unchanged huge input retained 4,976,424 bytes on its own. These results justify collecting superseded copies promptly. They cannot set a safe multi-thread production quota. The spike rejects inputs above 10 MiB per file or 32 MiB total, limits bodies to 1 MiB and checks the private store stayed below 64 MiB at batch end. Those are test bounds. Before persistence, enforce a hard admission budget including temporary writes, never evict required pins and measure concurrent open reviews plus seven-day archive churn.

## Regression results and limits

`node ops/qa/checks.mjs` passed typecheck, lint, 1,690 tests in 181 files, build and craft. Craft exercised the current overview, Changes review and batched comments. The characterization, benchmark and correctness scripts above ran separately.

- The [separate correctness run](../../../ops/qa/changes/verify.py) passed for each arm. A canceled staged replacement kept the staged path in metadata with zero net rows. A dirty tracked file and a 15-line new file were present at turn start. The existing handoff helper saw two dirty paths before commit and zero after. The frozen interval still had one +1 −1 row. Restoring the start removed that row. A second writer forced a retry. A rename with a tab and Unicode, binary, empty and mode-only rows survived. Ignored output stayed absent. An environment-like file, symlink and oversized input failed closed.
- Expected path sets, statuses and totals matched across the benchmark. Each sampled complete body matched its signed counts. Later same-count writes preserved the pinned frozen body byte for byte through collection. Live rejected the old version. Index hashes, refs and the checkout’s object inventory stayed unchanged across reads. Fixture edits and commits were deliberate. No source text or patches are recorded.
- The 1,000-file frozen p95 was 390 ms. Keep capture off the UI thread and reuse existing rows on open. The one-file frozen median was unexpectedly slower than 25. Workloads ran sequentially with filesystem caches and background load uncontrolled. Repeat the one-file trial before extrapolating to other repository sizes.
- The disposable probe uses a synthetic path allowlist and ordinary Git settings. It does not establish safety for arbitrary repositories, ignored tracked secrets, filter drivers, sparse or conflicted indexes, symlink swaps, submodules or simultaneous checkout replacement. Verify independent object lifetime across user Git pruning, crash recovery, bounded streaming, continuous writes and lease expiry before rollout. Endpoint and client revision checks are still required. No physical iPhone, Tailscale, new UI paint, 500 ms edit-to-visible or long-session watcher measurements in this slice.

## Copy-ready slice 2 kickoff

```text
Work in kljajic-luka/luka-hub. Start from test/changes-measure or its merged equivalent in a new isolated worktree. Read AGENTS.md, docs/LESSONS.md, STATE.md, docs/ideas/2026-12-12-changes-view-plan.md, ADR 0058 and docs/research/2026-12-12-ux-changes-view/measurement.md. Preserve every approved decision.

Implement slice 2 only, One Uncommitted view. Use the measured private frozen candidate for an isolated implementation and prove safe bounds and exact body identity before enabling it. Keep the existing path available until the replacement passes. No persistent history rollout. Resolve checkout identity on the server, fail closed on missing or changed worktrees, use one revision with net rows, separate staging, honest states and lazy exact bodies. Cut over badge, overview, list and commit drawer together. Preserve comments, Stage, Unstage, Revert, guarded eight-second Undo and existing write restrictions. Start folded. Keep the existing renderer. Leave the This thread default and lifecycle for slice 3.

Turn the four characterization cases into agreement tests. Check committed UI updates and animation frames through delayed and reversed responses, commits, same-count rewrites and thread switches. Require zero inconsistent frames, convergence to independent Git truth, no folded body requests, no mixed-hunk regressions and unchanged user index, refs and files on reads. Run node ops/qa/checks.mjs, update the ledger and STATE.md, report actual device and timing evidence, and stop at the slice 2 gate.
```
