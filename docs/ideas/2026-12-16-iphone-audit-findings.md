# iPhone app audit: findings, part 1

- Date: 2026-12-16
- Author: Claude Code, for Luka. Session 1 of the iPhone audit.
- Status: 54 findings and 23 small things. The walkthrough stopped early at Luka's request. Attachments, dictation, dark mode, large text, rotation and losing the hub during use are not judged yet, see [Coverage](#coverage). Nothing was fixed and nothing is decided.
- Audited: `main` at `a66e1a1` plus the local branch `feat/calm-12a-native` at `1958631`, merged only in a throwaway worktree. The pushed copy of that branch (`d82c009`) is older. Recheck anything that has moved since.
- Why this layout: on `main` alone the phone shows the same old Home with Calm on or off ([00](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/00-why-12a.png)). Luka chose Calm with 12a.
- Seen on: iPhone 17, iOS 27.2 simulator, light mode, default text size, sample data, replayed or fake engines.
- Evidence: [pictures and recordings](https://github.com/kljajic-luka/luka-hub/tree/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native) on the never merged `chore/craft-gallery` branch. The numbers in each finding link to them.

**The bar:** Claude for minimal function, Codex for attachments and everyday actions, Grok Bot for premium feel and mascot. **Every comparison here comes from memory.** No source was checked today.

## The short version

The foundations are good: readable replies, an honest question card, a strong diff reader, a charming mascot, native sheets. What keeps the app from feeling premium is mostly **movement** (screens cut, text jumps, steps flicker) and **trust** (failures vanish, buttons lead nowhere, the app sends to engines it knows are down). Much of the movement work is planned in 12a, 12b and 16, but not all of it.

## Ten findings that would change the feel most

1. F01 The thread jumps while the reply is written
2. F03 Tool steps flicker and push the page
3. F02 The wait says almost nothing
4. F09 Back does not move, and the edge swipe does not follow the finger
5. F10 Opening a thread blanks the sheet and flashes Home
6. F08 Sending from Home is a hard cut
7. F12 The thread and the keyboard move separately
8. F14 A failed run disappears from Home and the Inbox
9. F23 Every Inbox row opens a page that only leads to another page
10. F48 There are two different review screens

Attachments could enter this list once they are judged.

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
| Attach a photo, dictate, check a running run from Home | not measured | | Next session |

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
- **Decide:** How much should Back feel native? **A)** A real slide that follows the finger, even if it needs a native stack. **B)** A short slide on tap and on release, no following. **C)** Keep the cut.

#### F10 · Opening a thread from Projects blanks the sheet and flashes Home

- **Where:** Projects sheet to thread
- **Now:** On tap the sheet turns blank white, Home shows behind it, then Home becomes the thread in one frame while the blank sheet slides away. About 0.35 s.
- **Why it falls short:** You see three wrong things before the right one, each time you reopen a thread.
- **Evidence:** [m4](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m4-open-thread-back-keyboard.png) [r4](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r4-open-thread-edge-swipe.mp4). Steps: Projects, tap any thread. Frames 0.930 to 1.297 s.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Partly planned: 12a (ledger CU18) owns these sheets and is still open.
- **Decide:** What should you see between the tap and the thread? **A)** Sheet keeps its content and slides away over the ready thread. **B)** Thread grows out of the row. **C)** Instant swap, no sheet motion.

#### F11 · Sheets lose their content before they close

- **Where:** Inspector and other native sheets
- **Now:** The content vanishes one frame before the sheet starts to slide, so an empty glass panel leaves the screen (about 0.3 s).
- **Why it falls short:** It reads as a glitch and it repeats on every close.
- **Evidence:** [m5](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/m5-close-inspector-open-projects-back.png) [r3](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/r3-inspector-back-projects.mp4). Steps: Open the inspector, tap the cross. Frames 0.483 to 0.617 s.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Partly planned: 12a, still open.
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
- **Decide:** When should the update button show? **A)** Only when there is an update. **B)** Never in the header, only in the Inbox. **C)** Always, but quieter.

#### F19 · Placeholders are cut off

- **Where:** Message bar
- **Now:** "Describe a task or ask a que…" on Home and "Describe the change for Rh…" in threads.
- **Why it falls short:** Cut text in the one fixed control looks careless.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png) [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png). Steps: Open Home or any thread.
- **Daily hurt:** Low. **Confidence:** High.
- **Tag:** Conflicts with a decision: ADR 0067 package fixes the exact words for Home. Board 2 uses "Ask a follow-up" in threads.
- **Decide:** Shorter words on the phone, or a taller bar? **A)** Shorter words. **B)** The two row bar of 12b, then keep the words. **C)** Leave as is.

#### F20 · The microphone is grey with no reason

- **Where:** Message bar
- **Now:** Dictate is disabled on Home and in every thread. Nothing says why.
- **Why it falls short:** A dead button in the main bar feels broken.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png) [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png). Steps: Open any screen on the throwaway hub, which has no speech service. I did not check what your real hub shows.
- **Daily hurt:** Medium. **Confidence:** Medium.
- **Tag:** New. ADR 0067 asks for disabled reasons in the picker, not here.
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
- **Decide:** What may stand next to the title? **A)** Nothing. **B)** Usage from 80 percent only. **C)** The engine.

