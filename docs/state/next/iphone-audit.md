Sessions 01 to 15 are built (15 of 24). Next is 16, “Recovery actions”: bind recovery to the current engine and thread, sanitized Details, no stale Retry (F41, F42, F43, F47, S10, S11, S19). Calm path only. Mac, Xcode, high effort.

The build order is `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. Session 12's replay (`node ops/qa/iphone-sim.mjs --finish`) and session 15's Mac loss (`node ops/qa/hub-loss.mjs`, `node ops/qa/iphone-sim.mjs --hub-loss`) are ready bases for a failing engine and a lost hub. Session 15 left Retry to check the connection only; 16 owns what a failed run offers.

The 260 ms Home-travel prototype stays withheld at the p95 gate (#360): touch sends are immediate, like keyboard sends. Do not re-enable it without new device and latency evidence.

The idle `testCalmControls` step "Home after the cutoff" is flaky on main as well (paired runs in #360). It is quarantined behind `TEST_RUNNER_QA_CUTOFF=1` since Calm 20c; fix it in its own change.
