# Build prompt: premium iOS feel and the composer-edge buddy (Mac + iPhone)

- Date: 2026-12-07
- Author: Claude Code (from Luka's brief and 4 interactive answers)
- Status: Ready to run as one autonomous session
- Builds on: ADR 0016 (pixel buddy), ADR 0018 (living buddy, narrator, run feedback), ADR 0019 (Mac app), ADR 0022 (iPhone app)

## Luka's brief (in his words, condensed)

Make the hub as smooth as possible, with a premium iOS look, feel, UX and UI, in **both** the Mac app and the iPhone app. Move the mascot and its text somewhere better: it should be a living thing on the screen, not stuck in a corner where it blocks content. No text all the time, only when there's an update. Like Claude Code's little mascot on its status bar with funny words ("Clauding", "Moseying", "Pondering"), but connected to what the model and session are actually doing, in a short, funny way. Moving, fun and whimsical. Use MaliRitam's iOS standards for the premium look and feel. Verify it, then make it live on the Mac and the iPhone.

## Decisions (Luka's answers, 2026-12-07)

| #   | Topic        | Decision                                                                                                                                                                                                                                                                                                                                                |
| --- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Buddy home   | **Composer edge.** The buddy lives on the top edge of the composer bar: it walks, naps and works there, and its word pops up beside it. Always in view, never over the chat. The floating 72 px bottom-right buddy (ADR 0018 decision 1) goes away.                                                                                                     |
| 2   | Buddy words  | **Funny verb + tap for more.** A short whimsical verb tied to the real step ("Rummaging…" while reading files, "Tinkering…" on edits, "Poking the tests…"), plus the elapsed time. It shows for a few seconds on each real change, then fades; tap the buddy for the plain-language sentence and the What's happening card (ADR 0018 decision 5 stays). |
| 3   | Polish scope | **Whole app, both shells.** The whole hub UI (shared by Mac and iPhone: type, spacing, motion, haptics, sheets, composer, thread list), plus the native shells: iPhone (safe areas, keyboard, haptics, pull to refresh) and Mac (title bar, window). Several PRs.                                                                                       |
| 4   | Go live      | **Live + push and open PRs.** Verify everything, rebuild and restart the Mac app, install the iPhone app over the cable, and push the branch and open the PRs for Luka to merge.                                                                                                                                                                        |

Record these as **ADR 0023** (amending ADR 0018 decisions 1 and 4, and ADR 0016 where placement changes) in the first PR.

## Read first

1. This repo: `AGENTS.md`, `CLAUDE.md`, `STATE.md`, ADR 0016, 0018, 0019, 0021, 0022, `docs/iphone-app.md`, `docs/ui-spec.md`.
2. MaliRitam's premium standards (read-only, another repo at `~/Desktop/MaliRitam`; adapt them, don't copy its baby-app specifics such as Serbian copy, Night Calm hours or hedgehog art):
   - `.agents/skills/premium-ui/SKILL.md` and its `references/` (Raroque method, Anti-AI checklist, motion/haptic spec template, 1 to 5 review rubric)
   - `.agents/skills/swiftui-pro/SKILL.md` and `references/` (design, views, accessibility, performance)
   - `ios/DECISIONS.md` ADR-024 (Calm Premium) and ADR-025 (Tactile & Canvas Craft v4) for the numbers: spring tokens, bounce limits, spacing scale, concentric radii, tap targets, type rules
   - `design/mascot/README.md` and `design/mascot/motion/VARIANTS.md` (living-mascot motion: blink gaps, shuffle bag, one living loop per screen, Reduce Motion)
3. Today's code: `apps/web/src/components/LivingBuddy.tsx`, `MascotSprite.tsx`, `WhatsHappeningCard.tsx`, `PhaseTrack.tsx`, `apps/web/src/utils/mascot.ts`, `runPhases.ts`, `streamReducer.ts`, `apps/server/src/narrator.ts`, the composer in `apps/web/src/App.tsx`, `apps/mac/Sources/main.swift`, `apps/ios/`.

## What to build

### A. Composer-edge buddy (the living thing)

