import { spawnSync } from "node:child_process";
import process from "node:process";

/**
 * Fresh base (ADR 0072, from the lesson of 2026-12-12): the full checks only count when the
 * branch already holds the newest `main`. Checks and rehearsals on an old base have to run
 * again once main is merged, so a full run stops before it starts.
 *
 * Fetches the base first (a failed fetch is said, then the local ref is used). Skipped in CI,
 * which checks out the pull request merged with main already.
 */

function git(root, args, timeout = 20_000) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout });
  return { ok: r.status === 0, code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

export function checkFreshBase(root, { base = "origin/main", fetch = true, env = process.env } = {}) {
  if (env.CI) return { pass: true, skipped: true, line: `skip base       in CI (it checks out the PR merged with ${base})` };
  const remote = base.match(/^([^/]+)\/(.+)$/);
  let note = "";
  if (fetch && remote) {
    const fetched = git(root, ["fetch", "--quiet", remote[1], remote[2]]);
    if (!fetched.ok) note = ` (could not fetch ${base}, compared with the local copy)`;
  }
  if (!git(root, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]).ok) {
    return { pass: true, skipped: true, line: `skip base       no ${base} here` };
  }
  const contains = git(root, ["merge-base", "--is-ancestor", base, "HEAD"]);
  if (contains.ok) return { pass: true, line: `ok   base       this branch holds ${base}${note}` };
  const behind = Number(git(root, ["rev-list", "--count", `HEAD..${base}`]).out) || 0;
  const fetchStep = remote ? `git fetch ${remote[1]} ${remote[2]} && ` : "";
  return {
    pass: false,
    behind,
    line: [
      `FAIL base       ${base} moved by ${behind} commit(s) that this branch does not hold${note}.`,
      `     Merge it first, then run the checks: ${fetchStep}git merge ${base}`,
      "     A full run (and any rehearsal that spends quota) on an old base has to run again after the merge (ADR 0072)."
    ].join("\n")
  };
}
