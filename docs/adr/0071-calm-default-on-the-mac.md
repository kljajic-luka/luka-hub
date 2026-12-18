# 0071. Calm UI is the default on the Mac, and the legacy layout waits for three days of use

- Date: 2026-12-15
- Status: Accepted by Luka (2026-12-15). Slice 20a of the [execution plan](../ideas/2026-12-13-calm-and-fun-execution-plan.md).
- Amends [0066](0066-calm-and-fun.md) decision 18 (the 14 clean days) and the plan's slices 20 and 21.
- [Calm ledger](../research/2026-12-13-ux-calm-default-surface/ledger.md) rows CU11, CU12 and CU21.

## Context

Luka's call on 2026-12-15: Calm UI is the only UI he wants. ADR 0066 decision 18 asks for an immediate rollback and at least 14 clean days of full use before the old layout goes. Luka is the only user, the rollback is one switch, and the old layout costs a second set of checks on every change. Fourteen days of waiting buys little evidence here and slows every other slice.

## Decision

1. **Calm UI is on by default on the Mac from this slice.** `useCalmUi` resolves a missing setting to on for a wide window (the `narrow` test in `App.tsx`, 900 px) outside the iPhone app, and to off otherwise.
2. **An explicit choice always wins.** A stored `calmUi` of `1` or `0`, or the iPhone app's own Settings value, is read as it is and never overwritten. Any other stored value counts as no choice and is left alone. Turning Calm UI off from Settings or the palette stores `0`, so a rollback survives a resize and a reload.
3. **The iPhone and any narrow window stay legacy** until slices 12b and 13 are merged. The iPhone app always reports its own value, so it is unchanged. A browser window below 900 px follows the default (off) unless its owner chose.
4. **The 14 days become about three days of Luka's own daily use.** The Mac legacy layout and the flag come out in slice 20b, not before 2026-12-18 and only after Luka confirms three days of daily use. This is a deliberate shortening, accepted for a sole user with an instant rollback. It trades the longer observation window away on purpose. Slice 20b still needs zero rollbacks in those days, no unresolved access loss and no unwarned quota regression.
5. **QA shows Calm by default.** Shots, gallery and craft runs start on the Calm path without a flag. The legacy path stays testable with `--legacy` (or `QA_UI=legacy`) until 20b. A narrow QA page stores an explicit Calm choice, because that is the path 12b and 13 build.

## Consequences

- Rollback is unchanged: Settings, the palette and `⌘K` flip the same switch. It is the only way back until 20b.
- Slices that were built behind `calmUi` now reach the Mac without anyone turning them on. Work in flight (Attachments, Auto-runs) rebases and re-shoots its gallery from the default build.
- Not verified here: the iPhone app and VoiceOver. Neither changes in this slice, and 20b must not start without a VoiceOver pass on the Mac Calm layout.
- Proposed, not applied, for `AGENTS.md` Core Conventions (Luka accepts it in the pull request): "UI changes are built and shown on the Calm path first. The legacy layout gets bug fixes only until it is removed. A PR that changes UI attaches its gallery from the default (Calm) build."

## Amendment, 2026-12-18 (slice 20b)

The 20b session found that the counter gates could not be checked: no local counter for rollbacks, palette zero-result searches or unwarned quota hits exists yet (ledger row CU20, slice 14), and the VoiceOver pass on the Mac Calm layout was still open. Luka's answer to that card: "Waive everything and run 20b now". So 20b shipped on his confirmation of three days of use alone, with no measured evidence and no VoiceOver pass. The proxies seen: the Mac app stored an explicit Calm on, and the engine log had no sign-in failures and one Antigravity rate limit between 2026-12-15 and 2026-12-18.

What 20b changes: a window 900 px and wider (outside the iPhone app's bar) is always Calm, including the iPad app at that width, and offers no switch. Decision 2 still holds for the iPhone and narrow windows. A stored `0` from a wide window is cleared once, and the only way back on the Mac is a git revert. Preflight now counts `calmUi` branches in apps/ and fails when the count rises.

**Amendment, 2026-12-18 (slice 21, second step):** with nothing stored the iPhone app and a window under 900 px now read as Calm too (decision 3 ends), a stored `0` or `1` still wins, a narrow QA page stores nothing (decision 5), and the legacy layout and flag go in a later delete step after a few days of Luka's iPhone Calm use.
