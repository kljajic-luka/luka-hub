# One Uncommitted view

12 December 2026 · Codex · [ADR 0058](../../adr/0058-changes-review.md) · [Slice 1](measurement.md)

The badge and Session card open Uncommitted. The keyboard shortcut retains the existing Last turn filter when applicable. The commit drawer takes its headline and file list from the same publication. Opening it does not request a patch. Select a file for detail. The older Git status and diff endpoints remain available for other callers. No history, thread baselines, new watcher or renderer ships here.

## Evidence

Mac mini, Apple M6, Node 22.23.5, Python 3.9.6, Git 2.56.1, Chrome 159.0.8154.59, local loopback at 1440 × 900. Run from the built worktree.

```sh
node --no-warnings ops/qa/changes/measure-review.mjs
node --no-warnings ops/qa/changes/reproduce.mjs
node ops/qa/checks.mjs
```

The [browser trace](slice-2.jsonl) contains only timing and counts. The test samples React commits, DOM mutation deliveries and animation frames. It checks identity, badge totals, row paths, body keys and the reduction, then checks the settled state against Git. No inconsistent observations across 149 React commits, 80 mutation deliveries and 575 frames. Zero folded body requests. The first animation frame with the list took 3.4 to 9.4 ms from badge click. One cold 15-line expansion took 49.5 ms to a frame with hunks. These are frame samples, not display hardware measurements.

| Case | Independent result | Body requests |
| --- | --- | ---: |
| Commit | Clean after commit, including after the old dirty response arrived last | 0 |
| Switch | Clean sibling, with no old badge while the clean response was held | 0 |
| Cancellation | Zero net files, one staged and one opposite working patch | 2 after explicit disclosure |
| New file | 15 LF-terminated lines, still +15 through same-size rewrites and reversed summary and body delivery, all 15 new lines visible | 3 after disclosure and two more edits |
| Mixed | +2 on disk, +1 staged. Revert to +1, Undo to +2, Stage to +2 in index and Unstage to zero staged | 3 after disclosure or mutation of open rows |

The 25-file linked checkout used the slice 1 seed and 1,024,000 changed bytes, with one file rewritten before every capture. One cold and 30 warm samples, nearest-rank p50 and p95. Server capture plus JSON serialization took 373.94 ms cold and 191.24 / 236.29 ms warm. One body took 9.18 ms cold and 9.18 / 11.28 ms warm. Summary size was 10,390 bytes. The final run met the proposed 250 ms warm target. Earlier implementations ranged up to 485 ms p95. Load and filesystem cache state were uncontrolled. There is no physical iPhone, VoiceOver, Tailscale, idle 500 ms or long-session evidence. Visible tabs reconcile every three seconds in addition to Hub events and explicit refresh. Live watching, pinned reading and phone testing remain slice 4.

## Isolation and limits

[Capture](../../../apps/server/changes/freeze.py) needs Python 3.9+ on a POSIX host for directory-relative opens. It uses an in-memory index of candidate paths and writes private loose Git objects directly to check quota before each write. Unchanged paths cancel. Both sides of all dirty paths are copied, including user objects needed after pruning. The trees represent the compared paths only and cannot serve as historical baselines. Revalidation covers HEAD, checkout generation, index bytes, eligible paths, dirty bytes and metadata. A warm path set is reused only while the other tracked file metadata and inventory match. A changing scan fails closed. An external writer can still race the final check and Git apply.

[Reviews](../../../apps/server/src/uncommitted.ts) reserves 40 MiB per capture against 128 MiB logical file bytes per service, with up to three captures, 64 leases and six concurrent jobs. This excludes filesystem allocation overhead, process memory and the existing Git apply scratch file. Each capture allows 2,048 status records, 60,000 path bytes, 10 MiB per input and 32 MiB total disk and distinct source blobs. Detail is limited to 1 MiB per side and patch, and 12,000 hunk lines. Five open files maximum. Private directories expire after 60 seconds without renewal. Active reads hold their directories. Restart rejects old IDs and collects dead-process directories. No persistent review history. Checkout binding is process-local. Unsupported or protected inputs, conflicts, sparse indexes, submodules, unsafe filters and changed symlinks fail closed.

[Server fixtures](../../../apps/server/test/uncommitted.test.ts) compare files, refs, index bytes and object inventory around reads. They exercise admission pressure, expiry, pruning, replacement, staging-only edits, exact mixed actions and stale Undo. The server derives the expected post-revert bytes from the frozen patch before issuing a single-use Undo token. A separate wall-clock run on a linked checkout restored a fully reverted file before the eight-second deadline and rejected Undo at 8,622 ms with the file still clean.

## Slice 2 gate

All five repository checks passed, including 1,699 tests and the Craft overview, Changes and comments checks. The additional reversed-body and Session-card assertions in the browser probe were linted and run separately. Stopped here on the isolated branch.