#### F31 · Your own messages are hard to see

- **Where:** User message
- **Now:** White bubbles on a near white page. Copy and edit always show below, in a row of their own (44 pt).
- **Why it falls short:** In light mode the two voices of the conversation blend together, and each message carries tools you rarely need.
- **Evidence:** [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png) [17](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/17-thread-scrolled-activity.png). Steps: Open any thread in light mode. Dark mode was not checked.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** Conflicts with a decision: ledger TX14 and TX15 (built) keep these actions visible on touch.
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
- **Decide:** When and where should it show? **A)** Only a full screen away, at the edge as an icon. **B)** Where it is, but later. **C)** Leave as is.

#### F34 · The plan card's header is broken

- **Where:** Plan card
- **Now:** The title touches the top border, "Saved to STATE.md" spills out of the coloured band, and markdown signs show as text ("**whole repository**"). On this thread the mascot does not say "Needs you", though Home does.
- **Why it falls short:** Approving a plan is a big decision and this is its card.
- **Evidence:** [05](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/05-plan-failed-question-chip.png) [15](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/15-new-project.png). Steps: Open "Lesson plan for week two", or start a project. The text of the second card is sample text.
- **Daily hurt:** Medium. **Confidence:** High.
- **Tag:** New.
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
- **Decide:** How much access work belongs in this round? **A)** Fix these two now. **B)** A full pass as its own slice. **C)** Later.

#### F54 · There is no way to add a photo or file

- **Where:** Attachments
- **Now:** The + menu has no attach entry in a default hub. Attachments are built and tested but switched off.
- **Why it falls short:** Against Codex this is the biggest gap you can see. How good ours is when switched on has not been judged yet, see Coverage.
- **Evidence:** [01](https://github.com/kljajic-luka/luka-hub/blob/ea610f9c664d75281a4af8ced6598cfcba3b05e4/iphone-audit/native/01-home-keyboard-plus-agent.png). Steps: Open + on the stream hub, which runs the default setting.
- **Daily hurt:** High. **Confidence:** High.
- **Tag:** Decision already made: ADR 0064 decision 1 keeps it off until real device checks pass (docs/state/next/luka-attachments-devices.md).
- **Decide:** When do attachments come on for you? **A)** After the simulator walk of the next session. **B)** After your device checks, as decided. **C)** On now, for you only.

### Small things

Seen on screen, too small for a question of their own. Session 03 can accept or drop them as one list. All are new unless a finding above covers the same place.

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

## Coverage

| Area | State | What is left |
|---|---|---|
| Home: waiting item, empty, keyboard, + menu, mascot sheet | Used | Model and Thinking submenus, a running run seen from Home |
| Inbox: list, four filters, brief, pull requests, health, usage, failed item | Used | Brain digest, Weekly tidy up, Auto-runs row and supervisor, items for plan, question and review |
| Projects: list, open thread, Start a project | Used | New thread in a project, File map, Proposals, Register repository |
| Thread: send, wait, tools, streaming, finish, stop, queue | Used, recorded | Edit and resend, Tidy up, Copy, "Save what we learned?", asking the mascot during a run |
| Question card, plan card, failure card, handoff | Used | Write my own answer, Retry, Continue, View brief |
| Thread menu | Seen, Search, Usage and Rename opened | Pin, density, sounds, "This got in my way…", Craft Lab, New thread |
| Inspector: Session, Context, Health, Changes | Used | Files and the file viewer, Track from now |
| Changes: scopes, diff, full screen, comment, commit, discard question | Used | Stage, Revert and Undo, Review diff with Claude, Open PR, Merge, Main folder |
| Settings | Seen | Use each switch |
| Can't reach the hub | Seen with a dead address at launch | Hub lost during use and during a reply, coming back |
| Attachments, start to finish | **Not judged** | Everything. Needs the hub with fake engines and the attachment switch on |
| Dictation | Not reachable, no speech service in the test hub | What you see when it works, and when it does not |
| Dark mode, large text, rotation, Reduce Motion | **Not checked** | All screens. Dark matters most, it is the approved reference |
| VoiceOver | Labels read from the tree on some screens | By ear, on your phone |
| Gestures | Edge swipe, sheet swipe, keyboard drag | Long press, row swipes, pull to refresh |
| Returning after a while | Not checked | Under and over ten minutes, cold and warm |
| Plugins | Skipped | Out of scope |

## Only your phone can show this

Haptics, sound, real frame rate and launch time, the Live Activity and Dynamic Island, recording with a locked phone, VoiceOver by ear, notifications from a real run, and the feel of the edge swipe under a thumb.

## Not verified

- No comparison with Claude, Codex or Grok Bot was checked against a source.
- Reply timing comes from one replayed stream of about 22 s. It shows how the app draws, not how fast the engines are.
- Claude and Codex were not signed in, on purpose. Some error texts exist only because of that.
- Causes in the code were not looked up. Where a finding guesses, it says so.
- Nothing was tried on a physical iPhone.

