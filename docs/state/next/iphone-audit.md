iPhone audit 05, session 04. On the Mac with Xcode, high effort, run only “Native destinations” in `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. Sessions 01 to 03 (exact send, draft edits, file scope) are built. Keep attachments off.

```text
Session title: iPhone audit 05-04 · Native destinations
Section: 4 · iPhone audit · 4/5
Run iPhone audit 05, session 04 only, on the Mac with Xcode, Opus and high effort.
Read AGENTS.md and docs/ideas/2026-12-16-iphone-and-mac-build-order.md, especially “Use with every kickoff” and “04. Native destinations”.
Read ADR 0073 (M01, NavA), ADR 0075 F09, F10, F52, F69, small finding S21, the M01 kickoff in docs/ideas/2026-12-16-iphone-motion-slices.md and the linked audit evidence. Session 03 scoped the Inspector's Files to the thread on screen (apps/web/src/utils/fileScope.ts): a route change must keep that scope, and no destination may touch an unsent draft. Reproduce first in isolation. One PR. Stop after 04.
```
