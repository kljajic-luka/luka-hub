# Calm and fun execution plan

Codex with Luka, 2026-12-13. Design accepted in [ADR 0066](../adr/0066-calm-and-fun.md). Slices 01 to 11 and 12a implemented. The next Calm slice is 12b, scheduled in the combined order below.

**Home refinement, 2026-12-14.** [ADR 0067](../adr/0067-home-workspace.md) and [Workspace B](2026-12-14-home-workspace/README.md) refine the Home portions of this plan. For 10 through 13, 16 and 20 use the [scoped kickoffs](2026-12-14-home-workspace/sessions/README.md) in place of the broad prompts below. Retain their checks, ledger rows and stop gates. Complete every sub-slice before advancing. No change to the 05 review gate, intervening work or 21.

**iPhone audit 03, 2026-12-16.** [ADR 0073](../adr/0073-iphone-motion.md) supersedes the phone layouts where they differ. [M01 to M12](2026-12-16-iphone-motion-slices.md) are planned. [ADR 0075](../adr/0075-iphone-and-mac-interactions.md) and the [combined build order](2026-12-16-iphone-and-mac-build-order.md) govern the shared work. Start at 01. Session 09 includes M04 and 12b. Session 10 includes 13. Run each once. The phone default remains off.

## Order and session changes (Luka, 2026-12-14)

- Slices 04, 05 and 06 run before 02 and 03, so the calm Mac thread can be seen and judged first. Until 02 and 03 exist, 04 to 06 add no idle life, celebrations or looping motion. Slice 05 uses Soot's existing poses and motion tokens only.
- 02 and 03 must both land before 07. After 06 the order is 02, 03, then 07 onward as listed.
- One session builds 04, 05 and 06, still as one branch and one PR per slice, each started from `main` after the previous PR merged. Every stop condition still applies: when one fails, the session stops there and tells Luka. Slice 05 is his check-in: its PR merges only after he has seen before, after and mock side by side.

## References

The two standalone boards are in [`2026-12-13-calm-and-fun/`](2026-12-13-calm-and-fun/), copied from the Codex run that made them. Open the HTML files in a browser. They have no network dependencies and their switches reset on reload. Select the choices below. A mock illustrates layout and motion. The ADR governs event timing, safety and defaults.

| File | Selected scenes |
|---|---|
| `calm-and-fun-01.html` | Thread B, Status A including the plain fallback, Sidebar B, Idle C, Wait A, Finish A |
| `calm-and-fun-02.html` | Mac C on launch, A for New, B for Inbox, no search icon, 80% warning. iPhone A and C. Attention with opt-in menu icon. Colour A with Engine tint and optional scarf. Motion A, B and C. Sound C. |

The PNGs beside them are the scenes slices 04 to 06 were built from, captured at 2x from those files with the choices already made:

| Scene | PNG |
|---|---|
| Board 1 Thread B, Essentials | `board1-thread-b-essentials.png`, with its menus open: `board1-thread-b-title-menu.png`, `board1-thread-b-engine-menu.png`, `board1-thread-b-reply-more.png` |
| Board 1 Status A, with Soot | `board1-status-a-working.png`, `-needs-you.png`, `-done.png`, `-failed.png` |
| Board 1 Status A, plain fallback | `board1-status-a-plain-working.png`, `-plain-needs-you.png`, `-plain-done.png`, `-plain-failed.png` |
| Board 2 iPhone C | `board2-iphone-c-thread.png`, `board2-iphone-c-reply-more.png` |

Read [the handoff](2026-12-13-calm-and-fun-handoff.md), especially The bar and Rules for building, and both [calm](../research/2026-12-13-ux-calm-default-surface/ledger.md) and [playful](../research/2026-12-13-ux-playful-delight-motion/ledger.md) rows for your slice. Use the calm report's disposition table to track the pointer, keyboard and iPhone route for every moved action. Preserve 0048, 0049 and 0058 except where 0066 changes them. Model labels below are recommendations from the handoff. Never switch accounts or engines automatically.

## Shared checks for every slice

One session and one branch PR per slice, in the order set at the top of this plan. Keep layout and its new default behaviour behind `calmUi` until slice 21. Keep legacy behaviour testable. Introduce controls and their replacements together so a feature is never temporarily unreachable. Do not start the next slice on a failed stop condition.

- Extend the existing craft gate and QA kit in a throwaway fixture. Follow the handoff's counting algorithm. Count the native and web layers together where needed. Never count a hidden web duplicate as proof of a native target.
- Capture before and after at Mac 1440×900 and iPhone 390×844, dark first. Check light, text selection, keyboard, VoiceOver, Reduce Motion and contrast. Record motion. Open the images and inspect the actual frames. Report any missing real-device proof.
- Run `node ops/qa/checks.mjs` for typecheck, lint, test, build and craft before pushing. Include checks and proof in the PR. Update ledger rows with tested references, the slice status here and `docs/state/next/calm.md`. Respect personal account and merge rules.

| Surface | Fixed controls | Idle fixture | Active fixture | Exposed accessibility nodes |
|---|---:|---:|---:|---:|
| Mac Thread | 12 | 18 | 22 | 350 |
| Mac Home | 8 | 14 | 18 | 220 |
| iPhone Thread | 9 | 9 | 12 | 180 |
| iPhone Home | 6 | 6 | 10 | 120 |

Calibrate the fixed, idle and active samples separately. Active adds a dirty diff, quota warning and a working or waiting run. Preserve all urgent signals even if a cap needs review. Verify zero WCAG 2.2 AA violations with automated checks and manual navigation. Calendar time alone never ends rollback.

## Copy one kickoff per session

### 01. Measurement and rollback

Implemented 2026-12-13. Calm UI starts off. Toggle it from Inspector → Health → Preferences, ⌘K → Toggle Calm UI, Mac View or iPhone Settings. No layout switch yet. Luka approved restoring selected reply text on that command after the first run exposed selection loss on palette focus. The rollback check covers both directions, the draft and its selected text, queue, advancing reply, selected transcript text and persistence.

Run `npm run craft -- --only calm-rollback,calm-audit --calm-out <dir>` for screenshots, recordings and per-control JSON. The QA kit uses its own Chrome DevTools client and local axe-core. Budget enforcement waits for 20. The historical element-only opacity check reproduces 47/40/24/17. Mac Thread included Copy and Edit in a transparent sent-message toolbar. Ancestor opacity gives 45/40/24/17. Pinning the sample's read timestamps prevents a millisecond race adding Review update on Home.

| Web surface | Fixed | Idle | Active | Exposed AX idle / active, dark |
|---|---:|---:|---:|---:|
| Mac Thread | 31 | 39 | 53 | 188 / 312 |
| Mac Home | 20 | 34 | 37 | 211 / 257 |
| Phone Thread | 21 | 21 | 29 | 75 / 162 |
| Phone Home | 11 | 17 | 18 | 109 / 124 |

Fixed excludes controls repeated per repo and thread, retaining Global Brain and Scratch. Idle opens both repos and shows one read reply. Active adds a waiting decision, 95% five-hour usage and a real one-file thread diff. Never use historical counts as the idle denominator.

