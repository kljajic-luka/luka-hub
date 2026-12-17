import { describe, expect, it } from "vitest";
import { committedStreamText } from "../src/utils/streamCommit.ts";
import { READING_ANSWER, readingStreamChunks } from "../../../ops/qa/fixtures/longStream.mjs";

/** Every frame a live reply could show while `chunks` arrive. */
function replay(chunks: string[]) {
  const shown: string[] = [];
  let text = "";
  for (const chunk of chunks) shown.push(committedStreamText((text += chunk)));
  return { text, shown };
}

describe("live reply text (ADR 0073 F04 A, audit S07)", () => {
  it("shows complete words only and never a half word", () => {
    expect(committedStreamText("The cache ke")).toBe("The cache ");
    expect(committedStreamText("The cache key ")).toBe("The cache key ");
    expect(committedStreamText("The cache key\n")).toBe("The cache key\n");
    expect(committedStreamText("Hel")).toBe("");
    expect(committedStreamText("")).toBe("");
  });

  it("holds a code fence until its line is complete, so the label never reads y on its way to yaml", () => {
    expect(committedStreamText("Run this:\n\n``")).toBe("Run this:\n\n");
    expect(committedStreamText("Run this:\n\n```y")).toBe("Run this:\n\n");
    expect(committedStreamText("Run this:\n\n``` ya")).toBe("Run this:\n\n");
    expect(committedStreamText("Run this:\n\n   ~~~yam")).toBe("Run this:\n\n");
    expect(committedStreamText("Run this:\n\n```yaml\n")).toBe("Run this:\n\n```yaml\n");
    expect(committedStreamText("```yaml\nkey: 1\n``")).toBe("```yaml\nkey: 1\n");
  });

  it("keeps the prose before a tool visible across later events without exposing partial fences", () => {
    const prose = "Running tests.";
    expect(committedStreamText(prose, prose.length)).toBe(prose);
    expect(committedStreamText(prose + " Next", prose.length)).toBe(prose + " ");
    const fence = prose + "\n```y";
    expect(committedStreamText(fence, fence.length)).toBe(prose + "\n");
  });

  it("lets a long run without spaces through instead of holding it", () => {
    const url = "https://example.invalid/" + "a".repeat(40);
    expect(committedStreamText(`See ${url}`)).toBe(`See ${url}`);
  });

  it("only grows, as a prefix of what arrived, over the split-word fixture", () => {
    const { text, shown } = replay(readingStreamChunks());
    expect(text).toBe(READING_ANSWER);
    for (let i = 0; i < shown.length; i += 1) {
      expect(READING_ANSWER.startsWith(shown[i]!)).toBe(true);
      if (i > 0) expect(shown[i]!.startsWith(shown[i - 1]!)).toBe(true);
    }
    expect(shown.some((s) => /```y(?!aml)/.test(s))).toBe(false);
    // The last fragment has no space after it: only the finished reply shows it (MessageList).
    expect(shown.at(-1)!.endsWith("of the ")).toBe(true);
  });
});
