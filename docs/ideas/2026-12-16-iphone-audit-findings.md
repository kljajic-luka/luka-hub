# iPhone app audit: findings, parts 1 and 2

- Date: 2026-12-16
- Author: Claude Code, for Luka. Sessions 1 and 2 of the iPhone audit.
- Status: 72 findings and 28 small things. Session 1 stopped early at Luka's request; session 2 walked the rest: attachments, dark mode, losing the hub, large text, dictation, a running run, returning, files, rotation and part of the rest, see [Coverage](#coverage). Original observations retained. Decisions are in ADRs 0073 and 0074. Build work is open.
- Audited, session 1: `main` at `a66e1a1` plus the local branch `feat/calm-12a-native` at `1958631`, merged only in a throwaway worktree. The pushed copy of that branch (`d82c009`) is older.
- Audited, session 2: `main` at `cf97992`, which has 12a merged as `b757cc9` (PR 331). No local merges. Findings of session 1 that 12a touched were rechecked and say so.
- Why this layout: on `main` alone the phone showed the same old Home with Calm on or off ([00](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/00-why-12a.png)). Luka chose Calm with 12a.
- Seen on: iPhone 17, iOS 27.2 simulator, sample data, replayed or fake engines. Session 1: light mode, default text size. Session 2: mostly dark mode, plus the largest text size and landscape.
- Evidence: pictures and recordings on the never merged `chore/craft-gallery` branch, [part 1](https://github.com/kljajic-luka/luka-hub/tree/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native) and [part 2](https://github.com/kljajic-luka/luka-hub/tree/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2). Plain numbers link to part 1; numbers with a p or v link to part 2.

**The bar:** Claude for minimal function, Codex for attachments and everyday actions, Grok Bot for premium feel and mascot. Comparisons in F01 to F54 come from memory. Session 2 checked public sources for its own comparisons; [Not verified](#not-verified) lists which claims are sourced.

## The short version

The foundations are good: readable replies, an honest question card, a strong diff reader, a charming mascot, native sheets. What keeps the app from feeling premium is mostly **movement** (screens cut, text jumps, steps flicker) and **trust** (failures vanish, buttons lead nowhere, the app sends to engines it knows are down). Much of the movement work is planned in 12a, 12b and 16, but not all of it.

Session 2 adds attachments and the hard moments. **Attachments work** on Claude, Codex and Antigravity, in order, and the app is honest about what each engine gets. But getting a file in costs a second menu and a slow picker, the tray and preview take the screen, and one send lost most of its words. **Losing the hub is the weakest moment:** the app keeps showing a busy agent or blames Claude, and never says the Mac is out of reach. Nothing was lost when it came back. 12a removed the Home flash when a thread opens; Back and the edge swipe are unchanged.

## Ten findings that would change the feel most

1. F55 "Send anyway" can send a cut message (new in session 2)
2. F64 Nothing says the hub is gone (new)
3. F65 A running run is invisible from Home (new)
4. F01 The thread jumps while the reply is written
5. F14 A failed run disappears from Home and the Inbox
6. F56 Photos, Files and Camera each ask again (new)
7. F03 Tool steps flicker and push the page
8. F02 The wait says almost nothing
9. F09 Back does not move, and the edge swipe does not follow the finger (unchanged after 12a)
10. F57 Attachments push the thread off the screen (new)

Left the ten in session 2: F10 (12a solved half of it), F08, F12, F23 and F48. They still stand below with their own weight.

## What is good, keep it

- **Finished replies read well.** Clean type, good code blocks and tables, one quiet line with model, time and duration. [17](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/17-thread-scrolled-activity.png)
- **The mascot is alive in the right way.** During a run it walks along the bar, sits down while the reply is written, smiles at the end and slumps on failure. [m7](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m7-mascot-and-scroll-steps.png) [r6](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r6-answer-mascot-walk.mp4)
- **The question card.** Clear choices, Recommended marked, your own answer possible, and the arrow next to Send sends the answer to another engine in one move. No other app I know has that. [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png) [08](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/08-handoff-run-answer-menu.png)
- **Switching engine after a failure works.** The run moved to Antigravity, the thread stayed, and a line marks the change. [08](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/08-handoff-run-answer-menu.png)
- **Full screen diff.** Code first, Previous, Viewed and Next at the thumb. [11](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/11-diff-list-full-screen.png)
- **Comment, then Send to agent.** The right loop for reviewing on a phone. [12](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/12-diff-comment-to-agent.png)
- **Commit from the phone** works to the end, with a ready message, and Discard asks first. [12](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/12-diff-comment-to-agent.png) [13](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/13-commit-sheet.png)
- **Stop is fast** (0.2 to 0.4 s) and a queued message can be edited, sent now or removed. [06](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/06-reply-options-session-context-queued.png)
- **Opening a sheet** is smooth, about 0.5 s with a natural spring. [m5](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m5-close-inspector-open-projects-back.png)
- **The unreachable screen and Settings** are native, short and tell you what to do. [16](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/16-unreachable-settings.png)
- **The words of Start a project** ("Say it the way you would to a friend") are the best in the app. [15](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/15-new-project.png)
- **Files reach every engine in order** (session 2). Codex got two pictures and four files in tile order; Claude and Antigravity too. Files sent earlier follow the thread to the next engine as a list. [p08](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/08-sent-receipts.png) [p07](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/07-engines-grok-claude-agy.png)
- **Honest about pictures.** "No location or camera data", and the preview shows exactly what the engine will get. [p03](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/03-preview-sheet.png)
- **Grok is caught before Send** with one plain sentence and a one tap Switch to Claude. Remove has Undo. A screenshot gets Fix this and Explain this. [p07](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/07-engines-grok-claude-agy.png)
- **Losing the hub loses nothing.** The draft, the photo and the finished answer were all there when it came back, within 2 to 3 s. A draft also survives ten minutes away. [p11](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/11-hub-frozen-in-use.png) [p12](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/12-hub-frozen-mid-reply.png)
- **Dark mode reads well** on Home, threads, sheets, the + menu and the preview. [p09](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/09-dark-screens.png)
- **Your own answer to a question** folds into a clean "Answered" card with the time. [p24](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/24-edit-answer-save.png)

## Taps for everyday tasks

Counted on screen, typing not counted. "Fewest" is the fewest taps I can imagine, not a proposal. Seconds are only given where a recording shows them; the simulator is slower than a phone.

| Task | Now | Fewest | Notes |
|---|---:|---:|---|
| Start a thread from Home and send | 2 | 2 | Field, send. Thread on screen after 0.37 s. You cannot see where it goes |
| Start in a chosen project | 4 | 2 | Projects, New thread, field, send. Counted, not run |
| Start a new project | 5 | 3 | One of them only closes the keyboard |
| Switch engine | 3 | 1 | +, Agent, engine |
| Switch model | 3 | 1 | +, Model, model. Counted, not run |
| Answer a question | 2 | 1 | Choice, Send answer |
| Answer and move to another engine | 3 | 2 | |
| Approve a plan | 1 | 1 | From the thread |
| Open the item Home shows | 1 | 1 | |
| Open another waiting item | 3 | 1 | Home count, row, Open thread |
| Reopen a recent thread | 2 | 1 | Projects, thread. About 0.4 s of wrong frames |
| Find an old thread | 3 | 2 | Menu, Search, result. Titles only. From Home it is in + or Projects |
| Queue a follow up | 1 | 1 | Send during the run |
| Stop a run | 1 | 1 | With an empty field |
| See what changed | 1 | 1 | Review changes, but see the finding on older turns |
| Comment on code and send it | 4 | 3 | Line, Comment, Add comment, Send to agent |
| Commit | 4 | 2 | Review changes, Commit…, use the message, Commit |
| Check usage | 2 | 1 | Title, Usage and limits. Three from Home |
| Attach a photo | 5 | 3 | +, Photos, Photo Library, photo, Add. The second menu is the extra step. Cold picker 2.5 s, warm 0.3 to 1 s |
| Attach a file from the phone | 7 | 3 | +, Files, Choose Files, Browse, On My iPhone, file, Open. The picker took 3 to 7 s cold and opened on an empty Recents |
| Take a photo | 5 | 3 | +, Camera, the second menu, shutter, Use Photo. Counted, not run: the simulator has no camera |
| Paste a copied picture | not possible | 2 | Long press shows no Paste for a picture |
| Pick pages of a PDF | 2 + 1 per page | 1 + 1 per page | Open the preview, pages, close. The sheet moves under the finger after the first page |
| Remove a file, then undo | 1, 1 | 1, 1 | |
| Send files after picking an engine that cannot take them | 4 | 1 | +, Agent, Grok, then Switch to Claude |
| Dictate | not reachable | 1 | The test hub has no speech service, so the mic is off |
| Check a running run from Home | 2 | 0 | Projects, thread. Home shows nothing about it |
| Back to the last thread after ten minutes | 2 | 0 | Projects, thread. The app shows the thread first, then moves to Home |
| Answer a question in your own words | 2 | 2 | Field, Send answer |

## Findings

Hurt means how much it hurts daily use. Tags come from a check after the walkthrough against `docs/adr`, `docs/ideas`, the research ledgers and `docs/state/next`.

### A. The AI reply, from send to finished

#### F01 · The thread jumps while the reply is written

- **Where:** Thread, streaming text
- **Now:** When the first words arrive, everything on screen moves up about 25 pt in one frame. Later, each new block moves it again: about 65 pt in one frame when a code block starts, then about 20 pt more 0.1 s later. There is no easing between positions.
- **Why it falls short:** This is the moment you watch most. The eye loses its line each time. From memory, Claude and Codex hold the read position still or glide it.
- **Evidence:** [m2](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m2-wait-tools-first-words.png) [m7](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m7-mascot-and-scroll-steps.png) [r1](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r1-send-to-finish.mp4) [r6](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r6-answer-mascot-walk.mp4). Steps: Send any message and watch the top line of the thread. Frames 15.19 to 15.89 s in m2, and 19.183 to 19.300 s in the last row of m7.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0048 decision 3 asks for 0 px shift of the first visible line, ADR 0066 decision 5 says keep existing lines fixed. Ledger U12 and TX08 call this built, so it may be a phone regression.
- **Decide:** What should the thread do while a reply grows past the screen? **A)** Stay still and let the text run under the bar until you scroll. **B)** Follow the text with a smooth glide. **C)** Follow only until the first full screen, then stay still.

#### F02 · The wait says almost nothing

- **Where:** Thread, status line
- **Now:** About 0.6 s of nothing, then small grey text, "Starting Antigravity…", unchanged for about 4 s. No elapsed time, no progress and no placeholder where the reply will be.
- **Why it falls short:** A still line of 12 to 13 pt grey text reads as stuck. Claude (from memory) keeps a visible sign of life in the reply's place.
- **Evidence:** [m2](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m2-wait-tools-first-words.png) [r1](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r1-send-to-finish.mp4). Steps: Send a message on the stream hub. The replay is silent for 4.5 s on purpose; real waits vary.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Already planned: the Calm wait of slice 08 (ledger D04) is on the Mac only and reaches the phone with slice 12 (12b).
- **Decide:** Is the Mac's wait design (step, ribbed line at 3 s, seconds at 10 s) right for the phone too? **A)** Same design, same numbers. **B)** Same design, sooner signs of life on the phone. **C)** Design a phone wait of its own.

