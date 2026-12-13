# Calm and fun: handoff and kickoffs (mock session, then build sessions)

- Date: 2026-12-13
- Agent: Claude Code (Fable 5.2)
- Status: Ready. Nothing is built and nothing is mocked yet. Both research reports are in.
- Shape: **one mock session for both reports, then build sessions slice by slice.** One, not two, because the two reports describe one design: the "fun" report makes the companion the status layer, and the "calm" report needs exactly one status surface. A layout mocked without its status layer would be redone.
- Earlier doc: [the research prompts and the measured baseline](2026-12-13-calm-and-fun-research-prompts.md)

## Kickoff 1: the mock session (copy this)

Recommended engine: **Claude Code, Fable 5.2, high effort.** The work is visual judgement and animation in a self-contained HTML file. No repo code changes.

```text
Run the mock session in docs/ideas/2026-12-13-calm-and-fun-handoff.md.

Read that file fully first, then the sections of the two reports it names. Do not research again and do not write app code.

Build mock board 1 as one self-contained HTML file in this run's outputs folder, with the real colour tokens and the real Soot art, and live animation. Check it once in a headless browser and look at the screenshots before showing me. Then ask me which options I like with question cards: at most three options each, your recommendation first, with an honest reason and any clash with an ADR or ledger row.

After my picks, build board 2 (iPhone, colour and identity, the remaining moments), ask again, then write the ADR and the execution plan with one copy-paste kickoff per slice, each naming its model and effort. Merge the docs PR before you say you are done.

The bar: premium, calm, flawless. Best colours, best animation, best motion. One bar and a sidebar at rest, and a companion I enjoy watching. I pick, you mock.
```

## Kickoff 2: a build session (the mock session finalises this per slice)

```text
Run slice <N> from docs/ideas/<the execution plan the mock session wrote>.

Read the plan, the ADR it names and docs/ideas/2026-12-13-calm-and-fun-handoff.md ("The bar" and "Rules for building"). Open the chosen mock in the plan's outputs and match it: same spacing, same timings, same poses. One slice, one PR, behind the calmUi flag where the plan says so. Add or extend the craft gate check the slice names, attach before and after screenshots (and a recording for motion) at Mac 1440 px and iPhone 390 px, dark first. Stop at the slice's "stop here if". Update the ledger rows in the same PR.
```

Recommended engines for building (my recommendation, Luka decides):

| Work | Model and effort | Why |
|---|---|---|
| Layout slices (title bar, message bar, reply chrome, Home, sidebar) | Fable 5.2, high | Visual precision against a mock; ADR 0048 decision 13 already puts feel work on Fable 5.2 |
| Soot idle life, wait choreography, celebrations, status layer | Fable 5.2, high | Animation craft and timing |
| `calmUi` flag, control-count audit, flourish governor, character scheduler, local UX ledger | Opus 5.5, high | Logic and tests, no visual judgement; cheaper on usage |
| iPhone native top bar and sheets (SwiftUI) | Fable 5.2, high | Native feel, simulator checks |

## What Luka wants, in his words

- "We have to steal Turnstone's seamlessness and design. I love our app but it's just too much going on."
- "The UX and UI and the whole presentation of it doesn't feel premium. It's not as smooth. It's not as fun to use. It's kind of bloated."
- On Claude Code: "It doesn't show that many functionalities even though it does have them. It's literally just one bar and a left side bar. And you type. But below that there are many more features."
- On the hub: "an agent interface on crack. It has everything one engineer would wish for." No capability is removed. Things move, become contextual or become automatic.
- "Turnstone's character is so fun." He wants "fun little animations", seamlessness and smoothness on both macOS and iOS.
- For the next sessions: "premium, amazing, flawless, best colors, best animation, best motion". And: "you will be mocking and I will be selecting which choices I like the most."

## The bar

