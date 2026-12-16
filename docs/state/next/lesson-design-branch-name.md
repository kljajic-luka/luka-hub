Lesson checks 06 (ADR 0072, design): the hub never renames a thread's branch under a running agent; it names the branch before the first turn, or tells the agent the new name in its next turn. Opus 5.5 high.

Session title: Lesson checks 06 · Branch name holds
Section: 5 · Lesson checks

From the lesson of 2026-12-11 (a push to the session-start branch name failed after the hub renamed it, ADR 0038 decision 5). Read how the title model's branch rename runs today and when it can land during a turn. Either rename only while no turn is running and before anything is pushed, or put the current branch in the next turn's context. Planted proof: a rename that arrives mid-turn does not change the branch the turn pushes to. When it lands, remove the lesson line from `docs/LESSONS.md`.
