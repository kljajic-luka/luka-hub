# 0087. Sotto: the model on the device decides what he took back

Accepted 2026-12-23 by Luka in a brainstorm with Claude Code (five interactive answers). Changes [0085](0085-sotto-sees-and-acts.md) decision 2 and [0086](0086-sotto-on-the-iphone.md) decision 5.

## Why

Luka said "Can you meet me on Thursday, no, actually Friday." and got "Can you meet me on Thursday? No, actually Friday." Two fixes failed. Both added word lists to `SoftCue.swift`, which had grown to 552 lines that decided whether the model is asked and which cuts it may choose. Both were tested on typed sentences only.

Two things were wrong, and neither was the sentence:

- **The speech model hears a correction as a question and a new sentence.** A typed line has a comma there. So the typed sets never showed the failure, and one rule even refused every "no" after a "?".
- **Lists cannot keep up with how people talk.** A phrasing nobody listed failed silently. On 20 spoken corrections the lists got 8 right.

## Decisions

1. **After "? No, ..." the correction wins.** "Is it on Monday? No, actually Tuesday." becomes "Is it on Tuesday?". The speech model writes the "?" in plain statements too, so the mark says nothing, and in dictation he rarely answers his own question. The undo key and the menu keep the original.
2. **Code finds the place, and no list says what a correction looks like.** A cue is one of a few words ("no", "actually", "sorry", "wait", "rather", "or rather", "I mean", "make that", "scratch that", "not that", and "X, not X") with a pause beside it, a second cue beside it, or a word he says again after it. Without any of these the word is part of his sentence, the model is not asked and the take does not wait.
3. **The model is asked in two ways at the same time.** It writes its own version of the sentence, and it picks which of his words it would take out. Both have to mean the same stretch. After two cues in a row ("no, actually", "no wait") or "X, not X" one answer is enough. The model reads the cue between commas, without the "?" he never said.
4. **Three checks in code, none of them a list.** The cut starts at the word he says again ("to Petra, no, to Paula"). When the words after the cue have a verb of their own and the stretch that would go has none, he says something new and nothing is cut; the system's tagger says what a verb is, in `SottoModels`, so `SottoCore` still imports only Foundation. And the last check of 0085 stays: what lands is his own words with one stretch removed.
5. **When it is unsure his words stay, and nothing is shown.** An offer on the cue panel ("one key takes it back") and learning from his own presses were looked at and left for a later slice.
6. **Proof comes from audio.** `ops/sotto/spoken.mjs` has the Mac's voices say made-up lines and keeps what the speech model really wrote. Another agent wrote the 80 lines blind. Half is tuned on, half is held back and never read line by line. The gate is the held-back half: 9 in 10 corrections right and every plain line as said (`npm run sotto:golden -- --takebacks`). The typed sets of slices 08 and 12 are still run and only reported.
7. **Shipped below the bar, with Luka's yes.** The numbers are below. The gate stays at the bar and reads red until a later round reaches it.

## What was measured

The built-in model on this Mac, 2026-12-23. The model's answers vary a little from run to run: the held-back half gave 17 and then 16.

| Set | Corrections right, lists | now | Plain lines kept, lists | now |
|---|---|---|---|---|
| Spoken, held back (the gate) | 8 of 20 | 16 to 17 of 20 | 20 of 20 | 19 of 20 |
| Spoken, tuned on | 8 of 20 | 19 of 20 | 20 of 20 | 20 of 20 |
| Typed, slice 08 | 18 of 20 | 16 of 20 | 20 of 20 | 19 of 20 |
| Typed, slice 12, first set | 26 of 30 | 23 of 30 | 30 of 30 | 30 of 30 |
| Typed, slice 12, second set | 24 of 30 | 24 of 30 | 40 of 40 | 38 of 40 |

A sentence with a cue waits about half a second (median 0.5 s, the limit stays 950 ms). A sentence without one does not wait.

The typed tuning file of slice 12 has 337 plain lines written as traps ("The call is at three, wait, two people dropped out."). The lists were tuned on it and keep all of them. On a sample of 120 the model changes about 9. Most are a time followed by a length of time ("at 6, sorry, 5 minutes late") or a thing said more exactly ("tea, actually green tea").

What the other designs gave on the half to tune on and on that sample:

| Design | Spoken corrections | Trap lines changed |
|---|---|---|
| The model's own version alone | 17 to 18 of 20 | 14 to 16 of 120 |
| The pick alone | 18 to 19 of 20 | 62 of 120 |
| Both agree | 16 to 17 of 20 | 11 to 14 of 120 |
| Both agree, one after a strong cue, verb check (chosen) | 19 of 20 | 7 to 9 of 120 |
| The same with a third ask, "is this a proper sentence" | 16 of 20 | about 8 of 120, and 0.3 s more |
| Stricter instructions with more plain examples | 14 to 15 of 20 | 3 to 4 of 120 |

## What changes from earlier decisions

- **0085 decision 2, the phrases:** there is no list of phrases that "nearly always" take something back and no rule for days, numbers or restarts. One path asks the model.
- **0085, "a plain line that changed would be the worse mistake":** still the aim. It is no longer met on every line: see the numbers.
- **0086 decision 5, soft cues:** every cue wakes the model. Code is sure of no cut by itself any more, so on a device without the built-in model nothing is taken back.
- **The typed sets:** no longer a gate. Some of their plain lines contradict decision 1.

## Not chosen

- **The sound.** A short pause before "no" would tell a correction from an answer. It needs timings from the speech library, a new input beside `TakeBackModel.edit` and code outside the core.
- **The pick alone, or either answer.** Most corrections, and six times as many changed plain lines.
- **A third ask.** It lost more corrections than it saved plain lines and pushed some takes past a second.
- **Keeping the lists beside the model.** Twice the code, and the lists are what failed.

## Not verified

- His own voice: the sets are the Mac's voices, which speak the commas they are given.
- The iPhone: the same code, not run there yet.
