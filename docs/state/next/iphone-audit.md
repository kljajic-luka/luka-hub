Sessions 09 to 11 are built (11a in #355, 11b reading and follow), and 13, decisions inside a thread (#367). Next is session 12, “Waiting, handoff and finish”, in the build order, on the Mac with Xcode and high effort. Keep iPhone Calm off by default.

The build order is `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. The 260 ms Home-travel prototype stays withheld at the p95 gate: touch sends are immediate, like keyboard sends. Do not re-enable it without new device and latency evidence.

The idle `testCalmControls` step "Home after the cutoff" is flaky on main as well (paired runs in #360); fix or quarantine it in its own change.