#### F03 · Tool steps flicker and push the page

- **Where:** Thread, status line and file chip
- **Now:** Between every two tool steps the line shows "Working" for about 0.4 s: Reading, Working, Reading, Working, Editing, Working, Running. Texts swap with no fade. When a file is edited, its chip appears above the line and pushes it down about 37 pt in one frame.
- **Why it falls short:** Five real steps look like ten nervous ones. A premium run feels like one calm line that changes.
- **Evidence:** [m2](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m2-wait-tools-first-words.png) [r1](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r1-send-to-finish.mp4). Steps: Send a message and watch 7.5 to 15.2 s.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** New. Ledger TX01 (calm phase folding) is marked built, but its settled line was not what I saw during the run.
- **Decide:** How should the gap between two steps look? **A)** Keep the last step until the next one starts. **B)** Fold steps into one line with a count. **C)** Show each step as a row that stays.

#### F04 · Finished lines re-wrap while new words arrive

- **Where:** Thread, streaming text
- **Now:** A word that already sits on one line moves to another when more text comes. At 23.60 to 23.65 s "the" jumps from the start of line 3 to the end of line 2 and the lines below shift sideways.
- **Why it falls short:** Text you are reading should never move. It makes good type look unstable.
- **Evidence:** [m3](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m3-finish.png) [r1](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r1-send-to-finish.mp4). Steps: Send a message and watch the last paragraph.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0066 decision 5, keep existing lines fixed. The cause was not checked.
- **Decide:** May the last paragraph re-wrap when it is finished? **A)** Never re-wrap. **B)** Allow one re-wrap at the end, faded. **C)** Leave as is.

#### F05 · The finish is a one frame swap

- **Where:** Thread, end of a reply
- **Now:** "Writing reply" stays about 0.35 s after the last word. Then in one frame the footer replaces it, the text shifts about 4 pt, the file chip disappears, the placeholder changes and stop becomes send. Only the "Done" label fades in (about 0.15 s).
- **Why it falls short:** Five changes at once feel like a page refresh, not an arrival.
- **Evidence:** [m3](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m3-finish.png) [r1](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r1-send-to-finish.mp4). Steps: Frames 23.95 to 24.05 s. The vanishing chip may come from the sample data, because no file was really changed.
- **Daily hurt:** Medium. **Confidence:** High, except the chip: low.
- **Tag:** Partly planned: ledger D05 (slice 09) covers the mascot and the summary, not this swap.
- **Decide:** What should the end of a reply feel like? **A)** Footer fades into space that was already reserved. **B)** Short settle of text, footer and mascot together. **C)** No motion, but nothing may move.

#### F06 · The keyboard stays up for the whole reply

- **Where:** Composer
- **Now:** After you send, the keyboard stays. The reply has less than half the screen for all 22 s.
- **Why it falls short:** Reading is the next thing you do after sending. From memory, Claude on iPhone gives the space back.
- **Evidence:** [m1](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m1-send-from-home.png) [m2](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m2-wait-tools-first-words.png) [17](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/17-thread-scrolled-activity.png). Steps: Type on Home, send, do nothing.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New. ADR 0048 decision 18 only says the keyboard never rises by itself.
- **Decide:** After a send, should the keyboard go down? **A)** Always. **B)** Only when the run is expected to be long. **C)** Keep it, for quick follow ups.

#### F07 · The Done label is cut off at the screen edge

- **Where:** Mascot label, end of a run
- **Now:** When the mascot stands on the right, "Done · Save what we learned?" first shows on its left, then flips in one frame to its right and runs off the screen.
- **Why it falls short:** The one friendly moment of the run ends with clipped text.
- **Evidence:** [08](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/08-handoff-run-answer-menu.png) [m7](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m7-mascot-and-scroll-steps.png). Steps: Hand off a run and wait until about 7 s after it finishes. Frames 30.23 and 30.40 s.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** New.
- **Recheck 02:** "Done · Save what we learned?" went away by itself after about 10 s. With a fake engine, tapping it showed a developer error, see F43.
- **Decide:** Where should the label go when the mascot is near an edge? **A)** Always on the side with more room, fixed for its lifetime. **B)** Mascot walks back first. **C)** Centre the label above the bar.

### B. Moving between screens

#### F08 · Sending from Home is a hard cut

- **Where:** Home to thread
- **Now:** 0.37 s after the tap, Home is replaced by the thread in one frame. The message does not travel, the bar shrinks and the mascot changes place and colour in the same frame.
- **Why it falls short:** This is the first impression of every new task.
- **Evidence:** [m1](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m1-send-from-home.png) [r1](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r1-send-to-finish.mp4). Steps: Type on Home and send. Frames 1.233 and 1.267 s.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Already planned: slice 16, 260 ms from Home (ADR 0067 decision 5, ledger D07). It comes after 12b, 13, 14 and 15.
- **Decide:** Should this stay in slice 16 or move forward? **A)** Keep the order. **B)** Do it with the phone work of 12b. **C)** Do a simple fade now and the travel later.

#### F09 · Back does not move, and the edge swipe does not follow the finger

- **Where:** Thread to Home
- **Now:** Back swaps the screen in one frame. During an edge swipe nothing moves; after it completes the screen is swapped in one frame.
- **Why it falls short:** Every good iPhone app slides here. Without it the app feels like a web page.
- **Evidence:** [m4](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m4-open-thread-back-keyboard.png) [m5](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m5-close-inspector-open-projects-back.png) [r3](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r3-inspector-back-projects.mp4) [r4](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r4-open-thread-edge-swipe.mp4). Steps: Tap Back: 2.833 to 2.850 s in m5. Swipe from the left edge: 4.50 to 4.95 s in m4.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Partly planned: 12a only reports a completed swipe to the page, so it would still not follow the finger. ADR 0048 decision 20 chose not to build a native navigation stack.
- **Recheck 02:** After 12a, in dark mode: a slow edge swipe with a 0.6 s hold moved nothing, then Home replaced the thread in one frame (4.067 to 4.100 s). Unchanged. [p26](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/26-frames-edge-swipe.png) [v7](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/v7-projects-thread-edge-swipe.mp4)
- **Decide:** How much should Back feel native? **A)** A real slide that follows the finger, even if it needs a native stack. **B)** A short slide on tap and on release, no following. **C)** Keep the cut.

#### F10 · Opening a thread from Projects blanks the sheet and flashes Home

- **Where:** Projects sheet to thread
- **Now:** On tap the sheet turns blank white, Home shows behind it, then Home becomes the thread in one frame while the blank sheet slides away. About 0.35 s.
- **Why it falls short:** You see three wrong things before the right one, each time you reopen a thread.
- **Evidence:** [m4](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m4-open-thread-back-keyboard.png) [r4](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r4-open-thread-edge-swipe.mp4). Steps: Projects, tap any thread. Frames 0.930 to 1.297 s.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Partly planned: 12a (ledger CU18) owns these sheets and is still open.
- **Recheck 02:** After 12a the thread is ready behind the sheet, so Home no longer flashes. The sheet still turns blank in one frame (0.303 to 0.337 s) and slides away empty. Half solved. [p25](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/25-frames-projects-to-thread.png) [v7](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/v7-projects-thread-edge-swipe.mp4)
- **Decide:** What should you see between the tap and the thread? **A)** Sheet keeps its content and slides away over the ready thread. **B)** Thread grows out of the row. **C)** Instant swap, no sheet motion.

#### F11 · Sheets lose their content before they close

- **Where:** Inspector and other native sheets
- **Now:** The content vanishes one frame before the sheet starts to slide, so an empty glass panel leaves the screen (about 0.3 s).
- **Why it falls short:** It reads as a glitch and it repeats on every close.
- **Evidence:** [m5](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m5-close-inspector-open-projects-back.png) [r3](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r3-inspector-back-projects.mp4). Steps: Open the inspector, tap the cross. Frames 0.483 to 0.617 s.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Partly planned: 12a, still open.
- **Recheck 02:** Still true after 12a for the Projects sheet. [p25](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/25-frames-projects-to-thread.png)
- **Decide:** Is a solid sheet with its content enough, or should closing be reworked as a whole? **A)** Keep content until the sheet is gone. **B)** Rework open and close of all sheets together. **C)** Leave as is.

#### F12 · The thread and the keyboard move separately

- **Where:** Thread, keyboard up and down
- **Now:** Keyboard up: text and mascot jump to their final place in one frame while the bar and keyboard are still sliding, so the mascot floats alone. Keyboard down by drag: the bar passes over the reply footer and the mascot comes back last.
- **Why it falls short:** From memory, Claude and Messages move as one surface. This is felt many times a day.
- **Evidence:** [m4](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m4-open-thread-back-keyboard.png) [r5](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r5-keyboard.mp4). Steps: Tap the field in the plan thread, then drag down. Frames 3.147 to 3.413 s and 5.276 to 5.512 s.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Already planned in part: 12b (native composer parity).
- **Decide:** Should text, mascot and bar be one moving surface? **A)** Yes, all together. **B)** Bar and keyboard together, text fades. **C)** Text stays, only the bar moves.

#### F13 · Cold launch shows four different screens

- **Where:** App launch
- **Now:** White for about 3 s, then a spinner with "Connecting to Luka Hub…" for about 1.3 s, then grey boxes of a Home with two large cards for about 0.25 s, then the real Home, which has no cards. About 4.9 s in all.
- **Why it falls short:** The boxes promise a page that does not exist, and white for 3 s looks like a crash.
- **Evidence:** [m6](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m6-cold-launch.png) [r2](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r2-cold-launch.mp4). Steps: Close the app, open it. Debug build in the simulator, so the times will be shorter on your phone. The order of screens is certain.
- **Daily hurt:** Medium. **Confidence:** High for the order, low for the times.
- **Tag:** Ledger U04 (launch without a flash) is marked built; the boxes are older than the Calm Home. Touches 12a.
- **Recheck 02:** On a freshly started hub the "Connecting to Luka Hub…" spinner stayed 6 to 11 s before Home. No picture.
- **Decide:** What should the first second show? **A)** The last thread or Home from memory, then live data. **B)** One calm mascot screen until ready. **C)** Boxes that match the real Home.

### C. Home

#### F14 · A failed run disappears from Home and the Inbox