`node ops/qa/calm-mac.mjs` combines both WebKit views with the two hit-tested AppKit buttons. Counts matched the desktop table. Run `node ops/qa/iphone-sim.mjs --calm idle --appearance dark --device <QA-simulator>` for each of legacy, idle and active. At 390×844 the native thread totals were 21, 18 and 26 including four SwiftUI controls. Home was 17, 17 and 15. The shorter viewport between safe areas puts the last three Home actions below the fold when the question appears. Simulator evidence leaves real iPhone VoiceOver unverified.

```text
Run slice 01 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Opus 5.5, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU12, CU21.
Add a persisted calmUi switch in Settings and ⌘K. Start off. Extend ops/qa with a count of visible, uncovered controls by region, accessibility tree counts and accessibility checks. Reproduce the old captures separately from the new fixture. Measure real native controls where a shell replaces web controls.
Toggle twice with a draft, queued work and a selection. Capture both fixtures at both widths. A deliberately added button must increase the count by one. Run all five repo checks and attach the shared proof.
Stop here if a draft, selection or in-flight event is lost, or the audit cannot explain a baseline difference.
```

### 02. Flourish limits

Implemented 2026-12-14, behind `calmUi`. Nothing on screen moves place or changes size: this slice decides when the optional effects that exist today may play. With Calm UI off they play as before and nothing is remembered.

The rules are pure functions at the end of `apps/web/src/utils/companionPolicy.ts` (`FLOURISHES`, `decideFlourish`). `apps/web/src/motion/governor.ts` adds the live picture and the memory on this device (`askFlourish`). Every caller sets the status first and asks after; the answer comes at once, and a held effect is dropped, never queued.

| Effect | Kind | Limit |
|---|---|---|
| Soot's hop (a run of 20 s or more since slice 09) and his return with the card | big | 6 in 24 hours and one per 30 minutes, shared by every big moment; once per run |
| Soot's nod (shorter run, or the hop is used up) | small | 30 s after any finish celebration |
| Soot's wave at a question | small | 3 per question, 15 s apart; the raised hand and the line stay |
| Soot's walk (phone layout) | small | Freezes only |
| Done tap (iPhone) | small | 30 s |
| Done sound | small | 10 s, so finishes that overlap ring once |
| Sent sound | small | None beyond the 100 ms all sounds share |
| Needs-you sound | alert | Only a repeat of the same question is held |
| Failed tap (iPhone) | alert | Never held |

Visuals and the done tap keep still while Luka types and 1.5 s after, 3 s after he scrolls by hand (the page following a reply is not scrolling), while text is selected, while the window is hidden or unfocused, and on low power. Visuals also ask for Companion On, no Reduce Motion and no key press as the cause. Sounds skip the freezes: ADR 0066 keeps them for the unfocused window, which slice 19 turns on. Taps that answer a finger (send, copy, stop) never ask.

