import { describe, expect, it } from "vitest";
import type { AgentActivityItem } from "../src/types.ts";
import {
  BUDDY_STEP_ANNOUNCEMENTS,
  BUDDY_STEP_KINDS,
  BUDDY_VERB_POOLS,
  classifyActivityStep,
  createVerbBag,
  deriveBuddyStep,
  formatBuddyElapsed,
  isMomentStep,
  pickBuddyVerb,
  stepGroup,
  type BuddyStepKind
} from "../src/utils/buddyVerbs.ts";

function tool(title: string, detail?: string, status: AgentActivityItem["status"] = "running"): AgentActivityItem {
  return { kind: "tool", title, detail, status };
}

/** Deterministic LCG so the shuffle bag is reproducible in tests. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("buddy verb pools", () => {
  it("has a pool and an announcement for every step kind", () => {
    for (const kind of BUDDY_STEP_KINDS) {
      expect(BUDDY_VERB_POOLS[kind]).toBeDefined();
      expect(BUDDY_STEP_ANNOUNCEMENTS[kind]).toBeDefined();
      if (kind !== "idle") expect(BUDDY_VERB_POOLS[kind].length).toBeGreaterThan(0);
    }
    expect(BUDDY_VERB_POOLS.idle).toEqual([]);
  });

  it("keeps verbs short, with no emoji and no em or en dashes", () => {
    for (const kind of BUDDY_STEP_KINDS) {
      for (const verb of BUDDY_VERB_POOLS[kind]) {
        expect(verb.length).toBeLessThanOrEqual(24);
        expect(verb).not.toMatch(/[–—]/);
        expect(verb).not.toMatch(/\p{Extended_Pictographic}/u);
      }
    }
  });
});

describe("classifyActivityStep", () => {
  const cases: Array<[AgentActivityItem, BuddyStepKind]> = [
    [{ kind: "thinking", title: "Considering the layout" }, "thinking"],
    [tool("Read", "apps/web/src/App.tsx"), "reading"],
    [tool("Grep", "LivingBuddy"), "searching"],
    [tool("Glob", "**/*.ts"), "searching"],
    [tool("Edit", "apps/server/src/runs.ts"), "editing"],
    [tool("Edit", "apps/web/src/components/LivingBuddy.tsx"), "editing-ui"],
    [tool("Write", "apps/web/src/styles.css"), "editing-ui"],
    [tool("TodoWrite", "3 items"), "planning"],
    [tool("ExitPlanMode"), "planning"],
    [tool("Bash", "npx vitest run apps/web/test"), "testing"],
    [tool("Bash", "npm run typecheck"), "typecheck"],
    [tool("Bash", "npx eslint ."), "typecheck"],
    [tool("Bash", "npm run build"), "building"],
    [tool("Bash", "npm install"), "installing"],
    [tool("Bash", "git status --short"), "git"],
    [tool("Bash", "cd apps && git commit -m x"), "git"],
    [tool("Bash", "ls -la"), "reading"],
    [tool("Bash", "cat math.ts; echo ----; cat README.md"), "reading"],
    [tool("Bash", "cat >> math.ts <<'EOF'"), "editing"],
    [tool("Bash", "rg -n buddy apps/web"), "searching"],
    [tool("Bash", "node scripts/check.mjs 2>&1 > /dev/null"), "command"],
    [tool("Bash", "echo hi > notes.md"), "editing"],
    [tool("Bash", "open -a Safari"), "command"],
    [tool("Bash", "curl --max-time 5 https://example.com"), "web"],
    [tool("WebFetch", "https://example.com"), "web"],
    [tool("WebSearch", "react popover"), "web"],
    [tool("run_command", "npm test"), "testing"]
  ];

  it.each(cases)("maps %o to %s", (item, kind) => {
    expect(classifyActivityStep(item)).toBe(kind);
  });

  it("uses deep thinking at high effort", () => {
    expect(classifyActivityStep({ kind: "thinking", title: "x" }, "max")).toBe("deep-thinking");
    expect(classifyActivityStep({ kind: "thinking", title: "x" }, "low")).toBe("thinking");
  });

  it("returns null for unknown tools", () => {
    expect(classifyActivityStep(tool("Mystery"))).toBeNull();
  });
});

