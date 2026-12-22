import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import type { ResolvedWorkspaceContext } from "../../capture.js";
import type { ChangeHistory } from "../../changeHistory.js";
import { streamChanges } from "../../changesStream.js";
import type { CheckoutWatches } from "../../checkoutWatch.js";
import type { HubDatabase } from "../../db.js";
import type { EditingTurns } from "../../editingTurns.js";
import { countAheadCommits, getHeadBranch } from "../../git.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import type { LiveChanges } from "../../liveChanges.js";
import type { RunManager } from "../../runs.js";
import type { Reviews, Selection } from "../../uncommitted.js";
import type { WriterQueue } from "../../writers.js";
import type { ProofService } from "../proof/index.js";
import type { WorktreeCheckout } from "../worktrees/index.js";

interface ChangesRouteDeps {
  checkout: WorktreeCheckout;
  db: HubDatabase;
  editing: EditingTurns;
  history: ChangeHistory;
  historyListeners: Set<(threadId: string) => void>;
  live: LiveChanges;
  proof: Pick<ProofService, "mark" | "listeners">;
  resolveWorkspaceContext: (workspaceId?: string) => ResolvedWorkspaceContext;
  reviews: Reviews;
  runs: RunManager;
  watches: CheckoutWatches;
  writers: WriterQueue;
}

