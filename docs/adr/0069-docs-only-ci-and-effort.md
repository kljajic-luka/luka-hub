# 0069. Docs-only changes take a short CI path, and small settled work runs at medium effort

- Date: 2026-12-14
- Status: Accepted (engineering audit slice 4). Luka answered each question on a card.
- Extends [0015](0015-github-source-control.md) decision 4 and [0048](0048-premium-craft-direction.md) (the craft gate). Adds evidence to [0062](0062-engineering-at-scale.md).

## What was measured

CI from 2026-12-11 12:21 to 2026-12-14 18:40 UTC, and Luka's own Claude session records (counts only, no text).

| Question | Result |
|---|---|
| What a full run costs | Craft is now 499 of about 620 seconds. It was 226 of 350 in the audit. |
| Docs-only merges | 21 of 181. Their runs took 161 minutes, 112 of them in lint, build and craft. |
| Does `main` repeat the PR's check? | In 154 of 179 merges `main` had not moved since the PR's run started. Git trees agree: of the last 30, 24 landed exactly the tree CI had tested and 6 did not. |
| What did `main` runs find? | 8 of 180 were red: Chrome did not start (2), a timing limit (5), a test timeout (1). The next run was green each time. None was an integration defect. |
| Does the integration observer agree with GitHub? | It had never been run. One read-only pass agreed with GitHub on all 9 merged PRs it saw. It has no decisions from before a merge, so it can't vouch for a merge yet. |
| Can the affected-check selector be trusted? | Not shown. All 5 recorded full runs selected everything and none failed. Replaying it on the 13 red CI runs, 5 had a narrower selection: it covered 4 failures, two of them real (ledger references). The fifth was `thread-open` being slow on a docs-only merge, which no document can cause. |
| Does lower effort cost less? | Opus PRs under 150 lines: medium used a median 7K output tokens (8 PRs), high 12K (14). 150 to 600 lines: 25K (5) and 35K (8). 600 to 1,500 lines: 50K (13) and 44K (15). Red PR runs: 2 at medium, 0 at high, both a ledger reference that preflight now catches. |

The effort numbers are history, not an experiment. The tasks differed, work done on `main` or on a renamed branch is missing, and later bugs were not counted.

## Decision

1. **A docs-only change skips lint, build and craft in CI**, on the PR and on `main`. It still runs preflight, typecheck (which builds what the tests import) and every test. None of the three skipped checks reads a document.
2. **`ops/qa/ciScope.mjs` decides, from a fixed list:** `.md`, pictures, PDFs and `.gz` reports under `docs/`, plus `README.md` and `STATE.md`. Agent instructions (`AGENTS.md`, `CLAUDE.md`), scripts, HTML, JSON, `design/`, anything unknown, an empty change and any error run everything. It does not use the affected-check selector.
3. **`verify` runs and is required on every PR.** There is no path filter and no condition on the job, because a required check that never starts blocks the merge.
4. **Each commit on `main` gets its own run.** In one shared group GitHub keeps a single waiting run, so a docs-only merge could have replaced a product merge's run and checked less.
5. **`main` reuses a PR's result only for identical files** (changed the same evening, below). Otherwise it runs everything: 25 merges were a combination no PR had tested.
6. **The selector stays in observation.** Rely on it only after 10 recorded full runs with a narrower selection, each failure in them explained, and no real miss.
7. **Medium effort is the default for small, settled work, high for the rest.** The rule is in `AGENTS.md` rule 7. Luka still picks the model and the effort of every session.

## Reusing a result on `main`

Luka first chose to keep every `main` run, because CI is free for a public repository. The same evening the repository was private for about two hours, as ADR 0015 had decided, and he chose reuse: the last four days used about 530 minutes a day, and a private repository has a monthly allowance. Reuse saves about 215 of them. It stays now that the repository is public again: all 9 red runs on `main` since 11 December were noise, and reuse does not test the same files twice.

- A green PR run saves a small artifact named after the Git tree it tested, as its last step. It is kept for 3 days.
- The run on `main` looks for the same tree, and checks that the artifact came from a green `verify` of this workflow on a PR of this repository. The same tree means the same content of every file, the workflow and the checks included.
- A docs-only result never counts for a full run. Nothing found and any error mean a full run. The job needs `actions: read` for this and no write permission.
- `verify` still reports on every commit on `main`, so the Auto-Run merge train and the integration observer read it as before.

## Two hours as a private repository

GitHub gives a private repository smaller runners. Tests went from 85 to between 212 and 288 seconds, so a full run no longer fitted in the job's 15 minutes and #291 was cut off. Luka made the repository public again on 2026-12-14, "private once we have a good product". Before that switch, plan craft on the Mac mini: the allowance would last 4 to 7 days at this pace.

Two fixes from those hours stay:

- The job may take 30 minutes, so the next switch does not block every merge.
- `thread-open` opens the long thread in three fresh pages every time and judges its two timings on the middle one. The limits stay at 50 ms for the longest task and 500 ms for the first paint. Wrong content, a lost reading position or a repeated render fails in any of the three. Before this, one busy moment failed it: 4 of the last 9 red `main` runs, at 51 to 58 ms. A seeded 12 ms delay per message still fails it (middle 185 ms).

## Sotto-only changes skip build and craft (2026-12-23)

Luka asked why the Sotto slices waited so long. The craft gate took 773 of 965 seconds in a local run of a Sotto change, and about as long in CI. It drives the web app in a browser, so no Swift file can change its result.

- **A third scope, `sotto`, in the same fixed list.** Every changed file is Sotto's own or a document, and at least one is Sotto's. Sotto's own: `apps/sotto/`, `apps/server/test/sotto*.test.ts`, `ops/sotto/`, `ops/sotto-*.mjs` and `ops/build-sotto-app.mjs`. A manifest or agent instructions among them, or any other file, runs everything.
- **It runs preflight, typecheck, lint, check:arch and every test,** and skips build and craft. The guards for Sotto are tests that read the Swift sources.
- **A plain `node ops/qa/checks.mjs` leaves out the same two,** so there is no flag to remember. `--only` still runs exactly what it names.
- **`main` keeps a Sotto result under its own name,** so it never stands in for a full run.
- **A test keeps the list honest:** nothing that the app, the build or the craft gate loads may use a file on it.
- **No check runs the Swift tests,** before or after this. `swift test --package-path apps/sotto` stays a step by hand, and the plan line of `checks.mjs` says so.
- **Decision 6 stands.** The selector knows `apps/sotto/` now, and still only observes.

To go back, drop the `sotto` scope from `ciScope.mjs` and its conditions in `ci.yml`.

## Alternatives


- **Let the selector choose for docs.** It picks about 10 test files instead of all of them and would save about another minute, on a mapping that is not proven.
- **A controlled effort test** (the same past fixes at both efforts). Cleaner, but it spends quota. Reopen it if medium sessions show more repairs or reverts.

## Going back

Delete the Scope and Preflight steps and the three `if:` lines on lint, build and craft in `.github/workflows/ci.yml`. Delete the Evidence step and its conditions to run everything on `main` again. Go back if a reused result is followed by a failure that a run on `main` would have shown, if a docs-only merge is followed by a lint, build or craft failure that the document caused, or if medium-effort PRs need more repairs than high-effort ones.
