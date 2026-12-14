# Acceptance and release evidence

The reference set is a design oracle for a synthetic dark fixture. These are tests for the **implementation**. No production pass is implied. Use an isolated QA hub, local fakes, seeded data, deterministic clock and network interruption. Never use live credentials, real transcripts, private notes, remote pushes or paid agents as fixtures.

## Core scenarios

| Case | Arrange and exercise | Pass signal |
|---|---|---|
| P01 | Two projects, four idle threads, healthy current sources. Cold Mac, ordinary launch, ⌘N, valid and deleted notification targets | Last valid thread resumes. Notification wins. New centres B. Missing target explains recovery. No ghost thread |
| P02 | Return on phone at 9:59 then 10:00, cold start and notification | Resume under ten minutes, otherwise Home. Notification wins. Restore only a valid draft and selection |
| P03 | In a Luka Hub draft put two lines, a selection and a staged file. Answer a MaliRitam wait, open Context, cancel, return | Binding, bytes, selection, files and engine unchanged. Only the intended question is answered |
| P04 | Emit two waits plus a failure, dirty diff, running job, brief and 82% weekly usage. Replay older events then disconnect | No false all-clear. One primary, other urgent counts and warning reachable. Correct unique counts in all filters. Reconnect settles once |
| P05 | Race two clients on the same wait, stale ID, invalid option, unknown capability, approval and consumed choice | One legal effect at most. Conflict refreshes. Only reversible cases support Change. No draft or file leak |
| P06 | Disconnect a replay-safe test before a write. Repeat with uncertain writes and duplicate retry | One eligible new attempt. Ambiguous side effects lead to Inspect. No premature success or missing failure |
| P07 | Wake both devices together, cross midnight and DST, disable watch, Later, offline, edit, blank rejection and late approval | At most one visible offer per local date. Full brief retained. Current verdict wins. Digest never interrupts |
| P08 | Open project, cancel, move to occupied destination, remove target, change agent compatibility during send | No automatic resume, creation, loss, silent agent change or cross-workspace delivery |
| P09 | First send, file only and mixed. Double submit, late edits, draft taken on other device, interrupted create, lost ACK and replay with attachments off/on | One accepted turn, recoverable pending state, no extra empty thread or overwritten revision. Same ID with changed data rejected |
| P10 | Deny mic, interrupt, Stop, Keep, Tidy, cancel midstream, type while streaming, simulate empty and failed result | Original remains usable. Zero automatic Tidy calls. One intentional request. No unsolicited send. Newer edit wins |
| P11 | Synthetic path, number, negation, Serbian text and long draft. Toggle versions, Changes, Undo, remove frame, chips, Restructure | No silent lost literal or negation. Existing guard, grounded links, open chips and optional second call remain functional |
| P12 | For R01 through R27 seed enabled and unavailable states. Navigate by pointer, keyboard, VoiceOver and touch | Reach the named affordance in ≤2 actions. No omissions, fake success, duplicate accessible controls or confirmation bypass |
| P13 | J/K, filters, hover, detail, Back, Esc, new arrivals, preview failure and stale async result | Selection stays attached to item ID. No changed target under focus. Closing restores the right owner |
| P14 | Collapse, resize, pin, archive, filter and unpin. Test long and equal names, failure without colour, usage 79/80/100 and stale | One row per eligible thread, destination explicit, accessible times and full titles. No hidden alerts |
| P15 | Dark and light. Narrow and large text, IME, RTL content, hardware keyboard, changed orientation, interactive sheet dismissal, old native bridge | No obstruction, glass over text, duplicate input, lost caret or swipe trap. Every phone hit rect ≥44 pt |
| P16 | Fake clock and energy conditions, Quiet, Off, reduced motion, background, selection, scroll and typing. Record accessibility announcements | Exactly one spoken meaningful change, no timer chatter. Static fallback tells the same truth. No forbidden decorative frames |
| P17 | Send by touch, pointer, keyboard, repeated send, resize mid-flight, cancel, route away, slow ACK and rejection | First paint and dispatch independent of travel. Correct final focus and one bubble. Interrupt safely. No keyboard or reduced motion animation |
| P18 | Flag off, on, off across restart with legacy drafts, pending sends, waits, files and verdicts. Roll back after migration | Legacy flow remains usable. No extra action, lost revision or irreversible data conversion |
| P19 | Deliberately add a control, remove one route, duplicate an announcement and inject artificial delay separately | The corresponding checks fail for the seeded reason. Revert each mutation. Keep negative fixtures |
| P20 | PR head changes during review, CI absent, unsafe push, duplicate registration, invalid role map and auto-run failure | Actions revalidate scope on commit. Missing data stays unknown. Guardrails and recovery remain intact |

