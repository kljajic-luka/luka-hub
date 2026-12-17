iPhone audit 05, session 05. On the Mac with Xcode, high effort, run only “Sheet and Inspector ownership” in `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. Sessions 01 to 04 (exact send, draft edits, file scope, native destinations) are built. Keep attachments off.

```text
Session title: iPhone audit 05-05 · Sheet ownership
Section: 4 · iPhone audit · 4/5
Run iPhone audit 05, session 05 only, on the Mac with Xcode, Opus and high effort.
Read AGENTS.md and docs/ideas/2026-12-16-iphone-and-mac-build-order.md, especially “Use with every kickoff” and “05. Sheet and Inspector ownership”.
Read ADR 0073 (M03, F11) and ADR 0075 F11, F36, F40, the M03 kickoff in docs/ideas/2026-12-16-iphone-motion-slices.md and the linked audit evidence. Session 04 put Home, Thread and Projects in a native bar (apps/ios/LukaHub/Sheets/NativeNav.swift, apps/web/src/utils/nativeNav.ts): Projects is now a screen, not a sheet, so M03's F10 fallback is for the older bridge only (`-webNav YES`). Keep session 03's file scope and every draft. Reproduce first in isolation. One PR. Stop after 05.
```
