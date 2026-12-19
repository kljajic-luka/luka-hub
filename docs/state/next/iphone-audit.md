Sessions 01 to 14 are built (14 of 24). Next is 15, “Connection, health and usage”: separate connection, engine readiness and usage freshness (M08, F30, F44, F45, F64, S12, S22). Calm path only. Mac, Xcode, high effort.

The build order is `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`; M08 is in `docs/ideas/2026-12-16-iphone-motion-slices.md`. Session 12's replay and its simulator tests (`node ops/qa/iphone-sim.mjs --finish`) are a ready base for a controlled engine.

The 260 ms Home-travel prototype stays withheld at the p95 gate (#360): touch sends are immediate, like keyboard sends. Do not re-enable it without new device and latency evidence.

The idle `testCalmControls` step "Home after the cutoff" is flaky on main as well (paired runs in #360). It is quarantined behind `TEST_RUNNER_QA_CUTOFF=1` since Calm 20c; fix it in its own change.
