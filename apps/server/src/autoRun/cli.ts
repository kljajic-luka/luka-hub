import path from "node:path";
import { describeStep } from "../btw.js";
import { loadConfig } from "../infra/config.js";
import { HubDatabase } from "../db.js";
import { assertPersonalGitIdentity } from "../git.js";
import { DEFAULT_DAILY_CAP, type AutoRunRecord } from "./ledger.js";
import { laneLabel, parseLane } from "./lanes.js";
import { AutoRunner } from "./runner.js";

/**
 * `npm run auto-run` (ADR 0026, ADR 0027). Asks the running hub to start one autonomous
 * improvement run per lane, so the Mac and iPhone apps can watch and steer them. When the hub can't be reached, it runs the batch in this process instead
 * (the hub then shows those runs read-only from the ledger).
 *
 *   npm run auto-run                       ask the hub; all signed-in accounts
 *   npm run auto-run -- --accounts 1,3     only A1 and A3
 *   npm run auto-run -- --accounts claude  only the Claude lane (needs the running hub)
 *   npm run auto-run -- --dry-run          stop before pushing (worktrees stay in .hub/auto-run)
 *   npm run auto-run -- --no-merge         open the PRs but leave merging to Luka
 *   npm run auto-run -- --wait             follow the batch until every run has finished
 *   npm run auto-run -- --local            run here even if the hub is up
 *   npm run auto-run -- --cap 5            today's cap for a local run (the hub uses its own)
 *   npm run auto-run -- --status           today's runs from the ledger
 *
 * Kill switch: the supervisor's switch, or `touch .hub/auto-run/STOP`.
 */

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const stamp = () => `[auto-run ${new Date().toLocaleTimeString()}]`;

function printRun(r: Pick<AutoRunRecord, "slot" | "status" | "title" | "prUrl" | "mergeCommit" | "reasons" | "phase">) {
  const what = r.status === "running" && r.phase ? `running (${r.phase})` : r.status;
  console.log(`${laneLabel(r.slot)}: ${what}${r.title ? ` - ${r.title}` : ""}${r.prUrl ? ` ${r.prUrl}` : ""}${r.mergeCommit ? ` (${r.mergeCommit.slice(0, 7)})` : ""}`);
  for (const why of r.reasons ?? []) console.log(`    ${why}`);
}

type HubAnswer =
  | { kind: "started"; body: { runs: AutoRunRecord[]; skipped: string[]; batchId: string } }
  | { kind: "refused"; status: number; error: string }
  | { kind: "unreachable"; why: string }
  | { kind: "off" };

