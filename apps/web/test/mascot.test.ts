import { describe, expect, it } from "vitest";
import { deriveMascotMood, MASCOT_STATE_LABELS, MASCOT_STATES } from "../src/utils/mascot.ts";

describe("mascot mood derivation (first-person voice)", () => {
  it("maps idle, celebrating, pending Grok, needs-you, and error states", () => {
    const idle = deriveMascotMood({ streaming: false, activity: [], elapsedSec: 0 });
    expect(idle.state).toBe("idle");
    expect(idle.narration).toBe("Ready when you are.");

    const celebrating = deriveMascotMood({
      streaming: false,
      activity: [],
      elapsedSec: 0,
      recentlyFinished: true
    });
    expect(celebrating.state).toBe("celebrating");
    expect(celebrating.narration).toContain("Done!");

    const waitingGrok = deriveMascotMood({
      streaming: false,
      activity: [],
      elapsedSec: 0,
      isPendingGrok: true
    });
    expect(waitingGrok.state).toBe("waiting");
    expect(waitingGrok.narration).toContain("Grok");

    const needsAnswer = deriveMascotMood({
      streaming: false,
      activity: [],
      elapsedSec: 0,
      pendingQuestionsCount: 2
    });
    expect(needsAnswer.state).toBe("waiting");
    expect(needsAnswer.narration).toBe("I need your pick on 2 questions.");

    const dizzy = deriveMascotMood({
      streaming: false,
      activity: [],
      elapsedSec: 0,
      hasError: true
    });
    expect(dizzy.state).toBe("dizzy");
    expect(dizzy.narration).toMatch(/snag|error/i);
  });

  it("maps thinking, editing, searching, and terminal tools to first-person plain English", () => {
    const thinking = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "thinking", title: "Inspecting the router logic" }],
      elapsedSec: 2
    });
    expect(thinking.state).toBe("thinking");
    expect(thinking.narration).toBe("Inspecting the router logic");

    const typing = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Edit", detail: "apps/web/src/App.tsx" }],
      elapsedSec: 4
    });
    expect(typing.state).toBe("typing");
    expect(typing.narration).toContain("App.tsx");

    const searching = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Grep", detail: "MascotSprite" }],
      elapsedSec: 4
    });
    expect(searching.state).toBe("searching");
    expect(searching.narration).toContain("searching");

    const terminal = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Bash", detail: "npm run build" }],
      elapsedSec: 5
    });
    expect(terminal.state).toBe("terminal");
    expect(terminal.narration).toContain("building the app");
    expect(terminal.narration).not.toContain("npm run build");
  });

  it("escalates slow test runs into waiting mode after 15s without raw commands", () => {
    const earlyTest = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Bash", detail: "npx vitest run", status: "running" }],
      elapsedSec: 5
    });
    expect(earlyTest.state).toBe("terminal");
    expect(earlyTest.narration).toContain("running the tests");
    expect(earlyTest.narration).not.toContain("vitest");

    const longTest = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Bash", detail: "npx vitest run", status: "running" }],
      elapsedSec: 18
    });
    expect(longTest.state).toBe("waiting");
    expect(longTest.narration).toContain("waiting for them to finish");
    expect(longTest.narration).not.toContain("vitest");
  });

  it("defines labels for all 9 mascot states", () => {
    expect(MASCOT_STATES).toHaveLength(9);
    for (const st of MASCOT_STATES) {
      expect(typeof MASCOT_STATE_LABELS[st]).toBe("string");
      expect(MASCOT_STATE_LABELS[st].length).toBeGreaterThan(0);
    }
  });
});
