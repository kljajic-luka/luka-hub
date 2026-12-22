Jumpstart 01 (ADR 0081): the hub runs each project's own check after a turn, ties the result to the exact code and shows Proven, Failed, Unchecked or Needs recheck. Newest Opus, high effort. Kickoff below.

Session title: Jumpstart 01 · Hub-run check
Section: 8 · Jumpstart

Start from fresh `origin/main` in a worktree. Read ADR 0081, then "Slice 01 in detail" and "How every slice runs" in `docs/ideas/2026-12-22-jumpstart-plan.md`, `apps/server/src/modules/turns/finalize.ts`, `apps/server/src/commandRuns.ts`, `apps/server/src/uncommitted.ts`, `apps/server/src/changeHistory.ts`, `apps/server/src/checkSurfaces.ts`, `apps/server/src/projects.ts` and `apps/web/src/components/thread/RunFooter.tsx`. Search `docs/LESSONS.md` and `docs/archive/lessons-log.md` for worktree and watcher.

1. Write the planted faults from the plan as tests first and show them red.
2. Build the seven points of slice 01, nothing from slice 02: this slice shows the state and holds nothing back.
3. Rehearse the planted faults on a throwaway project with a throwaway hub (`ops/qa/hub.mjs`, whose engines are fakes). Then run one real editing turn per engine Luka is signed in to, on a scratch hub started like `ops/qa/rehearsals/measure-and-clock.mjs`. Name any engine that was not tested.
4. Bring one compact before and after of the finished line on Mac and phone width.
5. Stop here if the state is wrong even once. A false Proven is worse than none.

Do not touch Mali Ritam or this repository's own check in this slice. At the end follow "How every slice runs" and write the Jumpstart 02 kickoff here.