async function askHub(base: string, token: string | undefined, payload: object): Promise<HubAnswer> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${base}/api/auto-runs/start`, { method: "POST", headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    return { kind: "unreachable", why: err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err) };
  }
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (res.status === 404 && /off on this hub/i.test(String(data.error ?? ""))) return { kind: "off" };
  if (res.status === 404 && !text.trim().startsWith("{")) return { kind: "off" };
  if (!res.ok) return { kind: "refused", status: res.status, error: String(data.error ?? `HTTP ${res.status}`) };
  return { kind: "started", body: data as never };
}

async function followHub(base: string, token: string | undefined, ids: string[]) {
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  const last = new Map<string, string>();
  for (;;) {
    try {
      const res = await fetch(`${base}/api/auto-runs`, { headers, signal: AbortSignal.timeout(15_000) });
      const state = (await res.json()) as { runs?: (AutoRunRecord & { now?: { text: string } })[] };
      const mine = (state.runs ?? []).filter((r) => ids.includes(r.id));
      for (const r of mine) {
        const line = `${r.status}/${r.phase ?? ""}/${r.now?.text ?? ""}`;
        if (last.get(r.id) !== line) {
          last.set(r.id, line);
          console.log(`${stamp()} ${laneLabel(r.slot)} ${r.status === "running" ? `${r.phase ?? ""}: ${r.now?.text ?? ""}` : r.status}`);
        }
      }
      if (mine.length > 0 && mine.every((r) => r.status !== "running")) {
        for (const r of mine) printRun(r);
        return mine;
      }
    } catch {
      console.log(`${stamp()} lost the hub for a moment; the runs keep going there.`);
    }
    await new Promise((r) => setTimeout(r, 10_000));
  }
}

async function main() {
  const config = loadConfig();
  const repoDir = config.hubDir;
  const stateDir = path.join(repoDir, ".hub");
  const flags = new Set(process.argv.slice(2));
  const capRaw = Number(arg("--cap") ?? process.env.AUTO_RUN_DAILY_CAP ?? DEFAULT_DAILY_CAP);
  const cap = Number.isInteger(capRaw) && capRaw >= 0 && capRaw <= 15 ? capRaw : DEFAULT_DAILY_CAP;
  const requested = arg("--accounts");
  const requestedSlots = requested
    ? requested.split(",").map(parseLane).filter((n) => n !== undefined)
    : undefined;
  const dryRun = flags.has("--dry-run");
  const noMerge = flags.has("--no-merge");

  // The finding queue lives in the hub's SQLite file; the CLI claims from the same one.
  const db = new HubDatabase(config.dbPath);
  process.on("exit", () => db.close());

  if (flags.has("--status")) {
    const runner = new AutoRunner({ repoDir, stateDir, agyBin: config.agyBin, gitIdentity: { name: "", email: "" }, findings: db.findings });
    const appCap = runner.ledger.capSetting();
    const today = runner.ledger.startedToday();
    const q = db.findings.counts();
    console.log(`Today: ${today.filter((r) => !r.dryRun).length} of ${appCap ?? cap} run(s).`);
    console.log(
      `Findings: ${q.queued - q.waitingForBrowser} ready to claim${q.waitingForBrowser ? `, ${q.waitingForBrowser} waiting for browser proofs` : ""}, ${q["needs-luka"]} waiting for Luka.`
    );
    for (const r of today) printRun(r);
    return;
  }

  if (!flags.has("--local")) {
    const host = config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
    const base = `http://${host.includes(":") ? `[${host}]` : host}:${config.port}`;
    const answer = await askHub(base, config.hubToken, { ...(requestedSlots ? { accounts: requestedSlots } : {}), dryRun, noMerge });
    if (answer.kind === "started") {
      const { runs, skipped } = answer.body;
      for (const why of skipped ?? []) console.log(`${stamp()} ${why}`);
      if (!runs?.length) {
        console.log("Nothing started.");
        return;
      }
      console.log(`${stamp()} The hub started ${runs.map((r) => `${laneLabel(r.slot)}`).join(", ")}. Watch and steer them in the app (Auto-runs pill).`);
      if (flags.has("--wait")) {
        const done = await followHub(base, config.hubToken, runs.map((r) => r.id));
        if (done.some((r) => r.status === "failed")) process.exitCode = 1;
      }
      return;
    }
    if (answer.kind === "refused") {
      console.error(`The hub refused to start the runs (${answer.status}): ${answer.error}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      answer.kind === "off"
        ? `${stamp()} Auto-runs are off on the hub; running the batch here.`
        : `${stamp()} The hub isn't reachable at ${base} (${answer.why}); running the batch here. The app shows it read-only.`
    );
  }

  const identity = await assertPersonalGitIdentity(repoDir, {
    name: config.personalGitName,
    email: config.personalGitEmail
  });
  const runner = new AutoRunner({
    repoDir,
    stateDir,
    agyBin: config.agyBin,
    gitIdentity: identity,
    owner: "cli",
    findings: db.findings,
    outcomes: db.outcomes,
    agyMode: process.env.AGY_EDIT_MODE || undefined,
    dryRun,
    noMerge,
    ciPollMs: config.autoRunCiPollSeconds * 1000,
    log: (line) => console.log(`${stamp()} ${line}`),
    hooks: {
      onTurn: (run) => ({
        event: (ev) => {
          if (ev.type === "tool" && ev.toolStatus === "running" && ev.text) {
            const step = describeStep({ title: ev.text, detail: ev.toolDetail }, "running");
            console.log(`${stamp()} ${laneLabel(run.slot)}: ${step.verb}${step.target ? ` ${step.target}` : ""}`);
          }
        },
        end: () => undefined
      })
    }
  });

  const slots = requestedSlots ?? runner.signedInSlots();
  if (slots.length === 0) {
    console.error("No signed-in Google accounts. Add one from the hub's usage popover (ADR 0013).");
    process.exitCode = 1;
    return;
  }

  const runs = await runner.runAll(slots, runner.ledger.capSetting() ?? cap);
  if (runs.length === 0) console.log("Nothing started.");
  for (const r of runs) printRun(r);
  if (runs.some((r) => r.status === "failed")) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
