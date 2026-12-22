# Sotto key feedback: design prompt

- Date: 2026-12-22
- Agent: Claude Code, from Luka's brief in the Sotto brainstorm
- Status: Ready to run in a design model. Luka runs it and brings the concepts back. He picks one, and the pick is recorded in [the plan](2026-12-22-sotto-plan.md) before the key is built.
- Governs: [ADR 0083](../adr/0083-sotto-smart-dictation.md)
- Based on: the hub's tokens (`apps/web/src/styles/tokens.css`), the motion and calm rules (ADR 0048, 0066, 0073), Soot (ADR 0049) and a survey of 20 voice products made on 2026-12-22 (sources in the plan).

## Prompt (copy everything below the line)

---

# Design task: what one key press looks, sounds and feels like in Sotto

You have no prior context. Everything you need is below. Do not ask questions. Where something is open, choose, and list your assumptions at the end.

## 1. What I want from you

At least six concepts for the feedback a person gets from the moment they press one key until their words are in the text field. The six must differ in kind: where the feedback lives, what it is made of, which sense carries it. Six skins of one pill is a failed answer.

The bar is the best feedback of any voice product in 2026, and then something none of them has. It should feel inevitable, quiet and exact, like a good physical key.

## 2. What Sotto is

Sotto is dictation for the Mac for people who build things. It works in any app.

- **A plain take.** Hold the key, talk, release. The words are transcribed on the Mac and typed at the cursor in under a second. Nothing leaves the Mac.
- **A take with a direction.** Anywhere in the take the person can address Sotto by name, like someone in the room: "Sotto, back this with research on dictation apps and make it tighter." Sotto then does that work on the person's own AI subscription. This takes from two seconds to several minutes.
- **The card.** A take with a direction does not go into the text field by itself. A small card holds it: the person's words, cleaned, and one line per direction with its real status. When it is ready, Shift plus the key puts it in at the cursor.

The name comes from sotto voce: a remark made under your breath, meant for one listener. Let that set the tone. The feedback is as quiet as an aside.

The person dictates dozens of times a day, often for several minutes at a time, usually while looking at something else. Their words are long prompts for coding agents, and messages.

## 3. The machine

- A Mac mini with an external display. No notch and no trackpad. The design must not need either. It should also sit well on a MacBook with a notch.
- A third-party keyboard. The key is Left Control, in the bottom-left corner.
- macOS 26.2 or later. Native AppKit or SwiftUI, in a panel that floats above every app and every Space and never takes keyboard focus.

## 4. The moments to design

Show every one of these in every concept. The times are real.

1. **Key down, 0 to 200 ms.** Nothing may show. Control is part of other shortcuts, so Sotto waits 200 ms to be sure. Audio is already being recorded.
2. **Listening while held.** Appears at 200 ms, within one frame.
3. **Listening hands-free.** A tap instead of a hold locks recording on until the next tap. It must look different from held, and it must be obvious how to stop.
4. **Heard or not heard.** The person can tell their voice is arriving. If the microphone hears nothing for 6 seconds, it says so.
5. **A long take.** Three minutes of talking while reading something else. The feedback settles and stays out of the way.
6. **The name is heard.** About one second after the person says "Sotto", Sotto shows that it knows it was addressed. Each new direction registers. With some speech models this is only known at stop, so the concept has to work both ways.
7. **Stop.** Transcribing. Usually under a second, a few seconds when the speech model was asleep.
8. **A plain take lands.** The text is in the field. Show that it is done at the place where it landed, and that it stayed on this Mac.
9. **A take with a direction: the card.** It opens with the clean text and "Sotto heard". For 1.5 seconds Esc keeps the take on the Mac. After that the text goes to the AI engine.
10. **Working.** One line per direction with what is really happening ("reading 4 pages", "writing"). Elapsed time from 10 seconds. This lasts 30 seconds to several minutes while the person works in other apps. The card gets small and follows them.
11. **A second take while a card waits.** Two things at once. Up to three cards can wait.
12. **Ready.** The card says so without interrupting, and makes Shift plus Control known.
13. **The card lands.** The words and the marked extras go in at the cursor. The card leaves.
14. **Cancel.** Esc during a recording. Dropping a card.
15. **Problems.** No microphone or no permission. Nothing was said. No text field has focus, so there is nowhere to type. The engine is near its limit and Sotto suggests another one. A direction failed.

## 5. What exists, so you can go past it

