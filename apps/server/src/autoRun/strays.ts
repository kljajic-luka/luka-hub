import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Processes an agent turn left behind. agy starts each terminal command in a process group
 * of its own, so killing agy's group never reaches a test hub or a headless Chrome that a
 * script of the agent's started and did not stop. Those end up orphaned (parent pid 1) with
 * their working directory still in the run's own folders, which is how they are found.
 * Requiring an orphan keeps a terminal Luka opened in a held run's worktree out of it.
 */

export interface ProcessRow {
  pid: number;
  ppid: number;
}

/** `ps -o pid=,ppid=` */
export function parsePsRows(out: string): ProcessRow[] {
  return out.split("\n").flatMap((line) => {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s*$/);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]) }] : [];
  });
}

/** `lsof -d cwd -Fpn`: a `p<pid>` line, then the `n<path>` of its working directory. */
export function parseLsofCwds(out: string): Map<number, string> {
  const cwds = new Map<number, string>();
  let pid = 0;
  for (const line of out.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid) cwds.set(pid, line.slice(1));
  }
  return cwds;
}

const inside = (dir: string, root: string) => dir === root || dir.startsWith(`${root}${path.sep}`);

/** Orphans working inside one of `roots`, and everything they started. `all`: whoever works there. */
export function pickStrays(rows: ProcessRow[], cwds: Map<number, string>, roots: string[], all = false): number[] {
  const picked = new Set(
    rows
      .filter((r) => (all || r.ppid === 1) && roots.some((root) => inside(cwds.get(r.pid) ?? "", root)))
      .map((r) => r.pid)
  );
  for (let grew = picked.size > 0; grew; ) {
    grew = false;
    for (const r of rows) {
      if (!picked.has(r.pid) && picked.has(r.ppid)) {
        picked.add(r.pid);
        grew = true;
      }
    }
  }
  picked.delete(process.pid);
  return [...picked];
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    // lsof exits 1 when it could not read some process; what it printed is still good.
    execFile(cmd, args, { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 }, (_err, stdout) => resolve(String(stdout ?? "")));
  });
}

/** What lsof prints for these arguments. */
export const lsof = (args: string[]) => run(fs.existsSync("/usr/sbin/lsof") ? "/usr/sbin/lsof" : "lsof", ["-w", ...args]);

function realDir(dir: string): string {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
}

function signal(pid: number, sig: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, sig);
    return true;
  } catch {
    return false;
  }
}

/**
 * SIGTERM, then SIGKILL for what is still there after the grace. Returns the pids it
 * stopped. Best effort: without `ps` or `lsof` it finds nothing. `all` is for folders where nobody
 * but the hub's own commands ever works, so a parent that is still there proves nothing.
 */
export async function killStrays(roots: string[], { graceMs = 2_000, all = false } = {}): Promise<number[]> {
  const [ps, cwds] = await Promise.all([
    run("ps", ["-axo", "pid=,ppid="]),
    lsof(["-a", "-d", "cwd", "-u", String(process.getuid?.() ?? 0), "-Fpn"])
  ]);
  const strays = pickStrays(parsePsRows(ps), parseLsofCwds(cwds), roots.map(realDir), all);
  const alive = () => strays.filter((pid) => signal(pid, 0));
  for (const pid of strays) signal(pid, "SIGTERM");
  const deadline = Date.now() + graceMs;
  while (alive().length > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  for (const pid of alive()) signal(pid, "SIGKILL");
  return strays;
}
