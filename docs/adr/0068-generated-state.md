# 0068. The session state is generated, and nobody writes it

- Date: 2026-12-14
- Status: Accepted (engineering audit slice 3, run at Luka's request)
- Builds phase 4 of [0062](0062-engineering-at-scale.md) ("one automated writer") and replaces how [0042](0042-personal-second-brain-decisions.md) decision 7 is carried out in this repository. Its 2,400 character cap stays.

## Context

Every session rewrote the same few lines of `STATE.md` and the top of its archive. Replaying the last 60 merged pull requests as if each had run beside the one before it, 23 of 59 pairs conflict. `STATE.md` is in 14 of them and the archive in 10; no other file is in more than 4. In 8 of the 23 nothing else conflicts; the other 15 also meet in code or plans, which this does not change. A conflicting pull request starts no `verify`, so it waits until somebody notices. #285 was in that state while this was written.

The same facts were already elsewhere: what was done is the merged pull request, and what is in flight is the open one.

## Decision

1. **Done** is the last three commits on `origin/main`. Each is one squashed pull request, so the order is the real merge order and its description is the full record.
2. **In flight** is the list of open pull requests. `npm run state` asks GitHub; the hub shows its own threads.
3. **Next** and **Open questions** are files, one item each, in `docs/state/next/` and `docs/state/questions/`. A session changes only its own workstream's file. The first paragraph is the item, at most 280 characters; detail can follow it.
4. **`STATE.md` is a fixed pointer** with a marker. The marker is the opt-in: where it is present, the hub reads a generated state and writes item files. Every other repository keeps its written `STATE.md`.
5. **One generator** (`generateState` in `packages/core/src/store/stateMarkdown.ts`) builds the text with the existing bounded writer, for the hub, for `npm run state` and for the tests. It runs from source, so a new worktree needs no install or build. When the items don't fit, Done lines go first and then items are shortened; the files stay whole.
6. **The preflight and a test** refuse a `STATE.md` with sections, an item that is too long or empty, and a file in a place nothing reads. Each file is judged alone, so two pull requests that pass can't fail together.

`docs/archive/state-log.md` stays as history. The hub still adds a Done entry there when Luka saves one that no pull request holds.

## Alternatives

- **Commit a regenerated `STATE.md` after each merge.** `main` changes only through a pull request, so every merge would cost a second one and a second CI run.
- **Regenerate it in each pull request.** Two parallel ones conflict again.
- **A union merge driver.** It keeps both sides of a rewritten line, so a finished step would come back, and GitHub's merge check can't be relied on to use it.
- **A receipt file per session for Done.** It repeats the pull request and grows by hundreds of files a month.

## Consequences

- Two sessions still conflict when both change the same workstream's file. That is a real disagreement about what is next.
- `npm run state` fetches `origin/main` first and says how far behind the checkout is. The hub shows what its last fetch knew.
- Work that ends without a pull request has no Done line.
- GitHub shows only the pointer. The Morning Brief's drift check finds nothing In flight there, and nothing can go stale.
- `docs/LESSONS.md` and execution plans can still conflict (1 and 3 pairs in the sample).

**Going back:** run `npm run state -- --offline`, save its output as `STATE.md` without the marker, and restore rule 1 of `AGENTS.md`.