**Model and thinking level:** the session began on Opus 5.5 (extra high) for setup and the first questions, then ran the whole walkthrough, the check against decisions and this file on Fable 5.2 (high).

## How to run it again

Needs a Mac with Xcode. A Linux or cloud session cannot do the walkthrough, but can work from this file and the pictures.

1. Make a throwaway worktree from `origin/main`. If 12a is still unmerged, merge `feat/calm-12a-native` into it without committing (last time one conflict, in `ops/qa/iphone-sim.mjs`). Use a simulator of your own.
2. Build web, server and app there. **Before the first launch, change `LukaHubDefaultURL` in the built app's Info.plist to a dead local address** and sign the app again. A launch without `-hubURL` otherwise goes to the live hub. This happened once for about 20 seconds: the app showed "Connecting", loaded nothing and nothing was tapped.
3. Start throwaway hubs with `liveHub()` from `ops/qa/changes/live.mjs`: one with a replayed stream, one with fake engines and `HUB_ATTACHMENTS_TEST_ONLY=on`. Put fake `claude`, `codex`, `agy` and `grok` commands first in `PATH`.
4. Launch with `-hubURL <address> -calmUi YES`. Drive taps with XCUITest, record with `xcrun simctl io <device> recordVideo`.
5. On Luka's Mac mini the throwaway driver, frame tools and all raw screenshots are in `~/.luka-hub-runs/iphone-audit/` (the scripts hold old scratch paths; fix those first). Never commit them.
6. A thread's files live in its own worktree under the project's `.hub/worktrees/`. Edit there to fill the Changes view.

## Next sessions

Two can run in either order. Session 03 must wait for both.

### 02 · Finish the walkthrough (needs a Mac)

```text
Session title: iPhone audit 02 · Rest of walkthrough
Section: 4 · iPhone audit · 1/4
Finish the iPhone audit in the iOS Simulator. Fable 5.2, high effort. Find and document only: fix nothing, decide nothing.
Read AGENTS.md, docs/iphone-app.md, ops/qa/iphone-sim.mjs, apps/ios/LukaHubUITests, and from docs/ideas/2026-12-16-iphone-audit-findings.md ONLY the sections Coverage and How to run it again. Do not read the findings, ADRs, plans or ledgers yet, so you stay unbiased.
Use a throwaway worktree, hub and simulator. Never Luka's live hub, phone, accounts or real agent runs. Spend nothing. Set the dead default address before the first launch.
If 12a has merged, audit main. If not, merge it in the throwaway worktree as described. Record the exact commits.
Do every row of Coverage that has something left, in this order: attachments from start to finish against Codex (photo, camera, file, paste, preview, reorder, remove, pages of a PDF, sending per engine, engine switch, failure), dark mode, losing the hub during use and during a reply, large text, dictation states, a running run seen from Home, returning before and after ten minutes, Files and the file viewer, then the rest. Record every transition and step through it frame by frame. Fill the unmeasured rows of the taps table.
Check public sources for Claude, Codex and Grok Bot on iPhone where you compare, and say which claims are sourced.
Then read the findings. Merge duplicates, recheck anything whose code has moved, correct what was wrong, and add new findings after the last number in the same format. Tag them against docs/adr, docs/ideas, docs/research/*/ledger.md and docs/state/next. Update the ten, Coverage, Not verified, and the model line.
Pictures go to iphone-audit/ on chore/craft-gallery, never to main; check them for personal details first, the repo is public. Commit no driver scripts. Open one docs PR, update docs/state/next/iphone-audit.md, watch it until merged, and remove your worktree, simulator and hubs.
Plain short sentences, no em or en dashes. Every question to Luka is a clickable card.
```

### 03 · Brainstorm with Luka (any machine, also remote)

```text
Session title: iPhone audit 03 · Decide findings
Section: 4 · iPhone audit · 2/4
Brainstorm the iPhone audit findings with Luka and record the decisions. Build nothing. High effort.
Read AGENTS.md, docs/ideas/2026-12-16-iphone-audit-findings.md and, per finding, only the ADR sections and ledger rows its tag names. Open the linked pictures before you ask about a finding.
First check which findings have moved since the audited commits (git log on the files involved, and whether 12a, 12b, 13 or 16 merged) and drop what is already solved.
Go through the ten first, then by group, then Small things as one multiple choice list. For each: say in one line what happens now, show the picture, ask the Decide question as a clickable card with your recommended option first and an honest reason. Where a tag says it conflicts with a decision, name that decision before asking. One question at a time.
If session 02 has not run, say that attachments, dark mode and losing the hub are still unjudged, and leave them open.
Finish with an ADR for the decisions, updated rows in the Calm plan and ledgers where they change, and a slice list with one kickoff per slice for the build sessions. One docs PR, then update docs/state/next/iphone-audit.md.
Plain short sentences, no em or en dashes.
```

### 04 · Build

Written by session 03, one slice per decision group.
