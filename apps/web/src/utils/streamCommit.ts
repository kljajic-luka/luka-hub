/** A fence opener still waiting for its newline: "```", "```y", "~~~ ya" (CommonMark: up to 3 spaces). */
const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})/;
/** Longer runs without a space (a URL, CJK text) show as they come instead of waiting. */
const MAX_HELD = 32;

/**
 * What a live reply shows (ADR 0073 F04 A, audit S07): complete words only, so a half word never
 * takes a place on a line that its whole would not, and a code fence only once its line is
 * complete, so the language label never reads "y" on its way to "yaml". The result is always a
 * prefix of `text` and only grows as `text` grows. The finished reply shows `text` itself, which
 * flushes the last fragment.
 */
export function committedStreamText(text: string, toolBoundary = 0): string {
  const lineStart = text.lastIndexOf("\n") + 1;
  if (FENCE_OPENING.test(text.slice(lineStart))) return text.slice(0, lineStart);
  const fragment = /\S+$/.exec(text);
  if (!fragment || fragment[0].length > MAX_HELD) return text;
  // A tool confirms the preceding prose burst, even without a trailing space.
  // Later thinking or deltas cannot retract an already displayed word.
  return text.slice(0, Math.max(fragment.index, toolBoundary));
}
