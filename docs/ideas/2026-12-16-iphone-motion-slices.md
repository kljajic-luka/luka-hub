# iPhone audit 03. Motion build slices

Codex with Luka, 2026-12-16. Decisions accepted in [ADR 0073](../adr/0073-iphone-motion.md). All builds open. The [combined build order](2026-12-16-iphone-and-mac-build-order.md) owns scheduling, prerequisites and status. Use the M sections here as supporting instructions only. Do not enable the phone default here.

Each kickoff below is one PR. Read AGENTS.md, ADR 0073, the named [findings](2026-12-16-iphone-audit-findings.md), linked audit evidence and selected gallery frames first. Use high effort on a Mac with Xcode. Keep the existing Calm dependencies, device gates and old bridge rollback. Test with synthetic data in an isolated simulator, then verify native behaviour on device. Never point a test build at the live hub. Include a failing regression case, dark and light captures at 390 pt, short motion proof, Reduce Motion, larger type, VoiceOver and cancellation. Run the repo checks. Stop on lost input, duplicate dispatch, hidden approval, inaccessible actions or a moving reading anchor.

## M01. Native destinations

Run M01 only after 12a. Implement NavA, F09 and F10 in CalmNavigation, HubWebView and the shared route bridge. Put Home, Thread and Projects in a native bottom bar. Open a thread from either side and reverse mid-slide. Preserve source, scroll and search. Keep the old bridge and web routes functional. Check rapid retargeting, deep links, cold entry without a thread, edge Back versus selection and no empty frame. Update CU18.

## M02. Home and Projects

Run M02 only after M01 with ADR 0075. Bind the existing Home selectors and project handlers to NavA and F65. Show Settings, direct review, recents, running line and searchable Projects. Route utilities separately. Exercise R01 through R27, simultaneous failure, review and run, no projects, no waiting work and a switch while editing. Stop if the new layout buries an urgent item. Update B01 and CU18.

## M03. Sheet lifetime

Run M03 only after M01. Apply F11 and the F10 fallback in SheetModel, the native sheet bridge and portal teardown. Keep content until confirmed dismissal. Exercise cancel, swipe, close, reopen and rapid project switching. Assert one close callback, one visible dialog and no blank panel. Update CU18.

## M04. Composer and Home send inside Calm 12b

Run M04 as part of [12b](2026-12-14-home-workspace/kickoffs.md#12b--native-composer-and-voice-parity) after 12a. Verify NavA from M02 and the old shell fallback. Keep all editor, voice and revision gates. Add F06, F08 and F12 in ComposerBar, ComposerModel, ComposerTextView and the page bridge. Dispatch before travel. Compare 50 sends per arm for p95, reverse keyboard dismissal, interrupt with a second draft and test failed sends, IME and hardware Return. Stop if travel delays paint or a late callback steals focus. Update D07 and CU18. Slice 16 keeps the other sends and attachments.

## M05. Reading during streaming

Run M05 only after M04. Implement F01 and F04 in useThreadScrollLock and the streaming renderer. Replay partial words, code fences, long paragraphs and final Markdown. Test touch during an active glide, selection, manual return and long history. Measure follow and reading separately under U12 and TX08. Keep the existing desktop gate unchanged.

## M06. Status and finish

Run M06 only after M05. Apply F02, F03, F05 and F07 to WaitingLine, TurnActivity and the Soot slot. Replay silent waits, 400 ms tool gaps, edits, short and long finishes, warnings and failure. Verify 400 ms, 3 s, 10 s and 60 s with a fake clock. Measure footer position and both label edges. Update TX01, D04 and D05.

## M07. Launch and resume

Run M07 only after M02. Implement F13 and F66 at native launch, firstPaint and foreground routing. Resolve destination before reveal. Test 9:59, 10:00, killed process, deep links, offline retry, retained draft and keyboard down. Record the first frame in both themes. Update U04.

## M08. Losing the Mac

Run M08 only after M06 and M07. Apply F64 in the transport health bridge and shared status slot. Pause and stop only a fake hub during typing, running and an unacknowledged send. Reconnect with and without a committed turn. Assert zero automatic resends, retained draft, one clear status and correct recovery.

## M09. Native attachment intake

Run M09 only after M04 and the F55 decision. Implement F56 and F57 in the picker bridge and AttachmentTileStrip. Test cancel, denied camera, large batch before upload, expired selection, handoff, long paste and queued draft. Verify the one-row tray and status with the keyboard up. Stop if limits, order or engine warnings change.

## M10. Attachment review

Run M10 only after M03 and M09. Implement F58 and F59 in the tile viewer and native presentation. Compare the exact payload with the prepared send after reorder, page changes and engine switches. Tap 2 then 4, pull from the handle while scrolled and cancel midway. Stop on chip displacement, stale confirmation or hidden cut markers. Update CU18.

## M11. Appearance

Run M11 only after M02. Apply F70 to native and web appearance changes, Projects controls, plan actions and Home hints. Record both directions frame by frame, including the plus menu over a plan. Verify contrast and Reduce Transparency. Stop on blank paint or missing Soot.

## M12. Answer in the bar

Run M12 only after M04. Apply F72 in InteractiveQuestionCard and the composer bridge. Exercise answer, cancel, submit failure, changed card, background and a concurrent draft revision with attachments. Prove the answer targets only the selected card, the old draft survives, no approval is bypassed and the header stays still.
