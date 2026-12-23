/**
 * The reading sheet for Sotto's speech model bake-off and the hearing test for the name
 * (ADR 0083, plan: docs/ideas/2026-12-22-sotto-plan.md, "The name" and "Models").
 *
 * Made-up sentences, safe to commit. One recording per line. The recordings and what the
 * models write for them stay in `.hub/sotto-bakeoff/` and never enter the repo.
 *
 * `terms` are the technical words a line is scored on. `kind` says what a line proves:
 * - tech: ground truth for word errors.
 * - direction: the name starts the sentence, so code must find it.
 * - mention: the name is inside the sentence, so code must not find it.
 * - near: "Soot", the mascot, one sound away. Code must not find the name.
 * - opener: a sentence that opens with "So, to", the two words the name is most easily heard
 *   in. Code must not find the name. Added after the first hearing test; counted on its own,
 *   beside the fifteen lines of ADR 0083, and only once it is recorded.
 */

export const NAME = "Sotto";

const tech = [
  ["Open the SwiftUI view and check whether the AppKit panel steals focus.", ["SwiftUI", "AppKit"]],
  ["Preserve the first word even when the speech model starts cold.", []],
  ["Run the TypeScript type check before changing the SQLite schema.", ["TypeScript", "SQLite", "schema"]],
  ["Do not push main or change the GitHub remote.", ["GitHub"]],
  ["Compare the median and slowest result for thirty seconds of audio.", ["median"]],
  ["Keep the clipboard intact if the target app rejects the paste.", ["clipboard"]],
  ["Write a regression test for the WebSocket reconnect in Luka Hub.", ["regression", "WebSocket", "Luka Hub"]],
  ["The timeout is fifteen hundred milliseconds, not fifteen seconds.", ["milliseconds"]],
  ["The Mac mini has an external display and a third party keyboard.", ["Mac mini"]],
  ["Check the Accessibility permission before inserting into Xcode.", ["Accessibility", "Xcode"]],
  ["Ask Claude Code to rebase the worktree and open a pull request.", ["Claude Code", "rebase", "worktree", "pull request"]],
  ["Ship the Mali Ritam build to TestFlight, then check the hub over Tailscale.", ["Mali Ritam", "TestFlight", "Tailscale"]]
];

const direction = [
  "Sotto, make this tighter.",
  "Sotto, look up local speech models.",
  "Sotto, write this as a prompt for Codex.",
  "Sotto, translate that into Serbian.",
  "Sotto, keep the command unchanged.",
  "Sotto, compare these two approaches.",
  "Sotto, check the release notes.",
  "Sotto, turn this into a checklist.",
  "Sotto, back this with sources.",
  "Sotto, summarize the tradeoffs."
];

const mention = [
  "The Sotto card should be small.",
  "I use Sotto with an external keyboard.",
  "Does Sotto work in Notes?",
  "We tested Sotto yesterday.",
  "Tell me how Sotto handles silence.",
  "Keep the Sotto panel above the field.",
  "Please compare Sotto with Handy.",
  "When Sotto finishes, keep the original.",
  "The name Sotto comes from sotto voce.",
  "I want Sotto to work offline."
];

const near = [
  "Soot, make this tighter.",
  "Soot, read the notes.",
  "Soot, find the source.",
  "Soot, write a test.",
  "Soot, check that again."
];

const opener = [
  "So, to make this work we need one more test.",
  "So to be clear, the card should stay small.",
  "So, to sum up, the build is green.",
  "So to fix that, we change the timeout.",
  "So, to keep it short, ship it on Friday."
];

const pad = (n) => String(n).padStart(2, "0");
const lines = (kind, title, items) =>
  items.map((item, i) => {
    const [text, terms] = Array.isArray(item) ? item : [item, []];
    return { id: `${kind}-${pad(i + 1)}`, kind, title: `${title} ${i + 1}`, text, terms };
  });

/** Every line of the sheet, in reading order. */
export const SHEET = [
  ...lines("tech", "Technical", tech),
  ...lines("direction", "Direction", direction),
  ...lines("mention", "Mention", mention),
  ...lines("near", "Near miss", near),
  ...lines("opener", "Opener", opener)
];

/** Every technical term on the sheet, longest first, so "Luka Hub" joins before "hub" is looked at. */
export const TERMS = [...new Set(SHEET.flatMap((line) => line.terms))].sort((a, b) => b.length - a.length);

/**
 * Takes for the timing table, built from the recorded lines instead of read again: real speech
 * with known words, and no extra reading for Luka. Each is filled to at least `seconds`.
 */
export const TIMING_TAKES = [
  { id: "long-010", seconds: 10 },
  { id: "long-060", seconds: 60 },
  { id: "long-180", seconds: 180 }
];
