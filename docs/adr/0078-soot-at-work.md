# 0078. Soot at work under a live reply

Accepted 2026-12-17. Amends [0048](0048-premium-craft-redesign.md), [0049](0049-companion-v2-soot-and-app-icon.md) and the "Live replies" section of [0066](0066-calm-and-fun.md). [0073](0073-iphone-motion.md) and [0075](0075-iphone-and-mac-interactions.md) keep their iPhone gates.

The one confirmed action under the prose becomes a small scene: Soot doing it, what it is in words, and one tap to Activity. This permits two narrow exceptions and nothing else.

1. **Work props inside the thread.** Soot may hold a book, laptop, hammer, towel and flag, and stand on CI checkpoints. Only in the live action slot and on the last reply's outcome.
2. **Smooth short bursts.** A scene may draw at up to 60 fps on the shared rig clock, for at most five seconds without a pause. Everything else Soot does stays at 8 fps.

## Scenes

| Evidence | Scene |
| --- | --- |
| A running read, search or web step | Reads a book that faces him |
| A running edit step | Types on a laptop that faces him |
| A running command recognized as a build | One pose sequence with a heavy hammer |
| Any other running command | Sprints once at the start and once per burst of reported output |
| CI observations tied to the waiting command | Sits at the first open checkpoint and steps on only when it really passes |
| An engine that says jobs are still open after its answer, or a tool that waits for one | Rests on a spa lounger and lifts one cucumber slice on news |
| A question or plan that waits for Luka | Raised hand, amber eyes, above the card |
| Checks that passed, with nothing failed or open. In a thread with its own folder only CI counts, because the hub's check has its own place on the finished line ([0081](0081-proof-and-lessons-in-every-project.md)) | One hop and one flag |

Thinking, plans and unknown tools keep a plain pose. A lost connection and a minute without an update each have their own still picture. Prose, thoughts and silence never choose a scene. With several at once, the foreground action wins, then background jobs. A failed CI stays named beside other work.

## Movement

An event has a stable name and moves Soot once. What was there when the slot opened is shown still, so a reload, thread switch, scroll or reconnect replays nothing. News during a movement becomes at most one more. The pause between movements of the same work starts at 1.5 s and doubles up to 24 s. Typing, reading, selecting, another window, Low Power Mode, heat and Reduce Motion end a movement on its last pose for good. At rest nothing is drawn. Quiet, Off and the legacy layout keep the plain line. While a scene is in view, the Soot on the message bar stands still. The flag and the message bar's hop share one limit, so a run has one finish.

## CI evidence

The server reads GitHub only while a tool call of the turn waits for CI, every 15 s, with read-only `gh api` calls through the personal sign-in. It adds no credential, right or cost. Every check is tied to one repo, head commit, workflow run and attempt. Skipped, cancelled, superseded and unknown are never passed. There is no expected number of checks, percentage or estimate. Without such evidence the thread says only that it waits for CI. This is display evidence. Merging keeps its own check of the head commit.

Labels are GitHub's job or step names, stripped of control characters and cut to 40 characters. Raw logs and commands are not sent.
