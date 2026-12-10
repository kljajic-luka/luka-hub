import { describe, expect, it } from "vitest";
import type { MessageRecord } from "../src/db.js";
import { parseGrokDropReply } from "../src/grokDrop.js";
import {
  buildTurnCardRepairPrompt,
  extractTurnCard,
  isTurnCardRepairReply,
  originalReplyForRepair,
  parseTurnCard
} from "../src/turnCard.js";

function fence(json: string): string {
  return ["```hub-baton", json, "```"].join("\n");
}

function msg(partial: Partial<MessageRecord> & Pick<MessageRecord, "id" | "role">): MessageRecord {
  return {
    threadId: "t1",
    agent: null,
    content: "",
    metadata: null,
    createdAt: "2026-12-10T10:00:00Z",
    ...partial
  };
}

describe("turn card parser (ADR 0041)", () => {
  it("parses a full v2 card", () => {
    const res = parseTurnCard({
      act: "propose",
      confidence: 0.8,
      artifacts: ["docs/adr/0041.md", " PR #81 "],
      next: "@grok-critic",
      turns_left: 3,
      note: "Check the schema",
      state_ops: [
        { op: "add_decision", text: "Cards live in hub-baton" },
        { op: "set_plan", steps: ["parser", "repair", "chip"] },
        { op: "resolve_question", id: "q1" }
      ]
    });
    expect(res).toEqual({
      ok: true,
      card: {
        version: 2,
        act: "propose",
        confidence: 0.8,
        artifacts: ["docs/adr/0041.md", "PR #81"],
        next: "grok-critic",
        turnsLeft: 3,
        note: "Check the schema",
        stateOps: [
          { op: "add_decision", text: "Cards live in hub-baton" },
          { op: "set_plan", steps: ["parser", "repair", "chip"] },
          { op: "resolve_question", id: "q1" }
        ]
      }
    });
  });

  it("fills next from ask_luka and done, and accepts numeric strings", () => {
    const ask = parseTurnCard({ act: "ask-luka", confidence: "0.4" });
    expect(ask).toMatchObject({ ok: true, card: { act: "ask_luka", next: "luka", confidence: 0.4 } });
    const done = parseTurnCard({ act: "done" });
    expect(done).toMatchObject({ ok: true, card: { act: "done", next: "none" } });
  });

  it("reports every problem in an invalid v2 card", () => {
    const res = parseTurnCard({
      act: "vibe",
      confidence: 80,
      artifacts: [1],
      turns_left: -1,
      state_ops: [{ op: "drop_table" }, { op: "add_decision" }, { op: "set_plan", steps: [] }]
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^act must be one of/),
        "confidence must be a number from 0 to 1",
        "artifacts must be a list of strings",
        "turns_left must be a whole number of 0 or more",
        expect.stringMatching(/^next is required/),
        expect.stringMatching(/^state_ops\[0\]\.op must be one of/),
        "state_ops[1]: add_decision needs text",
        "state_ops[2]: set_plan needs steps, a non-empty list of strings"
      ])
    );
  });

  it("rejects contradictions between act and next", () => {
    expect(parseTurnCard({ act: "ask_luka", next: "grok-pm" })).toMatchObject({
      ok: false,
      errors: ["act ask_luka must hand to luka"]
    });
    expect(parseTurnCard({ act: "done", next: "claude" })).toMatchObject({
      ok: false,
      errors: ["act done must hand to none or luka"]
    });
  });

  it("keeps ADR 0040 blocks working as version 1, leniently", () => {
    const res = parseTurnCard({ next: "agy", turns_left: "bad", handoff_note: "go" });
    expect(res).toEqual({
      ok: true,
      card: {
        version: 1,
        next: "antigravity",
        turnsLeft: null,
        note: "go",
        act: null,
        confidence: null,
        artifacts: [],
        stateOps: []
      }
    });
    expect(parseTurnCard({ note: "no next" })).toEqual({ ok: false, errors: ["next is required"] });
  });
});

describe("extractTurnCard", () => {
  it("strips the last valid card and keeps the text", () => {
    const text = [
      "Plan ready.",
      "",
      fence('{"next":"grok-pm"}'),
      "",
      fence('{"act":"handoff","confidence":0.9,"next":"session"}')
    ].join("\n");
    const res = extractTurnCard(text);
    expect(res.cleanedText).toBe("Plan ready.");
    expect(res.card).toMatchObject({ version: 2, act: "handoff", next: "session" });
    expect(res.invalid).toBeNull();
  });

  it("reports a broken card and leaves it in the text for Luka", () => {
    const text = `Did it.\n\n${fence('{"act":"ship","next":"claude"}')}`;
    const res = extractTurnCard(text);
    expect(res.card).toBeNull();
    expect(res.cleanedText).toBe(text);
    expect(res.invalid?.errors[0]).toMatch(/^act must be one of/);
  });

  it("prefers a valid card over an earlier broken one", () => {
    const res = extractTurnCard(`${fence("{oops")}\n${fence('{"next":"luka"}')}`);
    expect(res.card?.next).toBe("luka");
    expect(res.invalid).toBeNull();
  });

  it("ignores replies with no card and strips empty blocks", () => {
    expect(extractTurnCard("Just text.")).toMatchObject({ card: null, invalid: null });
    expect(extractTurnCard(`Text\n\n${fence("")}`)).toMatchObject({ cleanedText: "Text", card: null, invalid: null });
  });
});

