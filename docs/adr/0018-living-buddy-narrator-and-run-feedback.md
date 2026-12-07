# 0018. Living buddy, plain-language narrator and run feedback

- Date: 2026-12-07
- Status: Accepted, built (PRs #17, #18, #19)
- Deciders: Luka (16 interactive answers), Claude Code (options, recommendations)
- Amends: ADR 0009 (Distill entry point), ADR 0010 (mascot placement, `/btw` trigger, PNG drop-in), ADR 0016 (renderer tiers), ADR 0017 (`/btw` lives inside the new card)
- Build prompt: [`docs/ideas/2026-12-07-living-buddy-feedback-ux-execution-prompt.md`](../ideas/2026-12-07-living-buddy-feedback-ux-execution-prompt.md)

## Context

While an agent works, the only sure sign of life is the elapsed timer. The pixel buddy (ADR 0016) appears as a 26 px button beside the activity line and as a pill dock that shows only when you scroll away, so most of its 8 moods are rarely seen. Its lines (`deriveMascotMood`) are short and technical ("running a CLI command", "patching App.tsx"). Luka wants the agents' technical work to read as plain, friendly language, through a bigger buddy that lives on its own and is easy to click.

Other gaps: the sidebar cannot be hidden on desktop, your own messages have no copy button, the header **Distill** button is unclear, and the mascot image-prompt pack is obsolete now that the pixel buddy is the mascot.

Premium reference: MaliRitam's `premium-ui` skill and the living-hedgehog motion spec (random blink gaps, a behaviour shuffle bag, one living loop per screen, one "in progress" signal, Reduce Motion fallbacks, no surprise sounds).

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Buddy home | **One floating buddy in the chat column**, bottom-right above the composer: 72 px while working, naps at 44 px when idle, speech bubble beside it. It replaces the 26 px activity-line button and the roaming pill dock (when another thread is running, the same buddy reports it and jumps there). |
| 2 | Narration source | **Hybrid.** An instant free line for every step from rules plus the agent's own between-step sentences, and every ~25 s or on a phase change a fast model rewrites the recent steps into one plain sentence of what and why. |
| 3 | Narrator model | **Always Gemini Flash** (the fastest Flash-class model in the real `agy models` catalog, on the active Google account). It falls back to the free lines when `agy` is unavailable or low on quota. |
| 4 | Voice | **Friendly, first person:** "I'm reading your sidebar code to see how it hides on phones." No jargon (commands described in words), calm and honest on failure, no emoji. |
| 5 | Click | **What's happening card:** the story so far (3-5 plain lines), the current step, what's next, time and files touched, then the `/btw` chips and ask box (ADR 0017 behaviour kept). |
| 6 | Buddy life | **Idle life** (breathing, random blinks, look-around, sigh; shuffle bag, never repeating) and **mood moments** (hop and burst on done, wobble on error, wave when it needs your answer, waiting loop on long tests). Every one of the 8 moods is in use. Not chosen: boop reactions, eyes following the cursor. |
| 7 | Run feedback | **Phase track** (Understanding → Planning → Changing → Checking → Done), **live file chips** (+/− lines, click opens the diff), **plan checklist** ("3 of 6" from the agent's to-do list). Not chosen: the quiet-for-a-while hint. |
| 8 | Sidebar | **Slim rail:** collapses to ~56 px with workspace icons and a tiny buddy per running thread; ⌘B toggles; remembered. Mobile keeps the drawer. |
| 9 | Live rows | **Mini buddy + live line:** mood, one plain line, elapsed; a "needs you" badge when a question waits; ✓ and an unread dot when done. |
| 10 | Distill | **Moves into the buddy's wrap-up.** The header button goes; when a session finishes, the buddy offers "Save what we learned?" and one click runs Distill and opens the review sheet. ⌘K and the Inspector keep it. Distill's job is unchanged (drafts ideas, decisions and up to 3 lessons; an approved lesson is appended to the repo's lessons file in the thread's worktree). |
| 11 | Old art pipeline | **Remove the prompt pack and the PNG drop-in:** `docs/mascot-prompts.md`, the Mascot Lab prompt section, the PNG sprite-strip tier, its drag-and-drop tester and the manifest routes. Pixel buddy only; the SVG stays as a no-canvas fallback. |
| 12 | Your messages | **Copy + Edit & resend** at the bubble's bottom-right: on hover on desktop, always visible (small) on touch, ✓ after copying. Edit & resend puts the text back in the composer. |
| 13 | Sound | **Only moments that matter:** soft sound on done, error and "needs your answer"; a system notification when a run ends while you're elsewhere. Mute stays in the header. |
| 14 | Extras | **End-of-run summary card** (what changed and why, files, checks passed, the Distill offer), **plain-word error cards** with one-click fixes, **live tab title and favicon** (working / needs you / done). Not chosen now: jump-to-latest pill, reply footer, shortcut sheet, motion audit as its own item, skeleton thread switching. |
| 15 | Delivery | **One session, three PRs**, each verified before the next: PR 1 quick wins; PR 2 living buddy, narrator and card; PR 3 run feedback and extras. |

## Consequences

- Narration spends a little Google AI Pro quota on every run, including Claude runs. The narrator runs on the server (one call per run, shared by every open client), skips when nothing new happened, and never delays the run.
- The buddy becomes the single live "in progress" signal for the open thread; the activity line in the reply keeps the step timeline but drops its own narration and timer, so nothing says "working" twice.
- `MascotSprite` loses its PNG tier and the `manifest` prop chain; tests and ADR 0010 references follow.
- Removing the header Distill button must not hurt the 2026-12-20 loop check (ADR 0014 step 6): the wrap-up offer has to be visible after real sessions.
- Built note (PR #19): real `agy` 1.5.x streams emit `read_file`, `edit_file`, and `run_command` steps without a structured todo tool, so the plan checklist activates for Claude Code `TodoWrite` runs and stays hidden for Antigravity runs.
