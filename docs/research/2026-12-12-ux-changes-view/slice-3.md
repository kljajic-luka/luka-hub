# Thread and turn history

12 December 2026 · Claude · [ADR 0058](../../adr/0058-changes-review.md) · [Slice 1](measurement.md) · [Slice 2](slice-2.md)

Changes opens on **This thread**. **Uncommitted** and its file count sit beside it. **Last turn** and **Branch** are under More. The badge, Session card, file chips and run footers read the same selected comparison. Live watching, pinned reading and the phone review remain slice 4.

## Acceptance gate

Five changed files, three committed: This thread shows five and Uncommitted two. Commit the rest: five and zero. Revert everything in a later commit: zero. It passes through the HTTP routes with an engine switch and a session reset in between, and in Chrome with real hub turns whose agent is a replay CLI that edits through a shell. No model ran.

```sh
node --no-warnings ops/qa/changes/reproduce.mjs
node --no-warnings ops/qa/changes/measure-history.mjs
node --no-warnings ops/qa/changes/measure-review.mjs
node ops/qa/checks.mjs
```

The [trace](slice-3.jsonl) holds timing and counts only. Six scenarios sampled 333 React commits, 181 mutation deliveries and 1,223 animation frames, with 1,079 badge and list pairs. Zero inconsistencies and zero folded body requests. Every scope settled on an independent Git answer built through a private index.

| Case | Result |
| --- | --- |
| Scope switch while an answer from before a commit is held | The late answer never shows. This thread 5, Uncommitted 0 |
| Main folder | Its own publication. Empty while held, then its own files and no Git buttons |
| Last turn after a hand edit and a reload | Still the turn's own line. This thread shows the hand edit |
| Chip of an older turn | Explains that its lines are not saved. No rows, no body request |
| Thread A, B and back with B's answer late | A keeps its scope. B never shows under A |
| Foreign commit under the branch | Base changed, last trusted version, Preview, Start fresh |
| Comments in two scopes | One batch of two. Viewed marks stay with their scope |

[Service tests](../../../apps/server/test/changeHistory.test.ts) and [route tests](../../../apps/server/test/changesRoutes.test.ts) cover dirty starts, shell and hand edits, cancelled and failed turns, amended commits, branch renames, replaced and deleted worktrees, legacy threads, uncapturable starts, damaged and pruned objects, restart, archive expiry, deletion with a review still open, a full store, a shared folder queue and separate folders running together.

## Measured cost

Mac mini, Apple M6, Node 22.23.5, Python 3.9.6, Git 2.56.1, Chrome 159, loopback at 1440 × 900. Fixture: a linked checkout of 2,287 tracked files, 31 turns of three 40 KiB files with a commit every fifth turn. Three runs of one cold and 30 warm samples, nearest rank. Other work was running on the Mac and the cache state was not controlled.

| Step | p50 by run | p95 by run |
| --- | --- | --- |
| Before a turn | 189 / 200 / 204 ms | 260 / 234 / 277 ms |
| End of a turn | 197 / 211 / 213 ms | 257 / 253 / 275 ms |
| All four comparisons | 206 / 465 / 226 ms | 215 / 572 / 291 ms |
| One historical body | 4.8 / 11 / 5.5 ms | 5.3 / 18.7 / 7.1 ms |

A turn therefore costs about 0.4 s in total, half of it before the engine starts. The second run shows what a busy Mac does: the 250 ms target for a visible change is not guaranteed. The slice 2 capture of 25 changed files is unchanged at 194 / 215 ms. First list frame after a badge click: 6.8 to 16.9 ms. Cold 15-line body: 46 ms. These are frame samples, not display measurements.

| Storage and recovery | Result |
| --- | --- |
| One thread, 31 turns | 0.5 MiB, peak 0.6, two captures. It does not grow with turns |
| 21 threads | 11.5 MiB on disk, 11.9 accounted |
| Expire ten archived threads | 22 to 25 ms, 6 MiB back |
| Delete a thread | 2 ms, 3.8 ms p95 |
| Start after a kill in mid-capture | 5 to 7 ms for 44 captures. One orphan removed, the cut-off turn named |
| Full store (65 MiB limit) | 2 of 12 turns saved, 10 refused with the reason. Nothing evicted, every turn ran |
| Whole run | 32 to 41 s CPU for about 155 captures and the fixture. Largest process 67 MiB |

## How it works

[freeze.py](../../../apps/server/changes/freeze.py) writes a full private manifest of the checkout at each boundary and keeps only the blobs that later comparisons need. [ChangeHistory](../../../apps/server/src/changeHistory.ts) saves at most four captures per thread: the start, the latest trusted one, the last turn and the turn in flight. [WriterQueue](../../../apps/server/src/writers.ts) gives one slot per folder, keyed by device and inode. [EditingTurns](../../../apps/server/src/editingTurns.ts) joins both around every hub run that can edit: chat, stream, baton, handoff, plan, Auto-run, brain edits, lessons and Git actions.

Captures live in `.hub/changes`, private to the user and outside Git. The limit is 512 MiB, with 64 MiB reserved before each boundary. At the measured 0.5 MiB that is hundreds of threads. Open reviews have a separate 256 MiB pool with 60-second leases. Archived threads lose their captures after seven days, deleted threads at once. Handoff files are separate and untouched.

## Found on the way

- Switching threads quickly could exhaust the slice 2 capture pool and flash "Unavailable". A request now waits for a running capture.
- The badge lost its numbers beside a wide review. The header now drops sound and detail there first, as the Mac app did.

## Trade-offs and limits

- **Trust is narrow.** Ordinary commits, amends and reverts on top of a known commit are followed. A merge, pull, rebase, reset to an unknown commit, cherry-pick or an expired reflog holds the last trusted version. That includes the kickoff fast-forward of a local repository into a worktree.
- **A boundary fails closed.** A conflict, a symlink or an unsupported checkout makes that boundary unavailable, with the reason. The run still goes ahead. Amended 2026-12-13: a changed protected or too large file no longer does. It only marks its own row ([ADR 0058](../../adr/0058-changes-review.md), last section).
- **Only hub writers queue.** An editor or terminal outside the hub can still write at the same time. Its edits count as part of the thread, never as the agent's. A user command waits for an agent but does not hold the slot, so a dev server cannot block turns.
- **Only the latest turn keeps its lines.** Older messages keep their saved files and counts.
- **Branch compares with the main folder's current branch** and needs exactly one merge base.
- **No phone evidence.** No physical iPhone, VoiceOver, Tailscale or long session was tested. Visible tabs still poll every three seconds.
