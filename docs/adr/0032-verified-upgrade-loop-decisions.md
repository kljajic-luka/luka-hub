# 0032. Verified upgrade loop: decisions from the second research report

- Date: 2026-12-09
- Status: Accepted (decisions only; nothing is built; auto-runs stay paused)
- Deciders: Luka (5 interactive answers), Claude Code
- Amended by: [ADR 0053](0053-claude-lane-and-a2-retired.md) (2026-12-12: Opus reviews what the Claude lane writes)
- Amends: ADR 0031 (decision 2, the size limit, now has a pilot number), ADR 0026 (merging now needs a proof and a complete review; the accounts decision is kept)
- Plan: [docs/ideas/2026-12-09-verified-upgrade-loop-execution-plan.md](../ideas/2026-12-09-verified-upgrade-loop-execution-plan.md)

## Context

The research report "A verified upgrade loop for a one-person AI hub" (2026-12-08) answers the prompt behind ADR 0031. Its core: agents find the work, the runner decides whether it is proved, and a merge needs a check that fails on `main` and passes on the change. Its author never read the repo, so the plan was checked against the code and against Google's own pages before Luka decided (2026-12-09).

Google's pages, read first-hand on 2026-12-09:

- The terms permit running the unmodified Antigravity CLI headless (`agy -p`). The "pooling" clause is about "multiple users"; nothing in the terms or FAQ addresses one person owning several paid accounts.
- Forum replies, with no staff marker on the pages, say: concurrent consumer accounts on one host are "Not Supported" (16 Nov), automated account rotation is not permitted (16 Nov), cycling accounts to bypass quota is a violation (28 Sep), and one person manually switching between two paid accounts is permitted (19 Oct).
- The penalty in the terms is suspension of Antigravity access, with an appeal path and "no impact on your broader Google account".
- So the report's "out of bounds" for three parallel accounts is a risk judgement from forum replies, not a rule in the terms.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Accounts | **All three Google accounts keep running in parallel** (ADR 0026 decision 1 stands; ledger M19 stays `rejected`). Luka chose this after reading the summary above; the report advised one pinned account. The risk of losing Antigravity access on these accounts stays Luka's, as in ADR 0013 and 0026. |
| 2 | Build order | **One slice per session.** Every session ends with a self-contained kickoff prompt for the next slice, ready to paste. |
| 3 | The check | **Red test first, then frozen.** The run's first commit adds only a test that fails on the base for the stated reason. The runner confirms that, locks the file, and only then accepts the fix. A merge needs the same test red on the base, green on the change, plus a neighbouring control. Work with no such test waits for Luka. |
| 4 | Size limit | **Pilot: at most 300 production lines, 6 production files, 600 lines including tests** (additions plus deletions). Above that, the work is held for Luka, never split. A 40-file backstop stays. This replaces the 800-line limit in ADR 0031 decision 2 for the pilot. |
| 5 | Who builds it | **Claude Code** (personal login), because the gate is the safety boundary for everything auto-runs merge and Gemini wrote the auto-runs. |

## Defaults taken without a question (Luka can override any)

- The pre-merge review becomes fail-closed: it sees the whole diff, and an error, timeout, bad JSON or missing coverage stops the merge instead of approving.
- The kill switch stays on until slice 1 is merged and Luka turns it off. Sessions never turn it off and never start real batches.
- A run that is otherwise clean but has no valid proof, or whose review did not complete, leaves its PR open as `ready` (Luka decides). Guardrail breaks, oversize and protected paths still end as `held`.
- Hydrogen **high** stays (ADR 0026 decision 2). The report suggests medium; slice 3 measures first.
- Asked when their slice starts: the first finding source and whether to run a read-only scout (slice 2), whether to run the report's 50-slot A/B comparison (slice 5).
- Area leases and file scopes (ledger B10) wait for slice 6 data.

## Consequences

- The report assumes one Google pool. With three accounts in parallel, quota headroom and pauses are per account, the finding claim must be unique across accounts, and proof runs go through one mutex so they never compete for the Mac.
- Until slice 4 adds browser proofs, a change that only a rendered page or a screenshot can show waits for Luka. `apps/web/test` holds pure-logic tests only (no DOM setup), so web logic can have a proof, a visual tweak cannot.
- Until slice 2 replaces the lanes, the three fixed topics stay as they are, and runs stay paused.
- ADR 0031's "gate is not built" caveat holds until slice 1 merges.

## Open

- Hydrogen high or medium (slice 3 measured the old runs, which cannot compare the two; see ADR 0033).
- Finding source, scout, and the A/B comparison (slices 2 and 5).
- Whether Google's forum replies reflect enforcement. Recheck the terms and FAQ on 2026-12-14 and again when a slice touches accounts.
