import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CHARS_PER_TOKEN, TASK_CHAR_BUDGET, TASK_TOKEN_BUDGET, buildFixerPack, estimateTokens, routeParts, wordsOf } from "../src/autoRun/pack.js";
import { fillAutoRunPrompt, promptSizes, readPromptTemplate, type PromptFinding } from "../src/autoRun/prompt.js";
import { AutoRunner } from "../src/autoRun/runner.js";
import { fakeReviewer, fakeShell, fakeTurn, seedFindings, writes } from "./helpers/autoRunFakes.js";

/** ADR 0032 slice 3, report R3: a small pack that points a fixer at the route's files, a test and a decision. */

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const repoRoot = path.resolve(__dirname, "../../..");

function tree(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-pack-"));
  dirs.push(root);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

const finding = (over: Partial<PromptFinding> = {}): PromptFinding => ({
  label: "F7",
  title: "Brief resume needs a second tap on the phone",
  route: "/?brief=2026-12-09",
  source: "luka",
  frequency: 2,
  observations: ["2026-12-09 10:00 (luka): Luka: tapped resume twice\nRoute: /?brief=2026-12-09\nWidth: 390\nOn screen: Morning brief"],
  invariantHint: "Resume opens the thread on the first tap.",
  declined: [],
  ...over
});

const lines = (n: number, fill = "  const x = 1;") => Array.from({ length: n }, () => fill).join("\n");

const sources = {
  "apps/web/src/components/BriefResume.tsx": `import { useState } from "react";\nexport function BriefResume() {\n${lines(60)}\n  return null;\n}\nexport function resumeLabel(n: number) {\n${lines(20)}\n  return String(n);\n}\n`,
  "apps/web/src/hooks/useBrief.ts": `const KEY = "brief";\nexport function useBrief() {\n  const p = new URLSearchParams(location.search).get("brief");\n${lines(30)}\n  return p;\n}\n`,
  "apps/web/src/components/Sidebar.tsx": `export function Sidebar() {\n${lines(40)}\n  return null;\n}\n`,
  "apps/web/test/briefResume.test.ts": `import { resumeLabel } from "../src/components/BriefResume";\nimport { it } from "vitest";\nit("x", () => resumeLabel(1));\n`,
  "apps/web/test/sidebar.test.ts": `import { Sidebar } from "../src/components/Sidebar";\n`,
  "apps/server/src/server.ts": `import express from "express";\nconst app = express();\napp.get("/api/briefs/:id/resume", (req, res) => res.json({}));\napp.post("/api/threads", (req, res) => res.json({}));\n`,
  "apps/server/src/autoRun/runner.ts": `export function brief() {}\n`,
  "docs/adr/0011-branch-naming.md": "# 0011. Branch naming\n\n- Status: accepted\n\nBranches are named type slug.\n",
  "docs/adr/0021-morning-brief.md": "# 0021. The Morning Brief resumes work\n\n- Status: accepted\n\nThe Morning Brief resume tap opens the thread and the brief resume component keeps one tap.\n",
  "docs/adr/0004-old-thing.md": "# 0004. Old brief resume plan\n\n- Status: superseded by 0021\n\nbrief resume resume resume.\n"
};

describe("the fixer pack", () => {
  it("points at the route's files with line ranges, one neighbouring test, and the decision that applies", () => {
    const root = tree(sources);
    const pack = buildFixerPack({ root, finding: finding(), sha: "abcdef1234", maxChars: TASK_CHAR_BUDGET });
    expect(pack.info.files[0]).toBe("apps/web/src/components/BriefResume.tsx");
    expect(pack.info.files).toContain("apps/web/src/hooks/useBrief.ts");
    expect(pack.info.files).not.toContain("apps/web/src/components/Sidebar.tsx");
    // The runner's own folder is protected from auto-runs, so it is never offered as a place to edit.
    expect(pack.info.files.some((f) => f.startsWith("apps/server/src/autoRun/"))).toBe(false);
    expect(pack.info.test).toBe("apps/web/test/briefResume.test.ts");
    expect(pack.info.decisions).toEqual(["docs/adr/0021-morning-brief.md"]);
    expect(pack.text).toContain("(abcdef1)");
    expect(pack.text).toMatch(/`BriefResume` \(read 2-\d+\)/);
    expect(pack.text).toContain("reads ?brief");
    expect(pack.text).toContain("Neighbouring test: `apps/web/test/briefResume.test.ts`");
    expect(pack.text).toContain("`docs/adr/0021-morning-brief.md`: The Morning Brief resumes work");
    expect(pack.text).not.toContain("0004-old-thing");
    expect(pack.text).toMatch(/range-read/);
  });

  it("finds the handler of an API route", () => {
    const root = tree(sources);
    const pack = buildFixerPack({ root, finding: finding({ route: "/api/briefs/3f9a1c2e/resume", title: "Resume returns nothing", observations: [], invariantHint: null }), maxChars: TASK_CHAR_BUDGET });
    expect(pack.text).toContain("Handler for `/api/briefs/3f9a1c2e/resume`: `apps/server/src/server.ts:3` (GET /api/briefs/:id/resume)");
    expect(pack.info.files[0]).toBe("apps/server/src/server.ts");
  });

  it("says plainly when nothing matches, and never throws on a checkout with no sources", () => {
    const pack = buildFixerPack({ root: path.join(os.tmpdir(), "no-such-checkout-xyz"), finding: finding({ title: "Zzz", observations: [], invariantHint: null, route: "/" }), maxChars: TASK_CHAR_BUDGET });
    expect(pack.info.files).toEqual([]);
    expect(pack.text).toMatch(/No file matched this finding's route or words/);
    expect(pack.text).toMatch(/No test imports these files\. Put your red test in apps\/web\/test\//);
  });

  it("shrinks to fit the room it is given, and keeps the files over the decisions", () => {
    const root = tree(sources);
    const full = buildFixerPack({ root, finding: finding(), maxChars: TASK_CHAR_BUDGET });
    const tight = buildFixerPack({ root, finding: finding(), maxChars: 520 });
    expect(full.text.length).toBeGreaterThan(600);
    expect(tight.text.length).toBeLessThanOrEqual(520);
    expect(tight.text.length).toBeLessThan(full.text.length);
    expect(tight.text).toContain("BriefResume.tsx");
    expect(tight.info.files[0]).toBe("apps/web/src/components/BriefResume.tsx");
  });

  it("reads this repo's own route words (ids and query values are dropped, query keys kept)", () => {
    expect(routeParts("/thread/3f9a1c2e/notes?brief=2026-12-09&autoRuns=1")).toEqual({ path: "/thread/3f9a1c2e/notes", segments: ["thread", "notes"], keys: ["brief", "autoRuns"] });
    expect(routeParts(null).segments).toEqual([]);
    expect(wordsOf("BriefResume needs the second-tap")).toEqual(["brief", "resume", "needs", "second"]);
  });

  it("estimates tokens at four characters each", () => {
    expect(CHARS_PER_TOKEN).toBe(4);
    expect(estimateTokens(16_000)).toBe(TASK_TOKEN_BUDGET);
    expect(estimateTokens(1)).toBe(1);
  });

  it("points a browser finding at its route component and nearest QA script", () => {
    const root = tree({
      ...sources,
      "apps/web/src/components/AutoRunCard.tsx": `export function AutoRunGlanceControl() {\n${lines(20)}\n  return null;\n}\n`,
      "apps/web/test/qa/auto-runs-overflow.mjs": `export default async function ({ page }) { await page.goto("/?autoRuns=1"); }\n`
    });
    const pack = buildFixerPack({
      root,
      finding: finding({
        route: "/?autoRuns=1",
        proofKind: "browser",
        title: "Page scrolls sideways on /?autoRuns=1 at phone width",
        observations: ["2026-12-09 10:00 (qa-kit): 320px dark: overflow"]
      }),
      maxChars: TASK_CHAR_BUDGET
    });
    expect(pack.info.files[0]).toBe("apps/web/src/components/AutoRunCard.tsx");
    expect(pack.text).toContain("nearest script: `apps/web/test/qa/auto-runs-overflow.mjs`");
  });

  it("on this repo's own sources, names real files and stays well under the task budget", () => {
    const pack = buildFixerPack({
      root: repoRoot,
      finding: finding({ title: "Auto-run supervisor card hides the budget", route: "/?autoRuns=1", observations: ["2026-12-09 10:00 (luka): Luka: cannot see what a run spent\nOn screen: Auto-runs"], invariantHint: null }),
      maxChars: TASK_CHAR_BUDGET
    });
    expect(pack.info.files.length).toBeGreaterThan(0);
    for (const f of pack.info.files) expect(fs.existsSync(path.join(repoRoot, f)), f).toBe(true);
    expect(pack.info.files.join(" ")).toMatch(/autoRun/i);
    expect(pack.text.length).toBeLessThanOrEqual(TASK_CHAR_BUDGET);
  });

  it("targets auto-run files (not attachments) for F4's complaint and notes protected matches as read-only", () => {
    const pack = buildFixerPack({
      root: repoRoot,
      finding: finding({
        label: "F4",
        title: "i have another issue, no auto runs work on antigravity but work great on claude, can you diagnose and fix",
        route: "/thread",
        observations: [
          "2026-12-13 18:45 (luka): Luka: i have another issue, no auto runs work on antigravity but work great on claude, can you diagnose and fix\nRoute: /thread\nWidth: 413px, dark"
        ],
        invariantHint: 'After the fix, Luka is no longer blocked: "i have another issue, no auto runs work on antigravity but work great on claude, can you diagnose and fix"'
      }),
      maxChars: TASK_CHAR_BUDGET
    });
    expect(pack.info.files.some((f) => /attachment/i.test(f))).toBe(false);
    expect(pack.info.test ?? "").not.toMatch(/attachment/i);
    expect(pack.info.files.some((f) => f.startsWith("apps/server/src/autoRun/"))).toBe(false);
    expect(pack.text).toMatch(/Protected areas matching this finding.*apps\/server\/src\/autoRun\//);
  });
});

describe("the prompt around the pack", () => {
  const template = readPromptTemplate(repoRoot);
  const vars = { account: "A1", finding: finding(), context: "", runDir: "/r", claimFile: "/r/claim.txt", boardFile: "/r/board.md", resultFile: "/r/result.json", proofFile: "/r/proof.json", pack: "- a pack line" };

  it("no longer tells a routine fix to read STATE.md first", () => {
    const prompt = fillAutoRunPrompt(template, vars);
    expect(prompt).toMatch(/Never read `STATE\.md` whole/);
    // Apart from that prohibition, nothing in the prompt asks to read, open or start with STATE.md.
    expect(prompt.replace("Never read `STATE.md` whole.", "")).not.toMatch(/(?:read|open|start with|begin with)[^.\n]*STATE\.md/i);
    expect(prompt).toMatch(/at most 80 lines/);
    // AGENTS.md rules still apply, read by range.
    expect(prompt).toMatch(/`AGENTS\.md`[^.]*still applies/);
  });

  it("puts everything that is the same for every run first, and this run's own text last", () => {
    const a = fillAutoRunPrompt(template, vars);
    const b = fillAutoRunPrompt(template, { ...vars, account: "A3", finding: finding({ label: "F9", title: "Another" }), context: "- open #1: x", runDir: "/other", pack: "- another pack" });
    const at = a.indexOf("\n## This run\n");
    expect(at).toBeGreaterThan(0);
    expect(a.slice(0, at)).toBe(b.slice(0, b.indexOf("\n## This run\n")));
    expect(a.indexOf("## Your finding")).toBeGreaterThan(at);
    expect(a.indexOf("## Where to look")).toBeGreaterThan(a.indexOf("## Your finding"));
    expect(a.trimEnd().endsWith("- (none)")).toBe(true);
    const sizes = promptSizes(a);
    expect(sizes.staticChars).toBe(at);
    expect(sizes.staticChars + sizes.taskChars).toBe(a.length);
  });

  it("states the budget and what a stop does", () => {
    const prompt = fillAutoRunPrompt(template, vars);
    expect(prompt).toMatch(/## 0\. Your budget/);
    expect(prompt).toMatch(/90k uncached input tokens, 14k output tokens and 35 tool calls/);
    expect(prompt).toMatch(/a red test alone goes to Luka; nothing committed goes back to the queue/);
  });

  it("task part of the real template stays inside the report's 4k tokens even with a long finding", () => {
    const long = finding({ observations: Array.from({ length: 5 }, (_, i) => `2026-12-0${i + 1} 10:00 (luka): ${"x".repeat(900)}`), declined: Array.from({ length: 6 }, (_, i) => `F${i}: ${"y".repeat(80)}`) });
    const bare = promptSizes(fillAutoRunPrompt(template, { ...vars, finding: long, context: "  - open #1: z\n".repeat(400), pack: "" }));
    const pack = buildFixerPack({ root: repoRoot, finding: long, maxChars: Math.max(1_200, TASK_CHAR_BUDGET - bare.taskChars) });
    const sizes = promptSizes(fillAutoRunPrompt(template, { ...vars, finding: long, context: "  - open #1: z\n".repeat(400), pack: pack.text }));
    expect(estimateTokens(sizes.taskChars)).toBeLessThanOrEqual(TASK_TOKEN_BUDGET + 300);
  });
});

describe("through the runner", () => {
  it("hands the pack to the agent, records its size on the ledger, and the agent's first prompt names the route's files", async () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-pack-flow-"));
    dirs.push(repoDir);
    fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, "ops", "prompts", "autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
    const stateDir = path.join(repoDir, ".hub");
    fs.mkdirSync(path.join(stateDir, "agy-accounts", "1"), { recursive: true });
    fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a1@example.com" } }));
    const m = fakeShell({
      numstat: "12\t3\tapps/web/src/App.tsx\n",
      on: (cmd, args) => {
        if (cmd === "git" && args[0] === "worktree" && args[1] === "add") {
          const wt = args[args.length - 2];
          for (const [rel, text] of Object.entries(sources)) {
            fs.mkdirSync(path.dirname(path.join(wt, rel)), { recursive: true });
            fs.writeFileSync(path.join(wt, rel), text);
          }
        }
        return undefined;
      }
    });
    const agent = fakeTurn(writes());
    const findings = seedFindings(2);
    findings.get(2);
    const runner = new AutoRunner({
      repoDir,
      stateDir,
      agyBin: "agy",
      gitIdentity: { name: "Luka", email: "luka@example.com" },
      shell: m.shell,
      agentTurn: agent.turn,
      ciPollMs: 5,
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
      owner: "hub",
      findings,
      qaSweep: false,
      reviewer: fakeReviewer().reviewer
    });
    const rec = await runner.runOne(1, "");
    expect(rec.pack).toBeDefined();
    expect(rec.pack!.taskTokens).toBeGreaterThan(0);
    expect(rec.pack!.taskTokens).toBeLessThanOrEqual(TASK_TOKEN_BUDGET);
    expect(rec.pack!.staticTokens).toBeGreaterThan(rec.pack!.taskTokens / 4);
    expect(agent.inputs[0].prompt).toMatch(/## Where to look\n\n/);
    expect(agent.inputs[0].prompt).not.toMatch(/\{\{[A-Z_]+\}\}/);
    const where = agent.inputs[0].prompt.split("## Where to look")[1].split("## Already in progress")[0];
    expect(where).toContain(rec.pack!.files[0] ?? "No file matched");
  });
});

describe("real F1-F5 benchmark (ADR 0065 slice 2)", () => {
  const realCases = [
    { label: "F1", title: "Picking Claude Code does not refresh its usage automatically when free read is offered", route: "/", expected: "apps/web/src/utils/capacity.ts", protectedTarget: false },
    { label: "F2", title: "A thread stops showing the model it ran on after picking another model in a new chat", route: "/thread", expected: "apps/server/src/modules/runs/chatStream.ts", protectedTarget: false },
    { label: "F3", title: "Claude Code usage refresh fails when the /usage reader dies once", route: "/", expected: "apps/server/src/claudeKickoff.ts", protectedTarget: false },
    { label: "F4", title: "Auto-run held when result file is malformed JSON", route: "/?autoRuns=1", expected: "apps/server/src/autoRun/runner.ts", protectedTarget: true },
    { label: "F5", title: "The composer input box stays tall after a tidied prompt is deleted", route: "/thread", expected: "apps/web/src/utils/promptTidy.ts", protectedTarget: false }
  ] as const;

  it("locates the real target files of PRs 227, 229, 246, 248 and 256 (or names protected areas)", () => {
    for (const c of realCases) {
      const pack = buildFixerPack({
        root: repoRoot,
        finding: finding({
          label: c.label,
          title: c.title,
          route: c.route,
          observations: [`2026-12-13 10:00 (luka): Luka: ${c.title}`],
          invariantHint: null
        }),
        maxChars: TASK_CHAR_BUDGET
      });
      if (c.protectedTarget) {
        expect(pack.info.files.includes(c.expected), `${c.label} should not list protected file as editable`).toBe(false);
        expect(pack.text, `${c.label} should surface ${c.expected} in protected areas`).toContain(c.expected);
      } else {
        expect(pack.info.files, `${c.label} should include ${c.expected}`).toContain(c.expected);
      }
    }
  });
});
