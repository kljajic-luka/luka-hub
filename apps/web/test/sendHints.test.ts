import { describe, expect, it } from "vitest";
import type { ThreadCacheState, ThreadRecord } from "../src/types.ts";
import { buildAttachmentCostHint } from "../src/utils/attachmentReview.ts";
import { COLD_REREAD_MIN, MODEL_CHANGE_MIN, coldHint, modelChangeHint } from "../src/utils/sendHints.ts";

const T0 = Date.parse("2026-12-12T12:00:00Z");
const WARM = T0 + 60_000;
const COLD = T0 + 3_600_000 + 1;
const cache = (over: Partial<ThreadCacheState> = {}): ThreadCacheState => ({
  lastRequestAt: new Date(T0).toISOString(),
  windowSec: 3600,
  first: { promptTokens: 1000, cacheReadTokens: 900, cacheWriteTokens: 100 },
  resumed: true,
  cacheBreak: null,
  ...over
});
const thread = (usedTokens: number, state: ThreadCacheState | null = cache(), agent = "claude", sessions?: Record<string, string>) =>
  ({
    id: "t1",
    agentSessions: sessions ?? { [agent]: "s1" },
    agentContextUsage: { [agent]: { usedTokens, agent, updatedAt: "", cache: state } }
  }) as unknown as ThreadRecord;

describe("the cold-thread hint", () => {
  it("appears only when the cache has run out and the reread is over 100k tokens", () => {
    expect(COLD_REREAD_MIN).toBe(100_000);
    expect(coldHint(thread(100_000), "claude", COLD)).toBeNull();
    expect(coldHint(thread(100_001), "claude", WARM)).toBeNull();
    const hint = coldHint(thread(140_000), "claude", COLD);
    expect(hint?.text).toMatch(/^Cold since \d\d:\d\d\. Sending makes Claude read about 140k tokens again\.$/);
    expect(hint?.key).toBe(`t1:claude:${new Date(T0).toISOString()}`);
  });

  it("says nothing where the hub does not know: no window, not measured, no session", () => {
    expect(coldHint(thread(500_000, cache({ windowSec: 0 }), "antigravity"), "antigravity", COLD)).toBeNull();
    expect(coldHint(thread(500_000, null), "claude", COLD)).toBeNull();
    expect(coldHint(thread(500_000, cache(), "claude", {}), "claude", COLD)).toBeNull();
    expect(coldHint(thread(500_000), "codex", COLD)).toBeNull();
    expect(coldHint(null, "claude", COLD)).toBeNull();
  });
});

describe("the model-change hint", () => {
  it("appears only inside a warm thread over 50k tokens", () => {
    expect(MODEL_CHANGE_MIN).toBe(50_000);
    expect(modelChangeHint(thread(50_000), "claude", WARM)).toBeNull();
    expect(modelChangeHint(thread(62_000), "claude", COLD)).toBeNull();
    expect(modelChangeHint(thread(62_000), "claude", WARM)).toEqual({
      reread: "rereads 62.0k",
      note: "Thinking keeps the cache. Another model may reread about 62.0k tokens again."
    });
  });

  it("says nothing where the hub does not know", () => {
    expect(modelChangeHint(thread(500_000, cache({ windowSec: 0 }), "antigravity"), "antigravity", WARM)).toBeNull();
    expect(modelChangeHint(thread(500_000, null), "claude", WARM)).toBeNull();
    expect(modelChangeHint(null, "claude", WARM)).toBeNull();
  });
});

describe("attachment cost hints are counted apart from cold-thread hints", () => {
  it("keeps cold-thread token math independent of attachment estimates", () => {
    expect(coldHint(thread(99_000), "claude", COLD)).toBeNull();
    const attHint = buildAttachmentCostHint({
      engine: "claude",
      supported: true,
      blocks: [
        {
          position: 1,
          attachmentId: "att_12345678",
          filename: "big.txt",
          mimeType: "text/plain",
          kind: "text",
          sizeBytes: 8_000,
          deliveryMode: "inline_text",
          text: "x",
          includedBytes: 8_000,
          formattedBlock: "",
          estimatedTokens: 2_000
        }
      ],
      appendix: "",
      prompt: "",
      totalBytes: 8_000,
      inlineBytes: 8_000,
      inlineLimitBytes: 128 * 1024,
      perFileInlineLimitBytes: 48 * 1024,
      estimatedAddedTokens: 2_000,
      estimateUncertain: true,
      imageCount: 0,
      heavy: {
        required: false,
        reasons: [],
        approvalKey: "v1:claude:att_12345678",
        estimatedAddedTokens: 2_000,
        imageCount: 0,
        tokenThreshold: 10_000,
        imageThreshold: 10
      }
    });
    expect(attHint?.text).toBe("~2.0k added tokens (est.)");
  });
});
