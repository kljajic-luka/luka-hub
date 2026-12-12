import { describe, expect, it } from "vitest";
import type { MessageRecord } from "../src/db.js";
import { answeredCardGroups, makeLivingHandoffLedger } from "../src/handoff/capture.js";
import {
  BRIEF_TOKEN_LIMIT, DELTA_REPLY_TOKEN_CAP, DELTA_TOKEN_LIMIT, GOAL_TOKEN_CAP, LAST_REPLY_TOKEN_CAP,
  estimateHandoffTokens, headAndTail, ledgerSections, renderDeltaPatch, renderLivingHandoffLedger
} from "../src/handoff/render.js";
import type { GitHandoffTruth, LivingHandoffLedger } from "../src/handoff/types.js";

const git: GitHandoffTruth = { branch: "main", base: "a".repeat(40), head: "b".repeat(40), treeHash: null, commits: [], files: [] };
let nextId = 0;
function message(role: "user" | "assistant", content: string, extra: Partial<MessageRecord> = {}): MessageRecord {
  nextId += 1;
  return {
    id: `m${nextId}`, threadId: "t", role, agent: role === "assistant" ? "claude" : null, content,
    metadata: null, provenance: null, createdAt: new Date(nextId * 1000).toISOString(), ...extra
  } as MessageRecord;
}
function card(content: string, cards: Array<[string, string]>, agent = "claude"): MessageRecord {
  return message("assistant", content, {
    agent,
    metadata: {
      questions: cards.map(([question], index) => ({ id: `q${index}`, question })),
      questionAnswers: Object.fromEntries(cards.map(([, answer], index) => [`q${index}`, answer]))
    }
  });
}
/** About `tokens` estimated tokens of distinct lines, so a cut can be seen. */
function lines(label: string, tokens: number): string {
  const out: string[] = [];
  let total = 0;
  for (let i = 1; total < tokens; i += 1) {
    const line = `${label} step ${i}: change the module and run its checks`;
    out.push(line);
    total += estimateHandoffTokens(line) + 1;
  }
  return out.join("\n");
}

