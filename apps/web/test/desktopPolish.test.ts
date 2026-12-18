import { describe, expect, it } from "vitest";
import { copyStats, markFenceEnding } from "../src/utils/copyPayload.ts";
import { recapLabel } from "../src/components/SayBackCard.tsx";
import type { SayBackCard, SayBackState } from "../src/types.ts";

describe("exact fenced copy", () => {
  it.each([["", 0], ["a\n", 1], ["\n\n", 2], [" 😀\r\n\r\n尾 \r\n", 3]] as const)("counts %j without a phantom line", (text, lines) => {
    expect(copyStats(text).lines).toBe(lines);
    expect(copyStats(text).characters).toBe([...text].length);
  });
  it.each([["~~~text\n one  \n\n~~~", "\n"], ["```\r\nＡ\r\n```", "\r\n"], ["```text\nunfinished", ""], ["```\n```", ""]])("keeps the actual fence ending", (value, ending) => {
    const node = { type: "code", position: { start: { offset: 0 }, end: { offset: value.length } }, data: { hProperties: {} } };
    markFenceEnding()(node, { value });
    expect(node.data.hProperties).toEqual({ dataFenceEnding: ending });
  });
});
describe("header recap speaks only confirmed state", () => {
  const at = Date.now();
  const base: SayBackState = { card: null, filing: false, model: { available: true, running: false, model: "fixture" }, autoAt: new Date(at + 1000).toISOString() };
  const card: SayBackCard = { status: "ready", threadId: "fixture", upToMessageId: "turn", startedAt: "", items: [], stats: { ownerTurns: 1, words: 3, voiceMinutes: 0, chunks: 1, localOnlyChunks: 1, rejected: {} } };
  const label = (state: SayBackState, now = at) => recapLabel(state, "turn", false, false, now);
  it("never treats a deadline or an absent schedule as a running model", () => {
    expect(label(base)).toMatch(/^Recap scheduled · /);
    expect(label(base, at + 1000)).toBe("Waiting for recap");
    expect(label({ ...base, autoAt: undefined })).toBe("Local recap");
    expect(label({ ...base, model: null })).toBe("Recap unavailable");
  });
  it("distinguishes all returned outcomes", () => {
    for (const [status, text] of [["ready", "Recap ready · 0 saved"], ["failed", "Recap failed"], ["running", "Preparing recap"], ["empty", "Recap empty"]] as const) {
      expect(label({ ...base, card: { ...card, status } })).toBe(text);
    }
  });
});
