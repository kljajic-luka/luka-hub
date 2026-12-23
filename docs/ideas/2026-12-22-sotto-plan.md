# Sotto: one key, any app, and directions spoken in the take

2026-12-22 · Claude Code with Luka · Governs: [ADR 0083](../adr/0083-sotto-smart-dictation.md), [ADR 0084](../adr/0084-sotto-speech-in-its-own-app.md) · Design brief: [key feedback prompt](2026-12-22-sotto-key-feedback-design-prompt.md)

## What Luka will notice

| Today | After |
|---|---|
| Dictation outside the hub runs in a separate app. | One key works in every app, and the hub does the work behind it. |
| A take becomes text and that is all. | "Sotto, back this with research and make it tighter", said inside the take, gets done. |
| To improve a prompt you paste it somewhere, ask, and paste it back. | The card brings the researched, tightened prompt to the cursor. |
| You cannot tell whether a take left the Mac. | A take without the name never leaves it. A take with the name waits 1.5 seconds for Esc. |
| A long take lands late, or the paste goes wrong and the words are gone. | Every take is in the vault first and can be copied from the menu bar. |

## What it has to beat

Luka dictates with Handy today (v0.10.3, 2026-12-07, MIT). Sotto replaces it, so the key has to match it before directions matter.

| Handy does | Sotto has to |
|---|---|
| Hold past 300 ms to talk, tap to toggle, Esc cancels (default Option+Space). | The same gestures on one key. |
| Local models: Whisper, Parakeet V2, V3 and Unified EN, Moonshine V2, Canary, Cohere Transcribe 2.0, streaming models since v0.9.0. | Run a model at least as good, named by Luka after the slice 01 table. |
| Pastes through the clipboard, then restores it. | Insert without the clipboard where the app allows it. Its most discussed bug is pasting the old clipboard (issue 502, open, 94 comments). |
| A pill at the bottom with nine bars, then a "Transcribing" spinner. | The feedback Luka picks from the design concepts. |
| History of five entries, custom words. | The hub's vault (7 days) and a Recent takes list in the menu bar. |

## How a take works

### A plain take

1. Left Control goes down. Recording starts at once. Nothing shows.
2. At 200 ms, with no other key and no click, the listening feedback appears.
3. Luka talks. Release ends a held take. A tap ends a hands-free take.
4. The audio is saved to the vault. The local model writes the text.
5. Code looks for the name at the start of a sentence. There is none.
6. The text is typed at the cursor. The feedback confirms it at that place and leaves.

No model call and no network on this path. Target: the text lands within 1 second of release for a take of 30 seconds or less.

### A take with a direction

Steps 1 to 4 are the same. Then:

5. Code finds a sentence that starts with the name. That sentence is a direction. Everything else is text.
6. The card opens with the clean text and "Sotto heard". For 1.5 seconds Esc keeps the take on the Mac and lands it as a plain take.
7. Secrets are masked. The text and the directions go to the engine in one run.
8. The card shows one line per direction and one live status line with the real step. Elapsed time shows from 10 seconds.
9. Luka keeps working. The card gets small and follows him across apps. The plain key still dictates.
10. When the run ends the card says it is ready. Shift plus Left Control lands it at the cursor: his words, then the marked extras.

## The key

| Press | Result |
|---|---|
| Hold Left Control 300 ms or longer, nothing else pressed | Talk while held. Release ends the take. |
| Tap Left Control (down and up within 300 ms), nothing else pressed | Hands-free. The next tap ends the take. |
| Any other key or a click while Control is down | Not a take. The audio is thrown away and nothing shows. |
| Esc while recording | Cancel. Nothing lands. The audio stays in the vault. |
| Shift plus Left Control, tapped | Land the oldest ready card at the cursor. |

Rules:

- Recording starts on key down and the first 200 ms are silent on screen, because Control is part of other shortcuts.
- A hands-free take with no speech in its first 4 seconds ends by itself and lands nothing. This covers an accidental tap.
- A hands-free take ends after 30 minutes, the hub's existing limit.
- The microphone stays warm for 60 seconds after a take, as the hub's own mic does, so the next take starts without a gap.
- macOS can start its own Dictation on a double press of Control. That shortcut has to be off.
- The key is a setting. Any single modifier or a chord can replace Left Control.

