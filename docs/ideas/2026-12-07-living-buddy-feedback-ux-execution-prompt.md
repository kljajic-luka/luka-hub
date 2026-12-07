# Build prompt: living buddy, plain-language narrator and run feedback

- Date: 2026-12-07
- Author: Claude Code (brainstorm with Luka, 16 answers)
- Decisions: [ADR 0018](../adr/0018-living-buddy-narrator-and-run-feedback.md)
- Use: paste everything below the line into a new Claude Code session in `~/Desktop/luka-ai-hub` (personal profile, `CLAUDE_CONFIG_DIR=~/.claude-personal`).

---

You are building ADR 0018 in the Luka AI Hub (`~/Desktop/luka-ai-hub`). Read `AGENTS.md`, `CLAUDE.md`, `STATE.md` and `docs/adr/0018-living-buddy-narrator-and-run-feedback.md` first. ADR 0018 holds Luka's decisions; this prompt says how to build and check them. If the code shows a decision can't work as written, stop and ask Luka with one interactive question (recommended option first); never quietly change a decision.

## Goal

While Claude Code or Antigravity works, Luka should always understand, in plain friendly words, what the agent is doing, why, and how far it is, through one living pixel buddy that is bigger, easy to click and uses all 8 moods. The hub should feel calm, smooth and premium: nothing jumps, nothing says "working" twice, nothing surprises.

## Ground rules

- Personal accounts only (AGENTS.md rules 4 and 8). Never the HireAI Claude login or GitHub.
- Never commit on `main`. Three branches, three PRs, in order (below). Conventional Commits, small logical commits, each ending with the attribution line from your system reminder.
- Before every push: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, all green. Luka approved pushing these three branches and opening their PRs (2026-12-07 brainstorm). Merging is his: never merge, never enable auto-merge.
- Stack the PRs: PR 2 targets PR 1's branch, PR 3 targets PR 2's. If an earlier PR is merged first, rebase the next one onto `main`.
- Never touch the live hub on `127.0.0.1:3001` or the live `.hub/` folder. Test on a throwaway server (port 3011 or 3055, scratch `.hub`), as earlier sessions did.
- No em dashes or en dashes in prose you write (docs, comments, commit and PR text). Ranges use a hyphen.
- When something is a decision for Luka, ask one interactive question with the recommended option first. Don't end with a to-do list for him.

## Premium bar (from MaliRitam's `premium-ui` skill and living-hedgehog spec)

Read `~/Desktop/MaliRitam/.agents/skills/premium-ui/SKILL.md` and `~/Desktop/MaliRitam/docs/design/2026-12-05-living-hedgehog-motion-spec.md` (sections 3-4 and 6) once. Adapted to the web:

1. **One living loop per screen.** Only the floating buddy animates fully. Sidebar mini buddies play their mood loop at a low frame rate with no idle behaviours, and the row of the thread already on screen shows a still pose.
2. **One "in progress" signal.** For the open thread, the buddy bubble carries the live line and the timer. The activity line inside the reply keeps the step timeline and phase track but drops its own narration and timer.
3. **Live digits never jitter.** `tabular-nums`, a fixed-width slot, never sharing a row with text whose width changes; no per-second animation.
4. **Motion tokens.** Define them once in CSS (`--ease-out`, `--spring-soft`, durations): press 80 ms scale 0.97; select and small moves 180-220 ms; bubble text change 160-180 ms crossfade with a 4-6 px rise; size change 72 ↔ 44 px 280 ms; springs with bounce at most 0.35 (default about 0.15). No generic fade-and-slide on every element, no replays on every re-render.
5. **Never one-shot an animation.** For each moment write numbered sub-steps (trigger, state change, curve, sound, Reduce Motion fallback) in the PR's motion table, then build and check them one at a time.
6. **Reduce Motion:** buddy shows the static pose per state (ADR 0016 already does), bubbles swap instantly or crossfade 160 ms, rail collapses instantly, no hops or bursts.
7. **Randomness that feels alive, not busy:** blink gaps 4-9 s with 1 in 8 a 12-16 s pause and 1 in 8 a double blink; idle behaviours from a shuffle bag (no repeat until the bag is empty) every 6-14 s; the buddy is often still.
8. **Sound and haptics never surprise:** sound only on done, error and needs-your-answer, landing on the same frame as its visual cause; nothing on routine steps.
9. **Anti-AI look:** no purple gradient backgrounds or gradient text, no glass blobs, no card soup, no layout-shifting banners. Keep the Quiet Studio tokens already in `styles.css`.
10. **Both themes.** Check every surface in light and dark before calling it done.
11. **Accessibility:** the narration region is `aria-live="polite"` and throttled (at most one announcement per ~8 s); every control reachable by keyboard with a visible focus ring; buddy art `aria-hidden`, its button labelled ("What's happening"); hit targets at least 32 px desktop and 44 px touch.
12. **Performance:** the buddy pauses when the tab is hidden or it is off screen (ADR 0016 renderer already does); no `requestAnimationFrame` loop added; no extra React re-render per tick beyond the timer leaf.

