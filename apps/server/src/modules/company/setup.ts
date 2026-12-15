import type { AppServerDeps } from "../../appServerDeps.js";
import { CompanyBuilder } from "../../company/builder.js";
import { CompanySweeps } from "../../company/scheduler.js";
import type { HubDatabase } from "../../db.js";
import type { CompanyRoutesOptions } from "./routes.js";

/**
 * Nightly project sweeps (ADR 0046) and the runs a Go starts (ADR 0045, slice 2). One at a time,
 * and never while the other has the simulator or the hub is updating.
 */
export function createCompanyServices(deps: AppServerDeps, db: HubDatabase, isUpdating: () => boolean) {
  const builder: CompanyBuilder | undefined =
    deps.companySweeps && deps.companyRuns
      ? new CompanyBuilder({
          ...deps.companyRuns,
          targets: deps.companySweeps.targets,
          stateDir: deps.companySweeps.stateDir,
          store: db.companyFindings,
          holdOff: () => (isUpdating() ? "The hub is updating." : company?.busy().length ? "A sweep is using the simulator." : null)
        })
      : undefined;
  const company: CompanySweeps | undefined = deps.companySweeps
    ? new CompanySweeps({
        ...deps.companySweeps,
        store: db.companyFindings,
        hubFindings: db.findings,
        // A sweep never starts while the checkout is being rebuilt, or while a run has the simulator.
        holdOff: () => (isUpdating() ? "The hub is updating." : builder?.busy().length ? "A project run is using the simulator." : null)
      })
    : undefined;
  const routes: CompanyRoutesOptions | undefined = deps.companySweeps
    ? { targets: deps.companySweeps.targets, workspaceFor: (dir) => db.listWorkspaces().find((w) => w.kind === "repo" && w.path === dir)?.id, stateDir: deps.companySweeps.stateDir, store: db.companyFindings, builder: () => builder }
    : undefined;
  return { builder, company, routes };
}
