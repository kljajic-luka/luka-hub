# 0049. Companion v2 "Soot" and the app icon built from it

- Date: 2026-12-11
- Status: Accepted. Icon built (PR #140); companion look built; companion behaviour waits for Phase C's waiting timeline (C4)
- Deciders: Luka (8 interactive answers in the identity session), Claude Code
- Builds on: ADR 0048 (decisions 7 and 10, slices E5 and E6), ADR 0016 (layered rig), ADR 0023 (composer-edge buddy)
- Amends: ADR 0016 (the art pipeline and the Rive file), ADR 0010 (the look)

## Context

ADR 0048 made the companion the app's identity: it stays above the message box, and its head becomes the app icon on an iris field with an amber eye. The v1 buddy was a 64-pixel soot sprite cut from a generated art pack: fuzzy at 32 pt, with violet eyes, sparkles, a keyboard and a magnifier, in colours that predate the craft tokens. Luka asked for the icon and the companion to be designed together, with real options to choose from.

## Decisions

Luka chose from rendered sheets (`design/mascot/v2/explore/`, `design/icon/review.mjs`):

| # | Question | Decision |
|---|---|---|
| 1 | Character | **Soot**: the v1 soot ball redrawn, with two tufts, two big eyes and mitten hands. Not chosen: Peeker (side view, one eye) and Iris (one big eye). |
| 2 | Body tone | **Ink**: dark UI greys, the same on the dark and light theme. Not chosen: a lilac body. |
| 3 | Eye colour | **Lilac, amber only on Needs you.** Amber keeps one meaning in the app. The icon's eyes are always amber: in the Dock it is looking at you. |
| 4 | Detail | **Finer 32 grid** (not the chunky 16 grid): round outline, soft shading, a glint. A chunky 16-grid Soot stays in the design files for a future 16 pt slot. |
| 5 | Soot on the 32 grid | Built as drawn. |
| 6 | App icon | **Peek**: a big head sitting on the bottom edge of the iris field. Not chosen: Face (whole head centred) and Ink (dark head on a brighter field). |

How it is built:

- **One art source.** `design/mascot/v2/soot.mjs` draws Soot by rule on a 32 × 32 grid: body shapes (standing, sitting, slumped), tufts, mittens and five eye shapes. Palette: three ink greys, `accent-text` lilac eyes, `attention` amber, `text-tertiary` for the failed eyes, a white glint.
- **Rig.** `node design/mascot/v2/build-rig.mjs` cuts body, hands and eyes into `apps/web/src/mascot/rig/atlas.png` and `parts.ts`. The art sits on the rig's 64 grid at 2×, so the ADR 0016 motion spec, renderer and integer scaling stay as they are.
- **States.** The eight v1 states keep their names. A ninth, `sitting`, is the long-run pose: one slow breath every six seconds and slow blinks, nothing else.
  - Working states differ by where the eyes look; typing taps the mittens.
  - `waiting` has amber eyes and a raised hand; `celebrating` has happy eyes and both hands up; `dizzy` slumps with dim flat eyes.
  - There are no effect pieces: no sparkles, no keyboard, no magnifier (ADR 0048 anti-patterns).
- **Paused when not in front.** The rig already stopped when hidden or off-screen. It now also stops when the window loses focus.
- **Reduce Motion** keeps the ADR 0016 rule: one still pose per state.
- **Icon.** `node design/icon/build.mjs` traces the same head into an Icon Composer document that both apps compile (see `docs/ui-spec.md`, "App icon"). Luka has no manual Icon Composer step.

## Consequences

- The v1 art pack (`design/mascot/pixel-pack`) and the Rive spike (`design/mascot/rive`) are now an archive. `extract-art.mjs` no longer writes the app's rig files unless run with `--write-rig`. The app does not use Rive; ADR 0016's "Rive file stays buildable from the same spec" no longer holds for the v2 art.
- The rig tests compare every state's rest pose with the art source pixel for pixel, check that amber appears only in `waiting`, and that there are no effect pieces.
- `MascotState` has nine values. When this was written nothing set `sitting` (see "Behaviour" below): the behaviour slice (event-only pills, about one per 20–30 s, sit after the first 10–15 s of a long run, On / Quiet / Off) is built after Phase C's C4 merges, because it changes how the composer lane reads run events.
- The no-canvas SVG fallback in `MascotSprite.tsx` still draws the v1 look. It shows only when the canvas or atlas fails to load.

## Behaviour (added 2026-12-11, after Phase C merged)

Luka said go once Phase C's last PR (#146) merged. The behaviour half of ADR 0048 decision 7 is built on top of the look:

- **Events only.** `companionEvents.ts` turns the run in view into five kinds of event (started, a change of step, needs you, failed, done), each with its text built from the event. The whimsical verb lists are no longer shown anywhere.
- **Policy.** `companionPolicy.ts` decides what shows: one started or step pill per 30 s (a burst becomes its latest step), the three urgent kinds at once, nothing within 1.5 s of a keystroke, Quiet keeps only the urgent kinds, Off shows nothing.
- **Sitting.** After 12 s of a run the companion sits until the run ends.
- **Controls.** On / Quiet / Off in Settings and on right-click, with "Hide for this session"; stored as `hub.companion.mode`, On by default.
- **Judgement calls Luka can change:** 30 s (the report says 20–30 s) and 12 s (the report says 10–15 s). A thread that waits on Luka says "Needs you" when it comes into view, although nothing new happened.
- **Not built:** the first-run greeting, and the optional flavour line with a "Plain status" switch.

