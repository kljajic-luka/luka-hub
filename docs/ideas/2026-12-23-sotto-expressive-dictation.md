# Sotto should sound like the speaker on a good take

2026-12-23 · Codex with Luka · Brainstorm, proposed extension to [ADR 0085](../adr/0085-sotto-sees-and-acts.md). No change to the shipping rules yet.

## What the speaker chose

1. **Keep my words and my energy.** Trim an abandoned start when the evidence is strong. Keep emphatic repetition, surprise, uncertainty and the words that carry them. Express delivery through punctuation and sentence breaks. Never add a thought or upgrade a tentative promise into a commitment.
2. **Learn on this Mac.** Use the speaker’s own delivery and explicit corrections. Keep a small resettable set of patterns and preferences. No monitoring what the speaker types in other apps. No new archive of recordings, transcripts or voice features tied to individual takes.
3. **When unsure, preserve the words.** No interruption. Let the speaker correct the last insertion by voice. Check locally that it still occupies the same place and has exactly the same contents before changing anything.

This reopens the decision in ADR 0085 to skip general cleanup. The empty cursor should still feel immediate. Selection protection is separate. A missing selection range is not evidence of an empty cursor.

## What that sounds like

All examples are invented.

| Spoken | What the listener should read |
| --- | --- |
| “We did it” in quiet relief | We did it. |
| The same words with a surprised rise | We did it? |
| The same words in celebration | We did it! |
| “I thought we could” breaks off, then “I thought we could walk” | I thought we could walk. |
| “Again” followed by a deliberate beat and a stronger “again” | Again. Again. |
| “Maybe we can” followed by a pause | Maybe we can. |

The last example matters. A confident delivery never licenses deleting “maybe”.

## One interaction worth trying

A delighted reading of “That was close” lands with an exclamation mark. The speaker says “Sotto, less excited.” A local rule changes that punctuation once. A later phrase with a similar delivery gets a little less weight toward an exclamation mark. One correction should never flatten every future message.

Keep only a short-lived in-memory reference to Sotto’s own last insertion. Require the same process, window, field, range and exact text. Expire it on a context change. If any check fails, leave the document untouched and offer the proposed text on a local card. Never search other fields for matching words. Match a small set of explicit spoken repair commands before cloud routing. A correction can never start an agent, send a message or create a direction.

## The first experiment

Today Speech.transcribe returns just the string. The pinned speech package exposes optional token timings. First verify whether the active speech model returns usable timings for short, interrupted and long phrases. Measure alignment errors before relying on them.

While speech arrives, measure short pauses, pace, lengthening, pitch movement and relative loudness locally. Compare with the surrounding phrase. A speaker who gets louder may simply have moved closer to the microphone. Use several cues together, and discard raw measurements after the take. Never infer a mood label. No extra model download for this experiment.

Compare two readings of each invented line with the same words. Include restarts versus emphasis, questions versus statements, delighted versus dry delivery, quiet speech and microphone changes. Add controls with negations, numbers, names, repeated slogans and quoted speech. Keep a separate set of unheard pairs for scoring.

Run the current transcript path and the proposed path side by side without inserting the experiment’s result. Randomize which version is shown first. Ask the speaker which version sounds more like what they meant, allowing a tie. Report preferences, false deletions, lost emphasis, unwanted punctuation and release-to-insert latency separately. Do the audio cues win over the same rules with only text and timings?

Stop if protected words change, a plain take leaves the Mac, a command is introduced, a stale target is edited or intentional repetition is lost. Keep the simpler path if the speaker cannot hear the difference in the writing. Aim for under one second from release to insertion on the target Mac. Validate cold and warm performance separately.

## Evidence and open risks

[Zayats and Ostendorf](https://aclanthology.org/N19-1008/) measured improvements in disfluency detection from combining text with acoustic cues. [Cho and colleagues](https://www.isca-archive.org/interspeech_2022/cho22b_interspeech.pdf) investigated prosody in punctuation prediction. Neither establishes how well this will work for one speaker, one microphone or this speech model. The paired listening test decides whether to proceed.
