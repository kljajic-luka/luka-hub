Sessions 01 to 11, 13 and 14 are built (13 of 24). Next is 12, “Waiting, handoff and finish”, after Calm 20b and the Calm default on iPhone and narrow windows (Luka, 2026-12-18). It builds and proves the Calm path only. Mac, Xcode, high effort.

#364 already shipped F03 and #371 Soot at work. Check F02 (ADR 0073: 400 ms, 3 s, 10 s, 60 s) against both before building, and build only what is missing. The build order is `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`.

The 260 ms Home-travel prototype stays withheld at the p95 gate (#360): touch sends are immediate, like keyboard sends. Do not re-enable it without new device and latency evidence.

The idle `testCalmControls` step "Home after the cutoff" is flaky on main as well (paired runs in #360); fix or quarantine it in its own change.