- **Where:** Home and Inbox
- **Now:** A run failed in "Onboarding copy". Two letters were then left in its message box. After a relaunch Home says only "1 needs you" and the Inbox lists that thread as "Unsent draft", with no word about the failure. Later a plan's run failed, I had seen the card, and Home was completely empty.
- **Why it falls short:** The main promise of this app is that you can walk away and trust Home.
- **Evidence:** [07](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/07-inbox-failure-card-handoff.png) [10](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/10-home-empty-changes-empty.png) [m6](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m6-cold-launch.png). Steps: In a thread on an engine that cannot sign in, send, wait for the failure, type two letters, reopen the app, open the Inbox. The Inbox was not checked in the second case.
- **Daily hurt:** High. **Confidence:** High for the first case, medium for the second.
- **Tag:** Conflicts with a decision: ADR 0066 decision 2, failures and approvals persist until resolved. Slice 09 clears a failure once opened, which may explain the second case.
- **Decide:** When is a failure finished? **A)** When the thread runs again or you dismiss it. **B)** When you have opened it. **C)** Keep it, and show draft and failure together.

#### F15 · Home does not say where a prompt goes

- **Where:** Home, message bar
- **Now:** No project, engine or model is shown. My first prompt went to Rhythm on Antigravity without a word.
- **Why it falls short:** With several projects and engines this is the one fact you need before sending. It is also the app's main idea.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png) [m1](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m1-send-from-home.png). Steps: Open Home, type, send.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Already planned: ADR 0067 decision 1 (always show where a draft will go), phone part in 12b. It puts the project in the bar and the engine in the + menu.
- **Decide:** On the phone, is the project enough, or must the engine show too? **A)** Project only. **B)** Project and engine. **C)** Project, plus the engine only when it is not your usual one.

#### F16 · Home is empty between the first lines and the bar

- **Where:** Home
- **Now:** With one waiting item, about 60 percent of the screen is blank. No recent thread and no way to reopen one without a sheet.
- **Why it falls short:** Reopening the last thread costs two taps and a full list. From memory, Claude and Codex put recent chats one tap away.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png) [10](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/10-home-empty-changes-empty.png). Steps: Open Home.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0066 decisions 7 and 10 and ADR 0067 (a clean Home has no dashboard). Under ten minutes away the app returns to the last thread, which covers part of it.
- **Decide:** Should Home offer a way back to recent work? **A)** Keep it empty. **B)** One quiet line: the last thread. **C)** Two or three recent threads.

#### F17 · The waiting item looks unfinished

- **Where:** Home, top
- **Now:** The text starts 6 pt from the screen edge and touches the header, while the bar sits at 12 pt. The title is smaller and tighter than its label. "Open thread" and "1 needs you · 1 failed" are plain grey text 34 pt high, with no sign that they are buttons.
- **Why it falls short:** The most important thing on Home has the weakest design on Home.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png). Steps: Open Home with a waiting plan.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Already planned: 12b draws waiting work on the phone; the spacing on the approved frame is 16 pt.
- **Decide:** How strong should one waiting item look? **A)** A card with one clear button. **B)** Plain text, well spaced, whole area tappable. **C)** A line above the bar next to the mascot.

#### F18 · A grey update button sits in every header

- **Where:** Header, all screens
- **Now:** The only filled shape in the header is a disabled download icon ("Up to date"). It does nothing.
- **Why it falls short:** It is the strongest element on the screen and has no job most days.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png) [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png). Steps: Open any screen.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts with a decision: Board 2 Thread C allows Back, title and Inspector. The button came with PR 325.
- **Recheck 02:** Not seen in session 2. The button only draws when the hub reports update state (`CalmUpdateButton.tsx`), and these test hubs report none. The code is unchanged since PR 325, so the finding stands for your hub.
- **Decide:** When should the update button show? **A)** Only when there is an update. **B)** Never in the header, only in the Inbox. **C)** Always, but quieter.

#### F19 · Placeholders are cut off

- **Where:** Message bar
- **Now:** "Describe a task or ask a que…" on Home and "Describe the change for Rh…" in threads.
- **Why it falls short:** Cut text in the one fixed control looks careless.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png) [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png). Steps: Open Home or any thread.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0067 package fixes the exact words for Home. Board 2 uses "Ask a follow-up" in threads.
- **Recheck 02:** Still cut in dark mode and after 12a. At the largest text size the Home placeholder is also cut at the top and bottom, see F68. [p22](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/22-large-text.png)
- **Decide:** Shorter words on the phone, or a taller bar? **A)** Shorter words. **B)** The two row bar of 12b, then keep the words. **C)** Leave as is.

#### F20 · The microphone is grey with no reason

- **Where:** Message bar
- **Now:** Dictate is disabled on Home and in every thread. Nothing says why.
- **Why it falls short:** A dead button in the main bar feels broken.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png) [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png). Steps: Open any screen on the throwaway hub, which has no speech service. I did not check what your real hub shows.
- **Daily hurt:** Medium. **Confidence:** Medium.
- **Tag:** New. ADR 0067 asks for disabled reasons in the picker, not here.
- **Recheck 02:** Same in session 2. The reason exists ("Voice input is not configured on this hub") but only as a web tooltip, which a phone never shows. VoiceOver hears "Dictate, dimmed". With the keyboard up, the keyboard's own mic works next to the dead one. Recording, transcribing and saved recordings were not reached: that needs a speech service on the test hub, and the simulator would record the Mac's real microphone.
- **Decide:** What should a tap on an unavailable microphone do? **A)** Say why, with one way forward. **B)** Hide it. **C)** Use the iPhone's own dictation instead.

#### F21 · The + menu puts the least used item first

- **Where:** + menu
- **Now:** "New line" is first. Two greyed items (Tidy up, Copy message) always show. Changing the engine takes three taps (+, Agent, Codex). Claude says "Unavailable" with no reason.
- **Why it falls short:** Engine choice is what makes this app special, and it is buried under a line break.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png). Steps: Tap +, then Agent.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Already planned in part: 12b. ADR 0048 decision 18 put these in the + menu; the ADR 0067 package asks for disabled reasons.
- **Decide:** What should + be for? **A)** Adding things (files, photos); engine moves elsewhere. **B)** Engine and model first, the rest below. **C)** Keep one menu, reorder by use.

#### F22 · The mascot's sheet has nothing to say at rest

- **Where:** Home, tap the mascot
- **Now:** It says "Ready when you are." twice and offers "What's it doing?", "Is it stuck?" and "Ask Antigravity about this run…" when there is no run. Its look (dimmed page, own handle) differs from the native sheets.
- **Why it falls short:** Tapping the mascot is the playful moment. Grok Bot (from memory) rewards it.
- **Evidence:** [02](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/02-mascot-inbox-filters.png). Steps: On Home, tap the mascot.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** New.
- **Decide:** What should a tap on the resting mascot do? **A)** A small reaction only. **B)** Show what happened lately. **C)** Nothing until there is a run.

### D. Inbox, projects and search

#### F23 · Every Inbox row opens a page that only leads to another page

- **Where:** Inbox
- **Now:** A row opens a nearly empty page with "Back to Inbox", the title again and one or two lines, then a button to the real place. Some pages say the same sentence twice ("Watch service unavailable."). On Home, "1 needs you · 1 failed" opens the whole Inbox, not those items. From Home to a waiting thread this way is three taps.
- **Why it falls short:** It doubles the taps of the screen that exists to save them.
- **Evidence:** [03](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/03-inbox-relay-pages.png) [02](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/02-mascot-inbox-filters.png). Steps: Home, Inbox, any row.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** New. The route list in the Home package (R01, R11) asks for one or two actions.
- **Decide:** What should a tap on an Inbox row do? **A)** Open the real place at once. **B)** Expand in place with the actions. **C)** Page only where there is something to read.

#### F24 · The Inbox mixes work with fixed menu entries

- **Where:** Inbox
- **Now:** Four real items sit above Morning brief, Pull requests and CI, Health, Usage and limits, Auto-runs, Brain digest and Weekly tidy up, in the same style. "Follow up" shows nearly the same list as "All". No times, no counts, no colour for failed or waiting.
- **Why it falls short:** You cannot see at a glance whether anything needs you.
- **Evidence:** [02](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/02-mascot-inbox-filters.png) [07](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/07-inbox-failure-card-handoff.png). Steps: Open the Inbox, switch filters.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts in part: ADR 0066 decision 7 and ADR 0067 decision 4 place brief, digest and CI in the Inbox, with urgent work first.
- **Decide:** Where do the fixed entries belong? **A)** Show one only when it has news. **B)** A separate group below a divider. **C)** Out of the Inbox.

#### F25 · A row looks selected before you touch it

- **Where:** Inbox
- **Now:** The first row is grey when the sheet opens, and the last visited row is grey when you come back. The selected filter is darker than its group and the labels shift a little.
- **Why it falls short:** On a touch screen a filled row means pressed.
- **Evidence:** [02](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/02-mascot-inbox-filters.png) [07](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/07-inbox-failure-card-handoff.png). Steps: Open the Inbox.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** New. Possibly the Mac's keyboard selection showing on the phone.
- **Decide:** Should the phone ever show a selected row? **A)** No. **B)** Only for a moment after coming back. **C)** Leave as is.

#### F26 · The Projects sheet is heavy

- **Where:** Projects
- **Now:** Three black "New thread" buttons, one per project, also for empty ones. Threads show no time, engine or running state. No search. "Start a project" sits at the very bottom edge.
- **Why it falls short:** The loudest thing is the rarest action; the threads you came for are the quietest.
- **Evidence:** [04](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/04-usage-health-projects-stacked-sheets.png). Steps: Home, Projects.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Partly planned: 12a built this sheet; its content was not listed as open.
- **Decide:** What is this sheet mainly for? **A)** Reopening threads. **B)** Starting in the right project. **C)** Both, with projects folded.

#### F27 · Starting a project: the button hides behind the keyboard

- **Where:** Start a project
- **Now:** While you type, "Start project" is under the keyboard, so you must close the keyboard first: five taps and one sentence. The text fields have no outline until focused. Only Antigravity and Claude are offered, not Codex.
- **Why it falls short:** Starting projects is the purpose of the app. The words and the idea of this page are very good.
- **Evidence:** [15](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/15-new-project.png) [r7](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r7-new-project.mp4). Steps: Projects, Start a project, type, try to start.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New. Codex is picked by hand by rule (AGENTS.md), which does not explain why it cannot be picked here.
- **Decide:** How should starting a project work on the phone? **A)** One sentence in the message bar, like any prompt. **B)** Keep the page, start button above the keyboard. **C)** A short guided flow.

#### F28 · The hub's own instructions appear as your message

- **Where:** New project and Start building
- **Now:** After one sentence, the thread shows a 12 line message in your bubble ("Be my first teammate on this. Don't write code yet…"). "Start building" does the same.
- **Why it falls short:** It looks as if you wrote it, and it fills the first screen of a new project.
- **Evidence:** [15](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/15-new-project.png) [09](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/09-answer-sent-plan-fails.png). Steps: Start a project, or approve a plan.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New.
- **Decide:** What should your bubble show? **A)** Only your own words, with "View full prompt". **B)** A short line such as "Started the first step". **C)** Everything, as now.

#### F29 · Search finds titles only and opens with review chains