- The pixel buddy sits on the **top edge of the composer card** (desktop and phone), small (about 28 to 36 px tall), feet on the edge. It is the single "in progress" signal (ADR 0018), so nothing else says "working" twice.
- **Movement:** it walks along the edge while a run works (short walks with pauses, never constant motion), naps at one end when idle, hops on done, wobbles on error, waves when a question waits for Luka. Keep the ADR 0018 idle life (breathing, random blink gaps, look-around; shuffle bag, never repeating) and the 8 moods. One living loop at a time; nothing moves under the user's cursor or thumb while they type (it steps aside or freezes while the composer is focused and the user is typing).
- **Words:** a small pill beside the buddy shows **one whimsical verb + elapsed time** ("Rummaging… 12s"). It appears only on a real change (step kind changes, phase change, done, error, needs you, a long-running step crossing ~20 s), stays about 3 to 4 s, then fades to just the buddy (the timer can stay as small monospaced digits). No text when idle.
- **Verbs tied to reality.** Map the actual stream step and phase to verb pools, picked with a no-repeat shuffle bag inside each pool, e.g.:
  - reading/searching files: Rummaging, Sniffing around, Leafing through, Peeking
  - thinking/planning (no tool yet, or plan/todo updates): Pondering, Mulling, Noodling, Scheming (nicely)
  - editing files: Tinkering, Whittling, Nudging pixels (UI files), Darning
  - running commands: Fiddling, Cranking
  - running tests/typecheck/lint/build: Poking the tests, Crossing fingers, Squinting at types (typecheck)
  - git/commits: Tidying the desk, Stamping
  - web fetch/search: Asking around, Wandering the web
  - waiting on Luka: Waiting on you
  - done: Ta-da / Done; error: Untangling / Oops (calm, honest, no blame)
  - Add a light agent/model flavour where it's true (e.g. Claude vs Antigravity, a long thinking phase at high effort: "Deep-pondering"). Keep it short, warm, never cringe, no emoji. Put the pools in one small module (`apps/web/src/utils/buddyVerbs.ts`) with tests: every step kind maps to a pool, no immediate repeats, deterministic in tests.
- **Tap/click the buddy** opens the What's happening card (plain-language narrator sentence, story so far, phase track, files, `/btw`), as today. Long-press on iPhone does the same with a haptic.
- **Other threads running:** the sidebar's live rows keep their mini buddy (ADR 0018 decision 9). The composer buddy shows only the open thread.
- **Accessibility:** buddy `aria-hidden`; the verb pill is not announced on every change (one polite live region for phase changes and done/error only); Reduce Motion: no walking, cross-fade moods, verbs still update.

### B. Premium look and feel (shared web UI, used by both apps)

Apply the MaliRitam premium-ui method to the hub, adapted for a calm developer tool:

- **Raroque method:** reference first, build the structural 60%, then refine the last 40% section by section (composer, message list, thread sidebar, sheets/menus, header, empty states, error cards, saved-recordings menu, Tidy-up bar). Ask "Can I do this better?" on each.
- **Tokens:** one spacing scale (4/8/12/16/20/24/32), concentric radii (outer card > inner controls, capsules for chips/pills), SF-style type (system UI stack; rounded variant only for numbers/hero where it helps), max two weights + one hero per screen, `tabular-nums` for timers and counts, hairline borders over card soup.
- **Motion:** named spring/ease tokens (no bouncy defaults: bounce ≤ 0.35, routine selection 0 bounce), explicit transitions for sheets, menus, message arrival, composer growth, buddy moods; no layout jumps; everything honours `prefers-reduced-motion`.
- **Touch:** ≥ 44 pt tap targets on phone, press-in states, no hover-only controls on touch, swipe-to-close sheets where natural, no 300 ms delays, `overscroll-behavior` and safe-area insets right, no accidental zoom on inputs.
- **Anti-AI checklist:** no purple/indigo gradients, no gradient text, no glass on scrolling content, no card soup, no layout-jumping banners, SF-Symbols-like icon discipline (lucide is fine; consistent stroke and size per context).
- Keep the Quiet Studio identity (ADR 0004) and dark mode; check both light and dark.

### C. Native shells

