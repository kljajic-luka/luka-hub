# 0066. One bar, one sidebar and Soot as the status surface

- Date 2026-12-13
- Status accepted by Luka in 18 choices. Implementation pending.
- Decider Luka, with Codex
- Amends [0048](0048-premium-craft-redesign.md) and [0049](0049-companion-v2-soot-and-app-icon.md)
- [Handoff](../ideas/2026-12-13-calm-and-fun-handoff.md) · [Execution plan](../ideas/2026-12-13-calm-and-fun-execution-plan.md)
- [Calm ledger](../research/2026-12-13-ux-calm-default-surface/ledger.md) · [Playful ledger](../research/2026-12-13-ux-playful-delight-motion/ledger.md)

## Context

A December capture showed 47 visible controls on Mac Thread, 40 on Home and 24 and 17 in the phone web layout. The 47 included waiting threads and an edited file. Compare like fixtures in the build. The new resting fixture has two projects, four idle threads, one finished answer without edits, healthy usage and no urgent work. A lower count is useful only if Luka can still see decisions, failures, code changes and usage risks in time.

## Live replies, approved 2026-12-17

This amends decisions 2 and 5 and the original TX01 and TX07 choices. After prose starts, keep one confirmed action below it. Use past tense for completed work. The bar keeps Soot, generic state, elapsed time and access to Activity. When the reader scrolls away, the same clock and action supply the bar. Never announce elapsed time. After a minute without a model event, show update age and the last confirmed action without diagnosing the pause.

[ADR 0078](0078-soot-at-work.md) draws that action as a scene when the companion is On.

Recoverable command attempts stay in Activity with their sanitized details. Keep unresolved checks in the outcome even when the prose claims success. Preserve questions, approvals, safety warnings and terminal recovery. Execution and evidence rules are unchanged.

Start new prose at once with 25% ink and a soft 1.8 px shadow. Stagger word starts within 115 ms of each burst and ease each to sharp ink over 230 ms. Flush on termination. Keep existing text, interactive content, tables, code and Reduce Motion instant.

## Decisions from Board 1

1. **B, Essentials.** Keep a collapse button, New thread, Inbox and six sample rows. Keep the title menu and inspector toggle. Keep +, field, combined engine and model picker, dictate and send. Leave Copy and More on the newest reply. Total 18. The 12-control version hid the model and inspector. Keep the closed inspector and its four summaries from 0048 §5. Keep the Changes scopes from 0058.
2. **A, bar edge.** Soot and one true step occupy one slot above the draft. Collapse the running badge, spinner, waiting line and event pills into that slot. Use one accessible announcement per meaningful change. Keep active controls reachable. Failures and approvals persist until resolved. Never announce a timer every second.
3. **B, mini Soot.** Keep the U05 state model. Replace U06's 12 px symbols with 16 px poses, blank when idle. Amend 0048 §9. Keep the 28 px desktop and 44 px touch rows. Reserve amber eyes for Needs you. A slumped pose alone can be missed. Give failures a visible error label and an accessible description. **Amended 2026-12-14 by Luka:** sidebar rows match the mock. They are 34 px on the Mac, and a row shows its age or a running clock and no state word, for a failure too. The pose carries the state on screen and the row's accessible name says it. The failed run itself still says Failed above the message bar and on its card.
4. **C, Lively by default.** Amend 0048 §7 and 0049's stillness rule. Blink every 3 to 7 seconds, glance every 20 to 40 seconds and pick one of eight fidgets every 2 to 4 minutes without consecutive repeats. Track the cursor within 120 px in three positions at most every 250 ms. Sleep after 10 idle minutes by day or 3 from 23:00 to 06:00 local time. Wake on input. Never sleep during work.
5. **A, ribbed line.** No new indicator before 400 ms. Then show a truthful step. At 3 seconds add one faint ribbed placeholder in the reserved reply space. At 10 seconds glance once and show elapsed time. At 60 seconds sit and preserve the stall cue where warranted. This replaces the 12-second sit. Use the live prose treatment below. Keep existing lines fixed. Nod on a short finish.
6. **A, hop and summary.** After a run of at least 20 seconds or a completion while away, show the result with a 12-frame hop. On return within two hours, wake over two frames and hold a tiny card for one second. Combine multiple results once. The card is a specific exception to 0049's no-props rule. Keep the normal finish free of sparks. The 20-second rule changes the visual threshold only. Keep 0048 §14's notification policy separate.

