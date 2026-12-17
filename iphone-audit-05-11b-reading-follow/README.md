# iPhone audit 05, session 11b: reading and follow (ADR 0073 F01 B, F04 A, audit S07)

Synthetic data only: a throwaway QA hub with a replayed Antigravity reply. No live hub, accounts or paid calls.
Web code under test: `08dc3f5` (unchanged through the PR head). "Before" is the same hub serving the `origin/main` web build at `a061515`.

## Recordings (APNG, frames as captured, every second frame)

| File | What | Where |
| --- | --- | --- |
| `iphone-sim-before-follow.png` | A finger rests on the text mid-reply: the text keeps moving and no Jump to latest appears | iPhone app, iPhone 17 simulator, iOS 27.2 |
| `iphone-sim-after-follow.png` | Same press: the reading area stays pixel-identical, Jump to latest resumes, a long-press selection mid-reply also holds | same |
| `iphone-device-after-follow.png` | Follow, the resting finger (0 px over 57 frames) and Jump to latest | iPhone app, physical iPhone 17 Pro Max, iOS 27.3; after build only |
| `iphone-sim-before-words.png`, `iphone-sim-after-words.png` | The split-word, code-fence reply (`writeReadingStream`, 1.5 s pause after "```y") | iPhone app, simulator. The test's label log: before `y`, `yaml`; after `yaml` only |

## Numbers

`chromium/*.json` from `node ops/qa/reading-follow.mjs` (390 px, touch emulation; `-long` with 300 earlier turns; `rm` with Reduce Motion).

Not run on a physical device: the before build, the reading stream, VoiceOver, a hardware keyboard and Reduce Motion.