## Where things are today

- Mood and lines: `apps/web/src/utils/mascot.ts` (`deriveMascotMood`, `MASCOT_STATES`, `MASCOT_PROMPT_PACK`, `DEFAULT_MASCOT_MANIFEST`).
- Rig and renderer: `apps/web/src/mascot/` (`PixelBuddyCanvas.tsx`, `rig/motion.ts`, `rig/pose.ts`, `rig/renderer.ts`), adapter and 700 ms dwell in `apps/web/src/utils/mascotRig.ts`, tiers in `apps/web/src/components/MascotSprite.tsx` (pixel rig → PNG strip → SVG).
- Activity line with the 26 px buddy and timer: `apps/web/src/components/ThinkingActivityPanel.tsx`.
- Roaming pill dock: `apps/web/src/components/RoamingMascotDock.tsx`, wired in `App.tsx` `renderRoamingDock` (about line 2302).
- `/btw`: `apps/web/src/components/MascotBtwPopover.tsx`, `apps/web/src/utils/btwHistory.ts`, server `apps/server/src/btw.ts` (`classifyTool`, `summarizeCommand`, `describeStep`, `buildBtwSteps`, `resolveFastBtwModel`, `friendlyBtwError`, `extractRunActivitySnapshot`).
- Activity events: `AgentActivityItem` in `apps/web/src/types.ts` (`kind: thinking | tool`, `title`, `detail`, `status`, `durationMs`, `outputPreview`), produced by `packages/core` `claudeCodeAdapter.ts` and `antigravityAdapter.ts`, folded by `apps/web/src/utils/streamReducer.ts`.
- Sidebar: `apps/web/src/components/WorkspaceSidebar.tsx` (running indicators from `activeRuns`); desktop `<aside>` at `App.tsx` about line 2474, mobile drawer about line 2981.
- User bubble: `apps/web/src/components/MessageList.tsx` around line 174 (no actions); assistant actions around line 459 (`onCopyText`, `copyToClipboard`).
- Distill: header button `App.tsx` about line 2550; `DistillReviewSheet.tsx`; ⌘K entry in `CommandPalette.tsx`; Inspector entry; server `apps/server/src/distill.ts` (`distillThread`).
- Sounds: `apps/web/src/utils/feedback.ts` (`playSound`, `isSoundEnabled`), header mute.
- Diff and git: `DiffDrawer.tsx`, live `git_dirty` and `context` SSE events.
- Mascot Lab: `MascotLabModal.tsx` (`⌘K` or `?lab=mascot`).

## PR 1: quick wins (`feat/ux-quick-wins`)

1. **Copy + Edit & resend on your messages.** Bottom-right of each user bubble, under or overlapping its corner without moving the layout: Copy (✓ for 1.5 s after) and Edit & resend (puts the text in the composer, focuses it, cursor at the end; never deletes history). Hover-reveal on desktop (`@media (hover: hover)`), always visible and small on touch. Keyboard reachable. Reuse `copyToClipboard`.
2. **Sidebar slim rail.** ⌘B (and a « / » button) collapses the desktop sidebar to about 56 px: home, workspace initials or icons, a tiny buddy for each running thread (mood still for now; PR 3 makes it live), ✓ and unread dot for finished ones, ⌘K and theme at the bottom. Hover or focus on an item shows a tooltip with the full name. Width animates 220 ms (instant under Reduce Motion). Remember the choice in `localStorage`. Mobile keeps its drawer. The thread column must not jump while the rail animates (animate width on the aside only, content uses `min-width: 0`).
3. **Distill out of the header.** Remove the header button and its badge. Keep ⌘K and the Inspector entries. Show the pending review count in the Inspector (and in ⌘K) instead. The buddy wrap-up offer comes in PR 3; until then nothing else changes.
4. **Remove the old mascot-art pipeline.** Delete `docs/mascot-prompts.md`, `MASCOT_PROMPT_PACK`, the Mascot Lab prompt section, the PNG strip tier in `MascotSprite`, the Lab's drag-and-drop strip tester and "Reload assets from disk", `apps/web/public/mascot/manifest.json`, the routes `GET /api/mascot/manifest` and `GET /mascot/:filename`, and the `manifest` prop chain (`MascotManifest*` types, `api.ts`, `App.tsx`). Keep the pixel rig and the SVG fallback. Fix the tests (`apps/web/test/mascot.test.ts`, `apps/server/test/btw.test.ts`) and the references in ADR 0010, ADR 0016 and `STATE.md` (add "superseded by ADR 0018" notes; don't rewrite history).
5. Tests: rail persistence and ⌘B; the user-message actions render and fire; no remaining PNG-tier references (`grep`).