## Measurements

| Surface | Fixed | Idle | Active | Accessibility nodes |
|---|---:|---:|---:|---:|
| Mac Home | 8 | 14 | 18 | 220 |
| iPhone Home | 6 | 6 | 10 | 120 |
| Mac Thread | 12 | 18 | 22 | 350 |
| iPhone Thread | 9 | 9 | 12 | 180 |

Use the [rollout counting rules](../2026-12-13-calm-and-fun-execution-plan.md) and [craft audit](../../../ops/qa/craft/calmAudit.mjs). Active adds dirty work, quota warning and a working or waiting run. Count visible, hit-tested web and native targets once, including disabled targets per the harness. Test legacy separately. Never hide an alert to pass. A conflicted cap is a stop and review.

| Isolated mock state | Mac | iPhone |
|---|---:|---:|
| Clean | 14 | 6 |
| Running | 15 | 7 |
| Needs you | 17 | 9 |
| Failed | 16 | 8 |
| Morning | 16 | 8 |

These five are DOM counts from the prototype. Open sheets, Tidy and the example thread are different fixtures. Verify actual AX trees, not these counters.

## Per-PR protocol

1. Record base SHA, flag, fixture, engine, viewport, scale, theme and motion settings. Seed before and after identically. Unit-test pure state and command ownership. Exercise storage, stale inputs and server routes with local fakes. Test UI by accessible names and verify callbacks and durable results.
2. Capture Mac at 1200 × 740 for visual comparison and 1440 × 900 for craft, phone at 390 × 844, dark first then light. Inspect before, B and after together at 1×, plus narrow, zoom, Dynamic Type and long translations. Compare bar bounds and baseline, legibility, attention priority and whitespace. Explain material differences. Do not bless golden changes without review.
3. Run the relevant focused checks and extend existing ones. From repo root after build, use `npm run craft -- --only calm-rollback,calm-audit --calm-out <scratch-dir>`, `node ops/qa/calm-mac.mjs` and `node ops/qa/iphone-sim.mjs --calm idle --appearance dark --device <QA-simulator>` as applicable. Use the repo's QA path for native builds and devices. Never run fixtures against the daily hub.
4. Check contrast on composited surfaces, WCAG 2.2 AA, accessible names, focus visibility and order, selection, keyboard-only traversal, touch and VoiceOver. Verify safe areas, actual hit regions, reduced motion and transparency. Distinguish browser, simulator and physical evidence. An unavailable check stays open.
5. Record motion at display rate. Step through start, 65, 130 and 260 ms and interruption frames. Assert buttons stay in the painted shell, only the new bubble moves, keyboard placement is instant and no clone survives. Compare ≥50 equivalent sends per arm on the same host alternating baseline and candidate after warmup. Log input-to-dispatch and input-to-first-paint p50/p95, frame gaps, layout shifts and duplicates. Use monotonic marks and a trace or recording to check actual paint. Investigate noise. Drop the effect if p95 regresses. No delay budget spent on motion.
6. Run `node ops/qa/checks.mjs` for all five checks before push. Use the repo PR template and gallery for UI work. Attach reviewed evidence with synthetic data only. Update the affected ledger rows with tested references, rollout status, session progress and STATE. Keep a failed gate visible. No feature ships from a mock pass.

```text
PR / base / slice / flag / affected files
Routes and cases exercised, each with expected and observed results
Before | selected reference | after, plus interruptions and motion recording
Counts fixed / idle / active / AX, contrast, focus and native observations
Performance baseline versus candidate, run count, outliers and decision
Five checks, rollout reversibility, missing evidence and exact next eligible slice
```

Do not flip the default before slice 20. Keep instant rollback through the full observation window. Slice 21 requires at least 14 clean days, no rollback, measured palette misses below 2%, no unresolved access loss and no unwarned quota regression. A rollback resets the clock.
