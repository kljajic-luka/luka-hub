# Kickoff: thread names and status-first sidebar (ADR 0038, PR 2 of 3)

Claude Code, 2026-12-10. Paste the block into a fresh session.

```
Build PR 2 of ADR 0038 (docs/adr/0038-thread-ux-prompt-tidy-names-sidebar-scroll.md): decisions 5 and 6.
Start from the latest origin/main, after PR 1 (fix/thread-scroll-turn-jumping) has merged, on a branch feat/thread-names-sidebar in its own worktree.

Names: on the first prompt show an instant placeholder, then have a cheap model (resolveFastBtwModel in apps/server/src/btw.ts) write a short title and a matching <type>/<slug> branch within seconds. Today titles are cut at 45 characters (deriveThreadTitle in apps/web/src/App.tsx, and the copy in apps/server/src/server.ts) and branches come from apps/server/src/branchName.ts. Keep that as the fallback, never rename a branch that has been pushed or renamed by hand, and keep manual rename. Auto-run threads keep their naming.

Sidebar (apps/web/src/components/WorkspaceSidebar.tsx): group rows into Needs you, Working, Done, Earlier. A row shows state, live step, progress and agent. Remove the "Edit" label; mark only read-only (Ask) threads. Layout Luka picked:

NEEDS YOU
 ● Sign Grok webhooks            2m
   Asks: rotate the old secret?
WORKING
 ◐ Fix thread scrolling       1m 42s
   Running tests        ▰▰▰▱ 3/4  AG
DONE
 ✓ Second-brain decisions        1h
   PR #67 ready to merge     +120 −8
EARLIER
   Deleted output cards          2d

Done means: typecheck, lint, test and build pass; node ops/qa/shots.mjs is clean at 1440, 390 and 320 px in both themes; real before/after names shown for a few of Luka's recent prompts. Do not push until Luka asks.
```