## The name

- A direction is a sentence that starts with the name. "Sotto, research Wispr Flow." is a direction. "The Sotto card should be small." is text.
- A direction runs from the name to the end of that sentence. For a second direction, say the name again. Code decides this. The engine sees the whole take for context and never moves the line between text and direction.
- Code accepts the spellings the hearing test finds, for example "Sotto" and "Soto". "So to" is never accepted.
- **The hearing test.** Ten takes with the name at the start of a sentence, ten with it inside a sentence, five that say "Soot" (the mascot). Pass: 10 of 10 found, none of the other 15 found, on the exact binary, model and flags the hub runs. The test runs again whenever the speech model changes.
- If Sotto fails, the name is Tangent and the test runs once more.
- **Run on Luka's voice on 2026-12-23** ([ADR 0084](../adr/0084-sotto-speech-in-its-own-app.md) decision 9): 10 of 10, 0 of 15 and 0 of 5 "So, to" lines, after the past form of an ask was accepted. New recordings have to confirm it.

## The card

The look comes from the concept Luka picks. These rules hold for any of them.

- It never takes keyboard focus and never covers the text being written.
- It shows his text, one line per direction, and one status line. Nothing else.
- The status line names the real step, taken from the engine's own tool events ("searching", "reading 4 pages", "writing"). No invented progress.
- Nothing new shows for a wait under 400 ms. Elapsed time shows from 10 seconds (ADR 0066 decision 5).
- Extras are folded by default: a title and the number of sources.
- Up to three cards can wait. A fourth take with a direction waits in the menu bar list.
- A card that is not landed within 10 minutes of being ready folds into the menu bar list. Nothing is lost.
- Dropping a card keeps the take in the vault.
- "Nowhere to type": when no text field has focus, the card keeps the text and offers Copy.
- A failed direction says which one failed and why. The rest still lands.
- Amber is used only when the card needs Luka: an engine near its limit, or a failure.

## Directions

One engine run per take. The run gets the text, the list of directions and the reply format.

| Kind | Example | Comes back as |
|---|---|---|
| Research | "Sotto, back this with research on dictation apps." | A marked block under his text, with sources. |
| Look up | "Sotto, what does Wispr Flow cost?" | A short marked answer with its source. |
| Rewrite | "Sotto, make this tighter." | A second version of his text. The original stays one key away. |
| Shape | "Sotto, make this a prompt for Codex." | His words in the frame Tidy up builds for that target (ADR 0047, 0061). |
| Translate | "Sotto, put this in Serbian." | A second version, as with a rewrite. |

Guards in code, not in the prompt:

- **Sources are real.** A link in a block must be a page the run opened or a search result it received. Code removes any other link and the card says how many were removed.
- **Nothing lost in a rewrite.** Sotto's own guard in `SottoCore` checks numbers, code, links, paths and negations, with the test cases of the hub's `apps/server/src/tidy/guard.ts#guardTidy`. A loss shows as a chip with restore.
- **Secrets masked.** Sotto's own mask in `SottoCore`, with the test cases of the hub's `apps/server/src/tidy/mask.ts#maskSecrets`, runs before any text leaves the Mac.
- **Only reading tools.** The run may search and read the web. It cannot edit files, run commands or send anything.
- **Prompt changes are gated.** A small golden set of takes is scored before Sotto's prompt, model or effort changes, as Tidy up does (`npm run eval:tidy`).

Not in the first version: directions that act outside the text field, such as "send this to a hub thread". Sotto types text and nothing else. Reopened on 2026-12-23 ([ADR 0085](../adr/0085-sotto-sees-and-acts.md)).

**Where this is going (Luka, 2026-12-22).** The ambition stays: one tap, then a voice agent that uses what is on screen, reaches plugins and connectors, acts beyond the text field, and works on the iPhone as well as the Mac. It is kept for after directions on a card work. Each step needs its own decision on what leaves the Mac and on a confirm step for actions.

## Landing at the cursor

Tried in this order:

