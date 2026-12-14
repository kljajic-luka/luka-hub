# 0065. Auto-runs become a glance: one card, one line per job, and an honest end for every run

- Date: 2026-12-13
- Status: Accepted. Slices 1 to 4 are built (endings, the queue that starts by itself, the card, the job page); the three real runs are done. The removals are open. The plan file has the state of each slice.
- Deciders: Luka (13 interactive answers and the pictures), Claude Code (the defaults below, which Luka can override)
- Plan and kickoff: [docs/ideas/2026-12-13-auto-runs-glance-plan.md](../ideas/2026-12-13-auto-runs-glance-plan.md)
- Pictures: [docs/ideas/2026-12-13-auto-runs-glance/](../ideas/2026-12-13-auto-runs-glance/)
- Amends: ADR 0027 (decisions 1, 4 and 7: the sheet), ADR 0034 (decision 2: the day-14 verdict), ADR 0057 (Start, seats and cap as controls), ADR 0053 (a fixed model per lane)
- Keeps: the merge gate of ADR 0032 (frozen proof, `verify`, complete review), the protected paths, the size limits, the failover of ADR 0057

## Context

Luka opened Auto-runs on 2026-12-13 and found it unreadable and unreliable. Measured the same evening:

- The sheet held 83 buttons and links, about 1,390 words and 5.3 screens of scrolling.
- The header said "Orchestrator (Neon)" while Gemini 4 Hydrogen was running. It shows the model picked for Antigravity chats, which auto-runs never use.
- Of the 19 runs that finished since 2026-12-11, 3 merged, 10 ended as "No change", 4 failed and 2 were stopped by Luka.
- "No change" hid three different truths. F4's first run had the right diagnosis but the fix was in a protected path. Its second run found the problem already fixed by #248. On F2, four runs said "already fixed" and were wrong: #161 fixed part of it, and a later run found and merged the rest (#229).
- Luka's notes are refused or cut at 600 characters, so F1 reached the agent cut in the middle of a sentence.
- 15 run folders (4 GB) waited for a Discard button.

Research points the same way. The ETH Zurich study "Coding Agents Don't Know When to Act" ([arXiv 2605.07769](https://arxiv.org/html/2605.07769)) finds that agents often never reproduce a bug, and that they wrongly give up when a bug is only partly fixed. Linear's [agent guidelines](https://linear.app/developers/aig) keep the state visible at a glance and the reasoning one click away. OpenAI's [automations](https://developers.openai.com/codex/app/automations) file away a run with nothing to report.

## Decisions

| # | Topic | Luka's decision |
|---|---|---|
| 1 | Shape | **A small card under the pill, no window.** One line per job. A tap opens the job's own thread. The sheet goes away. |
| 2 | Agent | **Auto, with a pick per job.** The hub takes the best free agent. A chip by the input sets agent, model and thinking for that one job, and the pick is always obeyed. Every job shows what it really ran on. |
| 3 | Start | **A job starts by itself.** Run, Run next, Start all, the cap control and the seat list go away. One Pause stays. A limit of 12 runs a day stays in code. |
| 4 | "Already fixed" | **Prove it, then a second opinion.** Without a test that failed before the named fix and passes now, a different agent tries. |
| 5 | Protected places | **One tap to fix it in a thread,** with the diagnosis filled in. Runs still never edit the protected paths. |
| 6 | Job page | **The result first:** one sentence, before and after, Undo. Everything technical is behind Details. |
| 7 | Day-14 ratings and yield | **Removed** from the app and the Morning Brief. Undo is the only signal. The records stay in the database. |
| 8 | Cleanup | **The hub does it:** merged and empty runs at once, unfinished work after 7 days with the commits kept on a branch. |
| 9 | Testing | **Every ending with fake agents on every check, then one real job per agent** before it counts as done. |
| 10 | Look | **B, one thing at a time.** The quiet list (A) and picture tiles (C) were turned down. |
| 11 | Finished job page | As drawn (`job.png`). |
| 12 | The other moments | As drawn (`states.png`, `jobs.png`). **Pause lets the running job finish.** Stop for one job is on its page. |
| 13 | What the hub finds itself | **Asks once, as one line** ("2 problems found", Fix). It never starts by itself. |

Added on 2026-12-14, when the job page was built:

| # | Topic | Luka's decision |
|---|---|---|
| 14 | A number in the result block | **Only in "Already fixed in #248",** as drawn. Every other page and the card stay without numbers. |
| 15 | A message on a finished job | **It starts a follow-up job** that knows which fix it follows and starts by itself. |
| 16 | After "Fix it in a thread" | **The job leaves Needs you.** The day's list says "In a thread", and the job's page keeps a button back to that thread. |

## Defaults taken without a question (Luka can override any)

- Auto keeps the order Claude, then the Google accounts, with Sonnet 5.5 High and Gemini 4 Hydrogen High. Codex runs only when it is picked for a job, as `AGENTS.md` rule 4 says.
- A picked agent that is out of usage waits. It is never swapped silently for another one.
- The reviewer is never the model that wrote the change, also when Luka picks Opus.
- At most 3 automatic tries per job, then it needs Luka. A job Luka stops stays stopped.
- The header flag and "Queue as Auto Run" stay, and open the card's input instead of their own dialog.
- Merge on a job's page is Luka's own look at a pull request that waits. It stands in for the proof and the review only; `verify`, the size limits and the protected paths hold as for every merge.
- Finding numbers (F4), seat names (A1) and account emails leave the card. They are in Details.

## Consequences

- Self-starting jobs spend Claude and Google usage without a Start click. The daily limit, the 3 tries and Pause are the brakes.
- A second opinion can double the cost of a job that really was already fixed.
- The proof for "already fixed" is strong but not airtight, since a test can cover only the part that was fixed. So the reviewer also checks the test against Luka's words, and the page offers "Still happens".
- `AutoRunSupervisor.tsx`, `AutoRunQueue.tsx`, `AutoRunStart.tsx` and `VerdictButtons.tsx` are deleted rather than restyled.
- Report row R12 (day-14 verdict) becomes `rejected` when slice 5 lands.
