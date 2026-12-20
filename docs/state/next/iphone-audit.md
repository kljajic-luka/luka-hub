Audit sessions 01 to 24 are built; 24's acceptance is PARTIAL. Earliest open gate: Luka's device pass in docs/state/questions/iphone-end-to-end-device-checks.md, starting with 01's exact send on a real iPhone. Attachments stay off by default; turning them on is separate.

The build order is `docs/ideas/2026-12-16-iphone-and-mac-build-order.md`. Session 12's replay (`node ops/qa/iphone-sim.mjs --finish`) and session 15's Mac loss (`node ops/qa/hub-loss.mjs`, `node ops/qa/iphone-sim.mjs --hub-loss`) are ready bases for a failing engine and a lost hub. Session 16's recovery replay (`node ops/qa/scripts/recovery-actions.mjs`, `node ops/qa/iphone-sim.mjs --recovery`) shows the failure card and the engine hold.

The page follows the iPhone’s text size. Check new surfaces with `node ops/qa/scripts/type-scale.mjs` in both themes and with `node ops/qa/iphone-sim.mjs --themes` on the simulator. Keep a fixed `height: Npx` in the component’s stylesheet. Put `height: max(Npx, calc(1lh + 8px))` only under `:root[data-type-grow]` in `apps/web/src/styles/type-size.css`. The default-size guard scans web source styles and components for other uses of `1lh`. Check theme changes with `node ops/qa/scripts/theme-switch.mjs`.

The 260 ms Home-travel prototype stays withheld at the p95 gate (#360): touch sends are immediate, like keyboard sends. Do not re-enable it without new device and latency evidence.

The idle `testCalmControls` step "Home after the cutoff" is flaky on main as well (paired runs in #360). It is quarantined behind `TEST_RUNNER_QA_CUTOFF=1` since Calm 20c; fix it in its own change.

The QA hubs' Claude is not set up, and since 16 Send waits on an engine the hub calls unavailable: a native or craft test that sends to Claude for another reason uses a thread on the replayed Antigravity, or `ENGINES_READY` in `ops/qa/craft/calmPage.mjs`. ComposerUITests test07 and HomeUITests testHomeAttention ("the message to be sent") also fail on the page from before 16.

Session 18's pickers run out of process: on the simulator, `-attachFixture <n|cancel|denied|unavailable|missing>` (DEBUG only) makes the app's own picker answer with synthetic files. Start with `HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/iphone-sim.mjs --only ComposerUITests/test20_plusPhotosOpensThePickerAtOnce`.

Session 22 moved finishing into Changes (`apps/web/src/components/inspector/ChangesFinish.tsx`). Its guards are route tests on disposable repos with a fake `gh` (`prRunner`) in `apps/server/test/changesRoutes.test.ts` ("review through merge"); never test a merge, push or discard against a real remote.

Session 23 added Xcode’s accessibility audit on the phone screens: `node ops/qa/iphone-sim.mjs --calm active --only AccessibilityUITests` (add `--appearance dark`). A new exception goes into its `accepted` list with a reason. Luka’s device checks for VoiceOver, Switch Control and a hardware keyboard are in `docs/state/questions/iphone-accessibility-device-checks.md`.

Session 24 ran the safe journeys end to end. `node ops/qa/hub-loss.mjs --phases latency` sends at once, at 400 ms and at 3 s behind the counting proxy (`delayChat`) and times the sent words and the empty box in page frames. `ops/qa/scripts/attachment-review-cost.mjs` reads the summary-first review from 19 and picks Codex, as Claude is unavailable on the QA hub; `ops/qa/scripts/interrupted-stream.mjs` opens its thread by address and waits for Continue to be usable.
`HomeUITests/testCalmRotation` scrolls Home's list to its end with the keyboard up, so More tools clears a held engine's card, then checks one tap opens it and leaves the engine as it was; on the legacy fixture it opens a thread first. `testLocalSearch` reads a native row's texts, as the cell's own label is empty.
