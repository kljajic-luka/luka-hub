# 0083. Sotto: dictation that follows directions spoken in the take

Accepted 2026-12-22 by Luka in a brainstorm with Claude Code (ten interactive answers). Builds on [0007](0007-mvp-voice-desktop-push-policy.md), [0019](0019-native-mac-app-wrapper.md), [0037](0037-voice-recording-vault-and-recent-list.md) and [0061](0061-tidy-up-clean-words-code-frame.md). The spec, the slices and the first kickoff are in [the plan](../ideas/2026-12-22-sotto-plan.md). The brief for the key's feedback is in [the design prompt](../ideas/2026-12-22-sotto-key-feedback-design-prompt.md).

Luka dictates into many apps, not only the hub, and uses a separate dictation app for it. The hub's own mic works only inside the hub. Every dictation product checked on 2026-12-22 keeps dictating and commanding apart: instructions are set up ahead of time or given in a second mode on selected text. None takes one spoken take, tells what the speaker wants to say from what they want done, does the work and brings the result back to the same place. None works across several subscriptions or knows the speaker's projects.

## Decisions

1. **Reach: the Mac, in any app, with the hub behind it.** One key works wherever the cursor is. The iPhone keeps dictating inside the hub app. No iPhone keyboard and no public release for now.
2. **It replaces the dictation app Luka uses today.** Plain dictation has to be at least as fast and as accurate as that app before directions matter. Speed and accuracy are measured against it in the first slice.
3. **One key.** Left Control by default, changeable in settings. Hold to talk while held. Tap for hands-free, tap again to stop. Esc cancels a recording. Control is part of other shortcuts, so nothing shows for the first 200 ms and another key or a click cancels silently. Audio is kept from key down, so no first word is lost.
4. **A plain take never leaves the Mac.** A take without the name is transcribed by a local model and typed at the cursor. No model call and no network on that path.
5. **A direction starts with the name.** A sentence is a direction only when it starts with the name, the way one addresses a person in the room. Code finds the name. No model guesses which sentences are directions. A name inside a sentence ("the Sotto card") is text.
6. **The name is Sotto,** from sotto voce, a remark made under one's breath to one listener. It is provisional until whisper writes it the same way in 10 of 10 spoken takes on the hub's own binary and settings. If it fails, the name is Tangent.
7. **Saying the name is the press, with a short undo.** [0061](0061-tidy-up-clean-words-code-frame.md) decision 7 allows no cloud call without Luka's press. For a take that starts a sentence with the name, the spoken name counts as that press. The card shows "Sotto heard" and waits 1.5 seconds before anything leaves the Mac. Esc in that window keeps the take local. Secrets are masked first, as in Tidy up. Audio never leaves the Mac.
8. **A card holds a take that has directions.** The take does not land by itself. A small floating card that never takes focus shows the clean text and one line per direction with its true status. Shift plus the key lands what is ready at the cursor. The plain key stays free, so Luka can dictate another take while Sotto works.
9. **His words plus marked extras.** The text stays his, cleaned only, as [0061](0061-tidy-up-clean-words-code-frame.md) decision 1 says. Research arrives as a separate marked block with its sources. Sotto rewrites his words only when the direction asks for it, and the original stays one key away.
10. **Claude by default, another engine by name.** Sotto's work runs on the Claude subscription through the unmodified CLI. Saying an engine's name in the direction picks it for that take, which counts as picking Codex by hand. When the Claude window runs low the hub suggests a switch and Luka confirms it. Luka names the speech model and the model Sotto works with; both are settings.
11. **Small settings.** The key, the speech model, Sotto's engine and model, and sounds. They live in the Mac menu bar item.
12. **Order.** The hearing test, then the key with plain dictation, then directions and the card, then engines by name.
13. **The gate for a standalone app.** Two weeks of Luka's own use, logged on the Mac: at least 5 takes with a direction per day, at least 70% of them landed, and the old dictation app no longer in use. Below that Sotto stays a hub feature.

## What changes from earlier decisions

- **0061 decision 7, "no cloud call without a press":** kept for Tidy up. For Sotto the spoken name at the start of a sentence counts as the press, with the 1.5 second undo of decision 7 above.
- **0061 decision 1, "the model adds nothing":** kept. Extras are separate blocks and a rewrite happens only on a spoken request.
- **0007, the hub mic:** kept. The key is a second way in, for every other app.

## Boundaries

- Sotto types text at the cursor and nothing else. It never presses Return, never sends a message and never clicks.
- Personal sign-ins only, through each vendor's unmodified CLI. No paid API key.
- Every take is saved in the hub's recordings vault ([0037](0037-voice-recording-vault-and-recent-list.md)) before anything else happens to it.

## Not chosen

- **A full standalone app now, with an iPhone keyboard.** An iPhone keyboard cannot use the microphone, the phone has no CLI so the work would still run on a Mac at home, and it needs a paid developer account.
- **No name, a model reads every take.** Every take would go to a cloud engine, plain dictation would wait on a model, and it would grab instructions meant for the agent the prompt is written for.
- **A second key for takes with directions.** The mode would be chosen before speaking.
- **Text lands at once and is swapped when the work is done.** Replacing text inside another app is unreliable, and a raw prompt in a chat box invites an early Return.
- **One finished text with the research woven in.** It flattens his tone and hides what was added.
- **The hub picks the engine by quota.** It could never pick Codex and sits close to a silent switch.
- **The names Tangent and Magpie.** Tangent stays the fallback.