1. **At rest the app is one message bar and one sidebar**, on Mac and iPhone. Everything else is summoned, contextual or automatic.
2. **The companion (Soot) is the one status surface** and is alive: it idles, reacts, waits and celebrates.
3. **Play never costs speed or attention.** Nothing delays an action, moves text being read, or animates under typing.
4. **Every mock uses the real tokens and the real Soot art.** No placeholder greys, no stand-in mascot.
5. **It must survive the hundredth time.** Rare, varied, capped, and switchable to Quiet.

## Decisions so far (all Luka's, 2026-12-13)

| Topic | Decision |
|---|---|
| Research split | Two reports: Less on screen, Fun to use |
| Layout target | One bar and a sidebar at rest, with a staged route (the boldest option) |
| Line for fun | **Playful by default**: ambient character life, idle animation, celebration effects |
| Most bloated screens | Thread and composer, Home, sidebar and inspector |
| D01 flourish governor | Adopt |
| D03 Soot idle life (blink, glance, fidgets, sleep, cursor eyes; frozen while typing or reading) | Adopt |
| D04 wait choreography (nothing for 400 ms, truthful steps, placeholder at 3 s, one glance at 10 s) | Adopt |
| D05 finish celebration and "Welcome back" | Adopt |
| D06 Soot as the status layer; remove spinner, running badge and per-thread dots | Adopt (I had recommended parking it until the calm report landed; it has landed and agrees) |

Still open: D02 and D07 to D16 in the playful ledger, and all of CU01 to CU23 in the calm ledger. The hub's decision cards for the calm report may still be waiting in the thread.

### Clashes the new ADR must settle

- **Playful by default** reverses `pr-2026-004` ("no decorative animation"), ADR 0048's "motion confirms, never decorates", and ADR 0049 (no effect pieces, the companion sits still on long runs). The new ADR amends 0048 and 0049. Then propose a `core.md` edit for `pr-2026-004`; Luka accepts it, the agent never edits `core.md` itself.
- **One bar and a sidebar** reopens ADR 0048 decisions 5 (inspector cards), 8 (iPhone Home root), 9 (status slot, rows U05 and U06) and 12 (menu bar Needs you).
- **Sound.** The playful report wants "needs you" and "done" on when the app is unfocused (D14). ADR 0048 decision 12 has all sounds off by default.
- **`pr-2026-004` falsifier:** "real use shows he misses information a denser view would have hidden." The calm report's answer is a `calmUi` toggle kept for 14 days and a local event log. Keep both.
- **Name clash:** `apps/web/src/motion/governor.ts` already exports `installMotionGovernor`, and `companionPolicy.ts` already rate-limits pills. The flourish governor (D01) extends these; it is not a third system.

## The two reports

| Report | Where | Ledger |
|---|---|---|
| Calm default surface ("One Bar and a Sidebar at Rest") | Staged: `.hub/research/2026-12-13-calm-default-surface-f49a96/2026-12-13-ux-calm-default-surface/`. On `main` after its docs PR: `docs/research/2026-12-13-ux-calm-default-surface/` | `CU01` to `CU23`, parsed by the hub |
| Playful delight and motion | Staged: `.hub/research/2026-12-13-playful-delight-motion-6383d5/2026-12-13-ux-playful-delight-motion/`. On `main` after PR #257: `docs/research/2026-12-13-ux-playful-delight-motion/` | `D01` to `D16`, drafted by hand: the report has no claims table. The run note says Luka ran it by hand in another engine and the file was added as is |

### Read these sections, skip the rest

Calm report:
- "Control and card disposition for your app": one row per control with its outcome. This is the source for every layout mock.
- "Target resting state wireframes": Mac thread 18 controls (from 47), Mac Home 14 (from 40), iPhone thread 9 (from 24), iPhone Home 6 (from 17).
- "Proposed control budgets, findability, and safe staging".
- "Decisions for the owner": six choices. They become question cards in the mock session:
  1. Mac message bar with 5 controls (one combined `Engine · Model` pill) or 4 (tucked into `+`).
  2. iPhone Home: a centred message bar with a Needs you strip, or a threads list.
  3. Launch: restore the last thread, or always open a centred Home.
  4. Mac search: `⌘K` only, or one magnifier icon in the sidebar.
  5. Quota warning at 80% or 70%.
  6. Status surface when the companion is Quiet or Off: a plain one-line capsule in the same slot.
