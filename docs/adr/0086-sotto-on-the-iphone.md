# 0086. Sotto on the iPhone: a keyboard in any app, and text that lands by itself

Accepted 2026-12-23 by Luka in a brainstorm with Claude Code (twelve interactive answers, three sets of mockups). Builds on [0083](0083-sotto-smart-dictation.md), [0084](0084-sotto-speech-in-its-own-app.md) and [0085](0085-sotto-sees-and-acts.md). The slices and the first kickoff are in [the MVP plan](../ideas/2026-12-23-sotto-mvp-plan.md).

The first plan gave the iPhone one row: the hub's own mic and the iPhone app show the same card in the message box. Luka wants more. Sotto on the phone should feel like the best dictation app there is: talk in any app and the words are where the cursor is. Then it should go past that, with "Sotto, ..." doing real work on his own subscriptions, through his Mac.

## What was there

- The hub's iPhone app is a web view with a native message box. Its mic records a file, the page copies it to the hub, and Whisper on the Mac turns it into text. It works in one app and only while the Mac answers.
- All of `SottoCore` imports only Foundation. The rules for directions, cards, the allow-list and the press can be compiled for the iPhone as they are. Nothing has to be written again in TypeScript.
- The phone has no `claude` CLI. Every direction runs on the Mac.
- The phone app is signed for free and stops opening after seven days.

## The case against the row as written

1. The hub's message box is the one place on the phone that needs Sotto least. A thread already is an agent.
2. A plain take would still need the Mac: no dictation on a walk with the Mac asleep.
3. A card in a web view is not how a premium phone app feels.
4. The press was unsolved. A tap is too easy to give by accident.
5. Free signing fights "always there".

## Decisions

1. **A keyboard, in any app.** Sotto on the iPhone is a keyboard. Words land at the cursor in Mail, Messages, Safari and the hub's own message box alike. The hub's mic stays as it is.
2. **Its own app.** A small native app holds the keyboard, the speech model, recent takes and settings, as on the Mac ([0084](0084-sotto-speech-in-its-own-app.md) decision 4). Plain takes need neither the hub nor the Mac.
3. **The keyboard is one slim row.** The key that changes keyboards, the talk pill, delete and return. It grows only when there is something to show: a status line, Undo, or a card that needs a press. The gesture is the Mac's: hold to talk, or tap for hands-free and tap again to stop.
4. **Speech is recognised on the phone,** with the model the Mac uses, measured on the phone before it ships. Audio never leaves the phone.
5. **Soft cues wake the built-in model.** A word such as "actually", "sorry", "wait", "rather", "I meant" or "make that" wakes the model on the device, which removes what was taken back. Code still accepts only his text with words removed ([0085](0085-sotto-sees-and-acts.md) decision 2). A take with none of these words does not wait. One implementation in the core, for the Mac and the phone.
6. **Results land by themselves, on both devices.** A plain take lands at once. A take with a direction shows one status line, and the finished text lands at the cursor with no press. Undo puts his own words back. When the cursor moved or he typed meanwhile, the result waits for a tap and nothing is guessed.
7. **A press only for what leaves as an action:** a mail, an event, a Claude session. On the phone the press is a hold: a round button whose ring fills in under a second, with a tick he can feel at the end. Letting go early does nothing. The control appears only after the card's reading time ([0085](0085-sotto-sees-and-acts.md): two seconds for a mail that leaves). What was shown is what runs, compared on the Mac.
8. **Directions run on the Mac, through the hub.** The phone finds the name, runs the 1.5 second undo window and masks secrets. Then the take goes over the tailnet to the hub, which hands it to Sotto's own code on the Mac. The rules stay in Swift, once. The hub is a relay.
9. **Everything the Mac does comes to the phone, in slices:** dictation and corrections, directions, mail and calendar, a spoken task for Claude. One pull request each, each with a stop gate.
10. **A spoken task for Claude starts a Claude Code session, as on the Mac** ([0085](0085-sotto-sees-and-acts.md) decision 5). The phone shows it as working, needing him or done.
11. **Free signing, renewed by the Mac.** No paid developer account. A spike finds out whether the Mac mini can rebuild and reinstall the phone apps each night without him. If it cannot, he reinstalls by hand and is asked again.
12. **Two build sessions.** The first runs the spikes and builds corrections, the iPhone app, directions from the phone and the Mac's new landing (slices 12 to 15). The second builds mail, calendar and a Claude session from the phone (16 and 17), on a relay that has carried real takes first. Luka's pick for both: Opus 5.6 with Ultracode, its subagents working side by side.

