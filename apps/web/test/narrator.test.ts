import { describe, expect, it } from "vitest";
import {
  coalesceActivityBurst,
  createAriaLiveState,
  createNarratorHoldState,
  extractAgentSentence,
  NARRATOR_ARIA_THROTTLE_MS,
  NARRATOR_MAX_CHARS,
  NARRATOR_MIN_HOLD_MS,
  sanitizeNarratorLine,
  stepAriaLiveAnnouncement,
  stepNarratorHold
} from "../src/utils/narrator.ts";

describe("free narrator layer and voice rules", () => {
  it("transforms Let me / I'll into I'm ...ing and enforces voice rules", () => {
    expect(sanitizeNarratorLine("Let me check the sidebar layout.")).toBe(
      "I'm checking the sidebar layout."
    );
    expect(sanitizeNarratorLine("I'll update WorkspaceSidebar.tsx now.")).toBe(
      "I'm updating WorkspaceSidebar.tsx now."
    );
    expect(sanitizeNarratorLine("Running `npx vitest run`! ✨")).toBe(
      "Running the tests."
    );
    expect(sanitizeNarratorLine("Done! Everything works!!", { allowExclamation: true })).toBe(
      "Done! Everything works."
    );

    const long = "I'm reading a very long explanation about why the sidebar component needs to collapse cleanly on desktop screens and phones.";
    const cleaned = sanitizeNarratorLine(long);
    expect(cleaned.length).toBeLessThanOrEqual(NARRATOR_MAX_CHARS);
    expect(cleaned.endsWith("...")).toBe(true);
  });

  it("extracts the first between-step sentence and ignores raw code/commands", () => {
    const sentence = extractAgentSentence(
      "Let me read the sidebar component to see how it collapses. Then I will update App.tsx."
    );
    expect(sentence).toBe("I'm reading the sidebar component to see how it collapses.");

    expect(extractAgentSentence("```ts\nconst x = 1;\n```")).toBeNull();
    expect(extractAgentSentence("$ git status")).toBeNull();
  });

  it("coalesces consecutive read/search/edit bursts", () => {
    expect(
      coalesceActivityBurst([
        { kind: "tool", title: "Read", detail: "src/components/WorkspaceSidebar.tsx" },
        { kind: "tool", title: "Read", detail: "src/utils/sidebarRail.ts" },
        { kind: "tool", title: "Read", detail: "src/App.tsx" }
      ])
    ).toBe("I'm reading 3 files about the sidebar.");

    expect(
      coalesceActivityBurst([
        { kind: "tool", title: "Edit", detail: "a.ts" },
        { kind: "tool", title: "Edit", detail: "b.ts" }
      ])
    ).toBe("I'm updating 2 files.");
  });

  it("holds non-urgent lines for 2.5 s while urgent/server lines cut through", () => {
    let hold = createNarratorHoldState("", 0);
    const first = stepNarratorHold(hold, { text: "I'm reading App.tsx.", source: "free" }, 1000);
    expect(first.changed).toBe(true);
    hold = first.state;

    const tooSoon = stepNarratorHold(hold, { text: "I'm editing App.tsx.", source: "free" }, 2000);
    expect(tooSoon.changed).toBe(false);

    const afterHold = stepNarratorHold(
      hold,
      { text: "I'm editing App.tsx.", source: "free" },
      1000 + NARRATOR_MIN_HOLD_MS
    );
    expect(afterHold.changed).toBe(true);
    hold = afterHold.state;

    const serverCutIn = stepNarratorHold(
      hold,
      { text: "I'm wiring the sidebar collapse shortcut.", source: "server" },
      1000 + NARRATOR_MIN_HOLD_MS + 100
    );
    expect(serverCutIn.changed).toBe(true);
  });

  it("throttles aria-live announcements to once every ~8 s unless urgent", () => {
    let aria = createAriaLiveState(0);
    const a1 = stepAriaLiveAnnouncement(aria, "I'm reading the sidebar.", 1000);
    expect(a1.announce).toBe("I'm reading the sidebar.");
    aria = a1.state;

    const a2 = stepAriaLiveAnnouncement(aria, "I'm editing the sidebar.", 4000);
    expect(a2.announce).toBeNull();

    const a3 = stepAriaLiveAnnouncement(
      aria,
      "I'm running the tests.",
      1000 + NARRATOR_ARIA_THROTTLE_MS
    );
    expect(a3.announce).toBe("I'm running the tests.");
    aria = a3.state;

    const urgent = stepAriaLiveAnnouncement(aria, "Done! Everything is wrapped up.", 10500, true);
    expect(urgent.announce).toBe("Done! Everything is wrapped up.");
  });
});
