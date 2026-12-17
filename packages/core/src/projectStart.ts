/** Only the origin of the public request. Never a session, system prompt, or tool context. */
export type ProjectStart = { kind: "kickoff"; intention: string } | { kind: "build"; planId: string };

export function kickoffDecisions(
  questions: readonly { id: string; question: string }[] = [],
  answers: Record<string, string | string[]> = {}
) {
  return questions.flatMap((q) => {
    const ans = answers[q.id];
    const answer = Array.isArray(ans) ? ans.join(", ").trim() : typeof ans === "string" ? ans.trim() : "";
    return answer ? [{ question: q.question, answer }] : [];
  });
}

/**
 * Formats the grounded Step-1 build prompt sent when clicking "Start building" on a kickoff plan.
 */
export function buildKickoffBuildPrompt(
  plan: { startingStep?: string | null; v1Summary?: string | null; nextSteps?: readonly string[] },
  answeredDecisions: ReadonlyArray<{ question: string; answer: string }> = []
): string {
  const lines: string[] = [
    plan.startingStep
      ? `Let's build the first step now: ${plan.startingStep}`
      : `Let's start building the first version${plan.v1Summary ? `: ${plan.v1Summary}` : "."}`
  ];
  if (plan.v1Summary && plan.startingStep) lines.push("", `First version goal: ${plan.v1Summary}`);
  if (answeredDecisions.length > 0) {
    lines.push("", "Decisions:", ...answeredDecisions.map((d) => `- ${d.question} -> ${d.answer}`));
  }
  lines.push("", "Make the smallest working change first, verify it, and update STATE.md as you move forward.");
  return lines.join("\n");
}
