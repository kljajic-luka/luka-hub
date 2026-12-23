# 0084. Sotto: the speech model runs inside its own small app

Accepted 2026-12-22 by Luka in the first build session with Claude Code (eight interactive answers). Builds on [0083](0083-sotto-smart-dictation.md). The slices are in [the plan](../ideas/2026-12-22-sotto-plan.md).

[0083](0083-sotto-smart-dictation.md) left the speech model open and drew the key inside the hub's Mac app, with speech behind the hub server. Three things were learned on the Mac mini before building. Whisper, the hub's model, needs 2.9 to 6.9 seconds for a 60 second take, against a target of one second. The hub's vault keeps takes as WebM, which macOS cannot decode without extra tools. And the fastest current models on Apple silicon run on the Neural Engine through Core ML, which a Swift app can call directly and a Node server cannot.

## Decisions

1. **English only in the first version.** Luka dictates in English today. "Sotto, translate that into Serbian" is the engine's text, not speech, and is not affected.
2. **The engine is FluidAudio, inside the app.** A Swift package that runs Core ML models on the Neural Engine, pinned to one exact release (`apps/sotto/Package.swift`). No helper process and no server call on the path of a plain take.
3. **The model is Parakeet Ultra.** Picked without a comparison on Luka's voice, to reach a real take soonest. It is a setting, and `npm run sotto:bakeoff` measures any other model on the same takes when the question comes back.
4. **Sotto is its own menu bar app for the trial.** `Sotto.app`, built from `apps/sotto` by `ops/build-sotto-app.mjs` and signed like the hub's Mac app. The live hub app is not rebuilt or restarted while Sotto changes, and quitting Sotto returns the Mac to what it was.
5. **No measurement against the old dictation app before building.** Luka: Sotto is its own product and is judged on its own takes. (Read by Claude Code as: the slice 01 bake-off against that app and its stop gate fall away. The "done when" of slice 02, three days of use with the old app closed, stands.)

6. **Sotto starts Claude itself.** For a direction, the app runs the unmodified local `claude` CLI on the personal login, with no hub server on the path. Sotto works without the hub, as a product others could install. The cost: the mask and the rewrite guard are written again in Swift with the hub's test cases, and other engines by name (slice 05) need their own client.
7. **Sonnet 5.6 for every direction.** One model for rewrites and research. Chosen over a faster small model for rewrites. It is a setting, and a golden set of takes is scored before it changes.
8. **Directions on a card come next, in one session.** Slices 03 and 04, one pull request each, before the rest of slice 02. The hearing test for the name opens that session. Acting beyond the text field, plugins, screen context and the iPhone stay the ambition and are kept for later.

**Added 2026-12-23 (slice 02, Luka's answers):**

9. **The name stays Sotto, and the past form of an ask is the ask.** On Luka's voice the model found the name in 10 of 10 directions, but wrote five of them as "Sotto checked the release notes", with no comma. Code read those as talk about Sotto. Now the "-ed" form right after the name counts, and the direction goes on in its plain form. The cost, chosen knowingly: a sentence that tells what Sotto did opens a card too, and Esc within 1.5 seconds keeps it on the Mac. "Sotto checks" and "Sotto uses" stay text. The custom-word model was not downloaded: it corrects how a listed word is spelled, and the name was not what failed. *Since 2026-12-23 he says "Atlas" ([0088](0088-sotto-listens-for-atlas.md)); "Sotto" still counts.*
10. **Takes stay in Sotto's own folder and do not go to the hub's vault.** One copy of private audio, and Sotto works without the hub. This replaces the line in 0083's boundaries.
11. **A microphone that sends nothing says so.** A take with no sound at all, not even the room, ends after 2.5 seconds with one line and is counted apart from an accidental tap.
12. **The menu offers only what was measured.** For Sotto's model, that is the models that passed the golden set on the prompt in the code (`ops/sotto/golden-models.json`, held by a test). Today that is Sonnet 5.6 alone: Haiku 5.5 passed 11 of 15 and Opus 5.6 passed 13, with 14 needed. One run each. For speech there is one model until the bake-off measures another.
13. **No waiting before building on.** The three days of use that would close slice 02 are dropped (Luka, 2026-12-23), and so is the plan's rule that acting beyond the text field waits for the 14-day gate. The report keeps counting beside the work. The gate still decides only whether Sotto becomes a product of its own (0083 decision 13).

## Measured on the Mac mini (Apple M6, 16 GB)

Synthetic voices (`say`), the reading sheet of `ops/sotto/sheet.mjs`, each model held open. Seconds from audio to text, median of three.

| Model | 10 s take | 60 s take | 180 s take | Word errors, 12 technical lines | Memory |
|---|---|---|---|---|---|
| Parakeet Ultra, FluidAudio 0.18.8 | 0.05 | 0.15 | 0.38 | 6 of 123 | 115 MB |
| Whisper large-v3-turbo, whisper.cpp | 0.73 | 2.88 | 6.05 | 4 of 123 | 1756 MB |
| Whisper medium.en, whisper.cpp (the hub's mic) | 0.79 | 6.92 | 14.14 | 4 of 123 | 1872 MB |

Luka's first real take: 34 seconds of audio, landed 683 ms after the key, through Accessibility.

**On Luka's voice (2026-12-23, 42 lines):** 10 of 10 directions, 0 of 15 other lines, 0 of 5 "So, to" lines, with one measured spelling besides the name. The rule of decision 9 was written after a first count of 5 of 10 on these same recordings, so new ones have to confirm it. Word errors: 13 of 123 on the technical lines, twice the synthetic voices. A pause after the name was no help: three of the five missed directions had none.

Before that, on the synthetic voices every model wrote the name with one spelling that is not "Sotto", found it in 10 of 10 directions once that spelling was accepted, and never in the 15 other lines.

## What changes from earlier decisions

- **0083 decision 13, "below the gate Sotto stays a hub feature":** the trial app comes early. It is a local build, nothing is published, and the two-week gate still decides whether Sotto becomes a product of its own.
- **0083 boundaries, "every take is saved in the hub's recordings vault":** takes are saved first, as before, in Sotto's own folder on the Mac (`~/Library/Application Support/Sotto/takes`, seven days, the vault's retention). They do not go to the hub's vault (decision 10).
- **The plan, "speech behind `apps/server/src/transcribe.ts`, one model setting for the key, the hub's mic and the iPhone":** not for now. The hub's own mic keeps Whisper. Slice 07 reopens it.
- **0083 decision 2, measured against the old app in the first slice:** replaced by decision 5 above.
- **The plan, "the engine run and its guards in the hub server":** replaced by decision 6. The hub's Tidy up code is the pattern and the source of test cases, not a dependency.

## Not chosen

- **transcribe.cpp.** It covers the most models and would fit behind the hub server, but it runs as a separate process and boosts custom words only after the take ends.
- **Apple's SpeechAnalyzer.** No download and live words, but no published accuracy and no way to choose or pin the model.
- **Whisper.** Too slow for the one second target on this Mac, by the table above.
- **Cohere Transcribe 2.0 Nano and Parakeet Unified.** Worth measuring, not downloaded: Luka chose one model first.
- **The key inside the hub's Mac app.** Every change would rebuild and restart the live hub, and the hub's build would have to take a Swift package.

## Open

- **Custom words.** FluidAudio boosts a word list with a second small model (about 100 MB, not downloaded). It could spell names like SwiftUI or SQLite right, also on live words. The name itself does not need it (decision 9). The download needs Luka's yes.
- **Serbian speech.** Parakeet Ultra lists Croatian and not Serbian. Untested.
