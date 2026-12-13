# Playful delight and motion: what makes a pro agent app fun to use and worth returning to

- Report date: 2026-12-13
- Checked against code: not yet
- The hub could not read the claims table (the report has no claims table). The thread's agent drafts the rows by hand.

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| D01 | Flourish governor with local telemetry: one module every non-essential animation, sound and haptic must ask; cooldowns, hourly and daily caps, no repeated variant, freeze while typing or reading, and an "annoying" hotkey that logs the last flourish (slice 1, first five days) | open | Drafted from report. Not checked against the code yet. Related: `companionPolicy.ts` already rate-limits pills. |
| D02 | Power-safe character scheduler: draw only on frame change at 8 fps with a timer, pause when hidden, unfocused, in Low Power Mode or under thermal pressure; idle power within 10% of character off (slice 2, first five days) | open | Drafted from report. Not checked against the code yet. Related: ADR 0049 already pauses the rig when hidden or unfocused. |
| D03 | Idle life v1: blink, glance, a pool of 8 fidgets, sleep by clock, eyes follow the cursor within 120 px, hard freeze while typing, scrolling or selecting; every burst 5 s or shorter (slice 3, first five days) | open | Adopted 2026-12-13, not built. Drafted from report. Not checked against the code yet. Reverses ADR 0048 "motion confirms" and ADR 0049 "sitting still on long runs". |
| D04 | Wait choreography: nothing for 400 ms, a truthful step label, a ribbed placeholder at 3 s, one glance at 10 s, sitting at 60 s, and a Plain status toggle (slice 4, first five days) | open | Adopted 2026-12-13, not built. Drafted from report. Not checked against the code yet. Overlaps U13 (waiting timeline) and the sitting pose; flavour text was already removed in ADR 0049. |
| D05 | Finish celebration and "Welcome back": a 12-frame hop, a rare sparkle variant, and on return after an away run a wake, hop and one combined summary pill; only for runs of 20 s or more or while away, big variant at most once per 30 min (slice 5, first five days) | open | Adopted 2026-12-13, not built. Drafted from report. Not checked against the code yet. Reverses ADR 0049 "no effect pieces". |
| D06 | Status consolidation: remove the spinner, running badge and per-thread dots; status becomes Soot's pose plus one text label, with a 16 px mini-sprite per running thread and an aria-live text equivalent (slice 6) | open | Adopted 2026-12-13, not built. Drafted from report. Not checked against the code yet. Changes the status slot of U05 and U06 (ADR 0048 decision 9); overlaps the calm default surface report. |
| D07 | Shared-element send and attach with View Transitions: the bubble rises from the composer, the attachment chip travels to it, Soot dips and catches; send latency unchanged and keyboard sends never animate (slice 7) | open | Drafted from report. Not checked against the code yet. |
| D08 | "Raised hand, everywhere": the needs-you pose synced to the Mac bar, iPhone bar, Live Activity, Dynamic Island and an optional menu bar extra, a knock-knock haptic and sound when unfocused, one re-nudge after 5 min, hand drops everywhere on reply (slice 8) | open | Drafted from report. Not checked against the code yet. Related: U31 (Live Activity, partial) and the menu bar Needs you item. |
| D09 | "Flag plant" on a merged pull request: hop, a small pennant that stays for the session (at most 3), a particle burst, a custom haptic, an optional sound; batch merges collapse to one (slice 9) | open | Drafted from report. Not checked against the code yet. Reverses ADR 0049 "no effect pieces". |
| D10 | Microcopy pools: greetings by time of day with no repeat within 7 days, completions that lead with the result, no humour in errors, optional flavour lines under the true step (slice 10) | open | Drafted from report. Not checked against the code yet. |
| D11 | Seasonal looks, user-picked outfits, a 1-in-50 rare idle and a 5-click easter egg (slice 11) | open | Drafted from report. Not checked against the code yet. Reverses ADR 0049 "no effect pieces". |
| D12 | 120 Hz experiment on the Mac web view behind a debug flag, never in an App Store build; keep only if gestures feel better and power stays in budget (slice 12) | open | Drafted from report. Not checked against the code yet. Sources conflict on whether the 60 fps cap still exists; see the U-ledger fact on WebKit bug 173434. |
| D13 | One character for the whole workspace, with a small accessory tint per engine, instead of a character per engine | open | Drafted from report. Not checked against the code yet. Owner decision 1 in the report. |
| D14 | Sound defaults: "needs you" and "done" on only when the app is unfocused, "sent" and "merged" off; add two custom haptic patterns (knock-knock, merge) and nothing else | open | Drafted from report. Not checked against the code yet. Changes ADR 0048 decision 12 (all sounds off by default). |
| D15 | No streaks, guilt or loss-aversion mechanics; mark only real work milestones such as the 100th merged pull request | open | Drafted from report. Not checked against the code yet. |
| D16 | Measure fun honestly: alternate weeks with play on and Quiet, a daily 1 to 5 rating, read the governor and annoyance logs on day 5 and day 30; halve or cut any flourish with more than one annoyance mark per 50 fires | open | Drafted from report. Not checked against the code yet. Depends on D01. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