1. **Insert through Accessibility** at the selection of the focused text field. No clipboard involved.
2. **Paste.** Put the text on the clipboard marked as transient, wait until the clipboard reports the change, send Cmd+V, and restore the old content.
3. **Type it** as key events, for fields that block paste.

Sotto never presses Return. Before landing it checks that the focused element takes text. The method used is logged for every take, so a failing app shows up in the report.

## Privacy, enforced in code

| Rule | Check |
|---|---|
| A plain take makes no network call. | A test plants an engine call on the plain path and has to fail. |
| Audio never leaves the Mac. | The engine client accepts text only. |
| Nothing is sent inside the undo window. | A test sends Esc at 1.4 seconds and asserts no request went out. |
| The name counts only at the start of a sentence. | Table tests with planted mid-sentence cases, including "the Sotto card". |
| Secrets are masked before sending. | The existing mask tests, run on Sotto's path too. |
| Every take is saved first. | The take is written to the vault before transcription starts (ADR 0037). |

## Models

Luka names both models. Both are settings.

**The speech model.** Decided on 2026-12-22 ([ADR 0084](../adr/0084-sotto-speech-in-its-own-app.md)): Parakeet Ultra through FluidAudio, inside Sotto's own app, English only. Its numbers on the Mac mini are in the ADR. What the research found before that, on 2026-12-22:

| Model | Accuracy (word error rate) | Speed on a Mac | Live words | Serbian | Licence |
|---|---|---|---|---|---|
| Whisper medium.en (the hub today) | not measured here | not measured here | No | No | MIT |
| Parakeet TDT v3 | 6.34% Open ASR (vendor) | 156x real time, M4 Pro (vendor) | No | Croatian only | CC-BY-4.0 |
| Parakeet Unified EN | 5.91% offline, 6.52% streaming (vendor) | 29x streaming, M5 Pro (vendor) | Yes | No | NVIDIA Open Model |
| Nemotron 3.5 Streaming | 7.9 to 9.4% FLEURS English (vendor) | 76 to 124x, M5 Pro (vendor) | Yes | Croatian only | OpenMDW-1.1 |
| Whisper large-v3-turbo | 7.83% Open ASR | 13x, M2 Pro | No | Yes | MIT |
| Apple SpeechTranscriber | 6.7% FLEURS English (third party) | 64x, M2 Pro | Yes | No | system |
| Moonshine v2 Medium | 6.65% Open ASR (vendor) | 258 ms, M3 (vendor) | Yes, English | No | MIT |
| Cohere Transcribe 2.0 | 4.97% Open ASR (vendor) | not found | No | No | Apache 2.0 |

- Most numbers are vendor benchmarks on other chips. The slice 01 table on the Mac mini replaces them.
- Only Whisper lists Serbian.
- Live words are needed for "the name is heard while still talking". Streaming paths ignore custom vocabulary, so the name has to pass the hearing test on live words separately.
- The speech model shares a lock with the local capture model (`apps/server/src/localModel.ts#LocalComputeLock`). Dictation must not wait behind a capture run. Slice 02 gives it priority.

**Sotto's engine and model.** Decided on 2026-12-22 ([ADR 0084](../adr/0084-sotto-speech-in-its-own-app.md), decisions 6 and 7): Sotto starts the unmodified `claude` CLI itself, on the personal login, with Sonnet 5.6 for every direction. No hub server on the path. The effort stays low for rewrites unless Luka names another. Every run's time and token count go into Sotto's own log, so the report shows what Sotto costs the five-hour window.

## Settings

Rows in the menu of the menu bar item:

1. The key.
2. The speech model.
3. Sotto's engine and model.
4. Sounds, off by default: when the text lands and when something is wrong. None at the start, because the open microphone would record it.
5. Start at login.

Below them: Recent takes with Copy, and a line that says how many takes stayed on the Mac today and how many went to an engine.

## Where the code goes

