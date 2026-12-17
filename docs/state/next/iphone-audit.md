Sessions 09 (12b) and 10 (palette and native menus) are built. Next is the first build-order session from 11 on without a Status line; #355 already brought 08, 11a and 14. Keep iPhone Calm off by default.

The build order is `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. The 260 ms Home-travel prototype stays withheld at the p95 gate: touch sends are immediate, like keyboard sends. Do not re-enable it without new device and latency evidence.

The idle `testCalmControls` step "Home after the cutoff" is flaky on main as well (paired runs in #360); fix or quarantine it in its own change.
