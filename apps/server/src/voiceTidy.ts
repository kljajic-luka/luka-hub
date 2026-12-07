/**
 * Tidy-up for long voice notes (ADR 0021): a fast model turns a rambling walking
 * transcript into a clean prompt, keeping every idea and adding none. Luka sees both
 * versions and keeps either; nothing is sent to an agent from here.
 */

/** Whisper output for ~30 minutes of talk is ~4-5k words; allow some headroom. */
export const MAX_TIDY_CHARS = 60_000;

export function buildVoiceTidyPrompt(transcript: string, workspaceName?: string): string {
  const where = workspaceName ? ` for the "${workspaceName}" workspace` : "";
  return [
    `Below is a raw speech-to-text transcript of Luka thinking out loud while walking${where}.`,
    "Rewrite it into a clear prompt he can send to an AI coding and brainstorming agent.",
    "",
    "Rules:",
    "- Keep every idea, decision, question, constraint, name and number he mentions. Losing one is worse than keeping a repeat.",
    "- Remove filler (um, like, you know), false starts, and repeats of the same point.",
    "- Fix obvious speech-to-text mistakes only when the intended word is clear from context.",
    "- Keep his voice: first person, his wording where it carries meaning.",
    "- Group related points under short headings with bullets. Put open questions he asked in their own list at the end.",
    "- Do not answer the questions, add ideas, give advice or comment on the transcript.",
    "- Output only the rewritten prompt: no preamble, no closing note, no code fences.",
    "",
    "Transcript:",
    '"""',
    transcript.trim(),
    '"""'
  ].join("\n");
}

/** Strips wrappers a model sometimes adds despite the rules. */
export function cleanTidyOutput(text: string): string {
  let out = text.trim();
  const fenced = /^```(?:markdown|md|text)?\s*\n([\s\S]*?)\n```$/i.exec(out);
  if (fenced) out = fenced[1].trim();
  out = out.replace(/^(here(?:'s| is) (?:the |a |your )?(?:rewritten|tidied|cleaned[- ]up)[^\n]*:\s*\n+)/i, "");
  out = out.replace(/^"""\s*\n?|\n?"""\s*$/g, "");
  return out.trim();
}
