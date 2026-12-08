# 0030. Research library with claim ledgers

- Date: 2026-12-08
- Status: Accepted
- Deciders: Luka (4 interactive answers), Claude Code

## Context

Luka runs deep research reports to improve the hub and its efficiency, and there will be more. Three exist. They sat in `~/Downloads`; their verdicts were spread over ADRs, an idea note and `STATE.md`; nothing said which recommendations were built, dropped or still waiting. So the next report would suggest them again, and an agent could build one twice.

"Built" also turned out to differ from what a report meant: the pre-merge review gate from the 2026-12-08 blueprint exists, but lets a run through whenever it cannot review.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Home | **`docs/research/` in the hub repo**: one folder per report with the original, a searchable text copy and its ledger, plus one index. Private GitHub backs it up and agents working here can read it. Reports about all projects go to `luka-brain`. |
| 2 | Afterlife | **A claim ledger per report.** Each recommendation is `built`, `partial`, `open`, `parked` or `rejected`, checked against the code. `built` and `partial` carry `path#text` references; `partial` names what is missing, `parked` its trigger, `rejected` its reason. Agents look there before proposing or rebuilding (`AGENTS.md` rule 10). |
| 3 | Next research | **The hub writes the prompt.** `npm run research -- brief` collects what exists, what was rejected and why, open items and expiring facts, with names, paths and addresses removed. |
| 4 | Upkeep | **CI checks the ledgers** (`apps/server/test/researchLibrary.test.ts`): a change that removes referenced code must update the row. `npm run research -- add` imports a new report. |

`open` is the status for "nobody has decided". An agent never turns it into `rejected` or builds it on its own.

Expiry dates on facts never fail the check; the brief marks them overdue, so a date cannot turn CI red.

## Consequences

- Refactors that rename referenced code touch a ledger too, including in auto-runs.
- The references prove the code is there, not that it behaves as the report intended. Partial work has to be written down as `partial` by whoever checks it.
- The two PDFs add about 4 MB to the repo.
