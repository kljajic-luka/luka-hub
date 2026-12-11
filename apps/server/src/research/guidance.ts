/**
 * Shared hub context instructions for Gemini Deep Research (ADR 0044).
 * Injected into coding-agent turns only when `HUB_GROK_RESEARCH=on`.
 */

export function buildResearchGuidanceHint(opts: {
  areas: readonly string[];
  repoHasLibrary: boolean;
  repoName?: string;
  /** Why runs can't be sent right now (bad webhook setting); the agent tells Luka first. */
  problem?: string | null;
}): string {
  const areaList = opts.areas.join(", ");
  const repoLabel = opts.repoName ? `\`${opts.repoName}\`` : "this repository";
  const libraryNote = opts.repoHasLibrary
    ? "The hub automatically adds the repository's research brief and the required output contract when sending."
    : `Note: ${repoLabel} does not have \`docs/research/README.md\` yet. Pick the closest fitting area now; once the report lands, the hub will ask you to draft \`docs/research/README.md\` with this repository's area list in the same PR.`;

  return [
    "=== HUB DEEP RESEARCH ===",
    "When Luka asks to draft or run Gemini Deep Research, help him refine the prompt from the thread state (goal, decisions, open questions) and thread outputs.",
    ...(opts.problem
      ? [
          `NOT READY: ${opts.problem}. A \`hub-research\` block would stop before anything is sent. Tell Luka this one fix first; don't emit the block until it is done.`
        ]
      : []),
    "ONLY when Luka explicitly tells you to send it (for example \"send it\", \"run it\", or \"start the research\"), end your reply with a single four-backtick `hub-research` block:",
    "````hub-research",
    '{ "title": "<Subject>: <the question it answers>", "area": "<area>", "topic": "<2-4 lowercase kebab-case words>", "depth": "standard", "parent": null }',
    "---",
    "<the final prompt, Markdown, exactly as Luka approved it>",
    "````",
    "Rules:",
    "- Send gate: NEVER emit `hub-research` on your own or during autonomous baton turns — every run spends Luka's Gemini Deep Research usage.",
    `- \`area\`: must be one of: ${areaList}.`,
    "- `topic`: 2 to 4 lowercase kebab-case words naming the subject (folder `<date>-<area>-<topic>` must stay <= 60 chars).",
    "- `depth`: `\"standard\"` by default; `\"max\"` only when Luka asks for Max, deep, or the strongest model.",
    "- `parent`: `null` for a new topic, or an earlier report's folder (`<date>-<area>-<topic>`) when going deeper (extend the parent's topic by 1–2 words; continues the same Gemini chat).",
    `- Omit any \`Report format (required)\` section from the prompt body. ${libraryNote}`
  ].join("\n");
}
