import fs from "node:fs";
import path from "node:path";

/**
 * What the last hub update did (ADR 0046), kept in `.hub/update/` so it survives the
 * restart: the self-check writes it, the morning brief reports it and the one-tap rollback
 * reads it. `ops/update-watchdog.mjs` writes the same shapes.
 */

export interface UpdateChange {
  sha: string;
  subject: string;
  pr?: number;
}

export interface UpdateReceipt {
  kind: "update" | "rollback";
  /** `ok`: the build passed its self-check. `failed`: it never restarted, nothing changed. */
  status: "ok" | "failed" | "rolled-back" | "rollback-failed";
  /** The hub did it by itself in the quiet hour. */
  auto: boolean;
  /** Full commit ids: what ran before, and what it switched to (or tried to). */
  from: string;
  to: string;
  at: string;
  changes: UpdateChange[];
  native: { mac: boolean; ios: boolean };
  reason?: string;
}

export function updatePaths(stateDir: string) {
  const dir = path.join(stateDir, "update");
  return {
    dir,
    receipt: path.join(dir, "receipt.json"),
    /** Present while a restarted build is being checked. */
    pending: path.join(dir, "pending.json"),
    /** A commit the hub went back from: it is not taken again by itself. */
    skip: path.join(dir, "skip.json"),
    /** The self-check, copied out of the checkout before the update changes it. */
    watchdog: path.join(dir, "watchdog.mjs"),
    watchdogLog: path.join(dir, "watchdog.log")
  };
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

export function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export function readReceipt(stateDir: string): UpdateReceipt | null {
  const r = readJson<UpdateReceipt>(updatePaths(stateDir).receipt);
  return r && typeof r.to === "string" && typeof r.from === "string" && typeof r.at === "string" && Array.isArray(r.changes) ? r : null;
}

export function readSkipped(stateDir: string): string | null {
  return readJson<{ sha?: string }>(updatePaths(stateDir).skip)?.sha ?? null;
}

/** When the running self-check started, or null. */
export function pendingSince(stateDir: string): number | null {
  const at = Date.parse(readJson<{ startedAt?: string }>(updatePaths(stateDir).pending)?.startedAt ?? "");
  return Number.isFinite(at) ? at : null;
}
