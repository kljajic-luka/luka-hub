# 0082. Files in the reply, and a stage on click

Accepted 2026-12-22 by Luka, after trying three interactive studies. Replaces the partition and the "previews after the run" rule of [0076](0076-output-collections.md). Uses the single right slot of [0043](0043-thread-ux-and-unified-artifact-viewer.md) (decision 1). The mock, the spec and the slices are in [Files in the thread](../ideas/2026-12-22-files-in-the-thread/README.md).

Today a finished turn ends in a card that says "Files, 50 files". It is far from the words about those files, it only appears when the run is over, and the names in the reply do not open anything. A file should be part of the answer, at the place where the answer talks about it.

## Decisions

1. **In the words.** A file name in a reply is the file. It carries a tiny picture of it and opens it. The file itself is drawn once, under the first paragraph that names it: one large, two or three side by side, four or more in a strip. A list of prompts becomes a queue with Copy, and the next one is marked. Everything the reply does not name waits in one line at the end, "All 106 files".
2. **As soon as it is ready.** A picture or file appears during the run once it is completely written and opens correctly. Before that there is only a still outline with its name. A new version replaces the old one in place and keeps the earlier ones behind small dots. When the run ends, the same picture moves from the run into the reply, so nothing shows twice.
3. **A stage on click.** In a wide Mac window an open file takes the right side and the thread stays readable at the same place. In a narrow window and on the iPhone it opens full size over the thread. The message box is never covered: Luka looks at the file and says what to change in the same view.
4. **The answer goes into the message box.** Pick writes "Go with …" and Point pins a spot on the picture, both as removable chips on the next message. Nothing is sent until Luka sends it.
5. **The hub decides placement, with fixed rules.** Links in the text, the folder and the file type decide. No model, no manifest the agent must remember. The turn instructions ask agents to link a file where they talk about it, and a reply that does not still gets a good result.
6. **Every file counts.** The hub never drops files silently. If a limit applies, the line says so with the real number.

## What changes from earlier decisions

- **0076, "Only the existing final index authorizes previews":** a file now gets its saved record when it is ready, also during a run. It must have stopped changing, be a regular file inside the run's own folder and open correctly. Unfinished files still show no content.
- **0076, partition into direct cards and one collection:** replaced by decision 1. Its grouping of visual evidence (`shots.json` with its captures) stays: evidence is never drawn just because it exists.
- **0048 P1, colour means state:** the surface behind a picture takes a quiet tint from that picture. This is content, not decoration, and it is the only exception. Buttons, rows and text keep the neutral tokens.
- **0043 decision 1:** kept. The stage and the inspector share the one right slot and never show together.

## Boundaries

- Agent-made HTML runs only after Luka opens it, in the existing sandbox. In the thread it is a still picture, made offline.
- Everything is made on the Mac mini with what is already there. No new service, no paid API.
- Attachments, source changes, questions and research results keep their own surfaces.

## Not chosen

- **Beside the words** as the main place: strongest in a wide Mac window, but on the iPhone the pictures shrink to a small player. Its stage is kept as what a click opens.
- **After the words**, one board at the end: strongest for a handoff of 106 files, but 49 of the 62 runs so far that made files made one to three, and during the run it shows only a pile.
- **The agent decides what to show:** depends on every engine remembering to do it.
