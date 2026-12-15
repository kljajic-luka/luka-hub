Calm 12a remains OPEN. Continue the native half on a Mac with Fable 5.2 high using `docs/ideas/2026-12-14-home-workspace/kickoffs.md` §12a. Web #317 merged. Verify the iPhone integration before closing 12a. Keep the existing composer and do not start 12b.

Use the #317 bridge contract. Run `node ops/qa/iphone-sim.mjs --unit`, the full simulator suite and `--calm legacy`, `--calm idle`, `--calm active` with both appearances. Inspect every capture. The idle test uses a shortened return interval and app URLs. Verify actual notification taps, 9:59 and 10:00 separately. Check VoiceOver, keyboard, drafts, safe areas, detents, interrupted swipes and rollback on device. Keep the default off.

Open from slice 07: measure idle power against Companion Off in the Mac app, on a quiet Mac. Soot at rest now draws about 1.2 times a second (slice 03: 0.2), and slice 03's minutes were too noisy to prove 10%.
