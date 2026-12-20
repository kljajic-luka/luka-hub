# iPhone audit 05. One build order for iPhone and Mac

Codex with Luka, 2026-12-16. Planning complete. All builds open. Start at **01**. Each numbered row is one session and one PR. Finish and verify it before advancing. Phase boundaries are usable checkpoints. The M numbers refer to the [motion kickoffs](2026-12-16-iphone-motion-slices.md) and are included once below. Do not run a second motion queue.

| Phase | Sessions | Checkpoint |
| --- | --- | --- |
| 1. Protect work | 01 to 03 | Exact sends, intact drafts and the correct files |
| 2. Navigation and discovery | 04 to 10 | Reach the right project, passage or tool and return to the same place |
| 3. Conversation | 11 to 17 | Read, answer, wait and recover without losing position |
| 4. Specialist tools | 18 to 22 | Send files knowingly and review through merge in one place |
| 5. Device proof | 23 to 24 | Demonstrate access, responsiveness and rollback on real devices |

## Use with every kickoff

Read AGENTS.md, the named rows in [0073](../adr/0073-iphone-motion.md) and [0075](../adr/0075-iphone-and-mac-interactions.md), the [audit](2026-12-16-iphone-audit-findings.md) and its evidence. Compare the [motion picks](https://github.com/kljajic-luka/luka-hub/tree/f372280df68beed2d629e6c0708db9b4797f0914/iphone-audit/mocks) and [interaction studies](https://github.com/kljajic-luka/luka-hub/tree/d2de8b1cfc05b5df9ecaba96136614a9732da4bf/iphone-audit/decisions). Use the decisions for behaviour. A frame illustrates only the choice it was made for. Read the named M kickoff for additional checks. Recheck origin/main for work already shipped.

Use high effort, a fresh worktree and synthetic data. For native work use a Mac with Xcode and an isolated simulator. Follow the audit isolation instructions before launch. No live hub, real accounts, paid calls or real user files. Keep phone defaults, attachment activation and existing access controls unchanged. Preserve older bridges and the web fallback. Each S item below is conditional on checking current evidence. If only the fixture was wrong, fix the proof.

Add a regression test that fails first for a bug. Exercise keyboard, VoiceOver focus and reading order, 44 pt phone targets, text scaling, contrast, Reduce Motion and cancellation in each affected phase. Check light and dark, phone portrait and landscape, Mac narrow and wide. Show compact before and after proof and a recording for motion. Apply the [Calm checks](2026-12-13-calm-and-fun-execution-plan.md) and affected [route](2026-12-14-home-workspace/routes.md) and [proof](2026-12-14-home-workspace/proof.md) rows. Run the repository checks, update the affected ledger rows and this plan’s slice status, then advance only the audit handoff. Stop on missing permissions, lost input, hidden warnings, wrong scope or duplicate dispatch.

The [Calm 12b and 13 kickoffs](2026-12-14-home-workspace/kickoffs.md) remain in dependency order. Build navigation and the local search foundation first. Session 09 includes 12b, the prerequisite for session 10’s full native palette. Count those PRs once. Keep the independent Calm 14 through 21 rollout, gates and dates. Slice 16 verifies phone Home travel from 12b without animating it twice. No default switch is implied by finishing this plan.

## Phase 1. Protect work

### 01. Confirm the exact send

F55. Run this slice only. Reproduce the 27-character prompt turning into seven with delayed draft delivery, a heavy file and a test engine. Trace ComposerModel, NativeComposerDock, App.tsx, attachments/send.ts and turnInputs.ts through confirmation, queue and retry. Identify the actual race. Bind the approved words and file choices to the correct revision and engine. Reject or reconfirm changed inputs and never clear a newer draft. Test immediate and delayed sends, paste then delete, reorder, engine change, double tap, cancellation and a late response. Prove the exact engine input once and no unintended residual send. Keep the flag off. Stop if any confirmation can send different text.

**Status:** built 2026-12-16. The race: a busy page echoed the bar's own older keystroke back after 16 keys, and Send anyway re-ran the send captured when it asked.

### 02. Preserve drafts during edits

F67. Run only the separate sent-message editor in MessageList and the composer bridge. Show Cancel and Send as new message. Keep queued edits distinct. Restore the unrelated draft, attachment order, selection and newer revisions on success, failure, cancellation, thread switch and background. Exercise conflicts on two clients. Update TX17.

**Status:** built 2026-12-16. The pencil wrote the sent words over the draft. It now opens its own editor under the message; Send as new message goes out under an id bound to its words, engine and files, and queues while a reply runs.

### 03. Scope files and protect deletion

F71 and the wrong-thread defect in F40. S27. Trace the Inspector selection and file viewer from Home, thread and sheet. Prevent stale reads after switching or reopening. Show distinguishable filenames, full path on demand and consistent engine names. Move Delete under More and confirm the exact file without moving Close. Rehearse with temporary files, changed paths and protected targets. Test Undo only if restoration is guaranteed.

**Status:** built 2026-12-16. Files listed the whole project's outputs in every thread and on Home, and a slow open landed over the next thread. Files now follow the thread on screen. Delete sits under More, asks at the bottom, and the hub refuses links and swapped folders. No Undo: delete is final.

## Phase 2. Navigation and discovery

### 04. Native destinations

M01, NavA, F09, F10, F52, F69. S21. Run the native destinations kickoff. Keep Home, Thread and Projects through rotation. Open Settings from the gear, label it Settings and put signing diagnostics in Details. Keep offline access. Prove direct slides, cancelled gestures, source-aware Back, rotation with a draft and notification entry. Preserve Mac sidebar behaviour.

**Status:** built 2026-12-17. Back cut in one frame, Projects was a sheet that blanked, landscape drew the Mac layout and Settings needed a two-finger press. One web view now slides between pictures of the screens it left: the page changes only once the app holds the old screen, and a cancelled swipe never touches the page. Polish, same day: the message bar stood still over moving screens and Projects rows showed through the glass bar; the bar now moves with its own screen and the list fades before the glass. Second polish: after a finished edge swipe Projects sat in place for about 330 ms with Thread still selected; the tab now changes as the swipe is released.

### 05. Sheet and Inspector ownership

M03, F11, F36, F40. Extend SheetModel and the existing presenter to own one active iPhone sheet. Migrate remaining presenter entry points without duplicating content or state. Test native and web combinations, touch outside, retained dismissal content and VoiceOver isolation. Open quick summaries at half height and Files and Changes at full height. Preserve the underlying position and the scope guard from 03.

**Status:** built 2026-12-17. Closing a sheet moved its content out before the sheet slid, the thread behind a half sheet still took touches (a tap outside did nothing, or went to the page), Settings could not open from inside a sheet, and Files stayed at half height. The app now has one presenter for the page's sheet and Settings; content leaves with the sheet, a touch outside closes it, Files and Changes grow to full height, and the review opens in the same sheet. Polish, same day: Settings opened from the inspector a second time made the page close the inspector, because the app took SwiftUI's write for the sheet it set aside as the reader's close; only the sheet still meant to show can be closed now. The bare thread between the inspector and Settings is the system dismissal's settle (kept by F11 A) and Settings' first build, both measured; the presenter already asks for the next sheet the moment UIKit reports the first one gone. The What's happening and Auto-runs cards stay page dialogs until session 12.

### 06. Home, attention and Projects

M02, F14, F16, F17, F18, F23, F24, F25, F26, F65. S03, S04. Apply NavA to the shared projection, Mac Inbox and phone Home. Group actual work and fresh reports. Test two unique recents, one primary action, View all count, no projects, multiple failures, draft plus failure and a running task. Fold other projects and restore expansion. Route directly to the object. Remove duplicate report text, separate empty-state buttons and move update affordances into Settings. Verify R01 through R27. Update B01, CU16 and CU18.

**Status:** built 2026-12-17. Seeing a failure's card for a second marked it reviewed and cleared it, so Home and the Inbox lost it after a glance or a relaunch, draft or not. Failures now stay until a run succeeds or Luka dismisses them, also through a retry. Phone Home leads with one action, View all with its count, two recents, More tools and a running line beside Soot; rows open their object; Projects searches and folds; updates live in Settings. Polish the same day: an empty Inbox or All work says Checking while a source is loading or offline, every failure has Dismiss (All work row, Mac preview, thread card), recents skip threads that need Luka, and a narrow Mac window no longer hides the card above its room.

### 07. Local search and action names

F29, search foundation. S06. Reuse threadSearch and the command registry. Implement local title and message lookup with stable passage identifiers and a jump to the authorized match. Share names and synonyms, put relevant tools first and keep developer commands out of default suggestions. Exercise recent results, exact matches, deletions, rebuild, revoked scope and snippets from other projects. Measure cold and warm search on long history. No private content in logs or external indexing. Update the strategy ledger’s command palette row. Session 10 consumes these results.

**Status:** built 2026-12-17. Reproduced: "headphones", said only in the Metronome thread's messages, found nothing, and an empty search opened on review chains with folder paths. The hub now keeps a contentless FTS5 index of thread messages, kept in step by triggers and rebuilt when it disagrees; `POST /api/search/messages` returns the newest best passage per thread with a stable `<message>:<paragraph>` id, and the app shows only threads it lists now, then opens and marks the passage. Empty search starts with recent work (in a thread, its actions first); developer commands leave the empty list but stay findable; More tools and ⌘K share one word table. 100,000 messages: under 17 ms cold or warm, a rare word under 2 ms (`ops/qa/search-bench.mjs`).

### 08. Start in the right project

F27, F28. S05, S20. Reuse the existing draft and first dispatch flow for a one-sentence project start. Keep Start above the keyboard, manual engine choice, clear-field affordances and full title access. Preserve authored text separately from Hub additions. Test cancellation without creating a thread, engine unavailability, keyboard submission, full prompt disclosure and no overlay on the first reply.

**Status:** built 2026-12-17, in #355, a single batch with 11a and 14 and not a completion of 08 to 14. F27 and F28: project start and the public request disclosure (the collapsed kickoff marks, copies and edits only the authored sentence; the expanded view shows the public template). The draft check ran in Chromium against fixtures with a simulated native bridge: Edit, Cancel, restored focus, the exact draft after resume, no request nobody asked for. Not verified: Xcode or any native build, the iPhone simulator, a physical iPhone with VoiceOver and large type, the old and current bridges on a device, first-frame and real permission timing. The local thread-open timing stayed red (median longest task 147 ms against 50 ms) and the local Linux gate was not green; GitHub's `verify` passed, and it does not compile the native apps.

### 09. Native composer and Home send

M04, Calm 12b, F06, F08, F12, F15, F19, F20, F21, F32. S01, S26, S28. Run the complete 12b kickoff once with the updated phone placement. Keep project and engine visible, align picker checks and explain unavailable Model, Thinking and voice actions. Apply short hints, one status edge and attachment-first + when enabled. Test keyboard reversal, IME, handoff, hardware send, 260 ms touch travel, F55 and F67 again. Verify the bar with NavA and the fallback. Preserve the Mac five-control bar.

**Status:** built 2026-12-17, in #360. The native field now stays across Home's two rows and Thread's compact row, project and engine stay visible, enabled attachment choices lead the writing menu, both phone bars offer plain Stop when a follow-up exists, and unavailable dictation gives a reason. Text, Tidy and submit events are bound to the draft and the editor visit, so a duplicate request, stale write or late acceptance cannot replace newer edits or dismiss their keyboard; a refusal keeps the draft. **The optional 260 ms Home-send animation was held back at the p95 gate.** In a 390 px browser with fake CLIs, 50 sends per arm: dispatch p95 41.6 against 70.9 ms, but first frame with the bubble's bounds 273.4 against 138.2 ms, and an earlier run went the other way. That is not proof of stable non-regression, so touch, hardware-keyboard and Reduce Motion sends are immediate and the prototype stays inspectable at commit 8f1a3a9 only. Not verified: an Xcode build (Swift was only parsed), the iPhone simulator suites (`ops/qa/iphone-sim.mjs`, ComposerUITests), NavA and the older shell on a device, keyboard reversal, IME, voice interruption and a physical iPhone with VoiceOver. The Mac mini handoff in the PR lists them.

### 10. Native discovery and menus

Calm 13, F29 presentation, F35, F39. Run the complete palette kickoff on the search foundation from 07. Wire More tools, ⌘K, native menus, thread-only actions and native search and rename. Keep the Mac Inbox and phone View all distinct. Verify a first-time user can find Settings, Hand off, Tidy up, Transcript density and Usage without knowing shortcuts. Test VoiceOver, no duplicate keyboard accessory, stable results under focus and Escape return. Update CU19 and the strategy ledger’s command palette row.

**Status:** built 2026-12-17. Search takes `>` for actions, `@` for threads and projects and `/` for quick actions, highlights matched letters and never sends a scoped query to the message index. The iPhone shows the same rows in a native search field inside the one sheet presenter, with a native rename prompt; older shells keep the web palette. The thread menu holds Rename, Pin, Changes and Transcript density; the phone's is native, the Mac keeps the web menu with ⌃O. Craft Lab stays behind a long press on the iPhone title. Physical VoiceOver, hardware keyboard and IME are Luka's check.

## Phase 3. Conversation

### 11. Reading and follow

M05, F01, F04, F31, F33. S07. Run the reading kickoff. Hold incomplete code language labels. Add sent-bubble contrast and tap actions without a layout shift. Keep selection and keyboard access. Dock Jump to latest outside the text and test both the one-viewport and unread triggers. Record interrupted follow and zero drift while reading. Update U12, TX08, TX14 and TX15.

**Status:** built 2026-12-17 in two PRs. 11a (#355): a tap on the sent words opens Copy and Edit without moving them, and Jump to latest sits outside the text after one viewport, sooner for unread output. 11b: on iPhone the thread followed a reply in one-frame jumps, a finger resting on the text did not stop it, and earlier lines re-wrapped as words arrived (`text-wrap: pretty`, half words, "y" before "yaml"). A pinned reply now glides; the first touch or selection while it is live stops following even mid-glide, and only Jump to latest resumes. A live reply shows whole words and a code fence once its line is complete; the finished reply flushes the rest. The Mac, the keyboard, a send and Reduce Motion keep the instant pin. Proven in Chromium at 390 px with 300 earlier turns (craft `reading-follow`) and in the iPhone app on a simulator, before and after; one run of the new build on a physical iPhone. Not run on a device: before and after, VoiceOver, a hardware keyboard and Reduce Motion.

### 12. Waiting, handoff and finish

M06, F02, F03, F05, F07, F22, F37, F38. S08, S09, S25. Run the status kickoff. Use plain tool names, accurate model casing, a compact queue with distinct edit and stop actions and one sent handoff entry. Remove duplicate notices. Test Soot at rest, Quiet and Off, receipt access, short and long waits, reduced motion and a warning during finish. Check the shared 400 ms feedback rule with a fake clock. Move the What's happening and Auto-runs cards into the one native sheet presenter from 05; they are still page dialogs the native sheet steps aside for.

**Status:** built 2026-12-18, on the Calm path. Already on main: the 400 ms, 3 s, 10 s and 60 s steps with their fake-clock test (F02), the held live action (#364) and Soot's scenes (#371). Measured at 390 px before this session: an edit's chip pushed the running reply down 55 px, the finish moved the prose 55 px and shrank the turn from 215 to 136 px, the phone's status label had about 22 px ("Start…"), a tap on resting Soot opened an empty sheet, and Run stopped, Follow-up queued and Handed off were toasts over state the page already showed. Now the edit's chip arrives with the footer under the prose, the footer takes the live action's own line (prose moves 0 px, the turn keeps its height), the label has half the row and two lines, resting Soot answers a tap with one squash and opens nothing, the queue is one row with Edit, Remove and Stop & send apart, the three notices are spoken only, the handoff strip leaves once the brief is out so the thread's line is the one entry, Activity names tools in plain words, and GPT and o-series names keep their casing. What's happening and Auto-runs open in the app's one sheet. Proven in Chromium at 390 and 1440 px, light and dark and with Reduce Motion (`ops/qa/scripts/waiting-finish.mjs`), and in the iPhone app on a simulator (`node ops/qa/iphone-sim.mjs --finish`). Not verified: a physical iPhone, VoiceOver, a hardware keyboard.

### 13. Decisions inside a thread

M12, F34, F72. S02. Run the answer kickoff. Repair the plan header, Markdown, saved location and Needs you state. Inline expansion must preserve focus. Review plan cannot approve or execute. Check answer cancellation, stale questions, activation on another client and restoration of the unrelated draft and attachments.

**Status:** built 2026-12-17, merged before 12 at Luka's call. Reproduced: a waiting plan put Needs you on Home but not on Soot (S02), showed its Markdown as raw text and always said Saved to STATE.md, even when nothing was saved or it went to `docs/state`. The card now shows the goal, the first step and Review plan, which unfolds the rest in place on the same focused button; only Start building approves, and a held Enter does nothing. The hub now records where it saved the plan, and the card says so only then. On a phone, Write my own answer lends the message bar to that one question: the thread's draft, caret and files wait and come back on Cancel, a failed send, a newer question or an answer from another device, and an answer to a replaced card is refused before it leaves. Physical VoiceOver, hardware keyboard and IME are Luka's check.

### 14. Launch, return and permission timing

M07, F13, F46, F66. Run the launch kickoff. Move the notification system request behind Notify me when done on a running task. Verify no request on error, denial, interrupted launch or completed work. Test the exact ten-minute boundary, first visible route and draft continuity.

**Status:** built 2026-12-17, in #355, a single batch with 08 and 11a and not a completion of 08 to 14. F13, F46 and F66: the system notification request moved behind Notify me when done on a validated running task. Replayed in Chromium with a simulated native bridge: one request on a tap of an active task, then denial respected; no unsolicited request; both themes restored Thread at 599,999 ms and Home at 600,000 ms, and a link took priority; the draft survived a one-tap resume and a dark-mode reopen. Not verified: Xcode or any native build, the iPhone simulator, a physical iPhone, the real permission prompt and its timing, and the older and current bridges on a device. The PR lists native, simulator and device evidence as missing.

### 15. Connection, health and usage

M08, F30, F44, F45, F64. S12, S22. Run the Mac-loss kickoff. Separate connection, engine readiness and usage freshness. Reproduce contradictory health with a controlled engine. Show allowance and reset details, keep the 80% alert beside the engine and suppress duplicate raw network text. Verify no silent resend, switch or blocking on unknown quota.

**Status:** built 2026-12-19, on the Calm path. Reproduced first, against the main web build in Chromium at 390 px with a throwaway hub behind a counting proxy: with the hub paused while a draft was typed, nothing changed for 30 s, the send key emptied the box, the page blamed Claude ("Claude needs a fresh sign-in") and later said Failed · Run stopped; a running reply kept counting "Working · 35s" with the Mac gone; a gateway answer showed "Bad Gateway" and a failed run; a stopped hub showed nothing. Health said Ready for a Codex that Usage called not ready (S12), the unreachable screen printed the system's own sentence under ours (S22), and the phone's title carried the usage reading. Now one line at the bar's edge says "Mac unreachable" with what is known (Draft kept here, Message not confirmed, Last seen and the step, Run not confirmed) after about 6 to 8 s of silence while something is in view, at once on a refused connection, a gateway answer or the app's own network news; Try again only checks `/api/health`, and Send waits until the thread was read again. Nothing is resent: a send that left is counted once, the draft stays, Claude is not blamed for a silent Mac, and the stream's reconnect toast is gone. Health keeps the hub, each engine's readiness and usage apart and never says All OK on missing evidence; the 80% or empty warning sits beside the engine, the title stands alone, and Usage opens on what is left and when it resets per engine, unknown and old readings included, with a Close and the tables behind Details. Decisions taken from the ADR rows: F30 title alone with the warning by the engine, F44 A, F45 A, F64 A. Proven in Chromium at 390 and 1440 px, light and dark and with Reduce Motion (`ops/qa/hub-loss.mjs`), the phone usage case in `ops/qa/craft/calmTitleBar.mjs`, and in the iPhone app on a simulator with the hub paused and stopped (`node ops/qa/iphone-sim.mjs --hub-loss`), light, dark, accessibility type, landscape and the older page. Not verified: a physical iPhone on a real network, VoiceOver, a hardware keyboard.

### 16. Recovery actions

F41, F42, F43, F47. S10, S11, S19. Reproduce a persisted failure after relaunch before changing F47. Bind actions to current capability and thread. Verify a working recovery target, sanitized Details and explicit handoff. Test Send, Start building and Review with an unavailable engine. Remove stale Retry after success, name valid alternatives and keep unresolved failures visible. Cover races with a changed engine or newer turn.

**Status:** built 2026-12-19, on the Calm path. Reproduced first, against the main web build in Chromium at 390 px with a throwaway hub (fake engine commands first in PATH, Claude refusing to run without its personal config folder) behind a counting proxy: Send and Start building on Claude both dispatched, and Start building switched the thread to Edit first; the card said "Claude needs a fresh sign-in" and "Open the Inspector's Accounts panel ... or try the other agent", offered Continue and Retry on an engine that could not run and printed the raw diagnostic; a hand-off offered one engine, never Codex, and moved the picker before the hub took the turn (the hub's own thread stayed on Claude); after it worked the old card kept Retry; a card drawn before another device's turn still sent. F47 is real, not only the fixture: a hub killed about 150 ms after a send, before its first checkpoint, came back with the thread Failed and only the user's message, and the thread showed nothing (the sample "Sync the practice log" lacked the saved reply too). Now one engine-capability rule, from the facts Health reads, binds every recovery action (Send, the queue, Start building, Retry, Continue, Hand off, the quota card, an answer, Review) at the tap: only a confirmed unavailable engine holds, unknown never does, the hub-loss gate from 15 applies to all of them and a thread read fresh decides whether the card is still the latest turn. The card leads with one step (Decide A) with the rest under More, says why in plain words and names the ready engines, Codex included; Details are sanitized (no home folder, token, key or stack). Send and Start building wait with the reason, the draft and the thread's mode stay, and one line offers Open Health and each ready engine. A hand-off is one send under one id, and the hub moves the thread only when it takes the turn. An older card is a record with Details only. A failure without a saved reply shows the same card under the message, its cause never invented (Decide A). Review offers a ready engine and says why Claude is not on offer. Decisions taken from the ADR rows: F41 A, F42 A, F43 A, F47 A. Proven in Chromium at 390 and 1440 px, light and dark and with Reduce Motion (`ops/qa/scripts/recovery-actions.mjs`), and in the iPhone app on a simulator (`node ops/qa/iphone-sim.mjs --recovery`), light, dark with the largest text and Reduce Motion, landscape, an app relaunch and the main page as the before. An independent review then found five gaps, each reproduced as a failing test first and fixed: a refused hand-off (the Mac paused, a newer turn, the engine) kept nothing of the edited brief, and now keeps the panel and the brief and says why once; Send as new message was not held; a held failure could show while another device's run was starting; a recovered engine stayed held until a reload, and the hold now reads the hub's engines again while it shows (it never sends by itself); and the status said "Plan waiting for your approval" while Start building was held. Not verified: a physical iPhone, VoiceOver, a hardware keyboard, and the page's text at the largest Dynamic Type size (17).

### 17. Themes and readable text

M11, F68, F70. Run the appearance kickoff. Extend Dynamic Type across native and web surfaces. Verify largest sizes, keyboard and sheet changes, rotation, contrast and no clipped targets. Capture theme changes frame by frame. Retest later screens in phase 5.

**Status:** built 2026-12-19. The iPhone page follows Dynamic Type through AX5. At accessibility sizes the footer cards scroll within a cap while the thread keeps room to read. In short landscape with the keyboard up, the footer cards fold away and return when it closes. Appearance changes freeze web transitions and switch the app after the system fade. The native tab bar keeps its xLarge cap with the Large Content Viewer. The iPad page still uses the default text size. Physical iPhone, VoiceOver and hardware keyboard checks are pending. The [dark hold button](../state/questions/f70-hold-primary-through-menu.md) remains an open F70 exception.

## Phase 4. Specialist tools

### 18. Attachment intake

M09, F56, F57, F60, F61. S24. Run the intake kickoff with test-only attachments. Test direct native pickers and explicit paste, optional long-text conversion, unsupported input, long drafts, handoff and tray limits. Keep count, representative thumbnails and the ordered list. Group sent receipts compactly with per-file detail. Assert removal cannot reorder and paste never uploads before consent gates.

**Status:** built 2026-12-19, behind the test-only attachments flag. In the iPhone app (bridge 3) Photos, Camera and Files on ＋ open the system picker at once; the second menu is gone. The bytes reach the page once through a `luka-pick://` scheme handler, proven from the hub's http page on the simulator, so every intake limit and the 25 MB question run before any upload. A camera that is not there says so once. The field's own Paste takes a copied picture as a tile. A paste of 2,000 characters or 25 lines stays editable and the tray offers "Attach as file"; the words leave only when the file is ready, with Undo. From two files the phone's tray is one summary row (count, three thumbnails, every name in order for VoiceOver) that opens the ordered list, where remove and reorder are separate 44 pt targets; the hidden reorder targets no longer sit over remove. One status line in the tray carries upload progress, a picker opening, a long paste, the hand-off brief and the files' cost, a blocking state first; the mascot steps aside while files wait. Tiles say "Will send …" before Send. Three or more sent files (two under 400 px) group into one chip that names the worst downgrade and expands in place. Proven with web unit tests and on the simulator with a DEBUG fixture for the out-of-process pickers. Not verified: a physical iPhone, a real camera, the real Photos and Files pickers, VoiceOver and a hardware keyboard.

### 19. Attachment review

M10, F58, F59, F62, F63. Run the preview kickoff. Add capability reasons in both locations. Keep omissions visible, numbers in preview and confirmation, and exact payload one tap away. Retest F55 across reorder, page choice, long paste and changed engine. Verify selected accessibility states, stable targets and one gesture to close.

**Status:** built 2026-12-20, behind the test-only attachments flag. The attachment preview opens in a fixed full-height native sheet (`fixed: true`, `.large` only) with a pinned header and close button, fixed tabs and page chips above the scroll area, one continuous pull from the handle even when scrolled (cancelled midway keeps content), and a dismissal snapshot. **What the agent sees** leads with a plain summary of future-tense delivery, destination, estimate, omissions and notes, with the exact prepared payload behind **Show exact payload** (one tap away), **Original** intact, and inline reorder confirmation (**Moved to N of M**). The tray, hint bar and collapsed handoff chip use plain words without raw token shorthand or filenames; exact estimates stay in the preview and heavy-send confirmation (without repeating "added"), and cuts/name-only omissions show in both. Grok with files shows "Can't take files" beside the engine in both the web/Calm and native ＋ Agent menus and disables Send with the reason in place (and a VoiceOver hint) plus one tap to switch to a ready engine. Previews are bound to the concrete engine, order and selection (`previewMatchesSend`). Also fixed two empty-tray/paste-Undo bugs found while retesting F55: `AttachmentTileStrip` now renders `statusLine` when there are no tiles yet, and the paste Undo bar clears when the converted file leaves the draft. Proven with web unit tests, iOS unit tests (49/49), and simulator `ComposerUITests` `test11`, `test12`, `test19` (3/3 rounds) and `test22` (light and dark, plus motion recording). Not verified: physical iPhone, real pickers/camera, VoiceOver, hardware keyboard, AX sizes and landscape of the new sheet, Mac narrow/wide, and a live Grok-enabled simulator run (covered by unit tests).

### 20. Reply to exact work

F49, F50 and Mac Inspector return. S17, S18. Extend InspectorShell and ReviewFileScreen. Open a reply’s file, report or change directly. Preserve revisions, scroll and focus through expansion and Escape. Test stale refresh, absent history, renamed or inaccessible files and explicit current-file checkout. Explain unavailable scopes plainly. Verify Previous and Next and return to list. Update U16 and CV14.

### 21. Comment at the right line

F51. S13, S14, S15, S16. Open the editor immediately with scope editable. Distinguish removed and added sides, preserve previous-version comments with a clear route after commit and never retarget silently. Check syntax contrast and non-colour cues. Separate Stage and Revert from Comment and preserve existing Revert undo. Test changed hunks and keyboard cancellation.

### 22. Review through merge

F48. Consolidate existing commit, PR, merge and discard paths inside Changes. Retire duplicated review only after parity. Rehearse with disposable local checkouts and simulated remote outcomes. Test stale revisions, wrong branch, confirmation cancellation, concurrent writes, protected files and rollback. No real publish, merge or discard as a test. Stop if any existing safeguard disappears.

## Phase 5. Device proof

### 23. Accessibility pass

F53. S23. Exercise the integrated app on a real iPhone and Mac with VoiceOver and keyboard. Verify names, hit centres, focus order, one modal, page selection, reading anchors, dynamic text, notifications and no hidden failure after switching. Test the old native bridge too. Record unresolved device checks honestly. Keep the independent user acceptance item open until confirmed.

### 24. End-to-end acceptance

F54. Repeat critical journeys with safe fixtures on phone, Safari, installed web app and Mac. Test instant, 400 ms, slow, failed and interrupted actions, reduced motion, theme, rotation, offline return and disabled-feature rollback. Verify one accessible route for every tucked feature. Compare send latency, frame evidence and all confirmation boundaries. Recheck the exact engine input from 01. Publish the evidence and remaining risks. Do not enable attachments, change defaults or deploy. Activation is a separate decision.

## First build prompt

```text
Run iPhone audit 05, session 01 only, on the Mac with Xcode and high effort.
Read AGENTS.md and docs/ideas/2026-12-16-iphone-and-mac-build-order.md, especially “Use with every kickoff” and “01. Confirm the exact send”.
Read ADR 0075 F55, ADR 0064 §9 and the linked audit evidence. Reproduce first in isolation. Prove exact input, single dispatch and preservation of newer drafts. Keep attachments off on the live hub. One PR. Stop after 01.
```