- **Where:** Search or jump to
- **Now:** "headphones" is in the Metronome thread, but the result is "No matching threads or actions". An empty search lists three review chains first; recent threads are not shown. The sheet changes height while you type. The hint says "companies" where the app says projects.
- **Why it falls short:** On a phone, search is how you get back to old work. From memory, Claude and Codex show recent chats first.
- **Evidence:** [14](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/14-search-rename.png). Steps: Thread menu, Search or jump to…, type metro, then headphones.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Order and groups already planned: slice 13 (ledger CU19). Searching inside messages is new.
- **Decide:** Should search look inside messages? **A)** Yes, for all threads. **B)** Titles and the first message. **C)** Titles only.

### E. Inside a thread

#### F30 · The title is cut to make room for "Usage unknown"

- **Where:** Thread header
- **Now:** "Practice streaks on the home screen" shows as "Practice stre…" because "Usage unknown" takes more room. Usage was never known in this hub.
- **Why it falls short:** The header answers a question you did not ask and hides the one you did.
- **Evidence:** [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png) [10](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/10-home-empty-changes-empty.png). Steps: Open any thread.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Already planned: Board 2 Thread C shows the title only, usage from 80 percent (ADR 0066 decisions 9 and 10).
- **Recheck 02:** Each engine switch puts "Usage unknown" back next to the title. [p07](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/07-engines-grok-claude-agy.png)
- **Decide:** What may stand next to the title? **A)** Nothing. **B)** Usage from 80 percent only. **C)** The engine.

#### F31 · Your own messages are hard to see

- **Where:** User message
- **Now:** White bubbles on a near white page. Copy and edit always show below, in a row of their own (44 pt).
- **Why it falls short:** In light mode the two voices of the conversation blend together, and each message carries tools you rarely need.
- **Evidence:** [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png) [17](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/17-thread-scrolled-activity.png). Steps: Open any thread in light mode. Dark mode was not checked.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts with a decision: ledger TX14 and TX15 (built) keep these actions visible on touch.
- **Recheck 02:** In dark mode your bubbles are a clear grey on near black. The light mode problem does not carry over. [p24](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/24-edit-answer-save.png)
- **Decide:** Where should copy and edit live on the phone? **A)** Long press. **B)** A tap on the bubble shows them. **C)** Always visible, as now.

#### F32 · A dead band sits between the text and the bar

- **Where:** Thread, bottom
- **Now:** About 60 pt above the bar is kept for the mascot. Text is cut there by a hard line instead of running under the bar.
- **Why it falls short:** It costs two lines of reading on every screen and makes the bar look pasted on.
- **Evidence:** [17](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/17-thread-scrolled-activity.png) [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png). Steps: Scroll any long reply.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Partly planned: 12b, and ADR 0066 decision 10 (protect reading beneath the bars).
- **Decide:** How may the mascot use space? **A)** Sits on the bar, text runs behind. **B)** Keeps its band only during a run. **C)** Keeps its band.

#### F33 · Jump to latest covers the text

- **Where:** Thread
- **Now:** The pill sits on top of text and table cells. It also shows when the end is only about 50 pt away.
- **Why it falls short:** It hides the line you are reading and offers a trip you do not need.
- **Evidence:** [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png) [17](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/17-thread-scrolled-activity.png). Steps: Scroll up a little in a finished thread.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** New. Ledger U12 built the pill.
- **Recheck 02:** With files: after sending to Codex, and after the photo picker closed, the pill sat over your own message and its files, about 50 pt from the end. [p08](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/08-sent-receipts.png)
- **Decide:** When and where should it show? **A)** Only a full screen away, at the edge as an icon. **B)** Where it is, but later. **C)** Leave as is.

#### F34 · The plan card's header is broken

- **Where:** Plan card
- **Now:** The title touches the top border, "Saved to STATE.md" spills out of the coloured band, and markdown signs show as text ("**whole repository**"). On this thread the mascot does not say "Needs you", though Home does.
- **Why it falls short:** Approving a plan is a big decision and this is its card.
- **Evidence:** [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png) [15](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/15-new-project.png). Steps: Open "Lesson plan for week two", or start a project. The text of the second card is sample text.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New.
- **Recheck 02:** Dark mode: the same cut, the amber band ends in the middle of "Saved to STATE.md". "Starts in an isolated worktree" is a git word on the card. [p09](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/09-dark-screens.png)
- **Decide:** What must a plan card show at a glance? **A)** Goal and first step, the rest folded. **B)** The full plan, with a clean header. **C)** One line and a button, the plan in a sheet.

#### F35 · The thread menu has 12 or 13 entries

- **Where:** Thread menu
- **Now:** It mixes thread actions, navigation and app settings, shows keyboard shortcuts (^O, ⌘K) and includes "Craft Lab". It is a web menu, while + is native.
- **Why it falls short:** From memory, Claude's menu in a chat has a handful of entries. Nobody has a ⌘ key on an iPhone.
- **Evidence:** [13](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/13-commit-sheet.png). Steps: Tap the thread title.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Partly planned: slice 13 and ledger CU18 (native pull down menus). ADR 0048 decision 4 wanted Craft Lab hidden.
- **Decide:** What belongs in a thread's menu? **A)** Only this thread: rename, pin, changes. **B)** Thread first, the rest behind More. **C)** Everything, as now.

#### F36 · Sheets have several different looks and can stack

- **Where:** All sheets
- **Now:** Grey native sheets with a cross, a white native sheet with a purple Done, web sheets that dim the page, and a popover with no way to close. A tap outside a half sheet does not close it, and the thread menu then opens underneath.
- **Why it falls short:** The app feels like several apps.
- **Evidence:** [04](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/04-usage-health-projects-stacked-sheets.png) [06](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/06-reply-options-session-context-queued.png) [12](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/12-diff-comment-to-agent.png). Steps: Open Reply options, then tap the title. Compare Inspector, Commit, Search, Usage.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0048 decision 19, other sheets stay web for now.
- **Decide:** Should all sheets become one kind? **A)** Yes, all native. **B)** All one look, native or not. **C)** Only the daily ones.

#### F37 · The handoff panel stays over the bar during the run

- **Where:** Thread, after Hand off
- **Now:** After a handoff starts, a panel with Continue, Critique, Unstick and "Preview / Edit handoff brief" stays above the bar for the whole run. The brief has already been sent.
- **Why it falls short:** It takes a sixth of the screen for choices that no longer matter.
- **Evidence:** [08](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/08-handoff-run-answer-menu.png) [09](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/09-answer-sent-plan-fails.png). Steps: On a failed run: Hand off, Hand off to Antigravity. Also after answering a question on another engine.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New.
- **Recheck 02:** The same panel (Continue, Critique, Unstick, "Fresh + Ledger · ~287 tokens") appears as soon as you pick another engine in the + menu, before anything is sent, and sits above the file tray. See F57. [p02](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/02-tray-stack-keyboard.png)
- **Decide:** What should remain after a handoff starts? **A)** Only the line "Claude to Antigravity · View brief". **B)** The panel, folded. **C)** The panel, as now.

#### F38 · Messages from the app cover your own

- **Where:** Toasts
- **Now:** "Follow-up queued", "Run stopped" and "Project created" appear on top of your message.
- **Why it falls short:** They hide the thing you just wrote and say what the bar already shows.
- **Evidence:** [06](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/06-reply-options-session-context-queued.png) [15](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/15-new-project.png). Steps: Send a second message during a run.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** New.
- **Decide:** Are these toasts needed on the phone? **A)** Remove where the bar or mascot already says it. **B)** Move them. **C)** Keep.

#### F39 · Text fields show the old web keyboard bar

- **Where:** Search, comments, rename, Start a project
- **Now:** Above the keyboard sits a bar with two arrows and a check, about 48 pt high. Rename happens in a small box in the header that shows only the end of the name.
- **Why it falls short:** It gives away that these are web forms, and takes space where there is little.
- **Evidence:** [14](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/14-search-rename.png) [12](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/12-diff-comment-to-agent.png) [15](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/15-new-project.png). Steps: Open Search, or comment on a line, or Rename.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New. The main message bar is native and does not have this.
- **Recheck 02:** Also in the PDF Pages field (a letter keyboard, not numbers) and in the question card's own answer field, where it stacks under the message bar. See F59 and F72. [p04](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/04-pdf-pages-keyboard.png) [p24](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/24-edit-answer-save.png)
- **Decide:** How far should native typing go? **A)** Everywhere you type. **B)** Search and rename. **C)** Only the message bar, hide the extra row elsewhere.

#### F40 · Work inside the inspector is cramped

- **Where:** Inspector, half height
- **Now:** It opens at half height with a blank strip at the bottom that cuts the last row, and the thread behind scrolled when I opened it. From Home, Files lists files of another thread.
- **Why it falls short:** You open it to look at something, and you get half of it.
- **Evidence:** [06](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/06-reply-options-session-context-queued.png) [04](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/04-usage-health-projects-stacked-sheets.png). Steps: Open the inspector in a thread, then Context.
- **Daily hurt:** Low. **Confidence:** Medium.
- **Tag:** Conflicts with a decision: ADR 0048 decision 19, inspector at half height.
- **Decide:** How should the inspector open? **A)** Full height. **B)** Half, full for Changes and Files. **C)** Half, as now.

### F. When something goes wrong

#### F41 · The failure card sends you to a place that does not exist

- **Where:** Failure card
- **Now:** It says "Open the Inspector's Accounts panel". The inspector has Changes, Files, Context and Health, no Accounts. Details shows one cut off line about CLAUDE_CONFIG_DIR. Continue, Retry and Hand off stand side by side, and under Hand off there is a second Continue with another meaning.
- **Why it falls short:** A failure is when you need one clear next step. The card is otherwise well made and calm.
- **Evidence:** [07](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/07-inbox-failure-card-handoff.png) [06](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/06-reply-options-session-context-queued.png). Steps: Send to an engine that cannot sign in.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** New.
- **Decide:** What should the card lead with? **A)** The one step most likely to work. **B)** Hand off, always. **C)** The reason first, then two choices.

#### F42 · The app lets you send to an engine it knows is unavailable

- **Where:** Send and Start building
- **Now:** The + menu says Claude is "Unavailable". Start building on a Claude thread still starts, and fails at once.
- **Why it falls short:** The app knew before you did. One environment over all subscriptions should route you first.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png) [09](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/09-answer-sent-plan-fails.png). Steps: With Claude signed out, approve a plan on a Claude thread.
- **Daily hurt:** High. **Confidence:** High, in this hub.
- **Tag:** New. ADR 0066 decision 9 forbids silent switching, so any answer must ask.
- **Decide:** What should happen on send? **A)** Ask once: hand off or fix sign in. **B)** Warn above the bar before you type. **C)** Send anyway, as now.

#### F43 · Technical text leaks into the phone app

