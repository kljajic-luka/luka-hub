import { afterEach, describe, expect, it } from "vitest";
import { appendTranscriptText, formatVoiceElapsed, voiceStatusTag } from "../src/components/VoiceButton.tsx";
import { loadComposerDrafts, saveComposerDrafts } from "../src/utils/composerDrafts.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    }
  };
}

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

describe("voice recent recordings helpers", () => {
  it("formats elapsed durations and status tags", () => {
    expect(formatVoiceElapsed(0)).toBe("0:00");
    expect(formatVoiceElapsed(130)).toBe("2:10");
    expect(voiceStatusTag("transcribed")).toBeNull();
    expect(voiceStatusTag("silent")).toBe("Quiet");
    expect(voiceStatusTag("error")).toBe("Failed");
    expect(voiceStatusTag("uploaded")).toBe("Audio saved");
  });

  it("persists composer drafts in localStorage and migrates sessionStorage drafts", () => {
    const local = makeMemoryStorage();
    const session = makeMemoryStorage();
    session.setItem("luka-hub-composer-drafts-v1", JSON.stringify({ "t-1": "unsent voice note" }));
    (globalThis as { window?: unknown }).window = { localStorage: local, sessionStorage: session };

    expect(loadComposerDrafts()).toEqual({ "t-1": "unsent voice note" });

    saveComposerDrafts({ "t-1": "unsent voice note", __hub__: "draft" });
    expect(session.getItem("luka-hub-composer-drafts-v1")).toBeNull();
    expect(loadComposerDrafts()).toEqual({ "t-1": "unsent voice note", __hub__: "draft" });

    saveComposerDrafts({});
    expect(loadComposerDrafts()).toEqual({});
  });

  it("appends transcribed text cleanly onto an existing draft", () => {
    expect(appendTranscriptText("", "Fix the button")).toBe("Fix the button");
    expect(appendTranscriptText("   ", "  Fix the button  ")).toBe("Fix the button");
    expect(appendTranscriptText("Fix the button", "on mobile  ")).toBe("Fix the button on mobile");
    expect(appendTranscriptText("Existing note   ", "")).toBe("Existing note   ");
  });
});