export function createChangesModule(
  { app, heartbeatMs }: Pick<SharedRouteDeps, "app" | "heartbeatMs">,
  { checkout, db, editing, history, historyListeners, live, proof, resolveWorkspaceContext, reviews, runs, watches, writers }: ChangesRouteDeps
) {
  const { resolveRepoGitDir, selection, gitAction, checkWrite } = checkout;

  function registerChangesRoutes() {
    app.get("/api/git/uncommitted", async (c) => {
      c.header("Cache-Control", "no-store");
      const s = selection(await resolveRepoGitDir(c.req.query()));
      const result = await reviews.summary(s);
      if (!s.branch) return c.json(result);
      const targetBranch = await getHeadBranch(s.root);
      const aheadCommits = await countAheadCommits(s.root, targetBranch, result.head);
      return c.json({ ...result, targetBranch, aheadCommits });
    });

    /**
     * The checkout a Changes request means (ADR 0058, slice 3). A thread with its own worktree reads
     * that worktree; `folder=main` and a thread without one read the main folder. A worktree that
     * vanished is reported, never replaced by the main folder.
     */
    const changesSelection = async (q: { workspaceId?: string; threadId?: string; folder?: string }) => {
      const thread = q.threadId ? db.getThread(q.threadId) : null;
      if (q.threadId && !thread) throw new HttpError(404, `Unknown thread: ${q.threadId}`);
      const { workspace } = resolveWorkspaceContext(q.workspaceId || thread?.workspaceId);
      if (workspace.kind !== "repo") throw new HttpError(400, "Changes are only available for repository workspaces");
      if (thread && thread.workspaceId !== workspace.id) throw new HttpError(409, "Thread belongs to a different workspace.");
      const main = !thread || q.folder === "main";
      const own = !main && thread?.worktreePath && thread.worktreeBranch ? thread.worktreePath : null;
      const s: Selection = {
        workspaceId: workspace.id, threadId: main ? null : thread!.id, root: workspace.path,
        cwd: own ?? workspace.path, branch: own ? thread!.worktreeBranch : null
      };
      const present = await fs.lstat(s.cwd).then((st) => st.isDirectory(), () => false);
      return { s, thread, workspace, unavailable: present ? undefined : own ? "This thread's folder is gone. Its saved changes are still here." : "Checkout unavailable." };
    };

    // One publication for every comparison of a thread (ADR 0058, slice 3).
    app.get("/api/git/changes", async (c) => {
      c.header("Cache-Control", "no-store");
      const { s, thread, unavailable } = await changesSelection(c.req.query());
      const targetBranch = s.branch ? await getHeadBranch(s.root).catch(() => undefined) : undefined;
      const { publication, mark } = await live.publish(s, {
        ...(c.req.query("branch") === "1" && targetBranch ? { branch: targetBranch } : {}),
        legacy: Boolean(s.threadId && thread && !history.state(thread.id) && editing.editedBefore(thread.id)),
        unavailable
      }, c.req.query("fresh") === "1");
      const writer = unavailable ? null : await writers.holder(s.cwd).catch(() => null);
      const head = publication.uncommitted?.head;
      const aheadCommits = head && targetBranch ? await countAheadCommits(s.root, targetBranch, head).catch(() => 0) : 0;
      const body = JSON.stringify({
        ...publication,
        folder: s.threadId && s.branch ? "thread" : "main",
        ...(targetBranch ? { targetBranch, aheadCommits } : {}),
        writer: writer ? { label: writer.label } : null
      });
      // The mark travels beside the content, so an event that changed nothing costs a few bytes.
      const etag = `"${createHash("sha1").update(body).digest("base64url")}"`;
      c.header("ETag", etag);
      c.header("X-Changes-Mark", mark ?? "");
      if (c.req.header("if-none-match") === etag) return c.body(null, 304);
      return c.body(body, 200, { "content-type": "application/json; charset=UTF-8" });
    });

    // Says when to look again. It never carries content, so a missed event cannot show a wrong number.
    app.get("/api/git/changes/stream", (c) => {
      const q = c.req.query();
      return streamChanges(c, {
        watches,
        heartbeatMs: Math.min(heartbeatMs, 10_000),
        folder: async () => {
          const { s, unavailable } = await changesSelection(q);
          return unavailable ? null : s.cwd;
        },
        onThread: (fn) => {
          const listener = (id: string) => { if (id === q.threadId) fn(); };
          historyListeners.add(listener);
          return () => historyListeners.delete(listener);
        },
        proof: {
          mark: () => (q.threadId ? proof.mark(q.threadId) : null),
          onMove: (fn) => {
            proof.listeners.add(fn);
            return () => proof.listeners.delete(fn);
          }
        }
      });
    });

    // A page names the captures it shows, so they stay readable for as long as it shows them.
    app.post("/api/git/changes/hold", async (c) => {
      const body = await readJsonBody<{ client?: string; ids?: unknown; parked?: boolean }>(c);
      const held = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string").slice(0, 16) : [];
      if (!body.client || typeof body.client !== "string" || body.client.length > 64) throw new HttpError(400, "client is required");
      return c.json({ missing: reviews.hold(body.client, held, body.parked === true) });
    });

    // Track from now: an explicit fresh start of This thread, from the files as they are.
    app.post("/api/git/track", async (c) => {
      const body = await readJsonBody<{ threadId?: string }>(c);
      const thread = body.threadId ? db.getThread(body.threadId) : null;
      if (!thread) throw new HttpError(404, "Unknown thread");
      if (runs.activeForThread(thread.id)) throw new HttpError(409, "Wait for the active run on this thread to finish first.");
      const { s, unavailable } = await changesSelection({ threadId: thread.id });
      if (!s.threadId || !s.branch || unavailable) {
        await history.track(null, thread.id);
      } else {
        await writers.now(s.cwd, { label: "Starting fresh", threadId: thread.id }, () => history.track(s, thread.id));
        await watches.touch(s.cwd);
      }
      return c.json({ ok: true });
    });

    app.get("/api/git/body", async (c) => {
      c.header("Cache-Control", "no-store");
      // Saved history stays readable after its folder is gone; live rows still verify the folder.
      const { s } = await changesSelection(c.req.query());
      return c.json(await reviews.body(s, c.req.query("id") ?? "", c.req.query("key") ?? "", c.req.query("whole") === "1"));
    });
  }

  function registerHunkRoutes() {
    // Per-hunk stage, unstage and revert, and Undo for a revert (ADR 0048 D4).
    app.post("/api/git/hunk", async (c) => {
      const body = await readJsonBody<Parameters<Reviews["apply"]>[1] & { workspaceId?: string; threadId: string }>(c);
      if (!body.threadId || !body.filePath || !body.hunkHeader || !Number.isInteger(body.hunkIndex) ||
          !["stage", "unstage", "revert"].includes(body.action)) throw new HttpError(400, "Invalid hunk request.");
      const s = selection(await resolveRepoGitDir(body));
      checkWrite(s);
      return c.json(await gitAction(s.cwd, s.threadId, () => reviews.apply(s, body, () => checkWrite(s))));
    });

    app.post("/api/git/hunk/undo", async (c) => {
      const body = await readJsonBody<{ workspaceId?: string; threadId: string; token: string }>(c);
      const s = selection(await resolveRepoGitDir(body));
      checkWrite(s);
      await gitAction(s.cwd, s.threadId, () => reviews.undo(s, body.token, () => checkWrite(s)));
      return c.json({ ok: true });
    });
  }

  return { registerChangesRoutes, registerHunkRoutes };
}
