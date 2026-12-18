import { afterEach, describe, expect, it } from "vitest";
import { claimVoice, releaseVoice, voiceBusyMessage, voiceHolder } from "../src/utils/voiceOwner.ts";

describe("one recorder at a time (ADR 0079 decision 4)", () => {
  afterEach(() => {
    const h = voiceHolder();
    if (h) releaseVoice(h.id);
  });

  it("lets the first button hold the recorder and tells the second where it is", () => {
    expect(claimVoice("question", "the question card")).toBe(true);
    expect(claimVoice("bar", "the message bar")).toBe(false);
    expect(voiceHolder()).toEqual({ id: "question", place: "the question card" });
    expect(voiceBusyMessage()).toBe("Already recording in the question card. Stop it there first.");
  });

  it("gives the recorder back only from its holder, and a holder may claim again", () => {
    expect(claimVoice("question", "the question card")).toBe(true);
    releaseVoice("bar");
    expect(voiceHolder()?.id).toBe("question");
    expect(claimVoice("question", "the question card")).toBe(true);
    releaseVoice("question");
    expect(voiceHolder()).toBeNull();
    expect(claimVoice("bar", "the message bar")).toBe(true);
  });
});
