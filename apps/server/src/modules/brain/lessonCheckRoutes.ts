/**
 * Lessons become checks, slice 2 (ADR 0072): the retro card's **Add this check** and the chip it
 * turns into, and a design card's **Save the kickoff**. A check is never built here: the hub starts
 * a session in that project's own worktree through `/api/chat/stream`, the same owner every other
 * turn has, and that session opens the PR. Status reads the session and its PR at zero quota.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { CreateThreadInput, HubDatabase, ReviewItemRecord, ThreadRecord } from "../../db.js";
import { resolveLessonWorktree } from "../../distill.js";
import { defaultRunPrCmd, getBranchPrStatus, getPrByNumber, type BranchPrInfo, type PrCommandRunner } from "../../gitPr.js";
import type { AppEnv, SharedRouteDeps } from "../../infra/context.js";
import { HttpError } from "../../infra/http.js";
import {
  buildCheckKickoff,
  checkTargetFromRemote,
  checkThreadTitle,
  designKickoffFile,
  nextCheckBuild,
  readCheck,
  readCheckBuild,
  type CheckBuildState
} from "../../lessonChecks.js";
import type { RetroReceipt } from "../../retro.js";
import type { RunManager } from "../../runs.js";
import { resolveWorkspaceRoles } from "../../workspaceMap.js";
import type { ResolveWorkspaceContext } from "./contextRoutes.js";
import type { ThreadWriter } from "./learningRoutes.js";

export interface LessonCheckDeps {
  db: HubDatabase;
  runs: Pick<RunManager, "activeForThread">;
  resolveWorkspaceContext: ResolveWorkspaceContext;
  createExecutionThread: (input: CreateThreadInput) => ThreadRecord;
  threadWriter: ThreadWriter;
  prRunner?: PrCommandRunner;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function receiptsOf(item: ReviewItemRecord): RetroReceipt[] {
  const raw = item.payload.receipts;
  return Array.isArray(raw) ? (raw as RetroReceipt[]).filter((r) => r && typeof r.summary === "string") : [];
}

async function isDir(p: string): Promise<boolean> {
  return fs.stat(p).then((s) => s.isDirectory(), () => false);
}

function proposalOf(db: HubDatabase, id: string, rung: "check" | "design"): ReviewItemRecord {
  const item = db.getReviewItem(id);
  if (!item) throw new HttpError(404, `Unknown review item: ${id}`);
  if (item.kind !== "lesson" || item.payload.rung !== rung) {
    throw new HttpError(400, rung === "check" ? "Only a check proposal can be built." : "Only a design proposal has a kickoff.");
  }
  return item;
}

export function registerLessonCheckRoutes(
  { app, expectedGithubUser }: Pick<SharedRouteDeps, "app" | "expectedGithubUser">,
  deps: LessonCheckDeps
): void {
  const { db } = deps;
  const starting = new Set<string>();

  app.post("/api/lesson-checks/:id/build", async (c) => {
    const id = c.req.param("id");
    const item = proposalOf(db, id, "check");
    const earlier = readCheckBuild(item.payload);
    if (earlier) return c.json({ item, build: earlier, duplicate: true });
    if (item.status !== "pending") throw new HttpError(409, `Review item ${id} is already ${item.status}`);
    const check = readCheck(item.payload);
    if (!check) throw new HttpError(400, "This proposal has no complete check to build.");
    const { workspace } = deps.resolveWorkspaceContext(item.workspaceId);
    if (workspace.kind !== "repo") throw new HttpError(400, "A check is built in a project repo, and this workspace is not one.");
    if (starting.has(id)) throw new HttpError(409, "This check is already starting.");
    starting.add(id);
    try {
      const mistake = str(item.payload.whatWentWrong) || item.title;
      const thread = deps.createExecutionThread({
        workspaceId: workspace.id,
        title: checkThreadTitle(mistake),
        activeAgent: workspace.defaultAgent,
        mode: "edit"
      });
      // Only bind an observed PR to where the owner actually started this work. This read
      // never grants landing authority, even for the Hub itself.
      const origin = await (deps.prRunner ?? defaultRunPrCmd)("git", ["remote", "get-url", "origin"], workspace.path).catch(() => null);
      const targetRepo = origin?.exitCode === 0 ? checkTargetFromRemote(origin.stdout) : null;
      const now = new Date().toISOString();
      const build: CheckBuildState = {
        threadId: thread.id, landing: "pr-only", targetRepo, status: "building", reason: null, prNumber: null, prUrl: null, failedHeads: [], startedAt: now, checkedAt: now
      };
      // Recorded before the turn starts, so a second tap from another device finds it.
      let updated = db.updateReviewItem(id, {
        status: "approved",
        resolvedAt: now,
        payload: { ...item.payload, chosen: "check", checkBuild: build }
      })!;

      const prompt = buildCheckKickoff({
        workspaceName: workspace.name,
        mistake,
        check,
        whyNotDesign: str(item.payload.whyNotDesign),
        receipts: receiptsOf(item),
        lessonsPath: resolveWorkspaceRoles(workspace).roles.lessons,
        replaces: str(item.payload.replaces) || null
      });
      const headers = new Headers(c.req.raw.headers);
      headers.set("content-type", "application/json");
      headers.delete("content-length");
      const res = await app.request(
        "/api/chat/stream",
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            prompt, threadId: thread.id, workspaceId: workspace.id, agent: thread.activeAgent, mode: "edit",
            explicitTarget: true, clientSendId: `check:${id}`
          })
        },
        c.env as AppEnv["Bindings"]
      );
      if (!res.ok) {
        const why = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The hub refused to start the session.";
        updated = db.updateReviewItem(id, {
          payload: { ...updated.payload, checkBuild: { ...build, status: "needs-you", reason: why } }
        })!;
        return c.json({ item: updated, build: readCheckBuild(updated.payload), thread, error: why }, 409);
      }
      // The run lives on in the hub; closing the stream only stops watching it.
      await res.body?.cancel().catch(() => undefined);
      db.recordLearningSignal({ workspaceId: workspace.id, kind: "graduated_check", signature: `check:${mistake.slice(0, 80)}` });
      return c.json({ item: updated, build, thread }, 201);
    } finally {
      starting.delete(id);
    }
  });

  app.get("/api/lesson-checks/:id", async (c) => {
    const id = c.req.param("id");
    const item = db.getReviewItem(id);
    if (!item) throw new HttpError(404, `Unknown review item: ${id}`);
    const prev = readCheckBuild(item.payload);
    if (!prev) throw new HttpError(404, "No check is being built for this item.");
    if (prev.status === "merged") return c.json({ item, build: prev });

    const thread = db.getThread(prev.threadId);
    const { workspace } = deps.resolveWorkspaceContext(item.workspaceId);
    let pr: BranchPrInfo | null;
    try {
      if (thread?.worktreePath && (await isDir(thread.worktreePath))) {
        pr = (await getBranchPrStatus(thread.worktreePath, expectedGithubUser, deps.prRunner)).pr;
      } else {
        pr = prev.prNumber ? await getPrByNumber(workspace.path, prev.prNumber, deps.prRunner) : null;
      }
    } catch {
      // GitHub unreachable: keep what we knew rather than fall back to "building".
      return c.json({ item, build: prev, stale: true });
    }
    const next = nextCheckBuild(prev, {
      threadStatus: thread ? db.threadStatus.get(thread.id).status : "error",
      running: Boolean(thread && deps.runs.activeForThread(thread.id)),
      pr,
      now: new Date().toISOString()
    });
    const updated = db.updateReviewItem(id, { payload: { ...item.payload, checkBuild: next } })!;
    return c.json({ item: updated, build: next });
  });

  app.post("/api/lesson-checks/:id/kickoff", async (c) => {
    const id = c.req.param("id");
    const item = proposalOf(db, id, "design");
    if (item.status !== "pending") throw new HttpError(409, `Review item ${id} is already ${item.status}`);
    const change = str((item.payload.design as { change?: unknown } | null)?.change);
    if (!change) throw new HttpError(400, "This proposal has no design change to save.");
    const { workspace } = deps.resolveWorkspaceContext(item.workspaceId);
    if (workspace.kind !== "repo") throw new HttpError(400, "A kickoff is saved in a project repo, and this workspace is not one.");

    const written = await deps.threadWriter(item.threadId, "Saving a kickoff", async () => {
      const root = await resolveLessonWorktree(db, workspace, item);
      const file = designKickoffFile({
        mistake: str(item.payload.whatWentWrong) || item.title,
        change,
        receipts: receiptsOf(item),
        lessonLine: str(item.payload.line),
        replaces: str(item.payload.replaces) || null,
        hasStateNext: await isDir(path.join(root, "docs", "state", "next")),
        hasPlans: await isDir(path.join(root, "docs", "plans"))
      });
      let relPath = file.relPath;
      for (let n = 2; await fs.stat(path.join(root, relPath)).then(() => true, () => false); n += 1) {
        relPath = file.relPath.replace(/\.md$/, `-${n}.md`);
      }
      await fs.mkdir(path.dirname(path.join(root, relPath)), { recursive: true });
      await fs.writeFile(path.join(root, relPath), file.content, { encoding: "utf8", flag: "wx" });
      return { worktreePath: root, path: relPath };
    });
    const updated = db.updateReviewItem(id, {
      status: "approved",
      resolvedAt: new Date().toISOString(),
      payload: { ...item.payload, chosen: "design-kickoff", kickoffPath: written.path }
    })!;
    return c.json({ item: updated, written });
  });
}