- "Recommendations": ten slices. The first five fit days 1 to 5: (1) a `calmUi` flag plus an automated control-count audit, (2) title bar from 9 controls to 2, (3) message bar from 8 to 5 with one status surface, (4) reply chrome from 6 to 2, (5) Home becomes a centred message bar plus one Inbox. Then: sidebar from 21 to 9, iPhone top bars, a better `⌘K`, a local `ui_events` log, budgets in CI and removing the old layout after 14 clean days.

Playful report:
- "Motion storyboard, moment by moment": one row per moment with trigger, movement, timing, haptic, sound, Reduce Motion version and cap.
- "Character behaviour spec": states, idle loops at 8 frames per second, hard freezes, effects, placement, pixel-art craft, performance.
- "Signature moments": Welcome back, Raised hand everywhere, Flag plant, First word.
- "Sound and haptic set" and "Decisions for the owner" (ten choices).
- "Recommendations": twelve slices; 1 to 5 are the first five days.

### Facts worth carrying

- Turnstone 0.7.0 (27 September 2026) made its agents "Pebbles": one character per agent, gestures that show what the agent is doing (a raised hand for approval requests), and outfits (a crown is one). Confirmed in its changelog. Nobody has measured their timings; the report advises Luka to watch the app before any specific behaviour is copied.
- Evidence for play is thin. The one company number is Duolingo's: milestone animations raised 7-day retention of new learners by 1.7%. No study shows a mascot helps a pro tool. The report's honest test: alternate weeks with play on and Quiet, rate each day 1 to 5, read the annoyance log on day 5 and day 30.
- Where the two reports meet: one status surface on the top edge of the message bar. Soot's pose plus one truthful label when the companion is on, a plain text capsule when it is Quiet or Off. Five indicators show one running turn today.
- Not verified by anyone here: the reports' citations (apart from the Turnstone changelog), and whether any ledger row matches the code. The playful report marks eight of its benchmark rows as unverified itself.

## Measured baseline (2026-12-13)

Clickable controls visible at rest, counted in a throwaway QA hub with sample data, dark theme. Screenshots are in this thread's Outputs (`baseline-*.png`).

| Screen | Today | Calm report's target |
|---|---|---|
| Mac thread, 1440 px | 47 (sidebar 21, title bar 9, composer 8, last reply 6, other 3) | 18 |
| Mac Home, 1440 px | 40 (sidebar 21, title bar 6, page 13) | 14 |
| iPhone thread, 390 px, web layout | 24 | 9 |
| iPhone Home, 390 px, web layout | 17 | 6 |

How it was counted, so a build session can turn it into the craft check:

```bash
npm ci   # a fresh worktree has no node_modules
node ops/qa/shots.mjs --out <dir> --widths 1440,390 --themes dark --auto-runs --no-fail --script <counting script>
```

The counting script is a QA kit script (`export default async ({ page, width, shot }) => {}`) that runs this in the page and saves the result. It counts each visible, uncovered control once and groups it by region:

```js
const sel = 'button, a[href], input, textarea, select, summary, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], [role="link"], [role="checkbox"], [role="radio"]';
// skip: nested inside another counted button or link; smaller than 2 px; outside the viewport;
// visibility hidden, display none or opacity under 0.05; covered (elementFromPoint at its centre is not it).
// region: [role="dialog"] → dialog; aside → sidebar; a form holding a textarea → composer;
// article[data-message-id] → message; header → header; footer → footer; else main.
```

Open the sample thread with `openSampleThread(page, width)` from `ops/qa/openThread.mjs`. Run the QA kit with the hub session's Grok and research variables unset (`env -u GROK_BOT_WEBHOOK_AUTH_HEADER -u GROK_BOT_WEBHOOK_URL_GROK_PM -u HUB_GROK_RESEARCH ...`).

## The mock plan

### Board 1 (first round): the Mac thread, status and life

