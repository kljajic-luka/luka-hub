import { execFile } from "node:child_process";
import fs from "node:fs";
import type { ObservationInput, ObservationStatus } from "./store.js";

/**
 * Disk and memory pressure on the hub machine (ADR 0024 Phase 1). On macOS it
 * reads `sysctl` (no sudo): kern.memorystatus_vm_pressure_level and vm.swapusage.
 * Phase 2's stop rule watches the same numbers (pressure leaves green, swap > ~500 MB).
 */

export const SWAP_WARN_MB = 500;
const GB = 1024 ** 3;

export type CommandRunner = (bin: string, args: string[]) => Promise<string>;

const defaultRunner: CommandRunner = (bin, args) =>
  new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 5000, encoding: "utf8" }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });

export type PressureLevel = "normal" | "warn" | "critical" | "unknown";

export interface SystemStatus {
  disk: { path: string; freeBytes: number; totalBytes: number; level: ObservationStatus } | null;
  memory: { pressure: PressureLevel; swapUsedMb: number | null; level: ObservationStatus };
  level: ObservationStatus;
}

/** kern.memorystatus_vm_pressure_level: 1 normal, 2 warn, 4 critical. */
export function parsePressureLevel(text: string): PressureLevel {
  const n = Number.parseInt(text.trim(), 10);
  if (n === 1) return "normal";
  if (n === 2) return "warn";
  if (n === 4) return "critical";
  return "unknown";
}

/** `vm.swapusage: total = 2048.00M  used = 512.25M  free = ...` → used MB. */
export function parseSwapUsedMb(text: string): number | null {
  const m = text.match(/used\s*=\s*([\d.]+)([KMG])/i);
  if (!m) return null;
  const v = Number.parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  return Math.round(unit === "G" ? v * 1024 : unit === "K" ? v / 1024 : v);
}

/** Warn below 10% or 20 GB free, fail below 5% or 5 GB. */
export function diskLevel(freeBytes: number, totalBytes: number): ObservationStatus {
  const ratio = totalBytes > 0 ? freeBytes / totalBytes : 1;
  if (freeBytes < 5 * GB || ratio < 0.05) return "fail";
  if (freeBytes < 20 * GB || ratio < 0.1) return "warn";
  return "ok";
}

export function memoryLevel(pressure: PressureLevel, swapUsedMb: number | null): ObservationStatus {
  if (pressure === "critical") return "fail";
  if (pressure === "warn" || (swapUsedMb ?? 0) > SWAP_WARN_MB) return "warn";
  return pressure === "unknown" ? "info" : "ok";
}

const RANK: Record<ObservationStatus, number> = { ok: 0, info: 1, warn: 2, fail: 3 };

export function worstLevel(levels: ObservationStatus[]): ObservationStatus {
  return levels.reduce<ObservationStatus>((a, b) => (RANK[b] > RANK[a] ? b : a), "ok");
}

export async function collectSystem(opts: {
  diskPath: string;
  platform?: NodeJS.Platform;
  run?: CommandRunner;
  statfs?: (p: string) => { bavail: number; blocks: number; bsize: number };
}): Promise<SystemStatus> {
  const run = opts.run ?? defaultRunner;
  const statfs = opts.statfs ?? ((p: string) => fs.statfsSync(p));
  let disk: SystemStatus["disk"] = null;
  try {
    const s = statfs(opts.diskPath);
    const freeBytes = s.bavail * s.bsize;
    const totalBytes = s.blocks * s.bsize;
    disk = { path: opts.diskPath, freeBytes, totalBytes, level: diskLevel(freeBytes, totalBytes) };
  } catch {
    disk = null;
  }
  let pressure: PressureLevel = "unknown";
  let swapUsedMb: number | null = null;
  if ((opts.platform ?? process.platform) === "darwin") {
    pressure = parsePressureLevel(await run("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]).catch(() => ""));
    swapUsedMb = parseSwapUsedMb(await run("/usr/sbin/sysctl", ["-n", "vm.swapusage"]).catch(() => ""));
  }
  const memory = { pressure, swapUsedMb, level: memoryLevel(pressure, swapUsedMb) };
  return { disk, memory, level: worstLevel([disk?.level ?? "info", memory.level]) };
}

/** One row per hour unless a level changes, so 5-minute polling stays small. */
export function systemObservation(s: SystemStatus, now: Date): ObservationInput {
  const hour = now.toISOString().slice(0, 13);
  return {
    collector: "system",
    subject: "system:host",
    idempotencyKey: `system:${s.disk?.level ?? "-"}:${s.memory.pressure}:${s.memory.level}:${hour}`,
    status: s.level,
    data: s
  };
}
