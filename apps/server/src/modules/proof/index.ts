import type { AppServerDeps } from "../../appServerDeps.js";
import type { WorkspaceRegistry } from "../../workspaces.js";
import { createCommandRunner } from "../commands/index.js";
import { CodeCopies } from "./copy.js";
import { ProofService, type ProofServiceDeps } from "./service.js";
import { createProofViews } from "./view.js";

/** The hub runs each project's own check and says what it proves (ADR 0081). */
export { registerProofRoutes } from "./routes.js";
export type { ProofService } from "./service.js";

export function createProofServices(
  deps: AppServerDeps, hub: Omit<ProofServiceDeps, "runner" | "times" | "workspace" | "copies"> & { workspaces: WorkspaceRegistry; hubDir: string }
) {
  // Its own runner: these runs are not the commands he started, and always have every push closed.
  const proof = new ProofService({
    ...hub, workspace: (id) => hub.workspaces.getWorkspace(id), runner: createCommandRunner(deps), times: deps.proof,
    copies: new CodeCopies(deps.proof?.copies ?? CodeCopies.rootFor(hub.hubDir))
  });
  return { proof, proofView: createProofViews({ service: proof, db: hub.db, history: hub.history }) };
}