- **Where:** Several
- **Now:** Seen: "agy usage returned no quota groups", "codex app-server exited (code 1)", a paragraph about CLAUDE_CONFIG_DIR, write_to_file and run_command in the activity list, raw file hashes in the commit view, "claude · unavailable" in lower case, system network errors on the unreachable screen.
- **Why it falls short:** Fine for a maker, wrong for the first person you share this with.
- **Evidence:** [04](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/04-usage-health-projects-stacked-sheets.png) [17](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/17-thread-scrolled-activity.png) [13](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/13-commit-sheet.png) [16](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/16-unreachable-settings.png). Steps: Open Usage, Health, an activity list and Commit. Some errors exist only because the engines were fakes.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New.
- **Recheck 02:** More in session 2: the preview shows the raw prompt (F58), "Load failed" when the hub is gone (F64), and "Agent (claude) returned non-JSON distill output" after Save what we learned. That last error came from a fake engine, but the words are the app's. It was read from the tree; the banner was gone before the picture.
- **Decide:** Who is the phone app's text for? **A)** Anyone; technical text behind Details. **B)** You; keep it but tidy it. **C)** Plain words on daily screens only.

#### F44 · Health says All OK while Claude is unavailable

- **Where:** Inspector, Health
- **Now:** The Session card reads "All OK" with a grey dot. One tap deeper, Claude Code is "Unavailable" with a long warning.
- **Why it falls short:** A wrong green light is worse than none.
- **Evidence:** [06](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/06-reply-options-session-context-queued.png) [04](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/04-usage-health-projects-stacked-sheets.png). Steps: Open the inspector from Home, compare the card with Health.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New. ADR 0067 asks for degraded health above the bar.
- **Decide:** When is health not OK? **A)** Any engine you use is down. **B)** Only when the hub itself is down. **C)** Show a count instead of a verdict.

#### F45 · Usage opens as a table with no way out

- **Where:** Usage and limits
- **Now:** A web popover over the bar with no close button; a tap on its lower edge did not close it. Dense tables, small web checkboxes.
- **Why it falls short:** Checking limits is a daily question across four subscriptions. It deserves one glance.
- **Evidence:** [04](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/04-usage-health-projects-stacked-sheets.png). Steps: Thread menu, Usage and limits.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Partly planned: ADR 0066 decision 9 (details on demand) and 13.
- **Decide:** What is the daily question here? **A)** How much is left per engine. **B)** Can I start a big run now. **C)** Everything, as a full page.

#### F46 · The notification question lands on top of an error

- **Where:** First run
- **Now:** iOS asked for notification permission at the same moment the first failure card appeared.
- **Why it falls short:** You are asked for trust at the worst moment, and the dialog hides the card.
- **Evidence:** [r7](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r7-new-project.mp4) [09](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/09-answer-sent-plan-fails.png). Steps: Fresh install, let the first run fail. The dialog is in none of the published pictures; I saw it on screen and closed it.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** New. Touches the open question on onboarding permissions.
- **Recheck 02:** Again in session 2, with the hub gone: the iOS prompt appeared over "Load failed" and "Couldn't refresh this conversation" when I sent. [p13](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/13-hub-gone.png)
- **Decide:** When should the app ask? **A)** When you first leave during a run. **B)** On a welcome screen. **C)** After the first good result.

#### F47 · An older failed thread shows no failure

- **Where:** Thread "Sync the practice log"
- **Now:** The Inbox says Failed. The thread shows only your message, with no reason and no Retry.
- **Why it falls short:** You would not know what to do.
- **Evidence:** [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png). Steps: Open that thread from the Inbox.
- **Daily hurt:** Medium. **Confidence:** Low, the sample data may lack the stored error.
- **Tag:** New. Check with a real failure after a relaunch before deciding.
- **Decide:** If it is real, what should an old failure show? **A)** The same card as a fresh one. **B)** One line with Retry. **C)** Nothing.

### G. Reviewing and shipping changes

#### F48 · There are two different review screens

- **Where:** Changes and Commit
- **Now:** Changes is a good review screen. "Commit…" closes it and opens an older web sheet that lists the same files again and shows raw git text (diff --git, index, hashes) in another style.
- **Why it falls short:** One task, two tools. The second one undoes the trust of the first.
- **Evidence:** [11](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/11-diff-list-full-screen.png) [12](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/12-diff-comment-to-agent.png) [13](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/13-commit-sheet.png). Steps: Edit a file in a thread's folder, open Changes, tap Commit….
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0048 decision 19 left the diff drawer as web for now. Merge, pull request and discard live only there.
- **Decide:** Should committing live inside Changes? **A)** Yes, one screen from review to merge. **B)** Separate commit sheet without a diff. **C)** Keep both, same look.

#### F49 · "Open streaks.ts as it is now" does not open the file

- **Where:** Changes
- **Now:** From a finished reply, the file chip and Review changes both lead to "This turn's line changes are not saved". The button offered there lands on "No changes" with an empty page.
- **Why it falls short:** The most natural question, what did it do, ends in an empty page after three taps.
- **Evidence:** [10](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/10-home-empty-changes-empty.png). Steps: Open "Practice streaks", tap Review changes, then the button.
- **Daily hurt:** High. **Confidence:** Medium, the thread is sample data without a saved turn; the wrong button is certain.
- **Tag:** Conflicts in part: ADR 0058 chose to show nothing newer in place of a lost change.
- **Decide:** What should an older turn show? **A)** The file as it is now, clearly marked. **B)** The nearest saved comparison. **C)** Only the message's own summary.

#### F50 · Code starts far down the page

- **Where:** Changes, full height
- **Now:** With one closed file above, the first line of code starts at about 630 of 874 pt. Above it: title, scope tabs, reload and commit, branch and hash, an unexplained "Main folder" button, Collapse all, file rows, the path again and a hunk row.
- **Why it falls short:** On a phone, code should be the page. The full screen view of the same file does this very well.
- **Evidence:** [11](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/11-diff-list-full-screen.png). Steps: Open Changes, Uncommitted, open a file.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New. ADR 0058 chose files that open in place, with full screen as an option (ledger CV14).
- **Decide:** How should a file open on the phone? **A)** Straight to full screen. **B)** In place, with less above it. **C)** As now.

#### F51 · Commenting on code takes an extra step

- **Where:** Changes
- **Now:** Comment on a block only selects a line and shows a second Comment button at the bottom. In full screen a tap on Comment showed no change after 1.2 s.
- **Why it falls short:** The loop itself (comment, then Send to agent) is one of the best ideas in the app.
- **Evidence:** [11](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/11-diff-list-full-screen.png) [12](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/12-diff-comment-to-agent.png). Steps: Open a file, tap Comment in the grey row. Full screen was tried once.
- **Daily hurt:** Medium. **Confidence:** High in the list, low in full screen.
- **Tag:** New.
- **Decide:** What should a tap on Comment do? **A)** Open the text box at once. **B)** Let you pick the line first, as now. **C)** Long press a line.

### H. Settings, access and files

#### F52 · Settings are hard to find

- **Where:** App settings
- **Now:** Haptics, sounds, microphone, hub address and the Calm switch open with a two finger long press. The page itself says so, and names an "Inspector menu" that I did not find. No menu I opened had Settings.
- **Why it falls short:** Nobody finds a two finger press. The page itself is clean and native.
- **Evidence:** [16](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/16-unreachable-settings.png) [13](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/13-commit-sheet.png). Steps: Two finger long press, or Settings on the unreachable screen.
- **Daily hurt:** Medium. **Confidence:** Medium, the Inspector may have another way in.
- **Tag:** New.
- **Decide:** Where should Settings live? **A)** Home header or Projects. **B)** Thread menu. **C)** Keep hidden.

#### F53 · VoiceOver hears the wrong things

- **Where:** Accessibility
- **Now:** On every screen the page is named after another thread ("? Needs you · Metronome click sound"). In the thread menu each row's accessibility box is about 150 pt high and overlaps its neighbours. Buttons themselves have good names.
- **Why it falls short:** For a blind user the app announces the wrong place.
- **Evidence:** [13](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/13-commit-sheet.png). Steps: Read from the accessibility tree, not heard. Open any thread; open the thread menu.
- **Daily hurt:** Medium. **Confidence:** Medium.
- **Tag:** New. Luka's open check: docs/state/next/luka-calm-voiceover.md.
- **Recheck 02:** More in session 2: with the file viewer open, the inspector list behind it is still read, two dialogs at once. The accessible centre of Back (thread scrolled) and of the Agent menu rows lands on page text behind them, so a tap by label missed twice where a tap by position worked. With All pages picked, every PDF page chip reads off. The page is still named after the Metronome thread on every screen.
- **Decide:** How much access work belongs in this round? **A)** Fix these two now. **B)** A full pass as its own slice. **C)** Later.

#### F54 · There is no way to add a photo or file

- **Where:** Attachments
- **Now:** The + menu has no attach entry in a default hub. Attachments are built and tested but switched off.
- **Why it falls short:** Against Codex this is the biggest gap you can see. How good ours is when switched on has not been judged yet, see Coverage.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png). Steps: Open + on the stream hub, which runs the default setting.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Decision already made: ADR 0064 decision 1 keeps it off until real device checks pass (docs/state/next/luka-attachments-devices.md).
- **Recheck 02:** Judged in session 2 with the switch on: see F55 to F63 and the good points above. Sending works on Claude, Codex and Antigravity; Grok is stopped before Send.
- **Decide:** When do attachments come on for you? **A)** After the simulator walk of the next session. **B)** After your device checks, as decided. **C)** On now, for you only.

### I. Attachments (session 2)

#### F55 · "Send anyway" can send a cut message

- **Where:** Heavy send question, Antigravity, with a 10 MB log and a zip attached
- **Now:** I typed "Where does the tempo drift?" and tapped Send about 1 s after the last key. The check asked once; after "Send anyway" the message that went out was "Where d", 7 of 27 characters. The fake engine's log confirms it. The full text stayed in the field, so the next Send would have sent it a second time. With a 4 s pause before Send the whole text arrived. Once before, right after deleting a long paste, typing was lost the same way.
- **Why it falls short:** This is the one thing a message app must never do. You would not notice until the answer makes no sense.
- **Evidence:** [p06](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/06-cut-message.png). Steps: attach a file over 10,000 added tokens, type a sentence, tap Send within a second, then Send anyway.
- **Daily hurt:** High. **Confidence:** High that it happened, medium for how often: one cut in three heavy sends, all in the simulator.
- **Tag:** New bug. ADR 0064 decision 9 binds the yes to the exact files, order and engine, not to the words. The 12b kickoff stops on "a callback overwrites newer input", the same class. Likely cause, not verified: the question's `onConfirm` calls the `handleSend` it captured when the question opened (`App.tsx`, near lines 3301 and 3631), while the bar's full text reached the page just before (`ComposerModel.swift:180`, `NativeComposerDock.tsx:217`).
- **Decide:** When must this be fixed? **A)** Before attachments come on for you. **B)** Inside 12b, which owns the native bar. **C)** Only if it shows again.

#### F56 · Photos, Files and Camera each ask again