describe("Grok drop replies with turn cards", () => {
  it("reads v2 fields from frontmatter, strips template comments and merges body state_ops", () => {
    const parsed = parseGrokDropReply(
      [
        "---",
        "request_id: r1",
        "persona: grok-critic",
        "next: session # session | grok-pm | luka",
        "act: critique",
        "confidence: 0.35",
        "artifacts: [docs/a.md, PR #9]",
        "turns_left: 2",
        "handoff_note: Fix PR #9 first",
        "---",
        "Two risks.",
        "",
        fence('{"next":"session","state_ops":[{"op":"open_question","text":"Who owns retries?"}]}')
      ].join("\n")
    );
    expect(parsed.invalidCard).toBeNull();
    expect(parsed.reply).toBe("Two risks.");
    expect(parsed.baton).toEqual({
      version: 2,
      act: "critique",
      confidence: 0.35,
      artifacts: ["docs/a.md", "PR #9"],
      next: "session",
      turnsLeft: 2,
      note: "Fix PR #9 first",
      stateOps: [{ op: "open_question", text: "Who owns retries?" }]
    });
    expect(parsed.next).toBe("session");
  });

  it("keeps old frontmatter batons working and flags a broken one", () => {
    const old = parseGrokDropReply(
      ["---", "request_id: r2", "next: luka", "turns_left: 0", "---", "Over to you."].join("\n")
    );
    expect(old.baton).toMatchObject({ version: 1, next: "luka", turnsLeft: 0 });
    expect(old.turnsLeft).toBe(0);

    const broken = parseGrokDropReply(
      ["---", "request_id: r3", "next: session", "act: maybe", "---", "Hmm."].join("\n")
    );
    expect(broken.baton).toBeNull();
    expect(broken.invalidCard?.errors[0]).toMatch(/^act must be one of/);
  });
});

describe("turn card repair bookkeeping", () => {
  const repairNotice = (speaker: string) =>
    msg({
      id: "n1",
      role: "system",
      agent: "hub",
      content: "repair",
      metadata: { batonNotice: true, turnCardRepair: true, speaker, originalReply: "The real answer." }
    });

  it("counts the first reply after a repair request as the repair", () => {
    const base = [msg({ id: "u1", role: "user", content: "go" })];
    const first = msg({ id: "a1", role: "assistant", agent: "claude", content: "work" });
    expect(isTurnCardRepairReply([...base, first], "claude")).toBe(false);

    const repaired = msg({ id: "a2", role: "assistant", agent: "claude", content: "" });
    const afterRepair = [...base, first, repairNotice("claude"), repaired];
    expect(isTurnCardRepairReply(afterRepair, "claude")).toBe(true);
    expect(isTurnCardRepairReply(afterRepair, "antigravity")).toBe(false);
    expect(originalReplyForRepair(afterRepair, "claude")).toBe("The real answer.");

    const later = msg({ id: "a3", role: "assistant", agent: "claude", content: "next turn" });
    expect(isTurnCardRepairReply([...afterRepair, later], "claude")).toBe(false);
  });

  it("matches Grok personas by personaId and ignores pending placeholders", () => {
    const pending = msg({ id: "p1", role: "assistant", agent: "grok", metadata: { pending: true, personaId: "grok-pm" } });
    const reply = msg({ id: "g1", role: "assistant", agent: "grok", metadata: { personaId: "grok-pm" } });
    expect(isTurnCardRepairReply([repairNotice("grok-pm"), pending, reply], "grok-pm")).toBe(true);
  });

  it("forgets repairs from before Luka's latest message", () => {
    const messages = [repairNotice("claude"), msg({ id: "u2", role: "user", content: "new ask" })];
    expect(isTurnCardRepairReply(messages, "claude")).toBe(false);
    expect(originalReplyForRepair(messages, "claude")).toBeNull();
  });

  it("names the errors in the repair prompt", () => {
    const prompt = buildTurnCardRepairPrompt(["confidence must be a number from 0 to 1"]);
    expect(prompt).toContain("- confidence must be a number from 0 to 1");
    expect(prompt).toContain("```hub-baton");
    expect(prompt).toContain("ask_luka");
  });
});