describe("deriveBuddyStep", () => {
  it("orders error, needs you, Grok, done and idle above the activity", () => {
    const base = { streaming: true, activity: [tool("Read", "a.ts")] };
    expect(deriveBuddyStep({ ...base, hasError: true })).toBe("error");
    expect(deriveBuddyStep({ ...base, streaming: false, needsAnswer: true })).toBe("waiting-you");
    expect(deriveBuddyStep({ ...base, streaming: false, isPendingGrok: true })).toBe("waiting-grok");
    expect(deriveBuddyStep({ ...base, streaming: false, recentlyFinished: true })).toBe("done");
    expect(deriveBuddyStep({ ...base, streaming: false })).toBe("idle");
    expect(deriveBuddyStep(base)).toBe("reading");
  });

  it("skips unknown tools to the last recognisable step, and thinks when there is none", () => {
    expect(deriveBuddyStep({ streaming: true, activity: [tool("Edit", "a.ts"), tool("Mystery")] })).toBe("editing");
    expect(deriveBuddyStep({ streaming: true, activity: [] })).toBe("thinking");
    expect(deriveBuddyStep({ streaming: true, activity: [], effort: "high" })).toBe("deep-thinking");
  });
});

describe("pickBuddyVerb", () => {
  it("hands out every verb in a pool before repeating, never twice in a row", () => {
    const random = seeded(42);
    let bag = createVerbBag();
    const pool = BUDDY_VERB_POOLS.reading;
    const seen: string[] = [];
    for (let i = 0; i < pool.length * 6; i += 1) {
      const res = pickBuddyVerb(bag, "reading", random);
      bag = res.bag;
      seen.push(res.verb);
    }
    for (let round = 0; round < 6; round += 1) {
      const slice = seen.slice(round * pool.length, (round + 1) * pool.length);
      expect(new Set(slice).size).toBe(pool.length);
    }
    for (let i = 1; i < seen.length; i += 1) {
      expect(seen[i]).not.toBe(seen[i - 1]);
    }
  });

  it("is deterministic with the same random source and does not mutate the bag", () => {
    const a: string[] = [];
    const b: string[] = [];
    let bagA = createVerbBag();
    let bagB = createVerbBag();
    const ra = seeded(7);
    const rb = seeded(7);
    for (let i = 0; i < 8; i += 1) {
      const resA = pickBuddyVerb(bagA, "editing", ra);
      const resB = pickBuddyVerb(bagB, "editing", rb);
      a.push(resA.verb);
      b.push(resB.verb);
      bagA = resA.bag;
      bagB = resB.bag;
    }
    expect(a).toEqual(b);
    const frozen = createVerbBag();
    pickBuddyVerb(frozen, "testing", seeded(1));
    expect(frozen).toEqual(createVerbBag());
  });

  it("returns no verb when idle", () => {
    expect(pickBuddyVerb(createVerbBag(), "idle").verb).toBe("");
  });
});

describe("helpers", () => {
  it("groups related steps so they don't pop the pill again", () => {
    expect(stepGroup("reading")).toBe(stepGroup("searching"));
    expect(stepGroup("testing")).toBe(stepGroup("typecheck"));
    expect(stepGroup("editing")).not.toBe(stepGroup("reading"));
  });

  it("marks endings and waits as moments", () => {
    expect(isMomentStep("done")).toBe(true);
    expect(isMomentStep("error")).toBe(true);
    expect(isMomentStep("waiting-you")).toBe(true);
    expect(isMomentStep("reading")).toBe(false);
  });

  it("formats elapsed time compactly", () => {
    expect(formatBuddyElapsed(0)).toBe("0s");
    expect(formatBuddyElapsed(12.7)).toBe("12s");
    expect(formatBuddyElapsed(184)).toBe("3m 04s");
  });
});
