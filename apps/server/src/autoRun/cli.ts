import path from "node:path";
import { loadConfig } from "../config.js";
import { assertPersonalGitIdentity } from "../git.js";
import { DEFAULT_DAILY_CAP } from "./ledger.js";
import { AutoRunner } from "./runner.js";

/**
 * `npm run auto-run` (ADR 0026). Starts one autonomous improvement run per signed-in
 * Google account, in parallel, within today's cap.
 *
 *   npm run auto-run                       all signed-in accounts, merge when CI is green
 *   npm run auto-run -- --accounts 1,3     only A1 and A3
 *   npm run auto-run -- --dry-run          stop before pushing (worktrees stay in .hub/auto-run)
 *   npm run auto-run -- --no-merge         open the PRs but leave merging to Luka
 *   npm run auto-run -- --cap 5            today's cap (default AUTO_RUN_DAILY_CAP or 3)
 *   npm run auto-run -- --status           today's runs from the ledger
 *
 * Kill switch: `touch .hub/auto-run/STOP` stops every new run until the file is deleted.
 */

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const config = loadConfig();
  const repoDir = config.hubDir;
  const stateDir = path.join(repoDir, ".hub");
  const flags = new Set(process.argv.slice(2));
  const capRaw = Number(arg("--cap") ?? process.env.AUTO_RUN_DAILY_CAP ?? DEFAULT_DAILY_CAP);
  const cap = Number.isInteger(capRaw) && capRaw >= 0 && capRaw <= 15 ? capRaw : DEFAULT_DAILY_CAP;

  const identity = await assertPersonalGitIdentity(repoDir, {
    name: config.personalGitName,
    email: config.personalGitEmail
  });
  const runner = new AutoRunner({
    repoDir,
    stateDir,
    agyBin: config.agyBin,
    gitIdentity: identity,
    agyMode: process.env.AGY_EDIT_MODE || undefined,
    dryRun: flags.has("--dry-run"),
    noMerge: flags.has("--no-merge"),
    log: (line) => console.log(`[auto-run ${new Date().toLocaleTimeString()}] ${line}`)
  });

  if (flags.has("--status")) {
    const today = runner.ledger.startedToday();
    console.log(`Today: ${today.length} of ${cap} run(s).`);
    for (const r of today) {
      console.log(`- A${r.slot} ${r.status}${r.title ? `: ${r.title}` : ""}${r.prUrl ? ` ${r.prUrl}` : ""}`);
      for (const why of r.reasons ?? []) console.log(`    ${why}`);
    }
    return;
  }

  const requested = arg("--accounts");
  const slots = requested
    ? requested.split(",").map((s) => Number(s.trim().replace(/^a/i, ""))).filter((n) => [1, 2, 3].includes(n))
    : runner.signedInSlots();
  if (slots.length === 0) {
    console.error("No signed-in Google accounts. Add one from the hub's usage popover (ADR 0013).");
    process.exitCode = 1;
    return;
  }

  const runs = await runner.runAll(slots, cap);
  if (runs.length === 0) console.log("Nothing started.");
  for (const r of runs) {
    console.log(`A${r.slot}: ${r.status}${r.title ? ` - ${r.title}` : ""}${r.prUrl ? ` ${r.prUrl}` : ""}${r.mergeCommit ? ` (${r.mergeCommit.slice(0, 7)})` : ""}`);
    for (const why of r.reasons ?? []) console.log(`    ${why}`);
  }
  if (runs.some((r) => r.status === "failed")) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
