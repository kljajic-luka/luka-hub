Sessions 01 to 16 are built (16 of 24). Next is 17, “Themes and readable text”: Dynamic Type across native and web surfaces, largest sizes, contrast and theme changes frame by frame (M11, F68, F70). Include the new dock, Reply and the recovery card. Mac, Xcode, high effort.

The build order is `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. Session 12's replay (`node ops/qa/iphone-sim.mjs --finish`) and session 15's Mac loss (`node ops/qa/hub-loss.mjs`, `node ops/qa/iphone-sim.mjs --hub-loss`) are ready bases for a failing engine and a lost hub. Session 16's recovery replay (`node ops/qa/scripts/recovery-actions.mjs`, `node ops/qa/iphone-sim.mjs --recovery`) shows the failure card and the engine hold; at the largest text the page's own words did not grow there, which 17 owns.

The 260 ms Home-travel prototype stays withheld at the p95 gate (#360): touch sends are immediate, like keyboard sends. Do not re-enable it without new device and latency evidence.

The idle `testCalmControls` step "Home after the cutoff" is flaky on main as well (paired runs in #360). It is quarantined behind `TEST_RUNNER_QA_CUTOFF=1` since Calm 20c; fix it in its own change.

The QA hubs' Claude is not set up, and since 16 Send waits on an engine the hub calls unavailable: a native or craft test that sends to Claude for another reason uses a thread on the replayed Antigravity, or `ENGINES_READY` in `ops/qa/craft/calmPage.mjs`. ComposerUITests test07 and HomeUITests testHomeAttention ("the message to be sent") also fail on the page from before 16.