## PR 2: the living buddy (`feat/living-buddy-narrator`)

1. **`<LivingBuddy />`**, one instance in the thread column, bottom-right above the composer (respect the safe area and the composer's height; the message list gets bottom padding so the buddy never covers the last line of text).
   - Sizes: 72 px working, 44 px napping when the open thread is idle and nothing else runs; 52 px on screens under 640 px wide.
   - Speech bubble beside it (above it on narrow screens), max ~2 lines, ~90 characters, with the elapsed timer in its own fixed slot.
   - It replaces the 26 px activity-line button and `RoamingMascotDock`. When the open thread is idle but another thread is running, the buddy says so ("Over in Rhythm I'm running the tests") and a click on the line jumps there. When a finished run's reply is off screen, the bubble offers "Done, take a look ↓".
   - When the open thread waits on your answer (question cards pending), it waves and says "I need your pick on 2 questions" with a jump to them.
2. **All 8 moods in use**, mapped from the live run: thinking (thinking events, planning), searching (read, search, list), typing (edit, write), terminal (commands, git, installs), waiting (tests or builds past ~15 s, waiting on Grok, needs your answer), celebrating (run finished), dizzy (error), idle (nothing running). Keep the 700 ms dwell from `mascotRig.ts`.
3. **Idle life.** Extend the rig driver with a shuffle bag of idle behaviours using layers the rig already has (blink, double blink, slow blink, gaze left / right / up, a deeper "sigh" breath, a small settle). Gaps 6-14 s while idle, 10-20 s while working (it's busy). Pure, seeded and tested like the hedgehog's director (inject clock and random).
4. **Mood moments.** Finish: a hop with the celebrate burst, then settle and nap after ~6 s. Error: a short wobble (dizzy), then stays calm. Needs you: a wave, repeating at most every 20 s. Long tests: the waiting loop. Each moment gets its row in the PR's motion table.
5. **Narrator, free layer** (client, instant). Rewrite `deriveMascotMood` lines into the first-person voice below, and use the agent's own text between tool calls (the streamed assistant text right before a tool event) when it exists: first sentence only, markdown and code stripped, "Let me" / "I'll" turned into "I'm …ing", at most ~90 characters. Coalesce bursts ("I'm reading 4 files about the sidebar"). Hold each line at least 2.5 s.
6. **Narrator, Gemini Flash layer** (server). One narrator per run inside the run manager, not per client:
   - Every ~25 s, or when the phase changes, and only if new steps arrived since the last line, call `agy` in side-question read-only mode (ADR 0017 `sideQuestion`) on the active Google account (ADR 0013, never switch accounts) with the fastest Flash-class model found in the real `agy models` catalog (extend `resolveFastBtwModel`; never guess a model id; no `--effort` on models without levels).
   - Input: Luka's request (first ~300 characters), the last ~12 steps via `buildBtwSteps`, the agent's latest between-step sentence. Output: one sentence, first person, at most ~18 words, what and why, no file paths unless they help, no commands.
   - Emit it as an SSE `narration` event (`{ runId, text, phase, at }`), saved on the run so a reopened page or the phone gets the latest line.
   - Time out after ~12 s, never retry in a loop, never block or slow the run. On failure, low quota or no `agy`, stay on the free layer and log one line.
   - Same narrator for Claude and Antigravity runs (Luka chose "Always Gemini Flash").
7. **What's happening card** (click or Enter on the buddy). A popover anchored to the buddy (sheet on mobile): header with agent icon, model and elapsed; "So far" as 3-5 plain lines (narrator lines plus done phases, ✓ / ● now / ○ next); files touched with +/−; then the existing `/btw` chips, ask box, history and Cancel (move them in from `MascotBtwPopover`, keep ADR 0017 behaviour and its tests). Esc closes, focus returns to the buddy.
8. **Mascot Lab** gets a "Living buddy" section to preview each mood moment, the idle bag (with a "fast-forward" speed) and the bubble with sample lines, so motion can be tuned without a live run.

### Voice guide (put it in `mascot.ts` as a comment and use it in the narrator prompt)

- First person, present tense, warm, plain. Say what and, when it helps, why.
- Describe commands in words: "running the tests", "checking what changed in git", "installing packages", never `npx vitest run`.
- File names only when they help, with what they are: "the sidebar code (WorkspaceSidebar.tsx)".
- Honest and calm on failure, never blaming: "That test failed. I'm looking at why."
- No emoji, no "Let me", at most one exclamation mark and only on finish.

| Mood | Example line |
|---|---|
| thinking | "I'm working out the simplest way to make the sidebar hideable." |
| searching | "I'm reading the sidebar code to see how it hides on phones." |
| typing | "I'm adding a collapse button to the sidebar." |
| terminal | "I'm checking what changed in git before I go on." |
| waiting | "The tests take a while. I'm waiting for them to finish." |
| celebrating | "Done! The sidebar now folds into a slim rail." |
| dizzy | "A build step failed. I'm reading the error to fix it." |
| idle | "Ready when you are." |

## PR 3: run feedback and extras (`feat/run-feedback`)

1. **Phase track.** A slim 5-step track (Understanding → Planning → Changing → Checking → Done) at the top of the activity block in the reply and in the What's happening card. Derive phases from `classifyTool` kinds plus thinking events (read/search → Understanding, thinking and plan or to-do tools → Planning, edits → Changing, tests/builds/lint → Checking, finished → Done). Phases may go back (Checking → Changing); show visited ones as done and the current one lit. Pure function, unit-tested on recorded Claude and Antigravity event sequences.
2. **Live file chips.** As files change (edit-tool details plus `git_dirty` events), chips appear with +/− lines; click opens `DiffDrawer` on that file. At most 5 chips, then "+N more".
3. **Plan checklist.** Parse Claude Code's `TodoWrite` tool input (`todos` with `content`, `status`, `activeForm`) into "3 of 6" with ticks; find Antigravity's equivalent in real `agy` stream output (check its tool names; if it has none, show nothing for Antigravity and say so in the PR). Use `activeForm` as a free narrator line.
4. **Sidebar live rows.** For running threads: mini buddy in its mood, one plain line (latest narrator line), elapsed; a "needs you" badge when question cards wait; ✓ and an unread dot when a run finished in a thread you haven't opened since. Same in the collapsed rail (buddy + dot, line in the tooltip).
5. **End-of-run summary card**, under the reply, for runs that changed files or took more than ~6 steps: what changed and why in 2-3 plain sentences (one more Gemini Flash call at run end, free fallback built from phases and files), files with +/−, checks passed or failed (from the last test/build/lint steps), and the buddy's **"Save what we learned?"** button that runs Distill and opens `DistillReviewSheet`. The buddy also says it once in its bubble. Offer it once per thread until new messages arrive; never when Distill already ran on the latest messages.
6. **Plain-word error cards.** Replace raw run errors with a card: what happened in one sentence (extend the `friendlyBtwError` mapping to run errors), the buddy dizzy, and one-click fixes that fit the cause: Retry, Ask the other agent, Compact (context full), Switch account (quota, ADR 0013 one-click suggestion), Continue session (interrupted run). Raw detail stays behind a "Details" toggle.
7. **Tab title and favicon.** Title shows the state of the most urgent run: "● Working · <thread>", "? Needs you · <thread>", "✓ Done · <thread>" (done clears when you view the thread). Favicon gets a small status dot drawn on a canvas copy of the icon. Respect multiple runs (most urgent wins: needs you > error > working > done).
8. **Notifications and sounds.** Soft sound only on done, error and needs-you (reuse `playSound`, respect mute). A system notification for the same three moments only when the page is hidden; ask for permission from a button in the Inspector settings, never on page load. Clicking the notification focuses the hub and opens the thread.

## Checks before each PR

1. `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` green.
2. Unit tests for every pure piece: narrator free layer and coalescing, voice rules (no commands, length cap), idle shuffle bag (seeded), phase derivation, to-do parsing, title and favicon state, rail persistence, Distill offer rules, error-card mapping.
3. Browser checks in the Claude browser pane on a throwaway hub: widths 1440 and 390, light and dark, system Reduce Motion on and off. Capture screenshots after animations settle (at least 1.2 s), and a short screen recording of one full run for PR 2 and PR 3.
4. Real runs, not only fixtures: one Claude run and one Antigravity run that read, edit and test something in a scratch repo. Confirm every mood appears, narrator lines arrive from Gemini Flash and read as plain English, the phase track and file chips follow the run, and nothing jumps (watch for layout shift around the buddy, bubble and rail).
5. Performance: with one run going and the tab visible, check the buddy's redraw rate in the Mascot Lab readout and that a hidden tab stops redraws.
6. In each PR body: what changed, the motion and sound table (surface / trigger, curve and duration, numbered sub-steps, sound, Reduce Motion fallback), screenshots (both themes, both widths), what you could not check and why, and a 1-5 self-score on motion, clarity of feedback, copy, layout, theme, accessibility, performance and consistency (every score at least 4, or fix it first).

## Done means

- Three PRs open on `kljajic-luka/luka-hub`, stacked, CI green, each with the evidence above.
- `STATE.md` updated in the 4-section format; ADR 0018 status set to "Accepted, built (PRs ...)", with any deviation Luka approved noted.
- Nothing merged; live hub untouched. If Luka wants the live hub on the new build, ask him with one question after the PRs are up.
