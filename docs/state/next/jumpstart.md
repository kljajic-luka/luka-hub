Jumpstart 02 (ADR 0081): the hub's merge buttons follow the proof state. An unproven merge is held on the server in both merge routes, Continue anyway is recorded, and a change of engine carries the result along. Newest Opus, high effort. Kickoff below.

Session title: Jumpstart 02 · Proof opens the door
Section: 8 · Jumpstart

Start from fresh `origin/main` in a worktree. Read ADR 0081, then the slice 02 row, "Slice 01 in detail" and "How every slice runs" in `docs/ideas/2026-12-22-jumpstart-plan.md`. Then read `apps/server/src/modules/proof/` (`service.ts`, `view.ts`, `copy.ts`), `apps/server/src/modules/worktrees/routes.ts` (`/api/git/merge`), `apps/server/src/modules/repos/prRoutes.ts` (`/api/git/pr/merge`), `apps/server/src/handoff/service.ts` and `apps/web/src/components/inspector/ChangesFinish.tsx`.

1. Write the planted faults as tests first and show them red. In both routes: a merge that is Failed, Unchecked, Needs recheck or Checking, a merge called without the button, code that changes between the state and the merge, a pull request whose head is not the proven code, and an override that leaves no record.
2. Hold an unproven merge on the server in both routes, for the exact code that would be merged. A held merge starts the check when the last run took over 60 seconds and so waited for a tap.
3. **Continue anyway** is there every time, with one tap more. It is recorded and shows in the thread and in the handoff brief. An engine and a plan that runs by itself never get it.
4. A project without a confirmed check is not held if it exists today. A new project is held from the start. A check that passed but uses a kind of tool the hub cannot vouch for yet (`kinds.ts`, for example Swift in Mali Ritam until slice 03, or a project with pnpm) is Unchecked too: ask Luka with a card whether that holds a merge.
5. A change of engine is never held. The brief carries the hub's result, the command and the first failing lines.
6. Rehearse the faults on a throwaway project and hub, with a local bare repository and a fake `gh`. Merge nothing real.
7. Bring one compact before and after of the merge step on Mac and phone width.

Decide what to say when the thread's branch is behind `main`: the proof covers the thread's code, not the merged result. Do not touch Mali Ritam or this repository's own check in this slice. A turn and a check start about 40 processes in a test, so test the hold itself without a hub where you can (`bench` in `test/proofHub.ts`), and compare the time of the whole suite with and without your new files. Stop here if a merge gets through unproven and unrecorded even once. At the end follow "How every slice runs" and write the Jumpstart 03 kickoff here.