## What a keyboard cannot do

It sees the selection and the text around the cursor, nothing else on the screen. "Sotto, make this shorter" works on the selection, or else on the text in the field before the cursor. "Sotto, answer this" with a mail in front does not exist on the phone in this plan.

## Open until the spikes

Answered on 2026-12-23: see [Measured on the iPhone](#measured-on-the-iphone-2026-12-23).

Four things are decided on Luka's phone before any design is built. Each has an order of choices, and a card to Luka only when the first choice fails.

| Spike | First choice | Then | If both fail |
|---|---|---|---|
| The keyboard records | In place, with Full Access and the app's microphone permission | The keyboard opens the Sotto app once, which holds a recording session for some minutes and returns | Stop. A card to Luka: the Action Button shape, or the hub only |
| Where the speech model lives | In the keyboard, if its memory allows | In the Sotto app, kept awake behind the keyboard | A card to Luka: Apple's recogniser, or speech on the Mac |
| The built-in language model | Called from the keyboard | Called from the Sotto app | Corrections by fixed rules on the phone, said plainly |
| The nightly reinstall | The Mac installs over Wi-Fi with the phone locked | With the phone unlocked on its charger | By hand each week, and Luka is asked again |

## Measured on the iPhone, 2026-12-23

An iPhone 17 Pro Max with iOS 27.3, a throwaway app and keyboard built with Xcode 27.3 on free signing, with made-up clips from a synthetic voice. The rows follow the table above.

| Spike | Result | What is built |
|---|---|---|
| The keyboard records | **In place: no.** With Full Access and the microphone allowed, eight ways failed in Notes and again in Messages, each when the audio starts (`what`, an unspecified audio error). **Through the app: yes.** | The keyboard opens the Sotto app once, the app holds the microphone, and he swipes back |
| Where the speech model lives | **In the keyboard.** It peaked at 68 MB of about 177 MB. The first load after an install took 12 seconds, later ones 0.11 | Speech runs in the keyboard. The app only records |
| The built-in language model | **In the keyboard.** First answer in 0.47 s, then 0.33 to 0.40 s, five of five lines right | Corrections run in the keyboard |
| The nightly reinstall | **Over Wi-Fi with the phone locked, on battery.** 50 MB in 10.5 seconds, and the app started | The nightly job of decision 11 |

Seconds from audio to text, the model held open:

| | 10 s clip | 60 s clip | Memory at the peak |
|---|---|---|---|
| In the keyboard, Neural Engine | 0.08 to 0.13 | 0.30 to 0.37 | 68 MB |
| In the app, Neural Engine | 0.08 to 0.11 | 0.28 to 0.37 | 712 MB, of which 607 are the Neural Engine's |
| In the app, processor only | 0.15 to 0.22 | 0.84 to 0.88 | 142 MB |

iOS counts the Neural Engine's memory against the app and not against the keyboard. This is one more reason for the model to live in the keyboard: an app that only holds the microphone stays small, and iOS is less likely to end it.

**The held microphone.**

- A link in the keyboard opened the app with no question from iOS. There is no public way back to the app he was in, so he swipes back himself.
- From behind, the app answered the keyboard's signal in 18 ms, and the first audio came 50 ms after that.
- It stayed open for 6 minutes 38 seconds, the last part with the phone locked, until the test ended it by installing over it. How long iOS allows was not measured.
- The orange dot is on for as long as the app holds the microphone.

**Decided on these results (Luka, 2026-12-23):** the app holds the microphone for 15 minutes after his last take. Sotto's settings offer 5, 15 and 60. Audio is kept only while the pill is held or hands-free is on: what comes in between is thrown away as it arrives.

**The signature.** A build keeps the old seven-day profile while it is valid. With the old profile set aside, the same command gets a new one for seven days with nobody at the Mac. Apple lets a free team keep three of its apps on a phone (known, not tried). The hub's app, Sotto and one test runner are three.

Not measured: a phone in low power mode, a call or music while the app holds the microphone, an older iPhone, and a night on battery with the phone out of Wi-Fi.

## What changes from earlier decisions

- **0083 decision 1, "no iPhone keyboard", and its "Not chosen":** lifted. The reason given was that a keyboard cannot use the microphone. Wispr Flow's documentation of 2026 says its keyboard "records in place". That was read and did not hold on his phone: the keyboard records through the app (see "Measured on the iPhone"). The phone still has no CLI, which is why decision 8 sends directions to the Mac. A paid account is not needed for his own use.
- **0083 decision 8, "the take does not land by itself":** replaced by decision 6, on the Mac too. Shift plus the key stays the press for actions.
- **0083 "Not chosen", text that lands at once and is swapped later:** still not chosen. Decision 6 lands the finished text once.
- **0085 decision 4, the press:** kept for actions. On the phone it is the hold of decision 7.
- **0085, sessions that start by themselves:** the Mac's switch stays on the Mac. On the phone a session always needs the hold.
- **0085 "Not chosen", cleaning every take:** still not chosen. A soft cue wakes the model, nothing else does.
- **0085 "Not chosen", agent work as a thread in the hub:** reopened for the iPhone as promised, and not chosen again (decision 10).
- **0084 decision 10, takes in Sotto's own folder:** the same on the phone, seven days, in the app's own container.
- **The first plan, row 07:** replaced by slices 12 to 17.

## Not chosen

- **The Action Button with the Dynamic Island and the clipboard.** Works with no text field in front, but every take needs a paste. It is the fallback when the keyboard cannot record. Reopen it as a second way in once the keyboard is in daily use.
- **Sotto only inside the hub.** The smallest build, with no reach.
- **His words at once, swapped when the rewrite is ready.** A wrong swap when he kept typing, and a raw prompt sits in a chat box for seconds.
- **The result on a card with one tap.** The step he asked to remove.
- **The model reads every take.** Every take slower, and more chances to lose a word he meant.
- **Wider fixed rules alone.** Predictable, but blind to names and phrases. It is the fallback of the third spike.
- **A voice pad, and a full letter keyboard.** The pad takes the room of Apple's keyboard. Letters would never type as well as Apple's.
- **The keyboard inside the Luka Hub app.** One install, but Sotto could never be given to somebody without the hub.
- **The Apple Developer Program.** One-year signing and TestFlight for 99 dollars a year. It needs Luka's yes. Reopen when Sotto goes to others or the nightly reinstall fails.
- **Speech on the Mac,** and **Apple's recogniser** ([0084](0084-sotto-speech-in-its-own-app.md) "Not chosen"). Each is a fallback of the second spike and needs his yes.
- **Slide to send, and Face ID in the app.** The slide is a second motion beside talking. Face ID leaves the app he is in every time.

## Read on 2026-12-23, not tried

- Wispr Flow's help pages: the keyboard "records in place", dictation needs Full Access and the microphone permission, the permission is asked by the main app because a keyboard cannot show the dialog, and the keyboard opens the app when recording in place is off or not available. One dictation is capped at five minutes, and low memory cancels a dictation. ([setup](https://docs.wisprflow.ai/articles/7453988911-set-up-the-flow-keyboard-on-iphone), [iOS 26.4](https://docs.wisprflow.ai/articles/6269634092-adapting-to-ios-26-4))
- Apple's developer forums: a recording cannot be started from the Action Button while the app is not in front, and a recording started by an intent needs a Live Activity. This is why the Action Button is a fallback and not the plan. ([thread](https://developer.apple.com/forums/thread/815725))
- Apple's developer forums: a free personal team can use an app group, which the app and its keyboard need to share takes and settings. ([thread](https://developer.apple.com/forums/thread/721701))
