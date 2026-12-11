import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { realShell, type Shell } from "../autoRun/runner.js";
import type { CompanyTarget } from "./targets.js";

/**
 * ADR 0045 slice 1 ran each sweep from its own launchd job. The hub runs sweeps itself now
 * (ADR 0046), so it removes that job as it takes over: never both, and never a night with
 * neither.
 */

/** Written into every plist the old `setup:launchd --company` generated. */
const OURS = "ops/setup-launchd.mjs --company";

export async function retireSweepLaunchdJobs(
  targets: CompanyTarget[],
  o: { home?: string; uid?: number; shell?: Shell; platform?: NodeJS.Platform; log?: (line: string) => void } = {}
): Promise<string[]> {
  if ((o.platform ?? process.platform) !== "darwin") return [];
  const home = o.home ?? os.homedir();
  const uid = o.uid ?? process.getuid?.() ?? 0;
  const removed: string[] = [];
  for (const target of targets) {
    const label = `com.luka.company-sweep.${target.id}`;
    const plist = path.join(home, "Library", "LaunchAgents", `${label}.plist`);
    let text: string;
    try {
      text = fs.readFileSync(plist, "utf8");
    } catch {
      continue;
    }
    if (!text.includes(OURS)) continue;
    // Fails when the job is not loaded, which is fine: removing the plist keeps it that way.
    await (o.shell ?? realShell)("launchctl", ["bootout", `gui/${uid}/${label}`], { cwd: home, timeoutMs: 30_000 });
    fs.rmSync(plist, { force: true });
    removed.push(label);
    o.log?.(`Removed the ${label} launchd job: the hub runs this sweep itself now (ADR 0046).`);
  }
  return removed;
}