## Board 2

7. **C, resume on Mac.** Restore the last thread on ordinary launch. A notification opens its target. New thread (⌘N) shows the centred five-control bar with the same sidebar. Inbox (⌘1) gathers waiting work, reviews, auto-runs, the Morning Brief, digest and CI. A clean Home has no dashboard. A pending decision or unhealthy state stays visible above the bar.
8. **Search by ⌘K and native menu.** No permanent magnifier. The Mac fixture stays at 14 on Home and 18 in Thread. Keep search, project commands and settings available without guessing shortcuts.
9. **Warn at 80%** on either the five-hour or weekly window. Provide usage details on demand. Preserve exhausted, unknown, stale, actual spend and failover signals. Warnings never block dispatch or trigger a silent switch. Count unwarned hits. A single large turn can still consume the remaining quota.
10. **A, centred iPhone Home.** Amend 0048 §§8 and 20. Under ten minutes away, resume the last thread. Otherwise show the four-control composer with Projects and Inbox sheets. Put waiting work above it. Notifications still deep-link. A thread keeps Back, Title and Inspector, the four native composer controls and two 44 pt reply actions. Keep the drawer and web fallback. Protect reading and selection beneath collapsed bars.
11. **Raised hand.** One waiting event drives both bars, Live Activity and Dynamic Island. Keep the existing Mac menu count from 0048 §12 and make its Soot optional. Clear on reply. Show only project, title, step and time on locked surfaces. U31 still depends on local updates. After suspension a phone may be stale until it reconnects. Reconcile on resume. No push service is authorised.
12. **A, iris.** Keep 0048's existing colour tokens, including the accent fill and distinct text tone. Blue and teal were comparison samples.
13. **One Soot.** Tint a small accessory for the active engine. Keep text attribution. Offer a winter scarf by choice, never by date. No extra mascots. Preserve 0049's ink body and eyes. Permit the selected accessory, sleep cue, summary card and merge effects as bounded exceptions. Keep the app icon unchanged.
14. **Send and attach.** Pointer sends can lift the new bubble and attachments can travel to their destination with a two-frame catch. Dispatch and render optimistically first. Drop either effect that adds latency. Keyboard and Reduce Motion use instant placement.
15. **Merge.** One flag plant per batch, at most once per 30 minutes. A short hop, a small pennant and a local burst replace a second finish celebration. At most three flags remain this session. No streaks or guilt mechanics.
16. **C, both away sounds.** Amend 0048 §12. Default Needs you and Done on only while unfocused. Sent and Merged default off. Respect explicit sound choices including prior mute. One alert per event across channels. Guard against overlapping completions. A sound is distinct from an OS notification. Do not expand the notification rules or play a second sound on return.
17. **Quiet and Off.** Both use a one-line text capsule in the same bar-edge slot for active work and unresolved status. At idle collapse it. Amend 0049's Off behaviour. Keep the status accessible without relying on a pose, colour or sound.
18. **Local counters only.** Keep an immediate rollback and a minimum of 14 clean days. Count misses and explicitly marked annoyances locally. No daily rating, automatic mode switches or weekly comparison experiment. This trades away direct evidence of enjoyment. Fewer complaints alone cannot establish enjoyment.

## Constraints and consequences

- Extend the existing keyboard motion governor and companion policy. Keep one cap for big moments across all surfaces, at most six per day and one per 30 minutes. Coalesce batches. Avoid consecutive variants. A blocked flourish never suppresses the underlying information or an essential alert.
- Render on changed frames at 8 fps, using integer pixels. End ambient bursts within five seconds. Stop decorative updates during typing and for 1.5 s after, for three seconds after scrolling, while selecting, when hidden or unfocused, and under low power or thermal pressure. Reduce Motion keeps still poses and the same information. The unfocused sound rule is separate from the visual pause.
- Keep access to tucked features through pointer, keyboard, touch and VoiceOver. Preserve all agent restrictions and confirmation rules. A combined model button confers no permission to auto-select Codex, change accounts or spend money.
- Follow the linked execution plan and its shared checks. No application change ships with this record. The old interface stays available until the measured rollback gate passes.
- Proposed brain wording for Luka to accept separately, replacing the motion clause of pr-2026-004. “Allow brief, capped character motion at rest and at real events. Freeze while I type or read. Keep a Quiet setting and never hide operational status.” No brain or rules file changes here.