One HTML file. Each section shows two or three options side by side or behind tabs, labelled A, B, C to match the question cards.

1. **Resting state, Mac thread.** Today (47 controls) against two targets, each with its control count shown:
   - A, "One bar": sidebar with new thread, projects and threads only; empty title bar; reply shows prose and one quiet line; message bar is `+`, field, dictate, send. About 14 controls.
   - B, the report's wireframe: title menu and inspector toggle in the title bar, an `Engine · Model` pill in the bar, Copy and More on the newest reply. 18 controls.
2. **Where Soot's status lives while an agent runs** (animated, cycling working, needs you, done, failed):
   - A, on the bar's top edge with the label beside it.
   - B, a small floating island above the bar.
   - C, inside the bar, with the label as the field's placeholder while a run works.
3. **Sidebar thread rows:** today's dots against 16 px mini Soot sprites.
4. **Idle life, live:** Still (today), Gentle (blink, glance, sleep), Lively (adds the fidget pool and cursor eyes). Include a text field so Luka can see the freeze while typing, and a "speed up time" switch, since fidgets come every 2 to 4 minutes.
5. **The wait:** press Send and watch the real timeline: nothing for 400 ms, thinking pose, a placeholder at 3 s (A ribbed line, B soft skeleton lines, C label only), one glance at 10 s, streamed words, a quiet nod at the end.
6. **Finish and Welcome back:** A hop plus a summary card, B hop plus sparkles, C a nod only. Each with a replay button.

### Board 2 (second round)

- Mac Home as a centred message bar, and the Inbox.
- iPhone thread and iPhone Home at 390 pt, including the Live Activity and Dynamic Island poses.
- Colour and identity: Soot's accessory tint per engine (D13), outfits and seasonal looks (D11), and whether the iris accent stays as is. Luka asked for "best colors"; show options on the real tokens before proposing any change to them.
- Remaining moments: send and attach (shared element), Raised hand everywhere (D08), Flag plant (D09), the sound and haptic set (D14, described, with audio if cheap).

### How to build a mock (facts already checked)

- **Outputs render in an iframe with `sandbox="allow-scripts"`** (`apps/web/src/components/OutputPreviewModal.tsx`). Scripts run. There is no same-origin access, so no `localStorage`, no fetching local files and no external assets. Inline everything in one HTML file.
- **Soot's art is code.** `design/mascot/v2/soot.mjs` exports `soot({ a, b, tufts, hands, eyes, eyeDx, eyeDy, lift, fuzz })`, which returns 32 rows of letters, plus `SOOT32` (ready poses), `INK32` (palette: body `#4b4b54`, shade `#383840`, light `#62626c`, lilac eyes `#b3b1fc` and `#8f8de6`, amber `#fdbe45` and `#e09a1f`, dim `#97979e` and `#77777e`), `drawSoot32` and `RIG_POSES`. Copy the function into the mock so the art is exact.
  - `hands`: low, step, rest, wave1, wave2, cheer. `eyes`: open, half, blink, happy, flat. `tufts`: up, droop. Bodies: core (default), sit (`a: 13.5, b: 8.5`), slump (`a: 14, b: 7.5`).
  - New poses for fidgets come from the same parameters (eye offsets, `lift`, a one-pixel squash by changing `a` and `b`, an x offset when drawing). Give the canvas headroom for hops and particles.
  - The 16-grid sprites for sidebar rows are in `design/mascot/v2/explore/sprites.js` (`A_STAND`, `A_SIT`, `A_SLUMP`). Never scale pixel art by a fraction.
