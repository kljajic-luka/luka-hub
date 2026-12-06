import { describe, expect, it } from "vitest";
import { deriveMascotMood, MASCOT_PROMPT_PACK, MASCOT_STATES } from "../src/utils/mascot.ts";

describe("mascot mood derivation", () => {
  it("maps idle, celebrating, pending Grok, and error states", () => {
    expect(deriveMascotMood({ streaming: false, activity: [], elapsedSec: 0 }).state).toBe("idle");
    expect(
      deriveMascotMood({ streaming: false, activity: [], elapsedSec: 0, recentlyFinished: true }).state
    ).toBe("celebrating");
    expect(
      deriveMascotMood({ streaming: false, activity: [], elapsedSec: 0, isPendingGrok: true }).state
    ).toBe("waiting");
    expect(
      deriveMascotMood({ streaming: false, activity: [], elapsedSec: 0, hasError: true }).state
    ).toBe("dizzy");
  });

  it("maps thinking, editing, searching, and terminal tools to warm plain-English narration", () => {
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
    expect(typing.narration).toBe("patching App.tsx");

    const searching = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Grep", detail: "MascotSprite" }],
      elapsedSec: 4
    });
    expect(searching.state).toBe("searching");
    expect(searching.narration).toBe("searching for MascotSprite");

    const terminal = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Bash", detail: "npm run build" }],
      elapsedSec: 5
    });
    expect(terminal.state).toBe("terminal");
    expect(terminal.narration).toContain("building the app");
  });

  it("escalates slow test runs into waiting coffee mode after 15s", () => {
    const earlyTest = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Bash", detail: "vitest run" }],
      elapsedSec: 5
    });
    expect(earlyTest.state).toBe("terminal");
    expect(earlyTest.narration).toContain("running tests");

    const longTest = deriveMascotMood({
      streaming: true,
      activity: [{ kind: "tool", title: "Bash", detail: "vitest run" }],
      elapsedSec: 18
    });
    expect(longTest.state).toBe("waiting");
    expect(longTest.narration).toContain("coffee");
  });

  it("includes prompt pack entries for master + all 8 states", () => {
    expect(MASCOT_STATES).toHaveLength(8);
    expect(MASCOT_PROMPT_PACK.find((p) => p.id === "master")).toBeTruthy();
    for (const st of MASCOT_STATES) {
      expect(MASCOT_PROMPT_PACK.some((p) => p.id === st)).toBe(true);
    }
  });
});