| Part | Place |
|---|---|
| The key, the recorder, the floating panel, landing | Sotto's own menu bar app ([ADR 0084](../adr/0084-sotto-speech-in-its-own-app.md)): the Swift package `apps/sotto`, built by `ops/build-sotto-app.mjs`. Rules without a screen or a microphone are in `apps/sotto/Sources/SottoCore` with tests. It is signed with the hub app's identity (`ops/mac-compile.mjs#pickSigningIdentity`), which keeps Accessibility and Microphone grants across rebuilds. |
| Speech | Inside the app: `apps/sotto/Sources/SottoModels/Speech.swift`. The hub's own mic keeps `apps/server/src/transcribe.ts` until slice 07. |
| Takes and the vault | For the trial, Sotto's own folder on the Mac: `apps/sotto/Sources/SottoCore/TakeStore.swift`, one record per take with its outcome. The hub's `apps/server/src/voiceStore.ts#VoiceRecordingStore` is open (ADR 0084). |
| Name spotting, the split into text and directions, the mask, the rewrite guard, the source guard | `apps/sotto/Sources/SottoCore`, pure functions with table tests. |
| The engine run | Inside the app ([ADR 0084](../adr/0084-sotto-speech-in-its-own-app.md) decision 6): one streamed run of the local `claude` CLI with its own short system prompt and reading tools only. The parser of its event stream is in `SottoCore` with recorded fixtures. The hub's `apps/server/src/tidy/stream.ts#runTidyClean` is the pattern. |
| The log | The take record of `apps/sotto/Sources/SottoCore/TakeStore.swift`, with the direction fields added. |

Permissions on the Mac, asked by Sotto's own app: Accessibility (to read the key, find the cursor and insert) and Microphone. Input Monitoring is not needed.

## The log and the gate

One local row per take: when, how long, held or hands-free, plain or with a direction, words, milliseconds from stop to landed, the speech model, how it was inserted, whether the undo was used, the number of directions, the engine, the run time and the outcome (landed, dropped, folded, failed, nowhere to type). The front app's name is stored too, on the Mac only, to see where he dictates. After seven days a take's audio, words and app name go; the row's counts and times stay for 60 days, so the 14 days of the gate can be counted.

`npm run sotto:report` prints:

- Takes with a direction per day, and the share that landed. **Gate: at least 5 a day and at least 70%, over 14 days.** The report reads 14 full days and shows today beside them. Landed means a direction was carried out and its result landed: a card that landed his own words only does not count.
- False triggers: takes where the undo was used or the card was dropped within 5 seconds.
- Median and slowest time to land for plain takes.
- Accidental takes: hands-free takes that ended on the 4 second rule.
- Insert methods by app.

Below the gate, Sotto stays a hub feature and the standalone question is closed until something changes.

## Slices

Slices 08 to 11 are in [the MVP plan](2026-12-23-sotto-mvp-plan.md), and so are 12 to 17, which replace 07 ([ADR 0086](../adr/0086-sotto-on-the-iphone.md)). Then 05 and 06.

One pull request each, in this order. Each is useful if the work stops after it.

