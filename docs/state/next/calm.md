Delete the iPhone and narrow legacy layout and the `calmUi` flag: plan slice 21's last step (ADR 0071). Waits for Luka's few days of iPhone Calm use. Opus 5.5 high, Mac with Xcode. No kickoff yet: write it from slice 21. Lower `ops/qa/calm-branches.json` as branches go.

The iPhone and narrow default is built (20c, 2026-12-18): with nothing stored they read as Calm, a stored `0` stays legacy. Until the delete step the rollback is the Calm UI switch in iPhone Settings, behind Home's gear (F52), or ⌘K and Preferences in a narrow window.

Gaps rechecked in 20c: iPhone Calm now has a visible Settings gear on Home. Still open: the page's own composer (native bar off, `-webComposer`, or a narrow browser) puts the caret before a restored draft. On a 402 pt iPhone the legacy thread header pushes Inspector off screen when the Changes badge says Unavailable; only a stored `0` shows that header now.

Open from slice 07: measure idle power against Companion Off in the Mac app, on a quiet Mac. Soot at rest now draws about 1.2 times a second (slice 03: 0.2), and slice 03's minutes were too noisy to prove 10%.

Not verified in 20b and 20c: a physical iPhone, VoiceOver on the iPhone and Mac Calm layouts (waived by Luka, still `luka-calm-voiceover.md`), and the iPad app.