describe("decision brief (ADR 0057 decision 1)", () => {
  it("carries the goal, every answered card and a long plan in full", () => {
    const goal = lines("Goal", 1_200);
    const plan = lines("Plan", 3_500);
    const ledger = makeLivingHandoffLedger({
      title: "Thread", git,
      messages: [
        message("user", goal),
        card("Two questions first.", [["Which store?", "SQLite"], ["Which order?", "Server first"]]),
        message("user", "Which store? SQLite"),
        card(plan, [["Start with slice one?", "Yes, slice one"]])
      ]
    });
    const brief = renderLivingHandoffLedger(ledger, "continue", "/hub/evidence.md");
    expect(brief).toContain(goal);
    expect(brief).toContain(plan);
    expect(brief).toContain("Which store?\n  SQLite");
    expect(brief).toContain("Start with slice one?\n  Yes, slice one");
    expect(brief).toContain("Claude replied:");
    expect(brief).not.toContain("left out");
    expect(brief).not.toContain("Read the complete handoff evidence");
    expect(estimateHandoffTokens(brief)).toBeLessThanOrEqual(BRIEF_TOKEN_LIMIT);
    // The last exchange reads last, next to the new request.
    expect(brief.indexOf("## Last exchange")).toBeGreaterThan(brief.indexOf("## Workspace and Git truth"));
  });

  it("cuts a reply over its cap to its start and its end, with a pointer to the whole turn", () => {
    const plan = lines("Plan", 9_000);
    const ledger = makeLivingHandoffLedger({ title: "Thread", git, messages: [message("user", "Plan the work"), message("assistant", plan)] });
    ledger.lastExchange!.pointer = "/hub/.hub/threads/t/turns/0001_claude.md";
    const brief = renderLivingHandoffLedger(ledger, "continue", "/hub/evidence.md");
    const planLines = plan.split("\n");
    expect(brief).toContain(planLines[0]);
    expect(brief).toContain(planLines.at(-1));
    expect(brief).not.toContain(planLines[Math.floor(planLines.length / 2)]);
    expect(brief).toMatch(/\[… about \d+ tokens left out here\. The whole text: \/hub\/\.hub\/threads\/t\/turns\/0001_claude\.md …\]/);
    const exchange = brief.slice(brief.indexOf("## Last exchange"));
    expect(estimateHandoffTokens(exchange)).toBeLessThanOrEqual(LAST_REPLY_TOKEN_CAP + 10);
    // More of the end than of the start: the conclusion of a plan is at its end.
    const [head, tail] = exchange.split(/\[… about \d+ tokens left out here[^\]]*\]/);
    expect(estimateHandoffTokens(tail!)).toBeGreaterThan(estimateHandoffTokens(head!) * 2);
    expect(estimateHandoffTokens(brief)).toBeLessThanOrEqual(BRIEF_TOKEN_LIMIT);
    // The evidence file a brief points at has all of it.
    expect(ledgerSections(ledger, "continue").flat().join("\n")).toContain(plan);
  });

  it("keeps a reply at exactly its cap whole and cuts one token over", () => {
    const text = lines("Reply", 600);
    const size = estimateHandoffTokens(text);
    expect(headAndTail(text, size, 0.3, "/f")).toBe(text);
    const cut = headAndTail(text, size - 1, 0.3, "/f");
    expect(cut).not.toBe(text);
    expect(cut).toContain("left out here. The whole text: /f");
    expect(estimateHandoffTokens(cut)).toBeLessThanOrEqual(size - 1);
  });

  it("keeps a goal over its cap to its start and its end", () => {
    const goal = lines("Goal", 4_000);
    const ledger = makeLivingHandoffLedger({ title: "Thread", git, messages: [message("user", goal), message("assistant", "Done.")] });
    const brief = renderLivingHandoffLedger(ledger, "continue", "/hub/evidence.md");
    const goalSection = brief.slice(0, brief.indexOf("## Workspace"));
    expect(goalSection).toContain(goal.split("\n")[0]);
    expect(goalSection).toContain(goal.split("\n").at(-1));
    expect(goalSection).toContain("The whole text: /hub/evidence.md");
    expect(estimateHandoffTokens(goalSection)).toBeLessThanOrEqual(GOAL_TOKEN_CAP + 20);
  });

  it("always carries the cards of the last three card-carrying replies, then older ones newest first, and counts the rest", () => {
    const wide = (n: number) => `Decision ${n} ${"with a long reason that takes room ".repeat(14)}`;
    const messages: MessageRecord[] = [message("user", "Build it")];
    // 15 card-carrying replies of 3 cards each: 45 answered cards, as one real thread has.
    for (let reply = 0; reply < 15; reply += 1) {
      messages.push(card(`Round ${reply}`, [0, 1, 2].map((i) => [`Question ${reply}.${i}?`, wide(reply * 3 + i)])));
      messages.push(message("user", "answers"));
    }
    messages.push(message("assistant", lines("Plan", 2_000)));
    const ledger = makeLivingHandoffLedger({ title: "Thread", git, messages });
    expect(ledger.pinnedDecisions).toHaveLength(45);
    expect(ledger.decisionGroups).toEqual(Array.from({ length: 15 }, () => 3));
    const brief = renderLivingHandoffLedger(ledger, "continue", "/hub/evidence.md");
    for (let reply = 12; reply < 15; reply += 1) {
      for (const i of [0, 1, 2]) expect(brief).toContain(`Question ${reply}.${i}?\n  ${wide(reply * 3 + i)}`);
    }
    const shown = [...brief.matchAll(/Question (\d+)\.(\d)\?/g)].map((match) => Number(match[1]) * 3 + Number(match[2]));
    // In reading order, and without a hole: whatever is dropped is the oldest.
    expect(shown).toEqual([...shown].sort((a, b) => a - b));
    expect(shown).toEqual(Array.from({ length: shown.length }, (_, i) => 45 - shown.length + i));
    expect(shown.length).toBeGreaterThan(9);
    expect(shown.length).toBeLessThan(45);
    expect(brief).toContain(`- ${45 - shown.length} earlier answered cards are not shown here: /hub/evidence.md`);
    expect(brief).toContain("Plan step 1:");
    expect(estimateHandoffTokens(brief)).toBeLessThanOrEqual(BRIEF_TOKEN_LIMIT);
  });

  it("does not let a long file list push out the last reply", () => {
    const plan = lines("Plan", 2_500);
    const ledger = makeLivingHandoffLedger({ title: "Thread", git, messages: [message("user", "Go"), message("assistant", plan)] });
    ledger.git = {
      ...git,
      files: Array.from({ length: 400 }, (_, i) => ({ path: `src/feature/module-${i}/index.ts`, status: "modified" as const, additions: 12, deletions: 3, hunks: ["function update()"] }))
    };
    const brief = renderLivingHandoffLedger(ledger, "continue", "/hub/evidence.md");
    expect(brief).toContain(plan);
    expect(brief).toContain("src/feature/module-0/index.ts");
    expect(brief).not.toContain("src/feature/module-399/index.ts");
    expect(brief).toContain("Read the complete handoff evidence at /hub/evidence.md.");
    expect(estimateHandoffTokens(brief)).toBeLessThanOrEqual(BRIEF_TOKEN_LIMIT);
  });

  it("keeps the outgoing engine's prose out of a critique", () => {
    const ledger = makeLivingHandoffLedger({
      title: "Thread", git,
      messages: [message("user", "Ship it"), card("OUTGOING RATIONALE", [["Which store?", "SQLite"]])]
    });
    const critique = renderLivingHandoffLedger(ledger, "critique");
    expect(critique).toContain("Independent audit");
    expect(critique).toContain("Which store?\n  SQLite");
    expect(critique).not.toMatch(/OUTGOING RATIONALE|Last exchange|replied:/);
  });

  it("marks a failed last turn instead of quoting it", () => {
    const ledger = makeLivingHandoffLedger({
      title: "Thread", git,
      messages: [message("user", "Run it"), message("assistant", "Error: boom", { metadata: { error: "boom" } })]
    });
    expect(ledger.lastExchange).toMatchObject({ failed: true, assistant: "[Turn failed. See verification and failure evidence.]" });
    expect(renderLivingHandoffLedger(ledger, "unstick")).toContain("Claude replied:\n[Turn failed.");
  });

  it("still renders a ledger stored before the decision brief", () => {
    const stored: LivingHandoffLedger = {
      goal: "Old goal", git, pinnedDecisions: ["Q?\n  A"], verification: [], pointers: [],
      recentTurns: [{ user: "do it", assistant: "did it" }], synthesisStatus: "deterministic_only"
    };
    const brief = renderLivingHandoffLedger(stored, "continue");
    expect(brief).toContain("Old goal");
    expect(brief).toContain("- Q?\n  A");
    expect(brief).toContain("- User: do it\n  Assistant: did it");
    expect(brief).not.toContain("Last exchange");
  });
});

