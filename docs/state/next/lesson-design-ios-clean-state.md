Lesson checks 05 (ADR 0072, design): every iPhone UI test starts from a clean app state that the base class sets, so a test cannot pass alone and fail in the full run. Opus 5.5 high, on a Mac with Xcode.

Session title: Lesson checks 05 · iPhone tests start clean
Section: 5 · Lesson checks

From the lessons of 2026-12-12 (drafts, the inspector's view and the last thread carried over between tests; a sent-action test met an earlier draft and keyboard). `HubUITestCase.launch` passes a reset launch argument; the app clears its remembered drafts, views and last thread when it sees it, in test builds only. Planted proof: a test that leaves a draft, followed by one that expects an empty field, passes in one run. Touches `apps/ios/`: start only when no Calm UI slice holds it. Use a private `--device` and `--derived` with `ops/qa/iphone-sim.mjs`. When it lands, remove both lines from `docs/LESSONS.md`.
