iPhone audit 05, session 03. On the Mac with Xcode, high effort, run only “Scope files and protect deletion” in `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. Sessions 01 (the exact send) and 02 (draft edits) are built. Keep attachments off.

```text
Session title: iPhone audit 05-03 · File scope
Section: 4 · iPhone audit · 4/5
Run iPhone audit 05, session 03 only, on the Mac with Xcode and high effort.
Read AGENTS.md and docs/ideas/2026-12-16-iphone-and-mac-build-order.md, especially “Use with every kickoff” and “03. Scope files and protect deletion”.
Read ADR 0075 F71 and F40, small finding S27 and the linked audit evidence. Session 02 gave a sent message its own editor (apps/web/src/components/thread/SentMessageEditor.tsx): no change of thread or file may touch an unsent draft. Rehearse with temporary files only. Reproduce first in isolation. One PR. Stop after 03.
```