- **What everyone ships:** a dark pill at the bottom centre or in the notch, bars that follow loudness, a start sound, and the pasted text as the only sign of being done.
- **What users complain about:** the pill covers the app's own buttons. It is visible when idle. The first words get clipped or the start sound delays the microphone. Live text that rewrites itself is distracting and loses trust. There is no clear state for locked, working or failed.
- **What nobody ships yet:** a distinct look for hands-free. A done signal where the text landed. Motion driven by the words recognized, not just by loudness. Feedback that lives at the text cursor. A time estimate while working. A difference between "the key is down" and "the microphone is truly live". A visible difference between "stayed on this Mac" and "sent to an engine".
- **Close experiments:** a dot beside the active text field (Monologue), a pulsing highlighted cursor (macOS 27 Dictation), and words that fade in by group on reserved lines so nothing jumps (FluidVoice).

## 6. Hard rules

- Nothing is on screen when Sotto is idle.
- It never takes keyboard focus, and it never covers the text being written or the app's send button.
- It tells the truth. No invented progress. A status line names the real step. No indicator for a wait under 400 ms.
- Motion carries information: level, state or progress. Nothing loops for decoration.
- Text that has been shown never rewrites itself.
- It works with sound off. Sounds are optional, tiny, and must never delay the microphone.
- It works on light and dark wallpapers, in full-screen apps and with two displays.
- Accessibility: with Reduce Motion, the same information with fades only, and no looping, scaling or blur. With Reduce Transparency, solid surfaces. With Increase Contrast, clear edges. Never colour alone. One spoken announcement for each change that matters.
- What is technically true: Sotto knows the audio level 60 times a second. It can get words in short phrases about a second behind the voice. It can find the text cursor in most apps but not in all, so each concept needs a fallback place. It cannot draw inside another app's text field. It can draw in its own panel on top.

## 7. The look it belongs to

Sotto is part of an app with a calm, dark, precise look. One accent. One mascot.

- **Surfaces:** cool dark greys with a trace of violet. Canvas `oklch(19% 0.006 285)`, raised `oklch(22.5% 0.007 285)`, overlay `oklch(26% 0.008 285)`.
- **Accent (iris):** `oklch(55.5% 0.15 282)`. Accent text (lilac): `oklch(79% 0.105 285)`.
- **Amber** `oklch(84% 0.15 80)` means "this needs you" and nothing else. Use it only for moments that truly need the person.
- **Type:** the system font. 11, 12, 13 and 15 px. Monospace only for code.
- **Corners:** 6, 8, 12 and 16 px.
- **Motion:** press 100 ms, appear 300 ms on a soft spring with no bounce, exit 180 ms, ease-out `cubic-bezier(0.23, 1, 0.32, 1)`.
- **Soot, the mascot:** a small ink-dark soot ball with two tufts, two big lilac eyes and mitten hands. It is drawn in pixels on a 32 grid and moves at 8 frames a second. Its eyes turn amber only when something needs the person. There is one mascot. Use Soot in at least one concept and leave it out of at least two. Do not invent another character.

## 8. What to hand back

One self-contained HTML file, no external requests, with every concept as a working prototype:

- A mock desktop with a real text field and a second app window.
- The real keys: hold or tap Left Control, Shift plus Control, Esc. Also on-screen buttons for the same.
- A "say Sotto" button that plays moment 6, and a control to set how long the work takes.
- A scrubber to jump to any of the 15 moments.
- Toggles for Reduce Motion, Reduce Transparency, light or dark wallpaper, and sound.

If you cannot produce working code, give a frame-by-frame storyboard for each concept with timings.

For each concept also write:

- A name and one sentence that says the idea.
- Where it lives on screen and why there.
- The motion spec: each animation's duration, curve and what drives it.
- The sound, if any, in words.
- What it needs from the system to be built, and its biggest risk.
- Why it beats the common pill.

Then end with a comparison table, your top two with reasons, which parts of different concepts could be combined, and your assumptions.

As a small extra, design the settings as one popover from the menu bar with four rows: the key, the speech model, Sotto's engine and model, and sounds.

## 9. How the concepts will be judged

1. Seamless: it needs no thought, the first time and the hundredth.
2. Calm: it never pulls the eye when nothing has changed.
3. Dense: every pixel that moves says something.
4. Honest: the person always knows whether it hears them, what it is doing and where their words went.
5. Native: it looks like it shipped with the Mac.
6. New for a reason: the novelty removes a doubt or a step.

## 10. Do not

- No glowing orbs, rainbow gradients, sparkles or other signs of "AI".
- No waveform as decoration, no chat bubbles, no drawn microphones.
- No copy of the Siri edge glow or of the bottom pill.
- Nothing that is always on screen.
