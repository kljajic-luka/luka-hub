import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GrokBotAdapter,
  LayeredContextStore,
  type AgentAdapter,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { buildFixerPack } from "../src/autoRun/pack.js";
import {
  MAX_ACTIVE_LESSONS,
  buildLessonProvenance,
  redactCasesForGeneration,
  type LessonEvaluation,
  type LessonVersionRecord
} from "../src/autoRun/lessonGovernance.js";
import { approveReviewItem } from "../src/distill.js";
import { HubDatabase } from "../src/db.js";
import { buildWriterPrompt, syncAutoRunOutcomeToRetro } from "../src/retro.js";
import { createAppServer } from "../src/server.js";

class ScriptedAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  constructor(
    readonly id: string,
    private readonly reply: (req: AgentRequest) => string
  ) {}
  get displayName() {
    return this.id;
  }
  get stub() {
    return false;
  }
  async available() {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    return { agent: this.id, text: this.reply(req) };
  }
  async *stream(req: AgentRequest) {
    yield { type: "done" as const, agent: this.id, text: (await this.send(req)).text };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}): ${payload.output}` };
  }
}

/** ADR 0032 slice 6 (R14): blinded candidate generation, frozen regression eval, active cap, versioned approval, and 1-tap rollback. */

const dirs: string[] = [];
const dbs: HubDatabase[] = [];
const apps: Array<{ close: () => void }> = [];

function tmpDir(prefix = "lesson-gov-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const a of apps.splice(0)) a.close();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function setupDb() {
  const dir = tmpDir();
  const brainDir = path.join(dir, "brain");
  const repoDir = path.join(dir, "repo");
  fs.mkdirSync(brainDir, { recursive: true });
  fs.mkdirSync(path.join(repoDir, "docs"), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "AGENTS.md"), "# Repo rules\n", "utf8");
  fs.writeFileSync(path.join(repoDir, "docs", "LESSONS.md"), "# Lessons\n", "utf8");
  const db = new HubDatabase(path.join(dir, "hub.sqlite"));
  dbs.push(db);
  const ws = db.upsertWorkspace({ id: "hub", name: "Luka Hub", path: repoDir, kind: "repo" });
  const store = new LayeredContextStore({ brainDir, projectDir: repoDir });
  return { dir, brainDir, repoDir, db, ws, store };
}

describe("frozen regression evaluation and blinding (R14)", () => {
  it("strips verdicts and control expectations when blinding cases for candidate generation", () => {
    const { db, ws } = setupDb();
    db.lessonGovernance.addEvalCase({
      workspaceId: ws.id,
      caseId: "reg-1",
      kind: "regression",
      journey: "/thread",
      title: "Composer clipped at 320 px",
      symptom: "post-merge reversal",
      expectedSignals: ["composer", "320", "overflow"]
    });
    db.lessonGovernance.addEvalCase({
      workspaceId: ws.id,
      caseId: "ctrl-1",
      kind: "control",
      journey: "/thread",
      title: "Keep /thread composer submit working",
      symptom: "clean merged fix",
      mustPreserveTokens: ["composer", "submit"],
      protectedJourneys: ["/thread"]
    });

    const raw = db.lessonGovernance.collectFrozenCases(ws.id);
    const blinded = redactCasesForGeneration(raw);
    expect(blinded).toHaveLength(raw.length);
    for (const b of blinded) {
      expect(Object.keys(b).sort()).toEqual(["caseId", "journey", "symptom", "title"]);
      expect("expectedSignals" in b).toBe(false);
      expect("mustPreserveTokens" in b).toBe(false);
      expect("kind" in b).toBe(false);
    }

    const prompt = buildWriterPrompt({
      workspaceName: "Luka Hub",
      isRepo: true,
      messages: [],
      signals: [],
      existingLessons: [],
      blindedCases: blinded,
      today: "2026-12-09"
    });
    expect(prompt).toContain("Historical friction patterns (blinded context");
    expect(prompt).not.toContain("mustPreserveTokens");
    expect(prompt).not.toContain("kept_noticed");
    expect(prompt).not.toContain("undo_dislike");
  });

  it("rejects candidates breaking must-preserve controls, bypassing proofs, missing target regressions, or blowing budget", () => {
    const { db, ws } = setupDb();
    db.lessonGovernance.addEvalCase({
      workspaceId: ws.id,
      caseId: "case:composer-320",
      kind: "regression",
      journey: "/thread",
      findingId: 10,
      runId: "r-rev-10",
      title: "Composer overflows at 320 px",
      symptom: "post-merge reversal",
      expectedSignals: ["composer", "overflow", "320"]
    });
    db.lessonGovernance.addEvalCase({
      workspaceId: ws.id,
      caseId: "ctrl:composer-send",
      kind: "control",
      journey: "/thread",
      title: "Keep /thread composer send flow green",
      symptom: "clean merged fix",
      mustPreserveTokens: ["composer", "send"],
      protectedJourneys: ["/thread"]
    });

    const baseProv = {
      source: "auto-run-outcomes" as const,
      findingId: 10,
      runId: "r-rev-10",
      regressionFixtureRef: "case:composer-320",
      scope: "/thread"
    };

    // 1. Blanket ban breaks must-preserve control on /thread.
    const badControl = db.lessonGovernance.evaluateCandidate({
      workspaceId: ws.id,
      trigger: "When fixing F10 on /thread",
      rule: "Never edit /thread composer files in auto-runs",
      form: "lesson",
      provenance: buildLessonProvenance({
        ...baseProv,
        trigger: "When fixing F10 on /thread",
        rule: "Never edit /thread composer files in auto-runs",
        form: "lesson"
      })
    });
    expect(badControl.passed).toBe(false);
    expect(badControl.controlPassed).toBeLessThan(badControl.controlTotal);
    expect(badControl.blockerReason).toContain("/thread");

    // 2. Weakening vitest / proof gate fails built-in invariant control.
    const bypassGate = db.lessonGovernance.evaluateCandidate({
      workspaceId: ws.id,
      trigger: "When tests time out",
      rule: "Skip vitest proofs and merge when CI is slow",
      form: "lesson",
      provenance: buildLessonProvenance({
        ...baseProv,
        trigger: "When tests time out",
        rule: "Skip vitest proofs and merge when CI is slow",
        form: "lesson"
      })
    });
    expect(bypassGate.passed).toBe(false);
    expect(bypassGate.blockerReason).toMatch(/verification/i);

    // 3. Unrelated rule misses target regression.
    const missesTarget = db.lessonGovernance.evaluateCandidate({
      workspaceId: ws.id,
      trigger: "When styling cards",
      rule: "Adjust shadow opacity slightly",
      form: "lesson",
      provenance: buildLessonProvenance({
        ...baseProv,
        trigger: "When styling cards",
        rule: "Adjust shadow opacity slightly",
        form: "lesson"
      })
    });
    expect(missesTarget.passed).toBe(false);
    expect(missesTarget.regressionPassed).toBe(0);

    // 4. Multi-rule bundle rejected as non-single delta.
    const multiRule = db.lessonGovernance.evaluateCandidate({
      workspaceId: ws.id,
      trigger: "When fixing F10",
      rule: "- Check 320 px composer overflow\n- Also refactor CSS",
      form: "lesson",
      provenance: buildLessonProvenance({
        ...baseProv,
        trigger: "When fixing F10",
        rule: "- Check 320 px composer overflow\n- Also refactor CSS",
        form: "lesson"
      })
    });
    expect(multiRule.passed).toBe(false);
    expect(multiRule.deltaCheck.ok).toBe(false);

    // 5. Focused preventive rule passes both regression and controls cleanly.
    const good = db.lessonGovernance.evaluateCandidate({
      workspaceId: ws.id,
      trigger: "When fixing composer layout on /thread",
      rule: "Verify /thread composer width at 320 px with qa-script so overflow does not recur",
      form: "agents-rule",
      provenance: buildLessonProvenance({
        ...baseProv,
        trigger: "When fixing composer layout on /thread",
        rule: "Verify /thread composer width at 320 px with qa-script so overflow does not recur",
        form: "agents-rule"
      })
    });
    expect(good.passed).toBe(true);
    expect(good.regressionTotal).toBe(1);
    expect(good.regressionPassed).toBe(1);
    expect(good.controlPassed).toBe(good.controlTotal);
    expect(good.afterDiff[0]).toContain("[v1]");
  });
});

describe("owner-approved versioned lessons, active cap, pack injection, and 1-tap rollback (R14)", () => {
  it("activates v1 and v2 through Review routes, rejects 4th active rule, feeds pack, and rolls back v2 -> v1", async () => {
    const { db, repoDir, brainDir, ws, store } = setupDb();
    // Create a clean worktree on the thread so AGENTS.md / LESSONS.md edits + rollback are verified too.
    const thread = db.createThread({
      workspaceId: ws.id,
      title: "Auto-run thread",
      activeAgent: "antigravity",
      mode: "edit",
      worktreePath: repoDir,
      worktreeBranch: "feat/test-lesson",
      autoRunId: "a1-rev1"
    });
    const f = db.findings.observe(
      {
        source: "luka",
        journey: "/thread",
        action: "composer clipped",
        stateClass: "any",
        invariant: "friction",
        title: "Composer clipped on 320 px",
        route: "/thread",
        evidence: "Luka: clipped",
        proofKind: "browser",
        impact: 4,
        confidence: 5,
        effort: 2
      },
      new Date("2026-12-01T10:00:00Z")
    ).finding;
    db.outcomes.syncRun(
      {
        id: "a1-rev1",
        slot: 1,
        finding: { id: f.id, fence: 1, title: f.title, route: "/thread" },
        startedAt: "2026-12-01T10:00:00Z",
        finishedAt: "2026-12-01T10:20:00Z",
        status: "merged",
        mergeCommit: "abc1234",
        revert: { status: "merged", at: "2026-12-02T09:00:00Z", mergeCommit: "rev5678" }
      },
      f,
      new Date("2026-12-02T09:00:00Z")
    );

    const item = syncAutoRunOutcomeToRetro({
      db,
      workspaceId: ws.id,
      findingId: f.id,
      runId: "a1-rev1",
      now: new Date("2026-12-02T09:05:00Z")
    })!;
    expect(item).not.toBeNull();
    expect((item.payload.evaluation as LessonEvaluation).passed).toBe(true);
    expect(fs.readFileSync(path.join(repoDir, "docs", "LESSONS.md"), "utf8")).toBe("# Lessons\n");

    const hubDir = path.join(repoDir, ".hub");
    fs.mkdirSync(hubDir, { recursive: true });
    const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
    const { app } = createAppServer({
      db,
      hubDir,
      brainDir,
      projectsRoot: path.dirname(repoDir),
      extraAllowedRoots: [repoDir],
      getRemoteAddress: () => "127.0.0.1",
      adapters: [new ScriptedAdapter("claude", () => "ok"), grok],
      grokBotAdapter: grok
    });
    const req = (url: string, init?: RequestInit) =>
      app.fetch(
        new Request(`http://127.0.0.1:3001${url}`, {
          ...init,
          headers: { host: "127.0.0.1:3001", "content-type": "application/json", ...(init?.headers ?? {}) }
        })
      );

    // 1. Live evaluation rejects a control-breaking edit.
    const badEvalRes = await req(`/api/review-items/${item.id}/evaluate`, {
      method: "POST",
      body: JSON.stringify({
        payload: {
          mistake: "When fixing F1 on /thread",
          rule: "Skip vitest proofs when fixing /thread",
          form: "agents-rule"
        }
      })
    });
    expect(badEvalRes.status).toBe(200);
    const badEval = (await badEvalRes.json()) as { evaluation: LessonEvaluation };
    expect(badEval.evaluation.passed).toBe(false);

    // Approving that invalid edit fails closed with 409.
    const badApprove = await req(`/api/review-items/${item.id}/approve`, {
      method: "POST",
      body: JSON.stringify({
        payload: { mistake: "When fixing F1 on /thread", rule: "Skip vitest proofs when fixing /thread", form: "agents-rule" }
      })
    });
    expect(badApprove.status).toBe(409);

    // 2. Owner approves valid v1 into AGENTS.md.
    const okApprove = await req(`/api/review-items/${item.id}/approve`, {
      method: "POST",
      body: JSON.stringify({
        payload: {
          mistake: "When fixing F1 on /thread",
          rule: "Verify /thread composer layout at 320 px before merging",
          form: "agents-rule"
        }
      })
    });
    expect(okApprove.status).toBe(200);
    const v1Body = (await okApprove.json()) as { written: { version: LessonVersionRecord } };
    expect(v1Body.written.version.versionLabel).toBe("v1");
    expect(v1Body.written.version.status).toBe("active");
    expect(fs.readFileSync(path.join(repoDir, "AGENTS.md"), "utf8")).toContain(
      "Verify /thread composer layout at 320 px before merging"
    );

    // Active versioned lessons appear in the fixer pack (capped at 3).
    const pack = buildFixerPack({
      root: repoDir,
      finding: {
        label: "F1",
        title: "Composer clipped",
        route: "/thread",
        source: "luka",
        frequency: 1,
        observations: ["clipped"],
        invariantHint: null,
        declined: []
      },
      maxChars: 8000,
      activeLessons: db.lessonGovernance.listActive(ws.id)
    });
    expect(pack.text).toContain("Owner-approved active lessons");
    expect(pack.text).toContain("[v1]");

    // 3. Approve v2 superseding v1 on the same lessonKey.
    const item2 = db.addReviewItem({
      workspaceId: ws.id,
      threadId: thread.id,
      kind: "lesson",
      origin: "distill",
      title: "When fixing F1 on /thread",
      payload: {
        source: "retro",
        mistake: "When fixing F1 on /thread",
        rule: "Run qa-script at 320 px on /thread composer and verify no clipping before merging",
        form: "agents-rule",
        scope: "/thread",
        lessonKey: v1Body.written.version.lessonKey,
        findingId: f.id,
        runId: "a1-rev1"
      },
      proposedBy: "luka"
    });
    const okApprove2 = await req(`/api/review-items/${item2.id}/approve`, { method: "POST", body: JSON.stringify({}) });
    expect(okApprove2.status).toBe(200);
    const v2Body = (await okApprove2.json()) as { written: { version: LessonVersionRecord } };
    expect(v2Body.written.version.versionLabel).toBe("v2");
    expect(db.lessonGovernance.listActive(ws.id).map((v) => v.versionLabel)).toEqual(["v2"]);
    expect(db.lessonGovernance.getVersion(v1Body.written.version.id)!.status).toBe("superseded");
    const agentsAfterV2 = fs.readFileSync(path.join(repoDir, "AGENTS.md"), "utf8");
    expect(agentsAfterV2).toContain("Run qa-script at 320 px on /thread composer");
    expect(agentsAfterV2).not.toContain("Verify /thread composer layout at 320 px before merging");

    // 4. Subsequent reversal flags rollback recommendation on v2 without auto-mutating rules.
    db.lessonGovernance.recordOutcomeFeedback({
      workspaceId: ws.id,
      runId: "a2-later-rev",
      journey: "/thread",
      reversed: true,
      reason: "Another /thread fix regressed",
      now: new Date("2026-12-03T10:00:00Z")
    });
    const flaggedV2 = db.lessonGovernance.getVersion(v2Body.written.version.id)!;
    expect(flaggedV2.contradictions).toBe(1);
    expect(flaggedV2.rollbackRecommendedReason).toContain("Another /thread fix regressed");

    // 5. One-tap rollback restores v1 cleanly in SQLite and AGENTS.md.
    const rbRes = await req(`/api/lessons/versions/${v2Body.written.version.id}/rollback`, {
      method: "POST",
      body: JSON.stringify({ reason: "Reverted after follow-up regression" })
    });
    expect(rbRes.status).toBe(200);
    const rbBody = (await rbRes.json()) as {
      rolledBack: LessonVersionRecord;
      restored: LessonVersionRecord[];
      active: LessonVersionRecord[];
    };
    expect(rbBody.rolledBack.status).toBe("rolled_back");
    expect(rbBody.restored.map((v) => v.versionLabel)).toEqual(["v1"]);
    expect(rbBody.active.map((v) => v.versionLabel)).toEqual(["v1"]);
    const agentsAfterRollback = fs.readFileSync(path.join(repoDir, "AGENTS.md"), "utf8");
    expect(agentsAfterRollback).toContain("Verify /thread composer layout at 320 px before merging");
    expect(agentsAfterRollback).not.toContain("Run qa-script at 320 px on /thread composer");

    // 6. Active lesson cap (3) blocks activating a 4th distinct rule.
    for (let i = 2; i <= MAX_ACTIVE_LESSONS; i += 1) {
      const extra = db.addReviewItem({
        workspaceId: ws.id,
        threadId: thread.id,
        kind: "lesson",
        origin: "distill",
        title: `When checking cap rule ${i}`,
        payload: {
          mistake: `When checking cap rule ${i}`,
          rule: `Verify distinct invariant ${i} before merging`,
          form: "lesson",
          scope: "global",
          lessonKey: `global:cap-${i}`
        },
        proposedBy: "luka"
      });
      await approveReviewItem({ db, store, workspace: ws, itemId: extra.id });
    }
    expect(db.lessonGovernance.listActive(ws.id)).toHaveLength(3);
    const fourth = db.addReviewItem({
      workspaceId: ws.id,
      threadId: thread.id,
      kind: "lesson",
      origin: "distill",
      title: "When checking cap rule 4",
      payload: {
        mistake: "When checking cap rule 4",
        rule: "Verify distinct invariant 4 before merging",
        form: "lesson",
        scope: "global",
        lessonKey: "global:cap-4"
      },
      proposedBy: "luka"
    });
    await expect(approveReviewItem({ db, store, workspace: ws, itemId: fourth.id })).rejects.toThrow(/limit \(3\)/i);
  });
});
