import { commandIssue, MAX_COMMAND_CHARS } from "../../commandRuns.js";
import type { HubDatabase } from "../../db.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import { changedFiles } from "./checkFiles.js";
import { present, type ProofService } from "./service.js";
import type { ProofView } from "./view.js";

/** The state of a thread's code, and Luka's taps on it: run, stop, and "this is the check". */
export function registerProofRoutes(
  { app }: Pick<SharedRouteDeps, "app">,
  { db, proof, proofView }: { db: HubDatabase; proof: ProofService; proofView: (threadId: string) => Promise<ProofView> }
) {
  /** The log travels only when somebody opened it. */
  const answer = async (threadId: string, log: boolean) => {
    const view = await proofView(threadId);
    return log || !view.run ? view : { ...view, run: { ...view.run, log: "" } };
  };
  const own = async (threadId: string) => {
    const s = proof.place(threadId);
    if (!s) throw new HttpError(409, "This thread has no folder of its own to check.");
    if (!(await present(s.cwd))) throw new HttpError(409, "This thread's folder is gone.");
    return s;
  };

  app.get("/api/threads/:id/proof", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await answer(c.req.param("id"), c.req.query("log") === "1"));
  });

  app.post("/api/threads/:id/proof/run", async (c) => {
    const threadId = c.req.param("id");
    const body = await readJsonBody<{ command?: unknown; confirmed?: unknown }>(c);
    const s = await own(threadId);
    const known = db.proofs.check(s.workspaceId)?.command;
    const command = typeof body.command === "string" ? body.command.trim() : known;
    if (!command) throw new HttpError(400, "command is required");
    if (command.length > MAX_COMMAND_CHARS || command.includes("\0")) throw new HttpError(400, "That command is too long to be a check.");
    // The command he already confirmed was asked about once. Any other one is a command like his own.
    const issue = command === known ? null : commandIssue(command);
    if (issue && !(issue.kind === "risky" && body.confirmed === true)) return c.json({ needs: issue });
    if (!proof.job(threadId)) proof.enqueue(threadId, command, "tap");
    return c.json(await answer(threadId, true));
  });

  app.post("/api/threads/:id/proof/stop", async (c) => {
    const threadId = c.req.param("id");
    // Before the thread is looked up, so a check can still be ended after its project was removed.
    await proof.stop(threadId);
    return c.json(await answer(threadId, true));
  });

  // He says yes to a run he saw, red or green: its command, and the check exactly as it was then.
  app.post("/api/threads/:id/proof/confirm", async (c) => {
    const threadId = c.req.param("id");
    const body = await readJsonBody<{ runId?: unknown }>(c);
    const s = await own(threadId);
    const run = typeof body.runId === "string" ? db.proofs.get(body.runId) : null;
    if (!run || run.threadId !== threadId) throw new HttpError(404, "That run is gone. Run the check again.");
    if (run.outcome !== "passed" && run.outcome !== "failed") throw new HttpError(409, "This run has no result to confirm. Run the check again.");
    if (changedFiles(run.files, (await proof.read(s, run.command)).files).length) throw new HttpError(409, "The check changed since this run. Run it again first.");
    db.proofs.confirm(run);
    return c.json(await answer(threadId, true));
  });
}
