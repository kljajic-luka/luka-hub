import { describe, expect, it } from "vitest";
import { shouldOfferDistill } from "../src/utils/distillOffer.ts";

describe("shouldOfferDistill", () => {
  it("offers once per thread until new messages arrive and skips if already distilled", () => {
    expect(
      shouldOfferDistill({
        threadId: "t1",
        messageCount: 4,
        hasAssistantMessage: true,
        isRunning: false
      })
    ).toBe(true);

    expect(
      shouldOfferDistill({
        threadId: "t1",
        messageCount: 4,
        hasAssistantMessage: true,
        isRunning: false,
        dismissedMessageCount: 4
      })
    ).toBe(false);

    expect(
      shouldOfferDistill({
        threadId: "t1",
        messageCount: 4,
        hasAssistantMessage: true,
        isRunning: false,
        lastDistilledMessageCount: 4
      })
    ).toBe(false);

    // Resets when new messages arrive.
    expect(
      shouldOfferDistill({
        threadId: "t1",
        messageCount: 6,
        hasAssistantMessage: true,
        isRunning: false,
        lastDistilledMessageCount: 4,
        dismissedMessageCount: 4
      })
    ).toBe(true);

    // Suppresses during active runs or empty threads.
    expect(
      shouldOfferDistill({
        threadId: "t1",
        messageCount: 6,
        hasAssistantMessage: true,
        isRunning: true
      })
    ).toBe(false);
  });
});
