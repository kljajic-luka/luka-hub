iPhone audit 05, session 08. On the Mac with Xcode, high effort, run only “Start in the right project” in `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. Sessions 01 to 07 are built, local search last. Keep attachments off.

```text
Session title: iPhone audit 05-08 · Start in project
Section: 4 · iPhone audit · 7/8
Run iPhone audit 05, session 08 only, on the Mac with Xcode, Opus and high effort.
Read AGENTS.md and docs/ideas/2026-12-16-iphone-and-mac-build-order.md, especially “Use with every kickoff” and “08. Start in the right project”.
Read ADR 0075 F27, F28, S05 and S20 and the linked audit evidence. Session 07 added local message search (apps/server/src/infra/db/messageSearch.ts, apps/web/src/utils/localSearch.ts) and one word table for actions (apps/web/src/commands/actionWords.ts); keep both. Reuse the existing draft and first dispatch flow; keep session 05's sheet presenter and every draft. Reproduce first in isolation. One PR. Stop after 08.
```