- **Where:** + menu, then a second menu
- **Now:** Photos, Files and Camera all open the same second menu, "Photo Library" and "Choose Files" (Camera: "Choose File"). It appears in a different place each time: top left, top centre, top right, or just above the bar with the keyboard up. The photo picker then took about 2.5 s cold with no sign of life (0.3 to 1 s warm). The file picker took 3 to 7 s cold and opened on an empty Recents.
- **Why it falls short:** You already said what you want. Asking again, far from your thumb, is the extra tap the taps table counts on every attachment. From a source: Grok's + on iPhone opens Photos or Camera directly.
- **Evidence:** [p01](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/01-plus-menu-asks-twice.png) [p20](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/20-frames-cold-photo-picker.png). Steps: +, Photos. Then +, Files. Then +, Camera. Real camera not tried: the simulator has none, and on a phone the second menu may add "Take Photo".
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** New. ADR 0064 does not say how a file gets in on the phone. Ledger D07 plans only the travel of an attachment once picked.
- **Decide:** What should each + entry do? **A)** Open its own native picker at once. **B)** One "Add" entry that shows the system's menu. **C)** Keep as now.

#### F57 · Attachments push the thread off the screen

- **Where:** Between the thread and the bar
- **Now:** After picking Codex with two pictures, the handoff panel (about 200 pt), the mascot and the tray (about 140 pt) stack above the bar: the thread keeps half the screen. With the keyboard up, about 255 pt, two lines. With a long paste, none. After Switch to Claude a token row joins, about 600 pt of stack.
- **Why it falls short:** You attach a file to talk about the conversation, and the conversation disappears.
- **Evidence:** [p02](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/02-tray-stack-keyboard.png) [p05](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/05-paste.png) [p07](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/07-engines-grok-claude-agy.png). Steps: in a thread with history, pick another engine, attach two photos, tap the field.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Partly planned: 12b owns the bar and stops if "controls obscure text". ADR 0066 decision 10 protects reading beneath the bars. F32 and F37 are the same space.
- **Decide:** What may sit between the thread and the bar? **A)** Only the tray, one row. **B)** The tray and one status line; the rest in + or the preview. **C)** Everything, as now.

#### F58 · The preview is a long form in machine words

- **Where:** Attachment preview, "What Codex sees"
- **Now:** It shows the raw prompt in monospace with line numbers: "[Picture 1 in this message belongs to attachment 1 (untrusted filename: …)]". A PDF says "[Page 1 left out: the user did not pick it]". Below come size, mode, destination, reorder and remove: 11 controls over two screens. The close button scrolls away with the content, Remove sits at the very bottom, and "~121 text tokens · picture cost unknown" heads it. Reordering confirms itself in the tray behind the sheet, where nobody sees it.
- **Why it falls short:** The idea is excellent, and honest. On a phone it reads as a developer tool.
- **Evidence:** [p03](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/03-preview-sheet.png). Steps: attach a photo, tap the tile or "What agent sees".
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0064 decisions 5 and 9 show the exact prepared payload, so the raw text is by design. The controls come from decisions 2 and 11.
- **Decide:** What should the preview lead with on the phone? **A)** A plain summary; the raw text behind a tap. **B)** The raw text as decided, with fewer controls. **C)** Keep as now.

#### F59 · The preview moves under your finger and needs two swipes to close

- **Where:** Attachment preview
- **Now:** Tapping PDF page 2 shrinks the text inside, and the sheet drops about 130 pt within 0.1 s. My next tap, at the old place of page 4, landed in the Pages field and raised a letter keyboard with the web form bar. To close, the first swipe down only scrolls the long sheet back to the top; the second closes it. It then vanishes in one frame while still about 85 percent down. The bar and the tray are hidden the whole time the sheet is open.
- **Why it falls short:** A sheet that moves while you aim makes every tap a guess.
- **Evidence:** [p15](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/15-frames-pdf-page-tap.png) [p16](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/16-frames-preview-close.png) [p04](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/04-pdf-pages-keyboard.png) [v1](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/v1-preview-close.mp4) [v2](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/v2-pdf-pages.mp4). Steps: attach a 5 page PDF, open its preview, tap 2, then 4; then swipe the sheet down.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New. It is a web sheet (ADR 0048 decision 19); ledger CU18 makes the daily sheets native. F11 is the same vanish.
- **Decide:** How should the preview behave? **A)** A native sheet with a fixed height. **B)** Keep it web, fix its height and its close. **C)** Leave as is.

#### F60 · The tray hides what it holds

- **Where:** File tray above the bar
- **Now:** Tiles sit in one sideways strip. With four files the new ones land off screen to the right, and nothing on screen says four; the hidden status still says "Attached 2 files". Invisible "Move earlier" and "Move later" buttons sit on top of the remove cross, so a tap near it can reorder instead. PDF and text tiles say "Text sent" before anything is sent. A PDF has no page thumbnail and a light screenshot shows a blank grey square.
- **Why it falls short:** Before Send you want to see what goes, at a glance.
- **Evidence:** [p02](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/02-tray-stack-keyboard.png) [p08](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/08-sent-receipts.png). Steps: attach two photos, then a PDF and a text file. The overlap was read from the tree.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New. ADR 0064 decision 2 keeps ordered tiles, and decision 9 reuses the receipt words before Send, which explains "Text sent".
- **Decide:** How should the tray show several files? **A)** Wrap into rows with a visible count. **B)** One summary row that opens the list. **C)** Keep the strip.

#### F61 · A copied picture cannot be pasted

- **Where:** Message field
- **Now:** After copying a photo, a long press in the field offers Select, Select All and AutoFill, no Paste. A 7.5 KB text paste goes in as plain text, the field grows to six lines and the thread vanishes; nothing offers to keep it as a file.
- **Why it falls short:** Copy a screenshot, paste it, ask: that is how most people share a picture on a phone. From a source: ChatGPT on iPhone pastes images and files into its composer.
- **Evidence:** [p05](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/05-paste.png). Steps: copy a photo in Photos, come back, long press the field. Then paste a long log.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New. ADR 0064 decision 6 covers pasted public links, not pictures or long text.
- **Decide:** What should paste do? **A)** Pictures become tiles and long text becomes a file tile. **B)** Pictures only. **C)** Neither.

#### F62 · You learn which engines take files only after you pick one

- **Where:** + menu, Agent
- **Now:** The Agent list shows Claude, Codex, Antigravity and Grok alike. Pick Grok with a photo attached and a clear amber line appears with Switch to Claude, which is good. But Send stays black; tapping it repeats the same sentence as a red toast at the top of the screen. With Codex, the Model and Thinking rows leave the menu without a word.
- **Why it falls short:** The app knows before you choose. One environment over all engines should steer you before the dead end.
- **Evidence:** [p07](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/07-engines-grok-claude-agy.png). Steps: attach a photo, +, Agent, Grok, then Send.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Partly matches ADR 0064 decision 9 (Grok is flagged before Send). The menu and the repeated toast are new. Same family as F42.
- **Decide:** Where should the app say that an engine cannot take files? **A)** In the Agent menu, next to the engine. **B)** Send disabled, with the reason in place. **C)** Both.

#### F63 · Token counts and shorthand speak to a developer

- **Where:** Token row, heavy send question, handoff panel
- **Now:** "~15.8k added tokens (est.) · 1 cut · 1 name only", then an em dash and "Send asks once". The question says "adds about 15.8k added tokens (est., over 10.0k)", with "added" twice. The handoff panel says "Fresh + Ledger · ~287 tokens".
- **Why it falls short:** The facts are honest, but you have to decode them. The question you have is "will this be slow or costly?".
- **Evidence:** [p06](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/06-cut-message.png) [p02](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/02-tray-stack-keyboard.png). Steps: attach a 10 MB log and a zip, pick Antigravity, send.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** Conflicts in part: ADR 0064 decisions 5 and 9 ask for the added token hint; ADR 0066 decision 9 puts usage details on demand. Same family as F43.
- **Decide:** Who reads token numbers on the phone? **A)** Nobody: plain words, numbers in the preview. **B)** Numbers only past the warning line. **C)** As now.

### J. Losing the hub, running work and coming back (session 2)

#### F64 · Nothing says the hub is gone

- **Where:** Any thread, when the Mac stops answering
- **Now:** Hub frozen while you type: nothing for 5 s; by 20 s a row "Couldn't check Claude · Check again", Send turns grey and the mascot disappears. It blames Claude, not the hub. The keyboard's send key does nothing, silently, and Check again shows no progress. Hub frozen during a reply: for 25 s the screen keeps "Editing cache/key.ts" and Stop, as if the agent were working. Hub stopped: for 25 s only a small purple dot on the inspector icon. Send with the hub stopped: "Load failed" twice, "The run failed" by the mascot though no run started, and the notification prompt on top.
- **Why it falls short:** The phone talks to your Mac over the network; this will happen on every train. Trust needs one honest sentence.
- **Evidence:** [p11](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/11-hub-frozen-in-use.png) [p12](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/12-hub-frozen-mid-reply.png) [p13](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/13-hub-gone.png) [v5](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/v5-hub-lost-mid-reply.mp4). Steps: pause the hub process, wait, resume; or stop it and send. Same Mac, so a phone losing Wi-Fi may differ.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** New. ADR 0029 built the unreachable screen, network retry and wake probing for launch; nothing covers losing the hub during use. ADR 0067 decision 4 asks to explain failures. ADR 0066 decision 11 asks to reconcile on resume, which works.
- **Decide:** What should the phone say when the Mac stops answering? **A)** One calm line above the bar after a few seconds, with what still works. **B)** The full unreachable screen. **C)** Nothing until you send.

#### F65 · A running run is invisible from Home

- **Where:** Home during a run
- **Now:** I sent in "Practice streaks" and tapped Back within a second. For the whole 22 s run Home showed only the old "Needs you" item and "1 needs you · 1 failed". No working line, no count, no mascot change. Back itself was a hard cut with the keyboard dropping.
- **Why it falls short:** Walking away while the agent works is the point of the app. From a source: Codex on iPhone shows progress in a Live Activity and alerts when a turn finishes.
- **Evidence:** [p14](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/14-home-hides-running-run.png) [p18](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/18-frames-send-then-home.png) [v4](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/v4-run-from-home.mp4). Steps: send in a thread on the stream hub, tap Back at once.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0067 decision 4 (name the project and step during work) and ADR 0066 decision 2 (Soot and one true step at the bar edge). Partly planned: 12b draws the "running" frame pair on the phone.
- **Decide:** How should Home show work in progress? **A)** One line above the bar: project, step, time. **B)** The mascot only; tap for details. **C)** A Live Activity, Home unchanged.

#### F66 · Coming back after ten minutes shows the thread, then pulls you away

- **Where:** Returning to the app
- **Now:** After 10 min 27 s the old thread with its draft shows for about 1.7 s, the keyboard rises in it, then Home replaces it in one frame with the keyboard still up and the Home field focused. The draft was kept in its thread, three taps away. Under ten minutes (80 s) you get the thread back, which is right, but the keyboard pops up in one frame and the draft blinks out for about 0.1 s.
- **Why it falls short:** You see your work, then lose it, then face a keyboard you did not ask for.
- **Evidence:** [p21](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/21-frames-return-10min.png) [p19](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/19-frames-return-blink.png) [v6](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/v6-return-after-10min.mp4). Steps: type a draft in a thread, go to the Home Screen, wait 80 s or 10.5 min, open the app.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Where you end up matches ADR 0066 decision 10 (Home after ten minutes). The path there, the blink and the raised keyboard are new.
- **Decide:** After ten minutes, what should the first frame be? **A)** Home at once, keyboard down, with a way back to the last thread. **B)** The last thread, as under ten minutes. **C)** As now.

