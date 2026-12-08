import fs from "node:fs";
import path from "node:path";

/**
 * The three parallel runs each get a lane (ADR 0026), taken from the product direction,
 * so they don't all pick the same gap. Slot n always gets lane n.
 */
export interface AutoRunLane {
  id: string;
  name: string;
  focus: string;
}

export const AUTO_RUN_LANES: readonly AutoRunLane[] = [
  {
    id: "day-one",
    name: "Day one",
    focus:
      "A new user with an intention: creating a project or company, the first brief, the first agent run, and the first useful result. What do they have to figure out that the app could do or explain for them?"
  },
  {
    id: "coming-back",
    name: "Coming back",
    focus:
      "A returning user: what moved forward while they were away, what needs their judgment, and where they pick up. What do they have to reconstruct that the app already knows?"
  },
  {
    id: "on-the-phone",
    name: "On the phone",
    focus:
      "The same workflows at phone width (390 px and 320 px) and through the iPhone app: touch targets, reading results, giving a verdict and resuming work one-handed."
  }
];

export function laneForSlot(slot: number): AutoRunLane {
  return AUTO_RUN_LANES[(slot - 1) % AUTO_RUN_LANES.length];
}

export interface PromptVars {
  account: string;
  lane: AutoRunLane;
  context: string;
  claimsDir: string;
  claimFile: string;
  resultFile: string;
}

export function fillAutoRunPrompt(template: string, vars: PromptVars): string {
  const values: Record<string, string> = {
    ACCOUNT: vars.account,
    LANE_NAME: vars.lane.name,
    LANE_FOCUS: vars.lane.focus,
    CONTEXT: vars.context.trim() || "- (none)",
    CLAIMS_DIR: vars.claimsDir,
    CLAIM_FILE: vars.claimFile,
    RESULT_FILE: vars.resultFile
  };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (whole, key: string) => values[key] ?? whole);
}

export function readPromptTemplate(repoDir: string): string {
  return fs.readFileSync(path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"), "utf8");
}

export interface PrSummary {
  number: number;
  title: string;
  headRefName: string;
}

/** Open and recently merged PRs as a short bullet list for the prompt (titles only). */
export function formatPrContext(open: PrSummary[], merged: PrSummary[]): string {
  const clean = (s: string) => s.replace(/[\r\n`]+/g, " ").slice(0, 120);
  const lines: string[] = [];
  for (const pr of open) lines.push(`  - open #${pr.number}: ${clean(pr.title)} (\`${clean(pr.headRefName)}\`)`);
  for (const pr of merged) lines.push(`  - merged #${pr.number}: ${clean(pr.title)}`);
  return lines.join("\n");
}
