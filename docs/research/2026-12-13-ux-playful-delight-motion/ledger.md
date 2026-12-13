# Playful delight and motion: what makes a pro agent app fun to use and worth returning to

- Report date: 2026-12-13
- Reviewed against [ADR 0066](../../adr/0066-calm-and-fun.md) on 2026-12-13. See the [execution plan](../../ideas/2026-12-13-calm-and-fun-execution-plan.md).
- Adopted rows remain open for implementation. Report evidence has not been independently verified.

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| D01 | Flourish governor with local telemetry: one module every non-essential animation, sound and haptic must ask; cooldowns, hourly and daily caps, no repeated variant, freeze while typing or reading, and an "annoying" hotkey that logs the last flourish (slice 1, first five days) | open | Adopted 2026-12-13, not built. ADR 0066, slice 02. Extend existing governor and policy. Count locally. |
| D02 | Power-safe character scheduler: draw only on frame change at 8 fps with a timer, pause when hidden, unfocused, in Low Power Mode or under thermal pressure; idle power within 10% of character off (slice 2, first five days) | open | Adopted 2026-12-13, not built. ADR 0066, slice 03. Changed frames only at 8 fps. |
| D03 | Idle life v1: blink, glance, a pool of 8 fidgets, sleep by clock, eyes follow the cursor within 120 px, hard freeze while typing, scrolling or selecting; every burst 5 s or shorter (slice 3, first five days) | open | Adopted 2026-12-13, not built. ADR 0066, slice 07. Lively with cursor tracking, sleep and hard freezes. |
| D04 | Wait choreography: nothing for 400 ms, a truthful step label, a ribbed placeholder at 3 s, one glance at 10 s, sitting at 60 s, and a Plain status toggle (slice 4, first five days) | open | Adopted 2026-12-13, not built. ADR 0066, slice 08. Ribbed line at 3 s and sit at 60 s. |
| D05 | Finish celebration and "Welcome back": a 12-frame hop, a rare sparkle variant, and on return after an away run a wake, hop and one combined summary pill; only for runs of 20 s or more or while away, big variant at most once per 30 min (slice 5, first five days) | open | Adopted 2026-12-13, not built. ADR 0066, slice 09. Hop with summary at 20 s or away. No finish sparkle default. |
| D06 | Status consolidation: remove the spinner, running badge and per-thread dots; status becomes Soot's pose plus one text label, with a 16 px mini-sprite per running thread and an aria-live text equivalent (slice 6) | open | Adopted 2026-12-13, not built. ADR 0066, slices 05 and 11. One bar-edge slot, text fallback and mini poses. |
| D07 | Shared-element send and attach with View Transitions: the bubble rises from the composer, the attachment chip travels to it, Soot dips and catches; send latency unchanged and keyboard sends never animate (slice 7) | open | Adopted 2026-12-13, not built. ADR 0066, slice 16. Both pointer effects with zero added delay. |
| D08 | "Raised hand, everywhere": the needs-you pose synced to the Mac bar, iPhone bar, Live Activity, Dynamic Island and an optional menu bar extra, a knock-knock haptic and sound when unfocused, one re-nudge after 5 min, hand drops everywhere on reply (slice 8) | open | Adopted 2026-12-13, not built. ADR 0066, slice 17. Connected surfaces, opt-in menu icon, no new push service. Existing U31 limits apply. No automatic repeat alert in this plan. |
| D09 | "Flag plant" on a merged pull request: hop, a small pennant that stays for the session (at most 3), a particle burst, a custom haptic, an optional sound; batch merges collapse to one (slice 9) | open | Adopted 2026-12-13, not built. ADR 0066, slice 18. Batch, shared cap and three session flags. |
| D10 | Microcopy pools: greetings by time of day with no repeat within 7 days, completions that lead with the result, no humour in errors, optional flavour lines under the true step (slice 10) | parked | Reopen when: repeated wording causes observed friction. Keep factual labels and result summaries. No greeting pool in the accepted designs. |
| D11 | Seasonal looks, user-picked outfits, a 1-in-50 rare idle and a 5-click easter egg (slice 11) | open | Adopted 2026-12-13, not built. ADR 0066, slice 15. Manual scarf only. Automatic seasonal changes, secret gestures and rare idles are outside the chosen scope. |
| D12 | 120 Hz experiment on the Mac web view behind a debug flag, never in an App Store build; keep only if gestures feel better and power stays in budget (slice 12) | parked | Reopen when: measured gesture stutter justifies a separate debug-only investigation. The selected character cadence is 8 fps. |
| D13 | One character for the whole workspace, with a small accessory tint per engine, instead of a character per engine | open | Adopted 2026-12-13, not built. ADR 0066, slice 15. One character with accessory tint and a text label. |
| D14 | Sound defaults: "needs you" and "done" on only when the app is unfocused, "sent" and "merged" off; add two custom haptic patterns (knock-knock, merge) and nothing else | open | Adopted 2026-12-13, not built. ADR 0066, slice 19. Both away sounds, saved preferences respected. Test the two haptic candidates on hardware. |
| D15 | No streaks, guilt or loss-aversion mechanics; mark only real work milestones such as the 100th merged pull request | open | Adopted 2026-12-13, not built. ADR 0066, slice 18. Celebrate actual merges only. Never introduce streaks or guilt. |
| D16 | Measure fun honestly: alternate weeks with play on and Quiet, a daily 1 to 5 rating, read the governor and annoyance logs on day 5 and day 30; halve or cut any flourish with more than one annoyance mark per 50 fires | rejected | Luka chose local counters only in decision 18. No scheduled mode changes, daily rating or comparison experiment. Slices 02, 14 and 20 retain aggregate annoyance counts. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