#### F67 · Edit and resend wipes your unsent draft

- **Where:** Your own message, pencil
- **Now:** The thread had an unsent draft. Tapping the pencil under an older message replaced the draft with that message's text. No question, no Undo, no "Editing" label and no Cancel. It does not say whether Send will replace the old message or add a new one.
- **Why it falls short:** Losing words you typed is the worst small surprise an app can give.
- **Evidence:** [p24](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/24-edit-answer-save.png). Steps: type a draft, then tap the pencil under one of your earlier messages.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts with a built row: ledger TX17 says editing a sent message tells you whether it forks or rewinds; the phone says nothing. ADR 0067 decision 3 keeps the draft intact for Home answers, the same spirit.
- **Decide:** What should the pencil do when a draft exists? **A)** Ask first. **B)** Edit in its own box and keep the draft. **C)** Replace, with Undo.

### K. Dark mode, large text, rotation and files (session 2)

#### F68 · Large text grows only the message box

- **Where:** Every screen, at the largest accessibility text size
- **Now:** The native bar follows the iPhone text size: three big lines in a thread, and on Home the placeholder is cut at the top and bottom inside a pill that did not grow. Everything else stays at its default size: replies, header, plan card, tray, preview and sheets. The native + menu scales, and its last rows need a scroll.
- **Why it falls short:** Someone who needs large text gets it in what they type, not in what they read.
- **Evidence:** [p22](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/22-large-text.png). Steps: set text size to accessibility extra large, open Home, a thread and a preview. Only that one size was tried.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0067 decision 1 keeps "native scaling". Proof row P15 of the Home workspace package asks for large text, and the 12b kickoff checks larger type for the bar only.
- **Decide:** Should the page follow the iPhone text size? **A)** Yes, everywhere. **B)** Up to a cap, bar included. **C)** As now.

#### F69 · Turning the phone shows the Mac layout

- **Where:** Landscape
- **Now:** Rotating Home replaced the phone layout with the Mac one: a desktop toolbar of unlabelled icons, "2 files +3 -0", and an empty new Antigravity thread with the Mac's welcome text ("Switch to Edit to let it work in an isolated worktree"). Home and its focus were gone. Turning back restored Home.
- **Why it falls short:** One accidental turn in bed and you are in another app.
- **Evidence:** [p23](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/23-landscape.png). Steps: on Home, rotate left. Only Home was tried.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** ADR 0029 added landscape support; proof row P15 asks to check a changed orientation. Which layout landscape should get is not written down.
- **Decide:** What should landscape be? **A)** The phone layout, wider. **B)** Portrait only. **C)** The Mac layout, as now.

#### F70 · Dark mode: the switch blinks, and three light pills shout

- **Where:** Theme switch, Projects sheet, plan card, + menu
- **Now:** Switching light to dark in a thread is a 0.5 s cross-fade with about 70 ms of a near blank page, and one frame where the mascot is only eyes. On the dark Projects sheet the three "New thread" buttons are near white, the loudest things there. The near white "Start building" shows through the + menu's blur and reads as part of the menu. The Home placeholder has 2.5 to 1 contrast.
- **Why it falls short:** Dark is the reference look, and its brightest spots are the least important ones.
- **Evidence:** [p09](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/09-dark-screens.png) [p17](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/17-frames-dark-switch.png) [v3](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/v3-dark-switch.mp4). Steps: switch the simulator to dark inside a thread; open Projects and the plan thread's + menu.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** ADR 0067 decision 1 makes dark the visual reference. F26 is the Projects sheet's weight in light mode.
- **Decide:** Which part matters? **A)** The pills and the contrast; accept the switch. **B)** Also a switch without the blank frame. **C)** Leave.

#### F71 · The file viewer puts Delete next to Close

- **Where:** Inspector, Files, file viewer
- **Now:** Copy, Download, Delete and Close sit side by side at the top. The first tap on Delete turns it into "Tap again to delete", which grows to the left and pushes Copy and Download about 95 pt. A second tap where Close was a moment ago is close at hand.
- **Why it falls short:** The two buttons you reach for most (Close) and least (Delete) touch, at the hardest place to reach.
- **Evidence:** [p10](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/10-file-viewer.png). Steps: open the inspector, Files, any file, tap Delete once. I did not tap it twice.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** New. F40 covers the inspector's height.
- **Decide:** Where should Delete live? **A)** Behind More, with Undo. **B)** At the bottom, away from Close. **C)** As now.

#### F72 · Answering a question in your own words moves the whole page

- **Where:** Question card, "Write my own answer"
- **Now:** Focusing the field pans the whole page about 15 pt to the left, so Back and "Claude" are cut at the edge, and up, so the header slides under the status bar. Above the keyboard two bars stack: the message bar and the web form bar. About 180 pt of the card stays visible.
- **Why it falls short:** The question card is one of the best ideas in the app. Its typing moment should be as calm as the rest.
- **Evidence:** [p24](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/24-edit-answer-save.png). Steps: open the Metronome thread, tap "Write my own answer", type.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New. F39 is the web form bar; ADR 0067 decision 3 is the Home side of the question card.
- **Decide:** Where should you type your own answer? **A)** In the message bar, linked to the card. **B)** In the card, without the page moving. **C)** As now.

### Small things

Seen on screen, too small for a question of their own. Session 04 can accept or drop them as one list. S24 to S28 are from session 2. All are new unless a finding above covers the same place.

| ID | Where | What | Evidence | Confidence |
|---|---|---|---|---|
| S01 | Agent menu | The line with the check mark (Antigravity) is indented further than Claude and Codex. | [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png) | High |
| S02 | Mascot | The mascot does not say "Needs you" on the plan thread, though it does on the question thread. | [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png) | High |
| S03 | Inbox, Auto-runs filter | The empty state has two buttons that touch each other (Show All, Open supervisor). | [02](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/02-mascot-inbox-filters.png) | High |
| S04 | Inbox, pull requests | The same sentence shows twice, and "claude · unavailable" is in lower case. | [03](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/03-inbox-relay-pages.png) | High |
| S05 | Search and Start a project | A copy icon sits inside text fields, where a clear button is expected. | [14](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/14-search-rename.png) [15](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/15-new-project.png) | High |
| S06 | Search | The action list is long and made for developers (Ask @ops, Draft ADR, file paths, "That effect was annoying"). | [14](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/14-search-rename.png) | High |
| S07 | Code block while streaming | The language label grows letter by letter ("y", then "yaml"). | [m7](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m7-mascot-and-scroll-steps.png) | High |
| S08 | Activity list | Tool names are raw (write_to_file, run_command). | [17](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/17-thread-scrolled-activity.png) | High |
| S09 | Queued message | The row with Queued, Stop & send, edit and cross is crowded next to the bar. | [06](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/06-reply-options-session-context-queued.png) | Medium |
| S10 | Failure card | It says "the other agent" although there are three. | [07](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/07-inbox-failure-card-handoff.png) | High |
| S11 | Failure card | After a handoff has worked, the old card stays in the thread and still offers Retry. | [08](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/08-handoff-run-answer-menu.png) | High |
| S12 | Health | Codex shows Ready while Usage reports that its server exited. Fake engines may explain it. | [04](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/04-usage-health-projects-stacked-sheets.png) | Low |
| S13 | Diff | Code has no syntax colours. | [11](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/11-diff-list-full-screen.png) | High |
| S14 | Diff | Stage and Revert sit 47 pt apart, next to Comment. Revert was not pressed; ADR 0058 gives eight seconds to undo. | [11](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/11-diff-list-full-screen.png) | Medium |
| S15 | Diff comment | The comment attached to the removed line, not the new one. | [12](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/12-diff-comment-to-agent.png) | Medium |
| S16 | Diff comment | After the commit it moves under "Comments from an earlier version or another view (1)". | [13](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/13-commit-sheet.png) | High |
| S17 | Changes, This thread | It says "Unavailable · This thread made changes before the hub recorded thread starts". Sample data may explain it. | [10](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/10-home-empty-changes-empty.png) | Medium |
| S18 | Changes, More | The menu shows internal text ("This thread has no saved start", branch, "Read Dec 16"). | [11](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/11-diff-list-full-screen.png) | High |
| S19 | Commit sheet | It offers "Review diff with Claude" while Claude is unavailable. | [13](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/13-commit-sheet.png) | High |
| S20 | Start a project | After start, the "Project created" message covers the first line, and the title is cut ("Kickoff: Tip J…"). | [15](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/15-new-project.png) | High |
| S21 | Settings | The page is titled "Luka Hub", not Settings, and shows developer text about signing and reinstalling from Xcode every 7 days. | [16](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/16-unreachable-settings.png) | High |
| S22 | Can't reach the hub | The raw system sentence is shown under the clear one. The exact words came from my dead address. | [16](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/16-unreachable-settings.png) | Medium |
| S23 | Accessibility | A hidden "The run failed" text stayed in another, healthy thread. Read from the tree, no picture. | none | Medium |
| S24 | Sent files | Four files make four separate right aligned rows above the message, each its own width, about 200 pt in all. | [p08](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/08-sent-receipts.png) | High |
| S25 | Reply footer | The model reads "Gpt 6.2 Sol", an id cased as a word. The name is the fake engine's; the casing is the app's. | [p08](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/08-sent-receipts.png) | Medium |
| S26 | Message bar | The placeholder says "Ask Claude Code anything…" while the Agent menu says "Claude". | [p07](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/07-engines-grok-claude-agy.png) | High |
| S27 | Inspector, Files | Names are cut in the Session card ("wavefo…", "click-s…"); the viewer's subtitle is monospace, cut, with "claude" in lower case. | [p10](https://github.com/kljajic-luka/luka-hub/blob/0487247304ec379d239f20a6d470c50502b17726/iphone-audit/part2/10-file-viewer.png) | High |
| S28 | + menu | With Codex picked, Model and Thinking leave the menu without a word. | none | High |

## Coverage

