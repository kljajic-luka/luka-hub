import { describe, expect, it } from "vitest";
import { createOpenGate, filesInScope, outputPath, outputSubtitle, scopeKey, shortFileName } from "../src/utils/fileScope.ts";

/** ADR 0075 F40, F71 and S27 (iPhone audit 05 session 03). */
const file = (id: string, workspaceId: string, threadId: string | null) => ({ id, workspaceId, threadId });

describe("Inspector files stay in their thread", () => {
  const files = [file("a", "rhythm", "metronome"), file("b", "rhythm", "lesson"), file("c", "studio", "metronome"), file("d", "rhythm", null)];

  it("lists only the open thread's files, in its own project", () => {
    expect(filesInScope(files, { workspaceId: "rhythm", threadId: "metronome" }).map((f) => f.id)).toEqual(["a"]);
    expect(filesInScope(files, { workspaceId: "rhythm", threadId: "lesson" }).map((f) => f.id)).toEqual(["b"]);
  });

  it("lists nothing on Home, whatever project the page last loaded", () => {
    expect(filesInScope(files, { workspaceId: "rhythm", threadId: null })).toEqual([]);
  });

  it("a file opened slowly opens only while its thread is still on screen and it is the newest ask", () => {
    const gate = createOpenGate();
    const metronome = scopeKey({ workspaceId: "rhythm", threadId: "metronome" });
    const lesson = scopeKey({ workspaceId: "rhythm", threadId: "lesson" });

    const first = gate.begin(metronome);
    expect(first(lesson)).toBe(false); // switched thread while the hub was checking
    expect(first(metronome)).toBe(true);

    const older = gate.begin(metronome);
    const newer = gate.begin(metronome);
    expect(older(metronome)).toBe(false); // a second tap wins
    expect(newer(metronome)).toBe(true);

    gate.cancel(); // a switch cancels anything still on its way
    expect(newer(metronome)).toBe(false);
    expect(scopeKey({ workspaceId: "rhythm", threadId: null })).not.toBe(metronome);
  });
});

describe("Names you can tell apart", () => {
  it("keeps short names whole", () => {
    expect(shortFileName("waveform.svg")).toBe("waveform.svg");
    expect(shortFileName("click-sounds.md")).toBe("click-sounds.md");
  });

  it("cuts long names in the middle, keeping the start and the extension", () => {
    const a = shortFileName("click-sound-woodblock-soft.wav");
    const b = shortFileName("click-sound-rimshot-bright.wav");
    expect(a).toBe("click-sound-woo….wav");
    expect(a.length).toBe(20);
    expect(a).not.toBe(b);
    expect(shortFileName("a-very-long-name-without-extension")).toBe("a-very-long-name-wi…");
  });

  it("names the engine by its product name, with the kind in words", () => {
    expect(outputSubtitle({ filename: "waveform.svg", kind: "image", agent: "claude" })).toBe("waveform.svg · Image · Claude");
    expect(outputSubtitle({ filename: "plan.md", kind: "report", agent: "antigravity" })).toBe("plan.md · Report · Antigravity");
    expect(outputSubtitle({ filename: "x.bin", kind: "file", agent: null })).toBe("x.bin · File");
  });

  it("gives the full path from the hub's folder on demand", () => {
    expect(outputPath({ runId: "qa-run-click-1", relPath: "shots/waveform.svg" })).toBe(".hub/runs/qa-run-click-1/outputs/shots/waveform.svg");
  });
});