describe("warm delta (ADR 0057 decision 2)", () => {
  it("carries only what the resumed session has not seen", () => {
    const own = card("My plan, with a question.", [["Start with slice one?", "Yes, slice one"]]);
    const codexReply = lines("Codex built", 1_500);
    const messages = [
      message("user", "The goal the session already knows"),
      card("Earlier question.", [["Which store?", "SQLite"]]),
      message("user", "Which store? SQLite"),
      own,
      message("user", "Start with slice one? Yes"),
      message("assistant", codexReply, { agent: "codex" })
    ];
    const ledger = makeLivingHandoffLedger({ title: "Thread", git, messages });
    const unseen = answeredCardGroups(messages.slice(messages.indexOf(own)));
    expect(unseen).toEqual([["Start with slice one?\n  Yes, slice one"]]);
    const delta = renderDeltaPatch({
      invalidatedFiles: ["src/a.ts"],
      ledger: { ...ledger, goal: "", pinnedDecisions: unseen.flat(), decisionGroups: [1], recentTurns: ledger.recentTurns.slice(0, 1) }
    }, "continue", "/hub/evidence.md");
    expect(delta.startsWith("## INVALIDATED FILES — RE-READ BEFORE EDITING\n- \"src/a.ts\"")).toBe(true);
    expect(delta).toContain("Start with slice one?\n  Yes, slice one");
    expect(delta).toContain("Codex replied:");
    expect(delta).toContain(codexReply);
    expect(delta).not.toMatch(/## Goal|Which store\?|The goal the session already knows/);
    expect(estimateHandoffTokens(delta)).toBeLessThanOrEqual(DELTA_TOKEN_LIMIT);
  });

  it("cuts the other engine's reply to the delta's own cap", () => {
    const reply = lines("Codex built", 5_000);
    const ledger = makeLivingHandoffLedger({ title: "Thread", git, messages: [message("user", "Go"), message("assistant", reply, { agent: "codex" })] });
    const whole = renderDeltaPatch({ invalidatedFiles: [], ledger: { ...ledger, goal: "" } }, "continue", "/hub/evidence.md", Number.POSITIVE_INFINITY);
    const exchange = whole.slice(whole.indexOf("## Last exchange"));
    expect(estimateHandoffTokens(exchange)).toBeLessThanOrEqual(DELTA_REPLY_TOKEN_CAP + 10);
    expect(exchange).toContain("left out here");
    expect(estimateHandoffTokens(whole)).toBeLessThanOrEqual(DELTA_TOKEN_LIMIT);
  });
});
