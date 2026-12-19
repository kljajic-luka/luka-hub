Sessions 01 to 17 are built (17 of 24). Next is 18, “Attachment intake”: native pickers and explicit paste, long text, unsupported input, tray limits and grouped sent receipts with test-only attachments (M09, F56, F57, F60, F61, S24). Mac, Xcode, high effort.

The build order is `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. Session 12's replay (`node ops/qa/iphone-sim.mjs --finish`) and session 15's Mac loss (`node ops/qa/hub-loss.mjs`, `node ops/qa/iphone-sim.mjs --hub-loss`) are ready bases for a failing engine and a lost hub. Session 16's recovery replay (`node ops/qa/scripts/recovery-actions.mjs`, `node ops/qa/iphone-sim.mjs --recovery`) shows the failure card and the engine hold.

The page follows the iPhone’s text size. Check new surfaces with `node ops/qa/scripts/type-scale.mjs` in both themes and with `node ops/qa/iphone-sim.mjs --themes` on the simulator. Keep a fixed `height: Npx` in the component’s stylesheet. Put `height: max(Npx, calc(1lh + 8px))` only under `:root[data-type-grow]` in `apps/web/src/styles/type-size.css`. The default-size guard scans web source styles and components for other uses of `1lh`. Check theme changes with `node ops/qa/scripts/theme-switch.mjs`.

The 260 ms Home-travel prototype stays withheld at the p95 gate (#360): touch sends are immediate, like keyboard sends. Do not re-enable it without new device and latency evidence.

The idle `testCalmControls` step "Home after the cutoff" is flaky on main as well (paired runs in #360). It is quarantined behind `TEST_RUNNER_QA_CUTOFF=1` since Calm 20c; fix it in its own change.

The QA hubs' Claude is not set up, and since 16 Send waits on an engine the hub calls unavailable: a native or craft test that sends to Claude for another reason uses a thread on the replayed Antigravity, or `ENGINES_READY` in `ops/qa/craft/calmPage.mjs`. ComposerUITests test07 and HomeUITests testHomeAttention ("the message to be sent") also fail on the page from before 16.
