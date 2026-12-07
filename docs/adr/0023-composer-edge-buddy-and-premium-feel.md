# 0023. Composer-edge buddy and a premium iOS feel

- Date: 2026-12-07
- Status: Accepted
- Deciders: Luka (4 interactive answers), Claude Code
- Amends: ADR 0018 decisions 1 and 4, ADR 0016 (placement)

## Context

Luka wants the hub to feel smooth and premium, iOS-style, in both the Mac app and the iPhone app. The ADR 0018 buddy floated bottom-right above the composer at 72 px with a speech bubble beside it. It covered the end of the chat, and its sentence was on screen most of the time. He wants it to be a living thing that never blocks content, with text only when something changes, in the spirit of Claude Code's status words ("Pondering", "Moseying") but tied to what the run is really doing. The premium bar comes from MaliRitam's premium-ui and swiftui-pro standards (Raroque method, Anti-AI checklist, ADR-024/025 motion numbers), adapted for a calm developer tool.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Buddy home | **Composer edge.** The buddy lives on the top edge of the composer card: it walks, naps and works there, and its word pops up beside it. Always in view, never over the chat. The floating 72 px bottom-right buddy (ADR 0018 decision 1) and the Home-screen floating buddy go away; sidebar rows keep their mini buddy for other running threads. |
| 2 | Buddy words | **Funny verb plus tap for more.** A short whimsical verb tied to the real step ("Rummaging…" while reading files, "Tinkering…" on edits, "Poking the tests…"), plus the elapsed time. It shows for a few seconds on each real change, then fades; tap the buddy for the plain-language sentence and the What's happening card (ADR 0018 decision 5 stays). This amends ADR 0018 decision 4: the first-person sentence now lives in the card, not in an always-on bubble. |
| 3 | Polish scope | **Whole app, both shells.** The whole hub UI (shared by Mac and iPhone: type, spacing, motion, haptics, sheets, composer, thread list), plus the native shells: iPhone (safe areas, keyboard, haptics, pull to refresh) and Mac (title bar, window). Several PRs. |
| 4 | Go live | **Live plus push and open PRs.** Verify everything, rebuild and restart the Mac app, install the iPhone app over the cable, and push the branch and open the PRs for Luka to merge. |

## How

- **Lane:** a 30 px lane directly above the composer card (`LivingBuddy`, `.buddy-lane`); the 32 px pixel rig (ADR 0016) stands with its feet on the card's top border. Banners (queue, voice note, capacity) sit above the lane, so the buddy never overlaps them or the messages.
- **Life:** while a run works it takes short walks (about 34 px/s) with 1.8 to 5.4 s pauses, never constant motion, with a 1.5 px step bob as the only loop while it moves. Idle: it ambles to the left end and naps. Done: one hop (Web Animations, so the rig never remounts). Error: the ADR 0018 wobble, then calm. A question waiting: wave, at most every 20 s. It freezes while Luka types (1.5 s after the last keystroke) and while the card is open.
- **Verbs:** `apps/web/src/utils/buddyVerbs.ts` maps each activity item to a step kind (thinking, deep thinking at high effort, planning, reading, searching, editing, UI editing, command, testing, typecheck, building, installing, git, web, waiting on Luka or Grok, done, error; shell `cat`/`rg`/`cat >>` count as reading, searching and editing) and picks from per-kind pools with a no-repeat shuffle bag. A pill pops only when the coarse step group changes (reading and searching are one group) or a step passes 20 s; it stays 3.6 s (5.2 s for done, error and waits, 9 s with the Distill offer), then fades. The timer stays as small monospaced digits.
- **Actions in the pill:** "Waiting on you" jumps to the questions; "Done" with the chat scrolled up jumps to the bottom; "Done · Save what we learned?" accepts the Distill offer.
- **Accessibility:** the sprite is `aria-hidden`; the button is labelled "What's happening". One polite live region announces phase changes, done, error and waits only. Reduce Motion: no walking, no bob, no hop; pills cross-fade in 160 ms; verbs still update.
- **Haptics:** `apps/web/src/utils/haptics.ts` posts `{cmd: "haptic", kind}` to the iPhone app's `lukaApp` bridge when present (light on send, selection on long-press and pill actions, success on done, warning on error); never `navigator.vibrate`. The app gates them with its Haptics switch.
- **Phone sheet swipe-to-close:** `SheetGrabber` and `apps/web/src/utils/sheetDrag.ts` add a 34 px drag handle to every phone bottom sheet (What's happening, Inspector, Command palette, Diff, Mascot Lab, Capture, Distill, Decision history). Downward drags follow the finger 1:1, upward drags rubber-band, a long drag or quick flick closes via Escape, and a short nudge springs back.
- **Pull to refresh:** `apps/web/src/utils/pullToRefresh.ts` attaches touch-only listeners to `WorkspaceSidebar` when expanded so pulling down at `scrollTop === 0` shows a resistance-eased spinner, fires a light haptic at threshold, and refreshes workspaces and threads. Listeners key only on `enabled` so parent re-renders never drop an active touch.
- **Native theme bridge (`theme` command):** Both `lukaApp` (iPhone `AppBridge.swift`) and `lukaMac` (Mac `main.swift`) inject a `MutationObserver` script guarded to pages with `data-theme="light"` or `"dark"`. The iPhone app updates `preferredColorScheme` (status bar text and `HubBackground`) and saves `hubTheme`; the Mac app updates `window.appearance`, `window.backgroundColor`, transparent title bar, startup splash, and error page colours, and saves `hubTheme` for the next launch.
- **Keyboard-aware iPhone web view:** `ContentView` in `LukaHubApp.swift` applies `.ignoresSafeArea(.container)` on `HubWebView` instead of ignoring the keyboard safe area, so the web view shrinks above the keyboard and the composer + buddy rise cleanly with zero page jump.
- **Motion tokens:** press 80 ms (scale 0.94 to 0.97), select 220 ms with no bounce, appear 350 ms with a light spring (bounce about 0.16), exit 180 ms ease-out, Reduce Motion 160 ms cross-fades (adapted from MaliRitam ADR-025).

## Consequences

- The composer area is 30 px taller; nothing floats over the chat any more.
- The Home screen no longer shows a floating buddy for runs in other threads; the sidebar rows do that.
- The verb pools are a small, tested module, so new tools only need a line in the classifier.
