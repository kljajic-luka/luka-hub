import fs from "node:fs";
import path from "node:path";
import { sweepPaths } from "./iosSweep.js";

/**
 * The screenshots a sweep keeps per commit (`.hub/company/<id>/baselines/<sha>/`): which one
 * goes with a proposal, and where it is served from.
 */

export interface Shot {
  name: string;
  /** `Suite/test()` that attached it. */
  test: string;
  failure: boolean;
}

export interface ShotRef {
  sha: string;
  name: string;
}

const SHA = /^[0-9a-f]{7,40}$/i;
const NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.png$/i;

export function readShots(stateDir: string, targetId: string, sha: string): Shot[] {
  if (!SHA.test(sha)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(sweepPaths(stateDir, targetId).baselines, sha, "shots.json"), "utf8")) as { shots?: Shot[] };
    return Array.isArray(parsed.shots) ? parsed.shots.filter((s) => typeof s?.name === "string" && NAME.test(s.name)) : [];
  } catch {
    return [];
  }
}

/** The newest baseline that has screenshots, or null before the first good sweep. */
export function latestBaseline(stateDir: string, targetId: string): { sha: string; shots: Shot[] } | null {
  const dir = sweepPaths(stateDir, targetId).baselines;
  let entries: { sha: string; mtime: number }[] = [];
  try {
    entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && SHA.test(e.name))
      .map((e) => ({ sha: e.name, mtime: fs.statSync(path.join(dir, e.name)).mtimeMs }));
  } catch {
    return null;
  }
  for (const { sha } of entries.sort((a, b) => b.mtime - a.mtime)) {
    const shots = readShots(stateDir, targetId, sha);
    if (shots.length) return { sha, shots };
  }
  return null;
}

/** The screenshot that belongs to a finding: one its failing test suite attached. */
export function shotForJourney(shots: Shot[], journey: string): Shot | null {
  const own = shots.filter((s) => s.test.startsWith(`${journey}/`));
  return own.find((s) => s.failure) ?? own[0] ?? null;
}

/** One picture for the project: a proposal's own, else the app's home screen, else the first. */
export function headlineShot(shots: Shot[], journeys: string[]): Shot | null {
  for (const journey of journeys) {
    const shot = shotForJourney(shots, journey);
    if (shot) return shot;
  }
  return shots.find((s) => /home/i.test(s.name)) ?? shots[0] ?? null;
}

/** The hub's own address of a screenshot (behind the `/api/*` auth like everything else). */
export function shotUrl(targetId: string, ref: ShotRef): string {
  return `/api/company/${encodeURIComponent(targetId)}/shots/${encodeURIComponent(ref.sha)}/${encodeURIComponent(ref.name)}`;
}

/** The file behind a screenshot, or null for anything that is not one of the sweep's PNGs. */
export function shotFile(stateDir: string, targetId: string, sha: string, name: string): string | null {
  if (!SHA.test(sha) || !NAME.test(name)) return null;
  const file = path.join(sweepPaths(stateDir, targetId).baselines, sha, name);
  return fs.existsSync(file) ? file : null;
}
