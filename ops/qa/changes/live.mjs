// Shared by the slice 4 probes: a throwaway hub with one real thread worktree, and a PATH shim that
// counts every Git and Python process the hub starts and the CPU they use. Nothing here logs paths.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { bootHub } from "../hub.mjs";

export const TITLES = { A: "Onboarding copy for the first lesson", B: "Practice streaks on the home screen" };

/** Fixture commits must stay inside the scratch folder, whatever session runs this. */
export function cleanGitEnv() {
  for (const key of Object.keys(process.env)) if (key.startsWith("GIT_")) delete process.env[key];
  for (const role of ["AUTHOR", "COMMITTER"]) {
    process.env[`GIT_${role}_NAME`] = "Changes QA";
    process.env[`GIT_${role}_EMAIL`] = "qa@example.invalid";
  }
  process.env.GIT_CONFIG_GLOBAL = "/dev/null";
  process.env.GIT_CONFIG_NOSYSTEM = "1";
}

/** Put `git` and `python3` shims first in PATH. They log one line per process, then run the real one. */
export function countProcesses(dir) {
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "processes.log");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(log, "");
  for (const tool of ["git", "python3"]) {
    const real = execFileSync("/usr/bin/which", [tool], { encoding: "utf8" }).trim();
    fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\necho ${tool} >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  }
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  return {
    restore: () => { process.env.PATH = before; },
    reset: () => fs.writeFileSync(log, ""),
    read: () => {
      const lines = fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
      return { git: lines.filter((l) => l === "git").length, captures: lines.filter((l) => l === "python3").length };
    }
  };
}

/** A hub whose two sample threads each have their own worktree. */
export async function liveHub(root, opts = {}) {
  const hub = await bootHub(root, opts);
  const { HubDatabase } = await import("../../../apps/server/dist/db.js");
  const { ensureThreadWorktree } = await import("../../../apps/server/dist/git.js");
  const db = new HubDatabase(path.join(root, ".hub/hub.sqlite"));
  const repo = path.join(root, "projects/rhythm");
  const threads = {};
  try {
    for (const [key, title] of Object.entries(TITLES)) {
      const { id } = db.listThreads("qa-rhythm").find((t) => t.title === title);
      const { worktreePath, worktreeBranch } = await ensureThreadWorktree({ repoPath: repo, threadId: id, threadTitle: title });
      db.updateThread(id, { worktreePath, worktreeBranch });
      threads[key] = { id, cwd: worktreePath, title };
    }
  } finally {
    db.close();
  }
  return { ...hub, repo, threads, stop: () => hub.child.kill("SIGKILL") };
}

export const quantiles = (samples) => {
  const s = [...samples].sort((a, b) => a - b);
  const at = (q) => Math.round(s[Math.max(0, Math.ceil(s.length * q) - 1)] * 10) / 10;
  return { p50: at(0.5), p95: at(0.95), max: at(1), runs: s.length };
};

/** Process CPU of the hub itself, in seconds. */
export const hubCpu = (pid) => {
  const [m, s] = execFileSync("ps", ["-o", "time=", "-p", String(pid)], { encoding: "utf8" }).trim().split(":").slice(-2).map(Number);
  return m * 60 + s;
};
export const hubRss = (pid) => Math.round(Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim()) / 1024);
