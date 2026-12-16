import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * ADR 0072: every lesson that became a check has a planted bug here that proves the check fires,
 * and the message it gives names the fix.
 */

const ROOT = path.resolve(import.meta.dirname, "../../..");
const importMjs = <T,>(rel: string) => import(pathToFileURL(path.join(ROOT, rel)).href) as Promise<T>;


type Answer = Record<string, unknown> | null;

describe("Stop hook: a typed question goes back to the agent (lessons of 2026-12-11 and 2026-12-12)", () => {
  type Mod = {
    decideStop: (event: Record<string, unknown>, readText?: (file: string) => string) => Answer;
    trailingQuestion: (text: string) => string | null;
    lastReplyText: (lines: string[]) => string;
  };
  const load = () => importMjs<Mod>("ops/hooks/askAsCard.mjs");
  const line = (entry: Record<string, unknown>) => JSON.stringify(entry);
  const prompt = (text: string) => line({ type: "user", message: { role: "user", content: text } });
  const said = (text: string) => line({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
  const used = (name: string) => line({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name, input: {} }] } });
  const result = () => line({ type: "user", message: { role: "user", content: [{ type: "tool_result", content: "ok" }] } });

  it("blocks the planted reply from the lesson, and the reason names the question tool", async () => {
    const { decideStop } = await load();
    const transcript = [
      prompt("Plan the feel session."),
      used("Bash"),
      result(),
      said("Both sessions are ready.\n\nStart both, or only the feel session?")
    ].join("\n");
    const answer = decideStop({ transcript_path: "/x.jsonl", stop_hook_active: false }, () => transcript);
    expect(answer).toMatchObject({ decision: "block" });
    expect(String(answer?.reason)).toContain("Start both, or only the feel session?");
    expect(String(answer?.reason)).toMatch(/AskUserQuestion.*recommended one first/);
  });

  it("blocks lettered options typed out near the end (lesson of 2026-12-12)", async () => {
    const { trailingQuestion } = await load();
    expect(trailingQuestion("Which one?\n\nA) start slice 2\nB) stop here")).toBe("Which one?");
    expect(trailingQuestion("**Want me to start slice 2?**")).toBe("**Want me to start slice 2?**");
  });

  it("lets a statement, a question in code, a table or a heading through", async () => {
    const { trailingQuestion } = await load();
    expect(trailingQuestion("Merged as #330.\n\nStatus: Finalized")).toBeNull();
    expect(trailingQuestion("Run this:\n\n```bash\nread -p 'Continue?'\n```")).toBeNull();
    expect(trailingQuestion("| Lesson | Why? |\n|---|---|\n| 1 | done |")).toBeNull();
    expect(trailingQuestion("## Why this order?\n\nDesign first, then a check.")).toBeNull();
    expect(trailingQuestion("Is it slow? No: 3 s.\n\nOne\nTwo\nThree\nFour")).toBeNull();
  });

  it("reads only the last reply, and lets the second stop through so a false alarm costs one turn", async () => {
    const { decideStop, lastReplyText } = await load();
    expect(lastReplyText([said("Old question?"), prompt("Go on."), used("Bash"), result()])).toBe("");
    expect(decideStop({ last_assistant_message: "Done?", stop_hook_active: true })).toBeNull();
    expect(decideStop({ last_assistant_message: "Done?" })).toMatchObject({ decision: "block" });
  });

  it("fails open: a broken event prints nothing and exits 0", () => {
    const run = spawnSync(process.execPath, [path.join(ROOT, "ops/hooks/askAsCard.mjs")], { input: "not json", encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("");
  });
});

describe("Bash guard (lessons of 2026-12-13 and 2026-12-14)", () => {
  type Mod = { decideBash: (event: Record<string, unknown>) => Answer };
  const deny = async (command: string) => {
    const { decideBash } = await importMjs<Mod>("ops/hooks/bashGuard.mjs");
    const answer = decideBash({ tool_name: "Bash", tool_input: { command } }) as { hookSpecificOutput?: { permissionDecision: string; permissionDecisionReason: string } } | null;
    return answer?.hookSpecificOutput ?? null;
  };

  it("stops the planted reset onto main and names the merge-base fix", async () => {
    const out = await deny("git reset --soft origin/main && git add -A");
    expect(out?.permissionDecision).toBe("deny");
    expect(out?.permissionDecisionReason).toContain("git reset --soft $(git merge-base HEAD origin/main)");
    expect(await deny("git reset origin/main --soft")).not.toBeNull();
  });

  it("lets the fix and other resets through", async () => {
    expect(await deny("git reset --soft $(git merge-base HEAD origin/main)")).toBeNull();
    expect(await deny("git reset --soft HEAD~1")).toBeNull();
    expect(await deny("git reset --soft main-old")).toBeNull();
  });

  it("stops the planted pgrep -f wait loop and names the finish notice", async () => {
    const out = await deny("while pgrep -f ab.sh >/dev/null; do sleep 5; done");
    expect(out?.permissionDecisionReason).toMatch(/own command line.*finish notice/);
    expect(await deny("pgrep -f ab.sh")).toBeNull();
  });

  it("is wired into the repo's Claude Code settings, so a renamed script cannot switch a guard off", () => {
    const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8")) as {
      hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
    };
    const commands = Object.values(settings.hooks).flat().flatMap((g) => g.hooks.map((h) => h.command));
    for (const script of ["ops/hooks/askAsCard.mjs", "ops/hooks/bashGuard.mjs"]) {
      expect(commands.some((c) => c.includes(script)), `${script} is not in .claude/settings.json`).toBe(true);
      expect(fs.existsSync(path.join(ROOT, script))).toBe(true);
    }
    expect(settings.hooks.PreToolUse.find((g) => g.hooks.some((h) => h.command.includes("bashGuard")))?.matcher).toBe("Bash");
  });
});