| # | Slice | Done when | Stop here if |
|---|---|---|---|
| 01 | **Bake-off and hearing test.** *Model picked without the bake-off (ADR 0084); the script exists (`npm run sotto:bakeoff`); the hearing test on Luka's voice is still to run.* A script runs the candidate speech models over Luka's recorded takes on the Mac mini and prints speed, errors on technical words and name hits. | Luka has picked a speech model from the table, and the name has passed or been replaced. | No local model matches Handy on his takes. Then the key is not worth building, and directions go into the hub's own mic only. |
| 02 | **The key and plain dictation.** *Built 2026-12-22 and 2026-12-23: the key, recorder, speech, landing, local vault, listening cue, log and report, the settings rows, start at login, and a line when the microphone sends nothing. The three days of use were dropped ([ADR 0084](../adr/0084-sotto-speech-in-its-own-app.md) decision 13).* The key, the recorder, speech, landing with its three methods, the vault, the chosen feedback for listening, stop, landed, cancel and problems, the settings rows for key, model and sounds, and the log. | Three days of use: median time to land no worse than Handy's, no lost take, Handy closed. | Landing fails in the apps he uses most and no method fixes it. |
| 03 | **Rewrites on a card.** *Built 2026-12-22 and installed on the Mac mini: the split, the card with its undo window, one run of the local Claude CLI per take, the mask, the guard, Shift plus the key, the log fields and the golden set (`npm run sotto:golden`). Still to do with Luka: a rewrite landed by his own voice, and the name's hearing test (two lines to read again, five new "So, to" lines).* Name spotting, the card, the undo window, one engine run for rewrite, shape and translate, the rewrite guard, Shift plus key. | "Sotto, make this tighter" lands a guarded rewrite, and the six privacy checks pass. | False triggers stay above 1 in 10 takes after the spelling list is tuned. |
| 04 | **Research on a card.** *Built 2026-12-23: look up and research with web search and reading as the only tools, the source guard, blocks under his words, a second run when a rewrite turns out to need the web, and `npm run sotto:report`. Still to do with Luka: a research direction landed by his own voice while he dictates another take. The 14 days of the gate start with it.* Search and read, extras with the source guard, true status lines, the small card that follows, up to three cards, the menu bar list, the report. | A research direction lands with real sources while he dictates another take. The 14 days of the gate start here. | Research runs use so much of the Claude window that agent turns suffer. |
| 05 | **Engines by name.** "Sotto, ask Codex" and "Sotto, use Gemini", the low-window suggestion, the settings row for engine and model. | A take runs on a named engine and never on Codex without the name. | |
| 06 | **Heard while talking.** Live words from a streaming model, the name acknowledged mid-take, research that starts before he stops, and a landing time that does not grow with the take. | The name passes the hearing test on live words, and a three-minute take lands as fast as a short one. | The streaming model fails the hearing test. Then the name is confirmed at stop, as before. |
| 07 | **Sotto in the hub and on the iPhone.** *Replaced on 2026-12-23 by slices 12 to 17 in the MVP plan: a keyboard in any app, in its own app ([ADR 0086](../adr/0086-sotto-on-the-iphone.md)).* The hub's own mic and the iPhone app use the same route and show the same card in the message box. Directions can use the project's decisions through the Tidy up index. | A take in the hub app on the iPhone with a direction lands a card. | |

Slice 02 needs the picked design concept. Slices 03 and 04 need the card part of it.

## Open for Luka

- **Custom words.** Whether to download the small model that boosts "Sotto" and technical names (ADR 0084, open).

## Risks

- **The name.** Whisper may write "so to". The hearing test decides before anything is built on it. "Soot", the mascot, is one sound away and is part of the test.
- **Control as the key.** An accidental tap starts a hands-free take. The 4 second rule ends it, and the report counts how often it happens.
- **Landing.** Other apps are the part Sotto does not control. Three methods, the vault and the menu bar list are the answer, and the log shows which app fails.
- **The vendors.** Anthropic shipped dictation with a preview card on 2026-12-17, and VoiceOS sends spoken tasks to a person's own Claude Code or Codex. A direction inside the take is one release away for any of them. Any engine, the project's own decisions and local speech are what they cannot copy.
- **The window.** Research directions draw on the same five-hour Claude window as agent turns.

## What exists

Checked on 2026-12-22. Vendor pages and reviews, several written by competitors.

- **Wispr Flow:** cloud only, about $15 a month, Command Mode edits selected text, raised $280M in August 2026. Moving toward meetings and a general assistant.
- **Superwhisper:** local models, saved modes with a fixed prompt, your own API key, voice answers to agent questions.
- **VoiceOS:** dictation plus an Agent Mode that sends a spoken task to Claude Code or Codex on the person's own CLI sign-in. Mac and Windows.
- **Anthropic, 2026-12-17:** dictation in the Claude desktop app, and Quick Write, which drafts a message from a spoken command and shows long results on a preview card.
- **Typeless, Aqua Voice, Willow, Monologue, Spokenly, VoiceInk, OpenWhispr:** each has a second mode or a preset for commands. None follows a direction spoken inside the take, and none returns research to the field being dictated into.
- **How they show listening:** a dark pill at the bottom or in the notch with loudness bars and a start sound. Nobody shows hands-free differently, confirms at the place the text landed, or shows whether a take stayed on the Mac.