"That effect was annoying" (⌘K, the Mac's File menu, ⌥⌘X) counts the last effect from the past 10 minutes, once. It changes no setting and no limit. Fires, holds by reason and marks are kept per effect in `localStorage`, for slice 14 to read.

For the next slices: slices 07, 09 and 18 add their effects as rows in `FLOURISHES`, with `variants` for the eight fidgets. The cap is per device, not across the Mac and the iPhone.

Proof: `apps/web/test/flourish.test.ts` replays eight seeded eight-hour days (typing, scrolling, selections, breaks, low power, four agents finishing at once, redelivered events, merges and fidgets at ADR 0066's numbers) and breaks if any cap, freeze, variant or alert rule is taken out. `npm run craft -- --only keyboard-motion` does the live half with real keys and real runs.

```text
Run slice 02 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Opus 5.5, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D01 and D15. Respect the rejection of the D16 experiment.
Extend motion/governor.ts and utils/companionPolicy.ts. Gate optional visuals, haptics and sounds independently of truthful status. Share cooldowns, counts and variant history. Add a local mark for the last annoying effect. Preserve keyboard behaviour.
Replay an eight-hour synthetic day with focus, input, power and parallel completions. Verify ADR 0066 caps, no consecutive repeats and no lost alerts. Extend keyboard-motion. Run all five repo checks and attach the shared proof.
Stop here if any action waits for the governor or a suppressed effect also hides information.
```

### 03. Power-aware scheduler

Implemented 2026-12-14, behind `calmUi`. With Calm UI off Soot's renderer works as before.

Every Soot on the page shares one 125 ms alarm (`apps/web/src/mascot/rig/scheduler.ts`): each one names the tick where its pose changes next, and with nothing to change there is no timer. At rest he no longer breathes; he blinks once every 7 to 12 s. A question, a finish or a failure plays one burst of at most 5 s and then rests. Loops run on only while an agent works.

`watchDecorationHold` (`apps/web/src/motion/governor.ts`) is the one decision: hidden, unfocused, Low Power Mode, heat from "serious" up, typing, reading or selecting. Held but visible, only news draws, once, as a still pose. Hidden or scrolled away, nothing draws until he can be seen. The Mac and iPhone apps send power and heat (`apps/web/src/utils/powerState.ts`).

For slice 07: use `watchDecorationHold` and the shared clock; keep clips on the grid with `snapKeys`. ADR 0066's blink every 3 to 7 s does not fit this slice's limit of 0.3 draws a second at rest. Slice 07 settled the limit with Luka: see 07 for the number as built and why it is not the 0.6 first written here.

```text
Run slice 03 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Opus 5.5, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D02.
Extend mascot/rig/renderer.ts and life.ts. Share a timer at 125 ms per frame. Redraw only on a changed frame. Feed window, visibility, native power and thermal state to the same decision.
Test pause, resume and integer scales. Measure draw p95 ≤0.5 ms, idle ≤0.3 draws/s and matched 60 s idle power within 10% of Off on Mac. Run all five repo checks and attach the shared proof.
Stop here if there is an idle loop, hidden draw, unavailable power evidence or a power regression.
```

### 04. Mac title bar

Implemented 2026-12-14, behind `calmUi`, on the Mac thread only (Home and the phone top bar keep the old bar until 10 and 12). At rest the title bar is `Project / Thread ⌄` and the inspector button. The title menu holds Rename, Pin thread, Transcript density (⌃O), Sounds, Search or jump to (⌘K), Usage and limits, Auto-runs and This got in my way. The changes badge and the ahead-of-main pill show when they have something to say. The usage pill shows at 80% of the five-hour or weekly window, when out of usage, and when the reading is unknown or older than 24 hours or a week boundary; it never stops a send. The Auto-runs pill shows only while a run is building, needs Luka or stopped: the old running signal, kept until 05.

Not in the app, so not in the menu: the mock's Fork thread and Open project. New thread left the title bar and stays in the sidebar and ⌘N. The title bar keeps the app's 52 px height (the Mac window's own) where the mock drew 54.

| Mac Thread, web, 1440×900 | Sidebar | Title bar | Reply | Footer | Message bar | Total |
|---|---:|---:|---:|---:|---:|---:|
| Idle before | 18 | 8 | 3 | 1 | 9 | 39 |
| Idle after 04 | 18 | 2 | 3 | 1 | 9 | 33 |
| Active before | 20 | 9 | 11 | 3 | 10 | 53 |
| Active after 04 | 20 | 4 | 11 | 3 | 10 | 48 |

`npm run craft -- --only calm-title-bar` runs the new check; `inspector` and `changes-review` repeat their clicks with Calm UI on; `node ops/qa/calm-mac.mjs` clicks the title menu in the Mac app under the native toolbar. Not verified: VoiceOver by ear (the menu is a real `role="menu"` with zero axe findings and full arrow-key use).

```text
Run slice 04 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU13, CU22.
Match Board 1 Thread B. Keep the title menu and inspector. Move density, sound, rename and fork to the menu. Keep contextual diff and warning access. Retain the old running signal until slice 5 replaces it atomically.
Extend inspector and changes-review. Click native and web controls. Exercise clean, dirty, stale, exhausted and 79/80% weekly and five-hour fixtures. Verify ⌃O and a usable VoiceOver menu. Run all five repo checks and attach the shared proof.
Stop here if a warning, diff, action or drag region is lost, or the threshold prevents starting.
```

### 05. Composer and unified status

Implemented 2026-12-14, behind `calmUi`, on the Mac thread only. The message bar is one row: +, the draft, one engine pill, dictate and send. The pill names engine and model ("Claude · Opus 5.5"); its menu holds the agents, models, thinking level, Ask or Edit and the worktree, and the level is also in the pill's tooltip and spoken label. Context joins the bar from 70% and Tidy up from 40 characters or a second line; below that both are rows of the + menu, next to Copy draft. The five controls do not move for any of it.

One status sits on the bar's edge. With Soot on it is Soot in its existing pose and one line beside it; in Quiet and Off (and hidden for the session) the same line is a plain capsule, and at idle the capsule collapses while the lane keeps its height. Working shows the true step and, after ten seconds, a clock; needs you, done and failed take the line over, and a failure or a waiting question stays until resolved, also with a draft typed. One live region says Working, No update, Needs you, Done and Failed once each and never the clock.

Where each running indicator went:

| Before | With Calm UI |
|---|---|
| Soot walking the bar's edge with speech pills (On it, the step, Done, Needs you, The run failed) | The slot: Soot stands still in the same pose, the line says it |
| Soot's run timer | The clock at the end of the step line, never spoken |
| Soot's own live region | The slot's one live region |
| The waiting line in the transcript, with its stall note | The slot's step line; clicking it still opens the turn's activity; a stall says "No update" once |
| Send turning into Stop, and Sending | Stays, same place |
| The live steps inside the reply | Stay (contextual) |
| "Worked for…" under the reply | Stays until slice 06 |
| The agent chip's health dot and "N waiting" | Inside the engine pill; the dot only when the agent is not ready |
| The Auto-runs pill in the title bar | Stays while a run is active; its card hangs under it (ADR 0065) |
| The sidebar's Running group and row spinner | Gone on the Mac since slice 11: a mini Soot per row and the state in its accessible name. The phone drawer keeps them until slice 12a |

Two things differ from the mock on purpose. Stop stays in place while a run works even when text is typed (the mock shows Queue there; ⏎ still queues and ⌘⏎ still steers). Soot is a picture at idle and opens What's happening only while a status shows; On, Quiet and Off stay on its right-click menu and in Settings.

| Mac Thread, web, 1440×900 | Sidebar | Title bar | Reply | Footer | Message bar | Total |
|---|---:|---:|---:|---:|---:|---:|
| Idle after 04 | 18 | 2 | 3 | 1 | 9 | 33 |
| Idle after 05 | 18 | 2 | 3 | 0 | 5 | 28 |
| Active after 04 | 20 | 4 | 11 | 3 | 10 | 48 |
| Active after 05 | 20 | 4 | 11 | 3 | 5 | 43 |

The iPhone thread is unchanged (simulator: 18 at idle, 26 active, as after 04). `npm run craft -- --only calm-message-bar` runs the new check; `composer` and `tidy-stream` repeat their measurements with Calm UI on; `QA_COMPANION=calm` runs the new part of `ops/qa/scripts/companion-behaviour.mjs` alone. Not verified: VoiceOver by ear, and dictation with a real microphone in the calm bar.

```text
Run slice 05 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU14, CU23, D06.
Match Board 1 Thread B and Status A. Consolidate engine, model and effort. Context appears at 70%, Tidy up at 40 characters or multiline. Preserve +, attachments, dictation, manual picks, stop, steer, queue and background supervisor. Replace duplicate active-run indicators together. Keep the same plain fallback in Quiet and Off.
Extend composer, tidy-stream and companion-behaviour. Measure five resting controls and 0 px button drift. Exercise background work, failure and an approval with a draft. Check one announcement per event in all modes. Run all five repo checks and attach the shared proof.
Stop here if a typed correction hides an approval, the model changes silently or a status disappears.
```

### 06. Finished replies

Implemented 2026-12-14, behind `calmUi`, on the Mac and the iPhone. A finished reply ends in one quiet line: the model, the duration and the time as plain text ("Sonnet 5.5 · 18s · 14:22"), then the edited-file count, Review changes when the turn changed files, Copy and Reply options. The newest reply shows Copy and Reply options at rest. An older reply shows them on hover or focus on the Mac (opacity only, never `display: none`, so Tab reaches them) and always on a touch screen, at 44 pt. The agent avatar and the model chip above the prose are gone; a persona, a chain step, a baton or a request path still gets its line. Prose, edited-file chips, diff review and file outputs are untouched.

Reply options is a menu on the Mac and a sheet on the iPhone, with the same rows: Hand off (opens the list of agents and personas, ⇧⌘H on the newest reply), Save what we learned (when offered), Save as idea, Draft ADR, Update STATE.md, Queue as auto run and Copy for Grok (when it applies).

| Action | Before | With Calm UI | Shortcut |
|---|---|---|---|
| Copy reply | Copy button under the reply | Copy button in the footer line | Tab, Return |
| Hand off to an agent or persona | Hand off button and its menu | Reply options, Hand off, then the list | ⇧⌘H on the newest reply; Tab, Return, arrows |
| Save as idea, Draft ADR, Update STATE.md | More menu | Reply options | Tab, Return, arrows; right-click still works |
| Queue as auto run, Copy for Grok | More menu | Reply options | Same |
| Save what we learned | Link in the footer line | Reply options, and the Done line in the status slot | Same |
| Review changes, edited-file chips | On the reply | On the reply, same place | Unchanged |
| Model and effort | Chip above the prose | Plain text in the footer; effort and branch in its tooltip | None needed |

Three rows of the mock's menu are not built, on purpose. Copy Markdown: Copy already copies Markdown. Fork thread: the hub has no fork. Log friction: it is "This got in my way" in the title menu since slice 04.

| Mac Thread, web, 1440×900 | Sidebar | Title bar | Reply | Footer | Message bar | Total |
|---|---:|---:|---:|---:|---:|---:|
| Idle after 05 | 18 | 2 | 3 | 0 | 5 | 28 |
| Idle after 06 | 18 | 2 | 2 | 0 | 5 | 27 |
| Active after 05 | 20 | 4 | 11 | 3 | 5 | 43 |
| Active after 06 | 20 | 4 | 10 | 3 | 5 | 42 |

Title bar 2, message bar 5 and latest reply 2 are met. The total of 18 needs slice 11's sidebar. The Mac app reads the same 27 and 42. The iPhone simulator reads 17 at idle and 25 active (18 and 26 before): Hand off moved into the sheet, nothing else changed. `npm run craft -- --only calm-replies` runs the new check; `focus-ring`, `changes-review` and `stream-shift` each repeat with Calm UI on. Not verified: VoiceOver by ear, a real iPhone.

```text
Run slice 06 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU15, CU23.
Match Thread B and Board 2 iPhone C. Keep prose visible, model and duration in plain metadata, Copy and More on the latest reply and Hand off inside More. Older Mac actions reveal on hover or focus. Retain contextual diff review and file outputs.
Extend focus-ring, changes-review and stream-shift. Tab to older actions and verify live text selection and 44 pt iPhone actions. Run all five repo checks and attach the shared proof.
Stop here if a hidden action becomes unreachable, an edited file vanishes or reading moves.
```

### 07. Idle life

Implemented 2026-12-14, behind `calmUi`. With Calm UI off, in Quiet and Off, hidden for the session, under Reduce Motion and at the small sizes nothing changed.

The full-size Soot in the message bar lives at rest as Board 1 Idle C does. The poses and numbers are one table (`apps/web/src/mascot/rig/idleSpec.ts`), the schedule is `apps/web/src/mascot/rig/idle.ts`, and the pictures are cut from the same `soot()` the mock draws with (`design/mascot/v2/build-rig.mjs`). `apps/web/test/idleLife.test.ts` runs the mock's own script and compares every tick with the build, pixel for pixel.

**The limit at rest.** Slice 03 allowed 0.3 draws a second. Luka decided on 2026-12-14, with the mock and slice 03 shown side by side, that the mock wins on three points, each of which costs draws:

| What | Luka's call | Draws a second |
|---|---|---:|
| Blink | ADR 0066's 3 to 7 s, in the mock's shape: half, shut, half over 375 ms, four draws | at most 1.4 |
| Breath | as the mock: one pixel taller for 750 ms every 6 s | 0.33 |
| Glance and fidgets | ADR 0066: 1.5 s every 20 to 40 s, 1.25 s every 2 to 4 minutes | at most 0.3 |
| Asleep | the mock's Zs, looping: 3 s of every 10 s | 1.4 |

So the limit is **2.05 draws a second in any minute awake, and 1.4 asleep** (`rigScheduler.test.ts`, `idleLife.test.ts`). The average awake is about 1.2. The 0.6 written into slice 03's note before these answers assumed slice 03's two-draw blink and no breath. A question, a finish or a failure at rest keeps slice 03's 0.3 and its blink every 7 to 12 s. Every other limit and freeze of slice 03 is as built.

**Where the ADR decides, not the mock.** A fidget is picked by the flourish limits (`fidget` in `FLOURISHES`), so the order is random with no repeat; the mock plays them in turn. The pointer is read at most every 250 ms, and only a mouse. Any key, click, tap or scroll starts the idle time over and wakes him; the mock listens to its own text field only. On a hold he settles to his rest pose, or stays asleep without the Z, and draws nothing until it ends.

**Not measured:** idle power against Companion Off. It is the open step in `docs/state/next/calm.md`.

```text
Run slice 07 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D03.
Match Board 1 Idle C with the exact schedule in ADR 0066. Implement tuft wiggle, stretch, yawn, look up, scratch, sway, hop and wave. Use the existing rig and scheduler. Include On, Quiet, Off and session hide.
Use a seeded clock. Check both sleep boundaries, the 120 px cursor radius and every freeze. Assert a changing frame before testing zero draws under input. Extend a11y-modes. Run all five repo checks and attach the shared proof.
Stop here if a burst exceeds five seconds or a character moves while typing, reading or selecting.
```

### 08. Waiting and first words

Phone follow-up in M05 and M06 under ADR 0073. Keep Mac timing.

Implemented 2026-12-14, behind `calmUi`, on the Mac thread (where the status slot of slice 05 is). With Calm UI off, and in the phone layout until slice 12, the waiting line and its 1 s, 10 s and 60 s are as before.

| Since the send | The slot on the message bar's edge | The reply's place | Soot |
|---|---|---|---|
| 0 to 400 ms | nothing new | one empty line of prose, kept from the send | as he was |
| 400 ms | the true step, or "Starting Claude Code…" before the first model event. No shimmer | the same | the pose of the step, eyes on the thread |
| 3 s, no reply text yet | the step | one faint ribbed line. Its ribs run backwards and slow down, four 1.2 s cycles (4.8 s), then rest | the same |
| 10 s | the step and "· 10s" | the still line | one look at Luka for 875 ms, only while no word has come |
| First words | "Writing reply", or the running step | the words, where the line was. Only new text fades in, over 150 ms (as built in ADR 0048) | the pose of the step |
| 60 s | "No update for 1m 00s" when the model has been silent that long, said once | | sits (was 12 s) |

The numbers and the three decisions are pure functions in `apps/web/src/utils/waitingTimeline.ts` (`waitingLine` with `calm`, `waitingPlaceholder`, `waitingSoot`). `WaitingLine` draws the step into the slot and `ReplyPlaceholder` holds the reply's place (`apps/web/src/components/thread/WaitingLine.tsx`). After 400 ms the slot is never empty while a run works.

**Where the ADR decides, not the mock.** The mock says "Thinking" at 400 ms and "Reading 2 files" at 3 s whatever happens. The app names only what the engine reported: a tool step, a thinking event, or reply text arriving ("Writing reply"). Before the first event it says "Starting Claude Code…", and "Working" when the model is between steps. The mock's ribs loop until the first word; here they stop after one burst, and stop for good when Luka types, reads, selects or looks away, and never move under Reduce Motion. The glance asks the flourish limits (`wait-glance` in `FLOURISHES`) and is dropped, not queued. A pose with eyes of its own (searching) shows no look. The reserved place is one line, so the ribbed line sits in the middle of it, 7 px higher than the mock draws it.

**What a short turn shows.** Nothing before 400 ms. A turn that ends between 400 ms and about a second shows its step for the rest of that time and then "Done": the slot changes words, it does not blink off. The throwaway hub needs about 0.5 s for its shortest turn, so a turn under 400 ms was checked in the unit tests and by reading the first 400 ms of every response, not as a whole turn in the browser.

**Proof.** `apps/web/test/waitingTimeline.test.ts` walks 300 ms, 400 ms, 3 s, 10 s and 60 s for an early, a stalled and a streaming response. `ops/qa/scripts/waiting-timeline.mjs` replays the same in a real hub and reads every frame: timings within 100 ms, one burst of the ribs of at most 5 s, one look, sitting at 60 s and 0 px of movement in a line that was already on screen. The craft gate's `stream-shift` holds the 400 ms, the 3 s and the 0 px on every PR, and `stream-perf` holds "no task over 50 ms, no finished turn re-rendered" through the wait. `ops/qa/scripts/companion-behaviour.mjs` (Calm part) now expects the empty 400 ms and the true step as the slot's first words in On, Quiet and Off. `ops/qa/scripts/waiting-shot.mjs` with `QA_CALM=1 --reduced-motion` checks the still line and the missing look.

**Not verified:** VoiceOver by ear, and the Mac app's own window (the checks run in headless Chrome).

```text
Run slice 08 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D04.
Match Board 1 Wait A. Extend waitingTimeline and WaitingLine through the unified slot. Reserve the reply space, use one 1.2 s ribbed cycle with a bounded burst, then a still cue. Keep the 60 s stall warning. Track new text only.
Update waiting-timeline, stream-perf and stream-shift. Check 300 ms, 400 ms, 3 s, 10 s and 60 s with early, stalled and streaming responses. Require zero movement of a previously visible line. Run all five repo checks and attach the shared proof.
Stop here if a short turn flashes, a step is invented or the view shifts.
```

### 09. Finish and return

Phone follow-up in M06. Keep the existing celebration limits.

Implemented 2026-12-15, behind `calmUi`. The hop and the nod are wherever Soot is; the return is on the Mac thread, where the status slot is. With Calm UI off the hop is as before: after a run of over 60 s, and nothing on return.

| When | The slot | Soot |
|---|---|---|
| A run of 20 s or more ends in view | "Done · 3 files changed" at once | the 12-frame hop (1.5 s), then he stands pleased |
| A shorter run, or the hop is used up | the same | a nod, 4 frames |
| Back within two hours, all of it succeeded | one line: "3 done while you were away", or "Done" and the thread's name for one | two frames waking, the hop, then the card for one second (2.75 s in all) |
| Back after two hours | the same line | stands pleased, no clip |
| Back to anything that failed or waits | the worst first: "1 needs you · 1 failed · 1 done". A click opens it | slumped or hand raised, never a clip |
| The thread in view asks, failed or works | its own words first, the rest behind them ("Needs you · Which port? · 1 done") | his pose for the worst of them |

Away means the window is hidden or not in front, or the page is closed. The record (`hub.return` on this device) holds when he left and up to when everything has been told, so a reload, a second window or a quick second trip replays nothing. Finished work leaves the line after 6.5 s. A failure stays until it is opened or a new run starts in the thread in view; a question stays until it is answered or opened. A run he stopped himself is no result. The rules are pure functions in `apps/web/src/utils/returnResult.ts`; `useReturnResult.ts` watches the window.

**Where the ADR decides, not the mock.** The mock shows its card after every hop and holds its words back until the hop lands. The ADR gives the card to a return only, and slice 02 never lets an effect delay the news, so the words show at once. The mock's "Tests passed" is not shown: no engine reports that as a fact yet. The card and the hop share one limit (6 in 24 hours, 30 minutes apart); when it is used up Soot nods.

**Notifications, haptics and sounds** keep ADR 0048 §14's numbers; a test holds them.

**Proof.** `apps/web/test/idleLife.test.ts` runs the mock's own script and compares every tick of the hop, the nod and the return pixel for pixel. `apps/web/test/returnResult.test.ts` holds 19.9 and 20 s, two hours, every mix of outcomes against every status of the thread in view, reloads, a second window, a hub that answers late, and 40 returns with 12 completions each (one clip per return, six big moments). `ops/qa/scripts/companion-behaviour.mjs` (`QA_COMPANION=finish`) does it in a real hub with real runs that overlap. The craft check `keyboard-motion` holds the 20 s hop on every PR.

**Not verified:** VoiceOver by ear, the Mac app's own window and a real iPhone (the checks run in headless Chrome, where leaving the window is simulated).

```text
Run slice 09 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D05.
Match Board 1 Finish A. Apply the 20 s or away rule and the summary card exception. Use one combined return result. Keep failed and waiting outcomes distinct from success. Preserve notification thresholds.
Extend companion-behaviour. Replay 19.9 and 20 s runs, mixed outcomes, return within and beyond two hours and reduced motion. Check caps under a burst of completions. Run all five repo checks and attach the shared proof.
Stop here if success is shown on failure, an approval is buried or return replays twice.
```

### 10. Mac Home and Inbox

Split into 10a to 10f ([Workspace B sessions](2026-12-14-home-workspace/sessions/README.md)). All seven parts including 10e2 are built behind `calmUi`.

**10a, one state for Home: built 2026-12-15, behind `calmUi`, nothing on screen changes.** `apps/web/src/utils/homeState.ts` is pure: facts in, Home's lead, the other urgent kinds, the warning, the Inbox rows, filter counts and the kept selection out. `homeSources.ts` reads what the app already holds; nothing new is fetched.

| Source | Owner today | What it gives |
|---|---|---|
| Activity | App poll, `GET /api/runs/active` | waits, failures, live work, finished turns, stopped runs, proposals |
| Threads, worktrees | App, `GET /api/threads`, `GET /api/workspaces` | which threads count (not archived, not an auto-run's), diffs and commits |
| Auto-runs | `followAutoRuns`, the supervisor stream | its own needs and running jobs, with its own IDs, never merged into a thread |
| Health, usage | App telemetry, `useAccounts` | agent alarms; either window at 80% warns, out of usage warns harder, never a gate |
| Drafts | this device | unsent drafts |
| Hub update | HubUpdateProvider | One poll for the Calm header and HubUpdateCard |
| Still card-owned | MorningBriefCard (10d), BrainDigestCard, TidyWeekLine, ProjectCards (10f) | moved before any card is retired |

Rules it holds: one fact per source key, the newer revision wins; one row per thread carrying every reason with its own action; urgent first (blocker, oldest decision, failure), then work and the brief, then reviews, follow-ups and reading, ties by time then key; a thread not loaded yet keeps its wait; Home says "checking", never clear, while a required source is loading, stale or offline, and a reconnect is stale until the next answer. Two existing answers to `/api/runs/active` (the poll and the return check) now drop an older answer that lands late.

Where it differs from the old lists on purpose: a failed thread is urgent (the old Needs you list left errors out); a running thread still shows its diff and proposals (the old Inbox kept one reason); a proposal on an archived thread stays on its project.

**Proof.** `apps/web/test/homeState.test.ts`: urgency, Reviews next, equal timestamps, racing revisions, late hydration, missing provider, archived and duplicate rows, stale to current, reconnect, mixed busy states, usage at 79, 80 and 100 and stale, and 400 seeded mixes checked against `statusQueues` and `getResumableThreads` (nothing they show disappears, nothing appears twice). Seven seeded mutations each fail it. `ops/qa/scripts/home-state.mjs` in a real hub at 1440 and 390: no state with the switch off, two waits lead with it on and match `/api/needs-you`, Home's words and controls identical both ways, a failing poll is never clear and recovers.

**10b, where a draft goes and its first send: built 2026-12-15, behind `calmUi`.** Each project has its own new-thread draft (`<workspace>:__hub__`, the key its files already used), so words typed for one project never show in, or go to, another. Opening a project shows its threads and makes or resumes nothing. New opens the project's draft and makes no thread until the first send. Moving a draft is its own command ("Move this draft to …"): words and selection move whole, files stay with their project, and a project that already has a draft keeps it. A draft from before keeps its old key, is shown where no project draft is, and needs its project named before it can go. The rules are pure in `apps/web/src/utils/draftRouting.ts`.

The first send takes one snapshot (project, thread, words, files, engine) and names itself twice: a new-thread reservation (`clientCreateId`, kept by the hub in `thread_create_requests`) and a send id, now for words alone too. A lost answer, a double press or a reload in between gives back the same thread and the same turn; the hub refuses the same id with other words, and keeps send ids with the attachments switch on or off. Other words after a lost answer first ask the hub what became of the earlier ones. With Calm UI off, New thread takes the project's draft along.

**Proof.** `apps/web/test/draftRouting.test.ts` (keys in both modes, the legacy draft, every move refusal, send ids across lost answers, reload storage). `apps/server/test/firstSend.test.ts` (one thread per id, after a restart, under a race, refused for another project, gone after a delete; one turn per send id with the switch on and off, refused with other words, replayed after a restart). `ops/qa/scripts/draft-routing.mjs` in a real hub at 1440 and 390 with `--calm-fixture idle`: twelve controls, including lost answers to either request, a double press, a reload and switching Calm UI off. Two seeded mutations (New makes a thread, no reservation) each fail it.

**10c, answers and retries from Home: built 2026-12-15, behind `calmUi`, not drawn yet (10e draws them).** The hub alone decides what Home may do in one tap (`apps/server/src/modules/homeActions/eligibility.ts`) and offers it with the activity poll (`/api/runs/active` → `home`). An answer is one short single-choice question with exactly two options and nothing else on the reply (no plan, approval, repo preflight, persona, Deep Research decision or STATE.md decision), and it runs as a **reply-only turn**: the hub runs it read-only whatever the thread's mode (Luka, 2026-12-15, ADR 0067 decision 3). The app sends ids only (`POST /api/home/answer`: workspace, thread, message, question, option, revision, send id); the hub builds the words, checks every id against the current wait, and starts the turn through `/api/chat/stream`, so two devices get one answer and the other is told. A retry (`POST /api/home/retry`) repeats a failed turn only when the hub's own record shows it did nothing (no tool step, file, output or cut-off work, from an engine that reports its steps, no files on the request, not a usage limit); its send id comes from the failure, so every device names the same attempt. Anything else is Context or Inspect. Change answer is not offered: the chat route consumes an answer when it starts the turn, so there is nothing to replace, and a follow-up in the thread changes the decision. The app's commands (`apps/web/src/utils/homeCommands.ts`) lock duplicates, treat a lost answer as unknown and ask again under the same id, and stay listed until the hub settles them; Home's one state carries the result (`inline`, `pending`). The menu bar's answer route moved, unchanged, into the same module.

**Proof.** `apps/server/test/homeActions.test.ts` (43): every refusal, a read-only answer although the hub runs every turn in Edit, another project's staged file untouched, two devices racing one wait, stale revision, wrong project, invented option, plan, auto-run, one retry from two devices and a lost reply, Inspect for a turn that did work or a restart, and the app's own command runner against the real hub. `apps/web/test/homeCommands.test.ts` (9): double tap, unknown and reconcile, refusal, inline only for the single decision and a current source. `ops/qa/scripts/home-actions.mjs` in a real hub with the real Claude adapter over the fake CLI: ten controls; the answer runs with `--permission-mode plan`, and without the flag the same turn would run `bypassPermissions` (seeded). Eight seeded mutations each fail the unit tests.

**10d, the morning brief on Home: built 2026-12-15, behind `calmUi`, not drawn yet (10e draws it).** Four states kept apart. **Eligibility** is the watch service's: today's brief on its own local date, still pending (`apps/server/src/watch/offer.ts#offerState`); yesterday's pending brief stays in Inbox and never interrupts, a disabled watch loop offers nothing, and reading never builds a brief. **Presentation** is one visible offer per local date across every surface: a surface claims it (`POST /api/morning-brief/:date/offer`, `claim`) only when it is in front, online, current, not being typed in, nothing more urgent leads (`briefSlotFree`) and a drawn Home can show it; it draws the offer only after the hub records `present`. An unshown claim lapses after 30 s, so a surface that died never takes the day's offer with it, and a lost `present` answer is asked again under the same token and recorded once. **Later and opening** (Review plan, Inbox or the push's link) close the offer for the day in their own table (`morning_brief_offers`) and never write a verdict. **Verdicts** stay Approve, Edit and Reject on the existing route; from Home they name the revision they saw (the verdict count), a rejection needs a reason and an edit must not be empty, and a conflict answers with the brief that won while the app keeps what Luka typed (`apps/web/src/utils/morningOffer.ts#sendBriefVerdict`). The old card is unchanged: no revision, reason optional. Home gets up to two real action lines, each project's first waiting proposal and then what waits on Luka (`apps/server/src/watch/offer.ts#briefActionLines`), never filler. Until 10e draws Home, the app passes `surfaceReady: false`: it reads and lists the brief, and claims nothing.

**Proof.** `apps/server/test/watchOffer.test.ts` (21): two devices waking together, a lost presentation answer, a restart before showing, typing, Later and opening through refresh, regeneration and restart, a push opened late, a brief built late, midnight, the autumn and spring DST days in Europe/Belgrade, Home verdicts on a stale version, a late push Approve, the old card's verdicts, and a rollback that reads the untouched tables. `apps/web/test/morningOffer.test.ts` (18): two presenters racing over the real watch routes, nothing claimed while no Home draws it, offline and stale readings, a Later sent offline, conflicting verdicts that keep the edit, and the brief in Home's one state with two waits, a failure, a dirty diff, running work and 82% usage. `ops/qa/scripts/morning-brief.mjs` in a real hub with the watch loop on. Three seeded mutations (interrupt twice, a claim that never lapses, Later writing a verdict) each fail the tests.

**10e, Home B on the Mac: built 2026-12-15, behind `calmUi`.** New (the sidebar row, ⌘N or a project's New thread) opens Home B: the project's draft in a 646 × 130 bar centred on the canvas, its middle on the window's middle, in Inter. Five controls: the words ("Describe a task or ask a question"), the project with its + (its menu starts with where the draft goes, and another project is "Move this draft here"), Engine · Model, dictate and send. Tidy up and Context join left of dictate as in the thread bar, and the five never move. Above the bar is one story from Home's state (`apps/web/src/utils/homeStory.ts#homeStory`): the hub's two answers and Context, a failure with Retry only when the hub vouches for it and Inspect failure, running work as one line beside Soot, the brief with Review plan and Later, other urgent things counted with a route to Inbox, and the usage warning. The story's room is set by the window, never by the story, so nothing it does moves the bar; banners and Tidy up's row go under the bar. A story's button hands the focus back to the words when it goes. Only the drawn Home B claims the morning offer; the old Home under Inbox lists it and claims nothing. The sidebar tints the draft's project. Soot takes the story's pose (raised hand for Needs you, slumped for a failure).

During 10e, before the 10f replacements: Inbox opens the old Home as its page, and the title bar keeps the draft's menu (Search, Usage, Auto-runs, Sound, This got in my way), Usage and Uncommitted, so no route is lost (B draws none). Not verified: dictation with a real microphone, VoiceOver by ear, and the Mac app's native sidebar pane (the tint is web only).

**Proof.** `apps/web/test/homeStory.test.ts` (11): silence only when healthy, checking for loading, stale and offline, the hub's answer with nothing chosen on load, the question kept and the options locked while an answer is out, no invented options, Retry only with a verified retry, running as one line, the brief only as this surface showed it, two waits plus a failure, work, a brief and 82% usage (P04), and every action a lead offers has a control. The craft check `calm-home` (`ops/qa/craft/calmHome.mjs`, dark and light at 1440): bar size and centre, five controls, a story 50 px above that moves nothing, two typed lines that move nothing, the destination menu, Inter from this hub only, 0 axe findings, Calm UI off with the draft kept. `ops/qa/scripts/home-composer.mjs` in a real hub with the Claude adapter over the fake CLI: two decisions offer no one-tap answer; with one, a pointer tap answers while a two-line draft, its selection, its project and the focus stay (P03) and the draft reaches no turn; a failure the hub refuses offers Inspect only; Tidy up streams under a still bar, one call, nothing sent, Esc and a cancel half way give back the original (P10, P11); Calm UI off and on keeps the draft (P18); the phone draws no Home B. Its second run, with the watch loop on, shows the brief once, records it shown, and Later writes no verdict and does not bring it back, while Inbox still has the full brief with its verdicts (P07, R03). Seeded mutations: no Context beside the answers, Retry without a verified retry and a brief this surface never showed each fail the unit tests; a story room sized by its story fails `calm-home`.

**10e2, Fuller Soot on Home B.** Built behind `calmUi`. Pixel comparisons in `apps/web/test/mascotRig.test.ts` and `apps/web/test/idleLife.test.ts` cover both bodies. `ops/qa/craft/calmHome.mjs` checks P16 on the Home surface.

**10f, Mac Inbox and project parity.** Built behind `calmUi`. [R01 through R27, proof and rollback](2026-12-14-home-workspace/inbox-proof.md). Tests in `homeState`, `appCommands`, `gitPr`, `workspaces`, `companyRuns` and the `calm-inbox` browser script. The `calm-home` craft check and native Mac probe cover the composer and Inbox together.

```text
Run slice 10 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU16.
Match Board 2 Mac A, B and C. Restore the last active thread, retain launch targets and drafts. Centre New thread. Put triage in one Inbox with four filters, digests, PRs, CI and health. Keep existing memory controls reachable with no new sync authority.
Test ⌘N, ⌘1, restore, deep links, waiting, failed, healthy and unread states. Count five page controls on a clean Home. Run all five repo checks and attach the shared proof.
Stop here if a new prompt targets the wrong project or any unresolved item is hidden.
```

### 11. Sidebar and mini poses

Implemented 2026-12-14, behind `calmUi`, on the Mac (web and the Mac app's native sidebar pane), ahead of the Home slices at Luka's request. It reads no Home state: row status comes from the hub's thread status store, as before. The same PR cleans up the failed run.

The sidebar keeps Collapse, New thread and Inbox, then a Projects list. Each project is one fold row and each thread is one row under it: pinned first, then by urgency, then newest. The Needs you, Pinned and Running groups are gone, so no thread shows twice. An active row shows a 16 px mini Soot; every row shows only its age, or a clock while working, and says its state in its accessible name. A closed project shows its most urgent pose, with the failed pose beside it when a failure is not the most urgent. Row sizes, type, icons and the message bar's 16 px corners follow the mock's `.mac aside` and `.bar` (the match pass of 2026-12-14: 34 px rows, which replaced the first build's 28 px rows and state words). A pinned, open or active thread is never folded behind "Show older". Global Brain and Scratch are listed once they hold a thread or are open; empty, they stay in ⌘K and the Go menu. The collapsed rail gets New thread and Inbox and the same poses.

| Action | Before | With Calm UI | Keyboard |
|---|---|---|---|
| Search | Field in the sidebar | ⌘K | ⌘K |
| Home | Home row | Inbox row (opens the Mac Inbox in 10f) | ⌘K, Go menu |
| Filter threads | Filter button beside the search field | Button on the Projects label, on hover or focus | Tab, Return; Esc clears |
| Theme | Button in the footer | ⌘K (the system theme is the default) | ⌘K |
| Project actions | ⋯ on hover | ⋯ on hover or focus; right-click | Tab to ⋯, Return; → opens, ← closes |
| Move between rows | Tab | Tab, and ↑ ↓ Home End across rows | Same |
| Sign-in | Footer line with the account name, or "Not signed in" | Footer line only when not signed in | None needed |

A failed run now shows in two places: the recovery card in the thread (Continue, Retry, Hand off; Details stays) and the red line above the message bar. Gone with Calm UI on: the top banner when it repeats the card, the "Failed after" line under the reply, and the always-open hand-off strip. Hand off on the card opens the hand-off details (target, intent, brief preview) inside the card. The strip still appears after a mid-thread agent switch, where no card exists.

| Mac Thread, web, 1440×900 | Sidebar | Title bar | Reply | Footer | Message bar | Total |
|---|---:|---:|---:|---:|---:|---:|
| Idle after 11 | 9 | 2 | 2 | 0 | 5 | 18 |
| Active after 11 | 9 | 4 | 10 | 3 | 5 | 31 |

The idle total meets ADR 0066's 18. The Mac app (`node ops/qa/calm-mac.mjs`) reads the same 18 and 31. `npm run craft -- --only sidebar-row-height` now also runs with Calm UI on (34 px rows, one row per thread, a crisp 16 px pose, titles on one line, the state in the accessible name); the Calm audit fails when the idle sidebar is not nine controls or a row repeats. Left for the Home batch: the Mac Inbox page behind the Inbox row, and ADR 0067's draft-destination tint on a folder. Not verified: VoiceOver by ear, the phone drawer (unchanged until 12a).

```text
Run slice 11 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU17, D06.
Match Board 1 Sidebar B and Board 2 Mac. Extend StateGlyph using U05 states and the 16-grid art. Keep New, Inbox and Collapse. Deduplicate waiting and pinned rows. Retain project context, filter, system theme override and degraded connection. Keep search in ⌘K and menus.
Extend sidebar-row-height. Count nine idle sidebar controls. Verify arrow navigation, focus actions, error visibility and one row per thread even with pinned, collapsed and urgent states. Run all five repo checks and attach the shared proof.
Stop here if failure is only a dim pose, a thread duplicates or a project command needs a mouse.
```

### 12. iPhone root and thread

M04 moves iPhone Home travel into 12b. M01 to M03 replace top-level sheets with Home, Thread and Projects and retain the old bridge fallback.

12a is built: web in #317, native bridge, edge Back and proof in the 12a native PR (simulator light and dark, the real ten-minute boundary, an iPhone 17 Pro Max). Use session 09 for 12b after the safety and navigation work.

```text
Run slice 12 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU18.
Match Board 2 iPhone A and C. Keep the ten-minute rule, notification routing, Back, title menu and Inspector. Follow ADR 0073 for phone destinations. Use native controls and the existing SwiftUI composer bridge. Guard against web duplicates and glass over text.
Test at 390 pt, 44 pt targets, absences of 9 min 59 s and 10 min, cold restore, sheet swipes, dictation, selection and Reduce Transparency. Inspect simulator shots and verify VoiceOver on device. Run all five repo checks and attach the shared proof.
Stop here if a control overlaps text, focus is trapped, or native and web drafts disagree.
```

### 13. Palette and shortcuts

Session 10 built this on 2026-12-17; the physical device check remains. Use the local authorized search foundation from 07. Keep action names shared across More tools, native menus and ⌘K.

```text
Run slice 13 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU19.
Extend CommandPalette.tsx with command, project and slash prefixes, highlighted fuzzy matches, stable groups, recency and shortcut hints. Mirror actions in native menus. Check shortcut collisions before binding.
Extend keyboard-motion and focus-ring. Test search for Tidy up, Hand off and Transcript density, Escape focus return and keyboard access to each moved control. Run all five repo checks and attach the shared proof.
Stop here if an existing command vanishes, ordering jumps while typing or a shortcut collides.
```

### 14. Local usage counters

```text
Run slice 14 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Opus 5.5, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU20 and CU22. Respect the rejection of the D16 experiment.
Store local aggregate counts for empty searches, tucked actions, rollbacks, time to first action, unwarned quota walls and effect fires, suppressions and annoyance marks. Use the existing SQLite store and retro. No query text, prompts, daily ratings or mode switching.
Test synthetic events, restart, no network traffic and <1 ms client overhead. Verify a known event changes the summary exactly once. Begin the observation period only after full rollout. Run all five repo checks and attach the shared proof.
Stop here if records contain content, leave the machine or change the selected mode.
```

### 15. Identity

```text
Run slice 15 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D11, D13.
Match Board 2 Colour A and Engine tint. Keep the body, iris, lilac and amber rules. Use a tiny engine accessory plus textual attribution. Offer Original and a manual scarf. Never infer an engine while unresolved.
Extend rig pixel tests, contrast and token-lint. Check all engines, unknown engine, handoff, failed, waiting and 1×/2×. Restrict the idle-chroma exception to the approved art. Run all five repo checks and attach the shared proof.
Stop here if a tint could be mistaken for status or the engine label becomes redundant and disappears.
```

### 16. Send and attach

Verify the phone Home path from 12b. Build remaining send and attachment travel here.

```text
Run slice 16 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D07.
Match Board 2 Motion A and B. Use interruptible shared-element motion, 260 ms Home send (ADR 0067), 300 ms ordinary thread send and 250 ms attach. Render and dispatch immediately. Catch for two frames, at most three times per ten seconds. Keep an instant fallback.
Extend composer and keyboard-motion. Compare p95 over 50 sends per arm. Interrupt with a second send. Verify no motion from keyboard or Reduce Motion. Run all five repo checks and attach the shared proof.
Stop here if the effect increases send-to-paint time, duplicates a bubble or moves existing text.
```

### 17. Raised hand across devices

```text
Run slice 17 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D08.
Match Board 2 Attention. Use one question identity across both bars, RunLiveActivity, Island and optional menu icon. Keep the existing count. Reconcile on foreground and clear the waiting pose on reply. No new push service.
Test one alert per question and hand drop within two seconds on connected surfaces. Lock a real phone through a run, test stale and resumed states and inspect redaction. Run all five repo checks and attach the shared proof.
Stop here if a lock surface leaks content, a stale update looks current or a reply alerts twice.
```

### 18. Flag plant

```text
Run slice 18 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D09, D15.
Match Board 2 Motion C. Trigger only on confirmed merge. Two seconds, a short hop, 5×7 pennant, up to eight local particles, at most three flags per session. Coalesce batches with finish and respect shared caps.
Replay five merges in a minute, redelivery, failed CI and a new session. Verify one celebration, still equivalent and no repeat on reload. Run all five repo checks and attach the shared proof.
Stop here if a pending PR earns a flag, effects cross text or duplicate the summary hop.
```

### 19. Away sounds and haptics

```text
Run slice 19 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Fable 5.2, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update D14.
Match Board 2 Sound C. Keep Felt, honour saved preferences and deduplicate across shell, app and notifications. Only Needs you and Done default on while away. Make merge sound optional. Prototype two taps 90 ms apart and a rising triple at 0/90/180 ms with a 30 s cooldown.
Check focused, away, muted, existing opt-out and concurrent events. Test custom feedback on real hardware before enabling it. No sound from typing, streaming or idle. Run all five repo checks and attach the shared proof.
Stop here if a saved setting changes, the same event rings twice or a device cannot fall back safely.
```

### 20. Enforce budgets

```text
Run slice 20 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Opus 5.5, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU21. Keep the D16 experiment off.
Promote the audit to required craft checks. Once green, enable calmUi by default while respecting explicit choices. Keep instant rollback available. Compare local counters after full rollout, including failures with no prior warning and frequently used tucked actions.

**Split by ADR 0071 (Luka, 2026-12-15).** The default and the observation window moved ahead of the rest of this slice. 20a is built: Calm UI is the default on the Mac (a wide window outside the iPhone app), the iPhone and narrow windows stay legacy until 12b and 13, and QA shows Calm without a flag. The 14-day window is shortened to about three days of Luka's own daily use. 20b (slice 21), not before 2026-12-18, removes the Mac legacy layout once Luka confirms those days. The audit promotion, counter review and annoyance cuts above stay with slice 20 after 19.
Prove a stray button, an inaccessible action and an extra announcement each fail the appropriate gate. Review annoyance rates and cut or halve effects marked more than once per 50 fires. Run all five repo checks and attach the shared proof.
Stop here if a cap encourages hiding a critical signal or the measurement fixture is unstable.
```

### 21. Retire the old layout

**20b built 2026-12-18 (ADR 0071, amended).** Luka waived the counter and VoiceOver gates on 2026-12-18. A wide window is always Calm: the switch, the collapsed legacy rail and the Mac `--legacy` QA path are gone, and an old Mac rollback is cleared once on upgrade with drafts kept. The iPhone and narrow windows keep the switch; their Calm default is the next step. `ops/qa/preflight.mjs#checkCalmBranches` keeps the number of `calmUi` branches in apps/ falling.

**Second step built 2026-12-18 (20c).** With nothing stored, the iPhone app (`HubSettings.calmUi`) and a window under 900 px read as Calm. A stored `0` stays legacy and a stored `1` stays Calm; drafts, the queue and the last thread are untouched. No legacy code is deleted yet, and Home's gear keeps the Calm UI switch in sight on the iPhone. Last step: delete the iPhone and narrow legacy layout and the flag, after Luka's few days of iPhone Calm use.

```text
Run slice 21 of docs/ideas/2026-12-13-calm-and-fun-execution-plan.md only. Opus 5.5, high effort.
Read ADR 0066, the plan's references and shared checks. Match the chosen boards. Update CU11, CU21.
Only after Luka confirms three days of daily use on the Mac default (ADR 0071 shortens the original 14 clean days), review counter evidence, keep user settings and remove the legacy layout and flag in a separate PR. Retain permanent checks. The iPhone and narrow windows leave legacy first, with 12b and 13.
Require zero rollbacks, measured palette zero-result rate below 2%, no unresolved access loss or unwarned quota regression. Test upgrade and retained drafts. Run all five repo checks and attach the shared proof.
Stop here if the evidence is missing, a regression remains or any rollback restarts the clock.
```
