import path from "node:path";
import { loadConfig } from "../infra/config.js";
import { HubDatabase } from "../db.js";
import { realShell } from "../autoRun/runner.js";
import type { CompanyFindingStatus } from "./findings.js";
import { readSweepState, sweepIosTarget } from "./iosSweep.js";
import { companyTargets, findTarget } from "./targets.js";

/**
 * `npm run company` (ADR 0045): a project's team, from the command line. The hub runs the
 * sweep nightly itself (ADR 0046, `company/scheduler.ts`); this is for running one by hand.
 *
 *   npm run company -- targets                  the projects the hub improves
 *   npm run company -- sweep maliritam          QA sweep of main (skips a main already swept)
 *   npm run company -- sweep maliritam --force  sweep again anyway
 *   npm run company -- list maliritam           open proposals, best first
 *   npm run company -- status maliritam         the last sweep
 */

const OPEN: CompanyFindingStatus[] = ["proposed", "approved", "later", "building"];

async function main(): Promise<number> {
  const [command = "targets", id] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const config = loadConfig();
  const stateDir = path.join(config.hubDir, ".hub");
  const targets = companyTargets();
  if (command === "targets") {
    for (const t of targets) console.log(`${t.id}\t${t.name}\t${t.repo}\t${t.repoDir}`);
    return 0;
  }
  const target = id ? findTarget(id, targets) : targets.length === 1 ? targets[0] : undefined;
  if (!target) {
    console.error(`Which project? One of: ${targets.map((t) => t.id).join(", ")}`);
    return 2;
  }
  if (command === "status") {
    console.log(JSON.stringify(readSweepState(stateDir, target.id), null, 2));
    return 0;
  }
  const db = new HubDatabase(config.dbPath);
  try {
    if (command === "list") {
      const rows = db.companyFindings.list(target.id, { statuses: OPEN });
      if (rows.length === 0) console.log(`${target.name}: nothing open.`);
      for (const f of rows) console.log(`P${f.id}\t${f.status}\t${f.score}\t${f.title}`);
      return 0;
    }
    if (command === "sweep") {
      const state = await sweepIosTarget(target, {
        shell: realShell,
        stateDir,
        store: db.companyFindings,
        force: process.argv.includes("--force"),
        log: (line) => console.log(`[company ${new Date().toLocaleTimeString()}] ${line}`)
      });
      if ("skipped" in state && state.skipped) console.log(`${target.name}: ${state.reason ?? `main ${state.sha?.slice(0, 7)} was already swept`}; nothing to do.`);
      else console.log(JSON.stringify(state, null, 2));
      return state.status === "failed" ? 1 : 0;
    }
    console.error(`Unknown command: ${command} (targets, sweep, list, status).`);
    return 2;
  } finally {
    db.close();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.stack ?? err.message : String(err));
    process.exit(1);
  }
);
