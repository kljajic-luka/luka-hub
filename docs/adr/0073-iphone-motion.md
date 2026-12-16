# 0073. iPhone motion and navigation

Accepted, 2026-12-16. Codex with Luka. iPhone Calm only. These are design decisions. No app behaviour ships in this PR.

## Evidence and limits

[Audit](../ideas/2026-12-16-iphone-audit-findings.md) at a66e1a1 plus local 12a, then cf97992. Through 462bbf5 only 12a merged in these paths. It removed the Home flash in F10. It still dismisses an empty sheet and reports Back at completion. Slices 12b, 13 and 16 are open.

[Chosen frames](https://github.com/kljajic-luka/luka-hub/tree/f372280df68beed2d629e6c0708db9b4797f0914/iphone-audit/mocks) use the finding and letter as filenames. Compare the audit recordings for timing. These were interactive Safari simulations with sample content. Native gestures, system pickers, keyboard synchronisation, VoiceOver and real connection recovery need device proof in the [build slices](../ideas/2026-12-16-iphone-motion-slices.md).

## Rules across surfaces

Touch owns the transition. Retarget from the current position and velocity. A reversed or cancelled gesture leaves the original destination, draft, focus and scroll position intact. Do not queue transitions. Dispatch immediately, even if the destination needs time to paint. With Reduce Motion, replace automatic travel and mascot motion with immediate state changes. Retain direct manipulation, accessible actions and a single meaningful status announcement. Only Soot gets playful motion.

## Reply

| Pick | Contract |
| --- | --- |
| F01 B | Glide with new output while following the tail. On first touch, wheel or selection, cancel even an in-flight glide and keep the reading anchor. Resume only by explicit return to latest. This narrows 0048 §3 and 0066 §5 on iPhone. Measure zero first-line drift while reading and zero layout jumps relative to intended scroll while following. Keep the Mac gate. |
| F02 A | Match 0066 §5. Quiet for 400 ms, then a true step. Reserve one ribbed line at 3 s, glance once and show elapsed time at 10 s, sit at 60 s. No invented progress. |
| F03 A | Hold the last reported step through gaps. Use past tense when finished. Keep edits in the same footprint. Preserve detailed history and warnings. |
| F04 A | Commit complete words as they arrive. Never rebalance previous lines at completion. Flush the last fragment. Allow deliberate width and type changes. |
| F05 A | Reserve the footer and crossfade in place. Coordinate the status, actions, placeholder and Stop change. Keep real edits accessible. Preserve D05 eligibility and limits. |
| F06 A | Lower the keyboard after each accepted send. Keep focus and draft on validation failure. Never dismiss a newly focused second draft on a late response. |
| F07 A | Choose the side with room once per label. Clamp to safe bounds, wrap if needed and keep it readable until dismissal. |

## Moving around

| Pick | Contract |
| --- | --- |
| F08 A | Bring the phone Home touch send from 16 into 12b. Dispatch first. Travel to the actual thread in 260 ms, including the bar. Keyboard sends and Reduce Motion stay instant under 0067 §5. |
| F09 A | Native interactive Back tracks the finger including reversal, with equivalent tap and accessibility actions. Amend 0048 §20 to allow native navigation. Keep one shared web state and a working old bridge fallback. Estimate 1 to 2 weeks for the native navigation change. |
| F10 A | Keep Projects populated until the selected thread is ready and the transition finishes. Never expose Home or an empty panel between them. |
| F11 A | Retain each sheet’s content until dismissal completes. On cancellation retain the same instance. Use the system dismissal and one close notification. |
| F12 A | Keyboard, bar, Soot and bottom-pinned reply move on one interactive timeline. Preserve an independent reading anchor when away from the bottom. No footer overlap. |
| F13 A | One quiet, theme-matched Soot surface through launch until real content paints. No guessed cards or private snapshot. Keep unreachable and retry paths. |

## Attachments

| Pick | Contract |
| --- | --- |
| F56 A | Each source opens its own native picker directly with immediate feedback. Respect availability, permission denial, cancellation and all pre-upload gates. |
| F57 A | One tray row plus one status line. Put handoff detail behind that line. Bound long drafts and keep blocking warnings actionable without stacking panels. |
| F58 A | Amend 0064 §§5 and 9 for the phone. Lead with a plain summary of delivery and destination. Show the exact prepared payload one tap away. Keep Original, cut markers, name-only reasons, cost warnings, controls and recomputation. Confirm reorder in the sheet. No change to send or consent. |
| F59 A | Extend 0048 §19 to the attachment preview. Fixed native sheet, pinned close, stable page chips and one continuous pull from the handle even when scrolled. Retain content through dismissal. |

## Interruptions

| Pick | Contract |
| --- | --- |
| F64 A | One line at the bar after a few seconds without a response, immediately on known loss. Say the Mac is unreachable and what is known about the draft, send or run. Retry checks connectivity only. Reconcile before offering another send. Never blame an engine without evidence. |
| F65 A | Show project, real step and elapsed time in one tappable line at Home. Open the run directly. Keep urgent work visible and reconcile on resume. |
| F66 A | Under ten minutes restore the thread and draft. From ten minutes show Home on the first frame with a direct resume action. Keep keyboard down, avoid draft blink and honour deep links. |
| F70 A | Switch appearance without a blank frame or missing mascot. Lower secondary pill contrast against the surface while keeping labels and placeholders legible in both themes. |
| F72 A | Borrow the message bar for the card answer. Name the question, preserve the unrelated draft and restore it on cancel or completion. No second keyboard bar, page pan or change to approval semantics. |

## Navigation A, chosen after the 22 comparisons

[NavA](https://github.com/kljajic-luka/luka-hub/blob/f372280df68beed2d629e6c0708db9b4797f0914/iphone-audit/mocks/NavA.png) takes precedence over the older frames for layout. Amend 0066 §10 and 0048 §20. The iPhone gets three persistent SwiftUI destinations in this order.

1. **Home** has a visible Settings gear, one direct action such as “Review lesson plan” with project context, recent threads, the F65 line and the project-aware composer. Remove the stacked “Needs you” text and duplicate counts. A compact More tools route separates utilities from attention. Keep every pending item reachable, including unresolved failures and approvals. No Inbox label or separate Inbox tab. Preserve the underlying queue, brief and digest rules of 0067 §4 and the Mac Inbox.
2. **Thread** holds the current conversation. Opening a row selects this destination automatically. Back returns to the source with its search, scroll and selection intact. Home remains the return point when there is no source.
3. **Projects** is a searchable list with project headings, thread state and one creation entry. Replace the top-level Projects sheet. Keep the list painted throughout the slide. F10 applies to the transition and to older bridges that still present the sheet.

Tap to slide horizontally. Allow interruption and reversal without flashing an intermediate destination. Keep each draft separate. Yield to keyboard, text selection and platform Back. Hide the bottom bar while typing and preserve reading space when it returns. Use the system sheet for Settings and Inspector. Keep the web fallback and existing deep links. The native navigation estimate above includes this bar.

This settles the direction for F16, F17, F23, F24 and F26. Session 04 still owns unresolved content, filtering, error priority, empty states, utility routes and drawer details. Preserve access to existing features while it resolves those details.
