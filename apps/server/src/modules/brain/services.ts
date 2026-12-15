import type { AppServerDeps } from "../../appServerDeps.js";
import { BrainCaptureService } from "../../brainCapture.js";
import { BrainReviewService } from "../../brainReview.js";
import type { HubDatabase } from "../../db.js";

/** The Say-Back capture and the Sunday review, with their sweeps (ADR 0042 decisions 8 and 10). */
export function createBrainServices(deps: AppServerDeps, db: HubDatabase) {
  // Writes into the brain only with an explicit brainDir and fileProvisional (the live entry point).
  const brainCapture = new BrainCaptureService({
    db,
    model: deps.brainCapture?.model,
    modelName: deps.brainCapture?.modelName,
    ...(deps.brainCapture?.fileProvisional && deps.brainDir ? { brainDir: deps.brainDir, fileProvisional: true } : {}),
    personalGitName: deps.personalGitName,
    personalGitEmail: deps.personalGitEmail,
    ...(deps.brainCapture?.quietMinutes ? { quietMinutes: deps.brainCapture.quietMinutes } : {}),
    onBrainChanged: async () => {
      await deps.brainDelivery?.compile();
    }
  });
  void brainCapture.expire().catch(() => undefined);
  const brainExpiryTimer = setInterval(() => {
    void brainCapture.expire().catch(() => undefined);
  }, 6 * 60 * 60_000);
  brainExpiryTimer.unref?.();
  // A brainstorm quiet for 10 minutes wraps up by itself (Luka's call, 2026-12-12).
  const sayBackSweepTimer = setInterval(() => {
    try {
      brainCapture.sweepQuiet();
    } catch {
      // The next sweep tries again.
    }
  }, 60_000);
  sayBackSweepTimer.unref?.();
  // The Sunday review (ADR 0042 decisions 8 and 10): lint once each Sunday, digest on Home.
  // It writes into the brain on the same terms as the Say-Back filing.
  const brainReview = new BrainReviewService({
    db,
    capture: brainCapture,
    ...(deps.brainDir ? { brainDir: deps.brainDir } : {}),
    write: Boolean(deps.brainCapture?.fileProvisional && deps.brainDir),
    repos: () => db.listWorkspaces().filter((w) => w.kind === "repo").map((w) => ({ name: w.name, path: w.path })),
    onBrainChanged: async () => {
      await deps.brainDelivery?.compile();
    }
  });
  const brainLintTimer = setInterval(() => {
    void brainReview.lintIfDue().catch(() => undefined);
  }, 60 * 60_000);
  brainLintTimer.unref?.();
  const stopBrain = () => {
    clearInterval(brainExpiryTimer);
    clearInterval(sayBackSweepTimer);
    clearInterval(brainLintTimer);
  };
  return { brainCapture, brainReview, stopBrain };
}