- **iPhone (`apps/ios`):** native haptics through the bridge (light impact on send, selection on menus, success on done, warning on error; a single on/off in the app's Settings), keyboard handling (composer above the keyboard with no jump; web view resizes, not scrolls), safe areas (Dynamic Island, home indicator), pull to refresh only at the top of the thread list, status bar style following light/dark, no rubber-band bounce on fixed chrome, launch screen matching the app background (no white flash in dark mode). Expose a `lukaHaptics` (or extend `lukaVoice` into a general `lukaApp`) bridge; the page uses it only when present, `navigator.vibrate` never.
- **Mac (`apps/mac`):** proper title bar (transparent/unified with the app background, traffic lights not overlapping UI, drag region), window size and position remembered, background matching the page in light/dark (no white flash), standard keyboard shortcuts and menu items working (⌘R reload, ⌘, settings if any). Rebuild with `npm run build:mac` (installs to `/Applications/Luka Hub.app`).

## Delivery

- Work in your own worktree on a `feat/<slug>` branch cut from `feat/iphone-app` (it holds the iPhone app; not merged yet). Conventional Commits, small logical commits, no Co-Authored-By trailer (the nebguard hook blocks it), run named tests for staged files before each commit (`npx vitest run <files>` or `npx vitest related <files> --run`), chain `git branch --show-current &&` before `git commit`.
- Suggested PRs, each verified before the next: **PR 1** ADR 0023 + composer-edge buddy + verbs; **PR 2** premium pass on the shared web UI; **PR 3** native shells (iPhone + Mac). If one session can't finish all three cleanly, ship PR 1 and 2 complete rather than three half-done.
- Before every push: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `xcodebuild -project apps/ios/LukaHub.xcodeproj -scheme LukaHub -sdk iphonesimulator build` when `apps/ios` changed.

## Verify (yourself, with proof)

- Run a scratch hub from your worktree build on a spare port with `HUB_DIR`/`BRAIN_DIR`/`PROJECTS_ROOT` in your scratchpad (never the live `.hub/`).
- Browser: desktop (1440 px) and phone (375 px), light and dark, reduced motion on and off. Drive a real or replayed run so the buddy goes through reading → editing → tests → done and error; screenshot each mood and verb pill; check nothing overlaps the composer text, send button or messages, and the pill disappears after a few seconds.
- iPhone Simulator (iPhone 17): app launch, buddy on the composer edge, keyboard up/down with no jump, haptics bridge calls logged, sheets, safe areas, dark mode, the native recorder still works (ADR 0022 flow).
- Mac app: rebuilt, title bar, no white flash, page renders.
- Score each screen with the premium-ui 1 to 5 rubric in the PR body; anything below 4 gets another pass.

## Go live (Luka asked for it)

1. **Mac:** the Luka Hub Mac app runs the server from the main checkout `~/Desktop/luka-ai-hub` (branch `feat/native-mac-app`, with uncommitted work). Do **not** touch that checkout's sources or git state. Instead: back up its `apps/web/dist`, `apps/server/dist` and `packages/core/dist` to your scratchpad, copy your built `dist` folders over them (its server/core sources match this branch's base; check with `cmp` first, and if your server or core changes differ, copying their `dist` is what makes them live), rebuild the Mac app with `npm run build:mac` if `apps/mac` changed, then quit and reopen Luka Hub (`osascript -e 'quit app "Luka Hub"'`, `open -a "/Applications/Luka Hub.app"`). Check `http://127.0.0.1:3001` and `https://lukas-macbook-air.tail4850c4.ts.net` answer 200 and serve your page.
2. **iPhone:** Luka's iPhone 17 Pro Max (`xcrun devicectl list devices`, name "luka") is on the cable. Build for the device with the personal team `T6C984AD64` from `project.yml` (`-allowProvisioningUpdates`; Luka last installed it from Xcode with that team), install with `xcrun devicectl device install app --device <id> <app>`, launch it, and confirm with `xcrun devicectl device info processes`. Same bundle id, so it doesn't use another of the 3 free-profile slots. If signing fails, report the exact error and the team Xcode shows; don't change signing blindly.
3. **PRs:** push your branch and open the PRs (template in `.github/`), `gh` as `kljajic-luka`, end PR bodies with the attribution line the app gives you. Your branch sits on `feat/iphone-app`, which Luka hasn't pushed yet (he's testing it on a walk): before pushing, ask him once in this session whether to push `feat/iphone-app` too and stack your PRs on it, or wait. Never push `main`, never force-push, never merge.

## Done means

- The buddy lives on the composer edge on Mac and iPhone, walks/naps/reacts, shows one funny step-true verb only on real changes, and never covers content; tap opens the card.
- The shared UI and both native shells pass the premium-ui rubric at ≥ 4 on every screen you touched, light and dark, with reduced motion respected.
- typecheck, lint, tests, build and the iOS Simulator build pass; screenshots in the PR bodies.
- Live: the Mac app serves the new UI, the iPhone app is reinstalled and running it.
- ADR 0023 written, `STATE.md` updated (Done / In flight / Next / Open questions), PRs open.
- Report: PR links first, then what's live, what was verified, and what wasn't (e.g. real haptics feel on the device).