- **Animate the character at 8 frames per second** on a timer, whole pixels only, as the playful report specifies. Drive every Soot and every timeline from one virtual clock so a speed switch works.
- **Tokens (dark), from `apps/web/src/styles.css`:** sidebar `oklch(16% 0.006 285)`, canvas `oklch(19% 0.006 285)`, raised `oklch(22.5% 0.007 285)`, hover `oklch(25.5% 0.008 285)`, selected `oklch(28.5% 0.009 285)`, hairline `oklch(100% 0 0 / 0.07)`, text `oklch(94% 0.004 285)`, text 2 `oklch(77.5% 0.008 285)`, text 3 `oklch(68% 0.01 285)`, accent `oklch(55.5% 0.15 282)`, accent text `oklch(79% 0.105 285)`, attention `oklch(84% 0.15 80)`, danger `oklch(64% 0.19 25)`, success `oklch(65% 0.14 155)`. Type: system font; 11, 12, 13 and 15 px. Radii 4, 6, 8, 12, 16 px. Motion: press 100 ms, release 200 ms, appear 300 ms with bounce 0.1, prose fade 150 ms, hop bounce 0.3.
- **Mock windows:** draw at a fixed design size (for example 1200 by 740) and scale the whole window to the container with a transform, so the board also reads on the iPhone.
- **Check before showing:** open the file in headless Chrome with `ops/qa/cdp.mjs` (`findChrome`, `launchChrome`, `connect`, then `page.setViewport`, `page.goto`, `page.screenshot`) at 1440 and 390 px wide, and look at the screenshots.
- **The app's own pieces, for reference:** `apps/web/src/components/LivingBuddy.tsx`, `apps/web/src/utils/companionPolicy.ts`, `apps/web/src/utils/companionEvents.ts`, `apps/web/src/mascot/rig/`, `apps/web/src/motion/tokens.ts`, `apps/web/src/components/thread/WaitingLine.tsx`, `apps/web/src/components/thread/RunFooter.tsx`, `apps/web/src/components/SidebarThreadList.tsx`, `apps/web/src/components/HomeStatusLists.tsx`, `docs/ui-spec.md`.

## Rules for the mock session

- Read first: this file, the report sections named above, ADR 0048, ADR 0049 and both ledgers. Do not research again.
- Every question to Luka is a clickable card: at most three options, the recommended one first, an honest reason, and any clash with an ADR or ledger row named. Number the first card one and wait for his real answer.
- Mock, do not describe. If an option cannot be shown moving, it is not ready to ask about.
- Keep usage low: one HTML file per round, at most two rounds, one screenshot check per file. No app code.
- What the session must leave on `main`, in one docs PR: an ADR (next free number, 0066 on 2026-12-13) that amends 0048 and 0049; an execution plan in `docs/ideas/` with one copy-paste kickoff per slice, each with model, effort, checks and a "stop here if"; ledger rows updated for both reports; `STATE.md`.
- Suggested slice order for the plan, to be confirmed against Luka's picks: the `calmUi` flag and control-count audit (CU slice 1) and the flourish governor (D01) first, because every later slice is measured by them. Then title bar, message bar with the one status surface (this is where D06 and the calm report's slice 3 become one slice), reply chrome, the character scheduler (D02), idle life (D03), the wait (D04), finish and Welcome back (D05), Home, sidebar, iPhone.

## Rules for building

- One slice per session and per PR, with a "stop here if". Layout changes sit behind `calmUi` until 14 clean days have passed.
- No capability is deleted. Every tucked control keeps a keyboard route and stays reachable with VoiceOver (WCAG 2.2 AA).
- These must never be hidden: an agent waiting for Luka, an agent failing, quota or money being spent, changes to his code.
- Every flourish goes through the governor. Nothing animates while he types, scrolls or selects, or when the window is hidden or unfocused. Every ambient burst ends within 5 seconds. Reduce Motion gets still poses that carry the same information.
- Guardrails are code, not intentions: the control budget and the flourish caps become `npm run craft` checks.
- Proof per slice: before and after screenshots at Mac 1440 px and iPhone 390 px, dark first, plus a recording for motion; the five checks; open the screenshots before believing a pass.
- Still out of bounds: paid tools or assets, streaks or guilt mechanics (D15), jokes in errors, anything that replaces a true status with flavour text.

## Leftovers from this session

- PR #257 (the playful report's docs PR, opened by the hub) had auto-merge on and was waiting for its check when this was written.
- The calm report was staged but not yet filed on `main`.
- No mock file exists. An earlier turn planned the boards above and wrote nothing.
