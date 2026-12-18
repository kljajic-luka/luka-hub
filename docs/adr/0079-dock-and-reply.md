# 0079. The left dock: compact rows, project +, Reply from the dock

Accepted 2026-12-18 by Luka in a design review of eight dock studies. Amends decisions 1, 3 and 8 of [0066](0066-calm-and-fun.md) and the sidebar count of its slice 11. Keeps [0071](0071-calm-default-on-the-mac.md) (Calm on the Mac), [0073](0073-iphone-motion.md) and [0075](0075-iphone-and-mac-interactions.md) (who owns the iPhone message bar) and the question records of [0048](0048-premium-craft-redesign.md) and TX10.

Answering a question should not mean leaving what you read. With one project folded and another open, Luka should be able to answer a question in the folded one, say a correction aloud, send once and keep reading in the same place. Later the thread that asked shows the whole decision where it was asked.

## Decisions

1. **Recognition.** A row shows a short, stable name that keeps the distinguishing words. It is made locally from the title, the same way every time: a spoken request at the start and trailing punctuation go, the project's own name goes when other words remain, identifiers and Luka's own renames stay exactly. Two titles that would read the same keep their full titles. The full title stays the accessible name, the search key and the title bar's name. A pause of about 360 ms on a row, or keyboard focus, shows the full title, the state and its detail at the dock's far edge, where it covers no pointer. Desktop rows stay 34 px.
2. **Creation.** Every project keeps a + at its far right, folded or open, hovered or not; the project menu sits beside it on hover. + opens that project's own unsent draft in the full message bar with the project named, and a "New thread in" row marks it in the dock while there is a thread to go back to (Home is already that draft and names its project). Nothing is created until the first send. Esc goes back to the thread it came from, its scroll and the control that opened the draft, after any open menu, dialog, field or IME composition has used Esc.
3. **Attention.** While a question waits, the row's age becomes an amber Reply. A folded project carries Reply beside its +. Reply answers in a panel beside the dock without opening the thread. Amends 0066 decision 3 ("a row shows its age or a running clock"): a waiting row shows Reply instead. Reply is for a question only; a plan or a permission keeps its own flow. Several questions in one folded project show a count and a chooser in Inbox order (oldest first); one goes straight in, and nothing is picked silently. Reply on the thread already on screen goes to its card. The panel reads the thread fresh when it opens and again before it sends, and never changes the thread on screen, its scroll or the message bar.
4. **Questions.** One question at a time, with a jump through the answer count and a review before a batch is sent. Single and multiple choice, recommendations with their reasons, a filter for long lists and a free answer. The text field and the microphone stay available after an option is picked, and a spoken qualification is kept beside the picked option. The panel in the dock and the card in the thread share one draft and one send.
5. **Actions.** Pin, Archive and More on hover or keyboard focus. Rename and Move live under More. Archive has Undo. Reply stays reachable. Archive answers with Undo, which also puts back a pin, so the row returns to its place.
6. **Projects.** Each project keeps its own open or folded state. Opening one, a new draft, a question or a run elsewhere never folds or opens another.
7. **History.** Find older searches one project from the dock, titles and message text, with excerpts. Search across projects stays with ⌘K. Amends 0066 decision 8: the dock names search ("Search ⌘K") instead of leaving it to the shortcut and the menus. Find older opens the project's history in the dock: titles here, words in messages through the hub's own index with the matching passage, archived threads included. Esc returns to the same list, folds and focus.
8. **Width.** A resizable divider and a manual collapse to a narrow strip that keeps New and Reply. Reduced motion is respected. The Mac app's own sidebar takes the same range and starting width. Collapsed, the strip keeps Reply: the arrow for one question, the count with a chooser for more, in Inbox order.

## Control counts

0066 measured the idle Mac fixture (two projects, four threads) at 9 sidebar controls and 18 in Thread. Each project's + adds one control per project, so the same fixture reads 11 in the sidebar, 20 in Thread and 16 on Home. A waiting question adds Reply where the age was, not beside it. The calm audit and its unit test check the new sidebar count; the budgets stay advisory.

## Boundaries

- No network call per row and no model for names. The preview shows what the dock already has.
- Dictation uses the hub's own local transcription. No new service, no paid API, no audio or transcript telemetry.
- The phone keeps its own message bar and keyboard rules (0073, 0075).

## Implementation

Six slices, one pull request each: rows, + and folds; one question model for the thread and the dock; the microphone in both; Reply on rows and folded projects; row actions and Find older; width, the strip and motion. Each slice says what it proved in its pull request.
