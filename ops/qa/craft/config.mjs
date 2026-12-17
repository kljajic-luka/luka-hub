/**
 * Which craft checks gate a PR (ADR 0048). A check for a surface that is not built yet
 * starts as "skip" or "report" and its phase switches it to "enforce":
 *   enforce  a failure fails `npm run craft` (and CI)
 *   report   measured and printed, never fails
 *   skip     not run; `until` names the slice that turns it on
 */
export const CHECKS = {
  "calm-rollback": { mode: "enforce", title: "Calm UI rollback retains the draft, selection, queue and stream" },
  "calm-title-bar": { mode: "enforce", title: "Calm Mac title bar: two controls at rest, every moved action in the title menu by pointer and keyboard, ⌃O, a diff and an 80% usage warning show and never stop a send" },
  "calm-message-bar": { mode: "enforce", title: "Calm Mac message bar: five controls at rest that never move, Tidy up from 40 characters, Context from 70%, one status on the bar's edge with Soot or a plain capsule, each change said once, a failure and a question stay with a draft typed" },
  "calm-replies": { mode: "enforce", title: "Calm finished replies: model and duration as plain text, Copy and Reply options on the newest reply, older actions on hover or focus (never display: none), Hand off and every other action inside Reply options, 44 pt on iPhone, edited files and Review changes kept, prose and selection never moved" },
  "soot-scenes": { mode: "enforce", title: "Soot at work (ADR 0078): one scene per confirmed action in a slot of one height, at most 5 s of movement and no draw at rest, honest CI, lost and failed states, one tap to Activity, plain line in Quiet and Off" },
  "calm-home": { mode: "enforce", title: "Calm Mac Home B: the bar 646 × 130 centred on the canvas with five controls; a story above it never moves it or takes the words; the draft's project marked; Inter from this hub only; Calm UI off restores the old layout with the draft" },
  "calm-audit-integrity": { mode: "enforce", title: "Calm audit measurement integrity: all 24 samples complete, fixture invariants and +1 probe" },
  "calm-audit-a11y": { mode: "enforce", title: "Calm audit current accessibility: 0 WCAG 2.2 A/AA violations across measured samples" },
  "calm-audit-historical": { mode: "report", until: "pinned historical fixture", title: "Calm audit historical baseline reproduction (40 / 47 / 17 / 24)" },
  "calm-audit-counts": { mode: "report", until: "ADR 0066 slice 20", title: "Calm audit visible control, fixed-chrome and AX-tree count measurements" },
  "calm-audit-budgets": { mode: "report", until: "ADR 0066 slice 20", title: "Calm audit rollout complexity budgets (advisory until slice 20)" },
  "contrast": { mode: "enforce", title: "Contrast matrix: text ≥ 4.5:1, dots and rings ≥ 3:1, dark and light" },
  "token-lint": { mode: "enforce", title: "No raw colours or ad-hoc radii beyond the baseline" },
  "idle-chroma": { mode: "enforce", title: "No saturated colour at rest except the focus ring, Needs you, the draft's project and Home B's Send" },
  "webfonts": { mode: "enforce", title: "0 webfont requests (Calm Home's own bundled Inter is not one)" },
  "mac-conventions": { mode: "enforce", title: "Arrow cursor on controls, no beep on stray keys, ⌘A selects message text only" },
  "motion-ceiling": { mode: "enforce", title: "No motion token or literal duration above 300 ms except sheets, toasts, the two moments and loops" },
  "keyboard-motion": { mode: "enforce", title: "No running animations or script springs after ⌘K, ↑/↓, ⏎ and ⌥⌘I; Calm UI's optional effects stay still under typing, keep their caps and never take the status with them; Soot's life at rest stays inside its limit, follows the mouse within 120 px and stops for typing, reading and selecting" },
  "press": { mode: "enforce", title: "Press: a mouse press scales to 0.97 and springs back; Space never scales" },
  "inspector": { mode: "enforce", title: "Inspector: ⌥⌘I opens and closes it with no animation, the toolbar button animates, width and open state survive a reload per project" },
  "inspector-overview": { mode: "enforce", title: "Session overview: Changes equals git diff --numstat on the fixture repo, Health is one line when OK, all four cards fit in 600 px" },
  "changes-review": { mode: "enforce", title: "Changes drill-in: opens on This thread, a turn without saved lines says so, Uncommitted matches the badge, Viewed counts and persists, the inspector keeps its standard width instead of widening" },
  "files-context": { mode: "enforce", title: "Files and Context drill-ins: category segments sum to the meter %, a memory edit can be undone, Send feedback pre-fills the composer" },
  "review-comments": { mode: "enforce", title: "Changes review comments: nothing is sent before ⌘↩, then the agent gets every comment in one message" },
  "a11y-modes": { mode: "enforce", title: "Accessibility flags: media queries and the native bridge set data-* on <html> without a reload; Reduce Transparency leaves no backdrop-filter; Reduce Motion runs no transform animation and gives Soot no life at rest; Increase Contrast rings ≥ 3:1" },
  "focus-ring": { mode: "enforce", title: "Focus ring: Tab through Home, a thread and the inspector, dark and light: every stop shows a 2 px ring at a 2 px offset, ≥ 3:1 against its surroundings, and no stop is fully hidden by sticky UI" },
  "sidebar-row-height": { mode: "enforce", title: "Sidebar rows are 28 px, 34 px with Calm UI, where each thread has one row, a 16 px pose and its state in its accessible name" },
  "auto-run-card": { mode: "enforce", title: "The Auto-runs card at rest (ADR 0065): at most 60 words and 8 things to press, no scrolling at 1440x900 and 390x844, nothing banned on it, no colour but the amber of Needs you" },
  "auto-run-page": { mode: "enforce", title: "A job's page (ADR 0065): the result block first and the conversation only under Details, nothing banned in it, at most one filled button, no colour but the amber of Needs you" },
  "stream-perf": { mode: "enforce", title: "While a fixture streams: no main-thread task over 50 ms, finished turns never re-render; the same through Calm UI's wait, from the send to the first words, with the ribbed line moving" },
  "thread-open": { mode: "enforce", title: "A 500-turn thread shows its newest turn within 500 ms of the click" },
  "composer": { mode: "enforce", title: "Composer: every control keeps its x-position idle, running and dictating, in the original bar and the calm one; ⏎ queues an editable chip; Esc stops the agent within 300 ms" },
  "tidy-stream": { mode: "enforce", title: "Tidy up: the button is pressed and the box dimmed within 100 ms, the first words show within 100 ms of arriving, the box keeps its size and place while the words stream and when they land, no frame over 50 ms; at 1440 and 390 px" },
  "stream-shift": { mode: "enforce", title: "While scrolled up during a stream: the first visible line moves 0 px; a 1 px wheel up stops following and shows Jump to latest within 100 ms; Calm UI's wait: nothing new before 400 ms, the step at 400 ms, the ribbed line at 3 s in a reserved place, and neither it nor the first words move a line (0 px)" },
  "reading-follow": { mode: "enforce", title: "iPhone reading at 390 px touch (ADR 0073 F01 B, F04 A, audit S07): following glides with no one-frame jump; a finger resting mid-glide or a selection keeps the first visible line still (0 px) and only Jump to latest resumes; streamed words never change place, a code label never shows partly, and the last fragment arrives" }
};

/** Named groups accepted by `craft.mjs --only`. */
export const CHECK_GROUPS = {
  "calm-audit": [
    "calm-audit-integrity",
    "calm-audit-a11y",
    "calm-audit-historical",
    "calm-audit-counts",
    "calm-audit-budgets"
  ]
};
