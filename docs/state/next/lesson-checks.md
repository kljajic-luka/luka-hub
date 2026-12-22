Lesson checks 08 (ADR 0072), built as Jumpstart 03 after Jumpstart 02, not on its own: the agent guards (typed-question Stop hook, Bash guard) move to one shared place the hub installs into each registered project, only with Luka's yes per project. Opus 5.5 high. Kickoff below.

Session title: Lesson checks 08 · Shared agent guards
Section: 5 · Lesson checks

Start from fresh `origin/main` in a worktree. Read ADR 0072 ("In another repo", item 4, and "As built"), `ops/hooks/askAsCard.mjs`, `ops/hooks/bashGuard.mjs`, `ops/hooks/hookIo.mjs`, `.claude/settings.json`, `apps/server/src/checkSurfaces.ts` and `apps/server/src/workspaceMap.ts`.

1. One shared home for guards that are about the agent, not the code, versioned with the hub.
2. Per registered project, a one-tap card: install the guards into that project's `.claude/settings.json` (merged with its own hooks, never replacing them), as a PR in that project, with Luka's yes for each project.
3. Rehearse on a scratch copy of Mali Ritam (its remote a local bare repo), never its real `main`. Ask Luka with the question tool before any change to user-level Claude settings.
4. Stop here if a project's own hooks would clash with the shared ones: report the clash instead.