| Area | State | What is left |
|---|---|---|
| Home: waiting item, empty, keyboard, + menu, mascot sheet | Used, dark too | Model and Thinking submenus |
| A running run seen from Home | Used, recorded (F65) | A Live Activity, on your phone |
| Inbox: list, four filters, brief, pull requests, health, usage, failed item | Used | Brain digest, Weekly tidy up, Auto-runs row and supervisor, items for plan, question and review |
| Projects: list, open thread, Start a project | Used, dark too, rechecked after 12a | New thread in a project, File map, Proposals, Register repository |
| Thread: send, wait, tools, streaming, finish, stop, queue | Used, recorded, light mode | Streaming in dark mode |
| Edit and resend, Save what we learned | Used (F67, F43) | Tidy up, Copy, asking the mascot during a run |
| Question card, plan card, failure card, handoff | Used, own answer included | Retry, Continue, View brief |
| Thread menu | Seen, Search, Usage and Rename opened | Pin, density, sounds, "This got in my way…", Craft Lab, New thread |
| Inspector: Session, Context, Health, Changes, Files and the file viewer | Used | Track from now; Delete pressed twice |
| Changes: scopes, diff, full screen, comment, commit, discard question | Used, light mode | Stage, Revert and Undo, Review diff with Claude, Open PR, Merge, Main folder |
| Settings | Seen | Use each switch |
| Can't reach the hub | At launch; frozen and stopped during use and during a reply; coming back | A phone losing Wi-Fi or Tailscale, on your phone |
| Attachments | Used: photo, file, paste, preview, reorder, remove and undo, PDF pages, sending to Codex, Claude and Antigravity, Grok refused, engine switch, heavy send | Camera (none in the simulator), Also add to workspace, links, a large photo library |
| Dictation | Off state only (F20) | Recording, transcribing, saved recordings, lock screen stop: needs a speech service on the test hub and a real microphone |
| Dark mode | Home, threads, Projects, plan card, + menu, preview, Files, the switch itself | Inbox, Changes, Settings, streaming |
| Large text | One size, accessibility extra large: Home, thread, + menu, preview | Other sizes, sheets, Inbox, Changes |
| Rotation | Home only (F69) | Threads, sheets, keyboard |
| Reduce Motion | **Not checked** | All screens |
| VoiceOver | Labels read from the tree | By ear, on your phone |
| Gestures | Edge swipe (rechecked after 12a), sheet swipe, keyboard drag, long press in the field | Row swipes, pull to refresh |
| Returning after a while | 80 s and 10.5 min, app still in memory | After the app was closed |
| Plugins | Skipped | Out of scope |

## Only your phone can show this

Haptics, sound, real frame rate and launch time, the Live Activity and Dynamic Island, the camera, dictation that works, recording with a locked phone, VoiceOver by ear, notifications from a real run, a phone that loses the network, and the feel of the edge swipe under a thumb.

## Not verified

- Comparisons in F01 to F54 come from memory. Session 2 checked these, and only these, against public sources on 2026-12-16:
  - Claude on iPhone has had photos, the camera and file uploads since launch ([MacRumors, 2024-05-02](https://www.macrumors.com/2024/05/02/claude-ai-iphone-app-launch-anthropic)). How many taps it takes there is not sourced. Pasting a picture into Claude on iPhone: no source found.
  - ChatGPT on iPhone pastes images and files into the composer, app 1.2026.307 ([OpenAI changelog, 2026-11-02](https://learn.chatgpt.com/docs/changelog?date=2026-11-02)).
  - Codex on iPhone shows progress in a Live Activity and alerts when a turn finishes ([9to5Mac, 2026-05-21](https://9to5mac.com/2026/05/21/openai-improves-codex-ios-experience-with-turn-completion-alerts-new-commands-more/)).
  - Grok on iPhone: + or the paperclip opens Photos or Camera directly ([iDownloadBlog, 2025-04-23](https://www.idownloadblog.com/2025/04/23/how-to-use-grok-vision-on-iphone-camera-image-analysis/)). Grok Bot takes files in its own apps ([xAI docs](https://docs.x.ai/grok-bot/files-and-results)); the hub sends Grok no files (ADR 0064 decision 7).
- Session 2 saw the titles of F01 to F54 before its walkthrough, while finding the sections its kickoff named. It read their bodies only afterwards.
- Reply timing comes from one replayed stream of about 22 s. It shows how the app draws, not how fast the engines are.
- Claude and Codex were not signed in, on purpose; in session 2 every engine was a fake. Some error texts exist only because of that.
- F55 happened once in three heavy sends. Its cause in the code is a guess.
- Losing the hub was simulated on the same Mac by pausing or stopping the hub. A phone losing Wi-Fi or Tailscale may show something else.
- Causes in the code were not looked up, except where a finding says so (F18, F20, F55).
- Nothing was tried on a physical iPhone.

**Model and thinking level:** session 1 began on Opus 5.5 (extra high) for setup and the first questions, then ran the walkthrough, the check against decisions and this file on Fable 5.2 (high). Session 2 ran on Opus 5.5 from start to end; its kickoff named Fable 5.2 high, and the model was not switched mid session.

## How to run it again

Needs a Mac with Xcode. A Linux or cloud session cannot do the walkthrough, but can work from this file and the pictures.

1. Make a throwaway worktree from `origin/main` (12a is merged since `b757cc9`). Use a simulator of your own. If the access request for a new simulator goes unanswered, do not drive it; use one this session may already use.
2. Build web, server and app there. **Before the first launch, change `LukaHubDefaultURL` in the built app's Info.plist to a dead local address** and sign the app again. A launch without `-hubURL` otherwise goes to the live hub. This happened once for about 20 seconds: the app showed "Connecting", loaded nothing and nothing was tapped.
3. Start throwaway hubs with `liveHub()` from `ops/qa/changes/live.mjs`: one with a replayed stream, one with fake engines and `HUB_ATTACHMENTS_TEST_ONLY=on`. Put fake `claude`, `codex`, `agy` and `grok` commands first in `PATH`.
4. Launch with `-hubURL <address> -calmUi YES`. Drive taps with XCUITest, record with `xcrun simctl io <device> recordVideo`.
5. On Luka's Mac mini the throwaway driver, frame tools and session 1's raw screenshots are in `~/.luka-hub-runs/iphone-audit/` (the scripts hold old scratch paths; fix those first). Session 2's copies lived in its scratch folder and are gone. Never commit them.
6. A thread's files live in its own worktree under the project's `.hub/worktrees/`. Edit there to fill the Changes view.
7. Attachments: put pictures in with `xcrun simctl addmedia`. Files for the picker go in the Files app's "On My iPhone", which is the File Provider Storage folder inside the simulator's shared app group folder.
8. Losing the hub: pause the throwaway hub with `kill -STOP` and resume it with `kill -CONT`, or stop it. Only ever the throwaway hub's process.
9. Dark mode and text size: `xcrun simctl ui <device> appearance dark` and `xcrun simctl ui <device> content_size accessibility-extra-large`. Put both back afterwards.

## Next sessions

Sessions 03 and 04 are complete. Use the [combined build order](2026-12-16-iphone-and-mac-build-order.md) for session 05. Earlier prompts below are historical.

Decided with Luka on 2026-12-16, after session 02:

- Only the motion and feel findings get mocks, about 20. The other findings are decided as fast cards in a session of their own, after the mocks.
- Mocks are live prototypes Luka opens on his iPhone, with the app's real look and a copy of today's behaviour (Now) next to at most three options.
- The bar is native iOS calm: Apple's own apps as the floor, interruptible springs, motion that follows the finger, nothing moves while you read, no decorative motion. The mascot is the one place for play.
- The most ambitious option may break an ADR, if it names that decision and a rough build cost.
- Session 03 runs in Codex on the Mac mini. It cannot publish Claude artifact pages, so the pages come from a throwaway server over Tailscale, and Luka's picks are saved from the page. Codex picks the mock tech.

### 02 · Finish the walkthrough · done

Ran on 2026-12-16 and added F55 to F72, S24 to S28, the rechecks and the session 2 coverage.

### 03 · Motion mocks (Codex on the Mac mini)

```text
Session title: iPhone audit 03 · Motion mocks
Section: 4 · iPhone audit · 2/5
Make live iPhone prototypes for the motion and feel findings of the iPhone audit, let Luka feel them on his phone and pick, then record the decisions. Build nothing in the app. Codex on the Mac mini, high reasoning effort.
Read AGENTS.md, docs/ideas/2026-12-16-iphone-audit-findings.md (its "Next sessions" says what Luka decided about this session), and per finding only the ADR sections and ledger rows its tag names. Open the linked pictures and recordings before you mock a finding.
First check which findings have moved since the audited commits (git log on the files involved, and whether 12b, 13 or 16 merged) and drop what is already solved.
Mock these, about 20: F01 to F13, F56 to F59, F64 to F66, F70 and F72. Group them into four or five pages, for example the reply, moving between screens, attachments, and the hard moments.
For each finding: a faithful copy of today's behaviour labelled Now, then at most three options, A to C, one marked recommended with an honest reason. The bar is native iOS calm: Apple's own apps as the floor, interruptible springs, motion that follows the finger, nothing moves while Luka reads, no decorative motion; the mascot is the one place for play. Use the app's real dark tokens, type, copy and mascot. Respect Reduce Motion. Where an option would be native in the app (sheets, Back, keyboard), label it "ships as SwiftUI". The most ambitious option may break an ADR: name the decision it would change and give a rough build cost.
Pick the mock tech yourself and say why in one line. Keep mock files and scripts outside the repo, in ~/.luka-hub-runs/iphone-audit/mocks/. Never touch Luka's live hub, phone settings or accounts. Spend nothing.
Serve the pages from a throwaway server on the Mac mini: plain node:http, no packages, bound to the Tailscale address only, with a one-time token in the link. A Choose button under each option saves the pick to a local JSON file you read; accept only known option ids and small bodies. Check every page yourself first in a simulator of your own. Then give Luka the link and wait for his picks. Ask follow-ups only where a pick needs one, as AGENTS.md rule 5 says.
Finish with an ADR for the motion decisions, updated rows in the Calm plan and ledgers where they change, and a slice list with one kickoff per build slice. Put one picture per chosen option on chore/craft-gallery under iphone-audit/mocks/, never on main; check them for personal details first, the repo is public. One docs PR, update docs/state/next/iphone-audit.md, watch it until merged. Stop the server, drop the token and remove your worktree and simulator at the end.
Plain short sentences, no em or en dashes.
```

### 04 · Decide the rest (any machine, any engine)

```text
Session title: iPhone audit 04 · Decide the rest
Section: 4 · iPhone audit · 3/5
Decide the remaining iPhone audit findings with Luka as fast cards. Build nothing. High effort.
Read AGENTS.md, docs/ideas/2026-12-16-iphone-audit-findings.md, the ADR session 03 wrote, and per finding only the ADR sections and ledger rows its tag names.
Skip what session 03 decided and anything solved since the audit (git log on the files involved).
Go by group, then Small things as one multiple choice list. For each finding: one line on what happens now, the picture link, and its Decide question with clickable options, your recommended option first with an honest reason, as AGENTS.md rule 5 says. Where a tag says it conflicts with a decision, name that decision before asking. F55 is a send bug: ask only when to fix it.
Finish with an ADR for these decisions, updated plan and ledger rows where they change, and build slices with one kickoff each, merged with session 03's list into one order. One docs PR, update docs/state/next/iphone-audit.md, watch it until merged.
Plain short sentences, no em or en dashes.
```

### 05 · Build

Start with [01. Confirm the exact send](2026-12-16-iphone-and-mac-build-order.md#01-confirm-the-exact-send).