Sources: [Wispr Flow review](https://www.eesel.ai/blog/wispr-flow-review), [Wispr Flow what's new](https://wisprflow.ai/whats-new), [Superwhisper modes](https://superwhisper.com/docs/modes/custom), [VoiceOS](https://www.voiceos.com/use-cases/voice-coding-for-developers), [Claude voice, TechCrunch](https://techcrunch.com/2026/12/17/claude-will-now-let-you-trigger-tasks-and-write-emails-by-voice/), [Quick Write changelog](https://claude.com/changelog/dictate-with-quick-write), [dictation apps for coding agents](https://agentpedia.codes/blog/best-ai-dictation-apps-wispr-flow-alternatives-2026), [nine ways compared](https://enjoy.dev/blog/voice-dictation-claude-code-codex/), [Handy](https://github.com/cjpais/Handy), [FluidAudio](https://github.com/FluidInference/FluidAudio), [streaming speech models compared](https://arxiv.org/abs/2604.14493), [Monologue changelog](https://www.monologue.to/changelog), [FluidVoice overlays](https://www.greptile.com/grepository/altic-dev/fluidvoice/docs/recording-overlays-and-modes), [macOS Dictation guide](https://support.apple.com/guide/mac-help/mh40584/mac), [response time limits](https://www.nngroup.com/articles/response-times-3-important-limits/), [Wispr iPhone keyboard](https://docs.wisprflow.ai/articles/7453988911-set-up-the-flow-keyboard-on-iphone).

## Kickoff: slices 03 and 04, directions on a card

Decided with Luka on 2026-12-22: this comes next, before the rest of slice 02. One session, two pull requests.

```text
Session title: Sotto 03-04 · Directions on a card
Section: 10 · Sotto · 1/7

Slices 03 and 04 of Sotto (ADR 0083, ADR 0084, plan: docs/ideas/2026-12-22-sotto-plan.md).

Goal: Luka says "Sotto, make this tighter" or "Sotto, research Wispr Flow" inside a take. His own words are safe at once, Claude's result arrives on a small card, and Shift plus Left Control lands it at the cursor. Plain dictation stays exactly as fast and as local as it is today.

Settled, do not reopen:
- Sotto starts the unmodified local `claude` CLI itself. No hub server on the path (ADR 0084 decision 6).
- Sonnet 5.6 for every direction, low effort for rewrites. Model and effort are a setting (decision 7).
- Luka's personal Claude login only. Never read a token file, never pass an API key: scrub ANTHROPIC_API_KEY and its relatives from the child's environment in code, with a test. The config folder is a setting; on this Mac it is the personal profile.
- The card's look is approved: frames 09 to 15, DECISIONS.md and Sotto.html in ~/Documents/Codex/2026-12-22/and-you-can-also-look-into/outputs/Sotto-Handoff/. The art is already in apps/sotto/Resources/art (addressed, working, ready, attention).
- Sotto types text and nothing else. It never presses Return. Actions, plugins, screen context and the iPhone come later.

Read first: ADR 0084, the plan's sections "A take with a direction", "The name", "The card", "Directions" and "Privacy, enforced in code", apps/sotto/Sources (SottoCore holds the rules and their tests), apps/server/test/sottoApp.test.ts, and for the patterns to port: apps/server/src/tidy/guard.ts, mask.ts and stream.ts with their tests. Check the CLI's real flags and event stream with `claude --help` and the docs before writing the client. Do not trust memory for them.

Step 0, with Luka, before any code (about three minutes of his time):
- The hearing test. Give him `npm run sotto:bakeoff -- record` for the Terminal tab, then run `npm run sotto:bakeoff -- run --models sotto-parakeet-ultra` and `table`. Pass is 10 of 10 directions found and 0 of 15 other lines.
- Show him the numbers on a question card: the name stays with the measured spellings, or the custom-word model is downloaded (about 100 MB, needs his yes, source and size on the card), or the name becomes Tangent and the test runs once more.
- Never accept "so to". Spellings stay in the local detail file, not in the repo, a commit or the chat.

Pull request 1, slice 03, rewrites on a card:
1. SottoCore, pure and table-tested: name spotting at sentence start only (planted cases: "the Sotto card", "Soot"), the split into text and directions, the secrets mask and the rewrite guard (port the hub's test cases), the parser of the CLI's event stream from recorded fixtures.
2. The engine client in the app: one streamed run per take, text in, no tools for rewrite, shape and translate. The plain path must never start it: a test plants the call and has to fail.
3. The undo window: the card opens with his text and "Sotto heard". For 1.5 seconds Esc lands the take as plain text and nothing is sent. A test sends Esc at 1.4 seconds and asserts no process started.
4. The card: non-activating, never over the text being written, his text, one line per direction, one status line from real events, nothing new under 400 ms, elapsed time from 10 seconds. It gets small and follows him. Up to three cards, the rest in the menu's list. Ready cards fold into the list after 10 minutes.
5. Shift plus Left Control lands the oldest ready card: his words, or the rewrite with the original one key away. A guard loss shows as a chip with restore. A failure says which direction failed and why, and the rest still lands.
6. The log: per take the number of directions, engine, model, run time, tokens, undo used, outcome. Counts and times only.
7. A small golden set of synthetic takes and a scoring script, run before the prompt, model or effort changes.
Done when: "Sotto, make this tighter" lands a guarded rewrite on Luka's own voice, and the six privacy checks pass.
Stop here if: false triggers stay above 1 in 10 takes after the spelling list is tuned.

Pull request 2, slice 04, research on a card:
1. Look up and research directions with web search and reading as the only tools. The allow-list is in code with a test: no file, shell or sending tool can be passed.
2. The source guard: a link in a result must be a page the run opened or a search result it received. Code removes any other and the card says how many.
3. Extras land as a marked block under his words, folded on the card to a title and the number of sources.
4. A research run keeps going while he dictates the next plain take.
5. `npm run sotto:report`: takes with a direction per day and the share that landed, false triggers, median and slowest land time, run time and tokens per day.
Done when: a research direction lands with real sources while he dictates another take. The 14 days of the gate start here.
Stop here if: research uses so much of the Claude window that agent turns suffer.

How to work: this is a large session. Fan the pure SottoCore parts and their tests out in parallel (name spotting, mask, guard, stream parser, source guard), keep the card, the key and the engine client in one hand, and run one full checks pass at a time. Let Luka try a real direction as soon as the first rewrite lands, before polishing the card. Every question to him is a clickable card with the recommended option first.

Privacy while working: never print, commit or send a take's text, a spelling or an app name. Read the local log as counts and times. Test with synthetic text.

Checks: `swift test --package-path apps/sotto`, then `node ops/qa/checks.mjs`. Rebuild with `node ops/build-sotto-app.mjs` and tell Luka when the running app restarts. Each pull request says what ran, what was measured, how to try it and what was not verified.

Effort: high (private text leaving the Mac, a child process on the personal login, native input). Model: Luka's pick, the strongest.
```

## Kickoff: slice 02, the rest

Done 2026-12-23. The three days of use were dropped.

```text
Session title: Sotto 02 · Trial and settings
Section: 10 · Sotto · <merged>/7

Slice 02 of Sotto, the rest (ADR 0083, ADR 0084, plan: docs/ideas/2026-12-22-sotto-plan.md).

Goal: Sotto is Luka's only dictation and nothing about it needs a terminal.

Read first: ADR 0084, apps/sotto/Sources (SottoCore holds the rules and their tests), ops/build-sotto-app.mjs, apps/server/test/sottoApp.test.ts.

Do:
1. Ask Luka how the trial went, then read the local log as counts and times only (~/Library/Application Support/Sotto/takes/*.json: outcome, insertedBy, landMs, mode). Never print a take's text or the app names.
2. Fix what the trial showed first: apps where the text did not land, a lost first word, a wrong cue.
3. Add to the report what the trial needs: insert methods by app, accidental takes, takes with nowhere to type.
4. Add the settings rows in the menu: the key, the speech model, Sotto's model, sounds (off by default), and start at login.
5. Ask Luka whether takes should also go to the hub's vault.

Done when: three days of use, median time to land under one second, no lost take, the old dictation app closed.

Stop here if: landing fails in the apps he uses most and no method fixes it.

Checks: `swift test --package-path apps/sotto`, then `node ops/qa/checks.mjs`. Rebuild with `node ops/build-sotto-app.mjs`.

Effort: high (native input, permissions, private audio). Model: Luka picks.
```
