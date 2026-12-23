#!/usr/bin/env node
/* global console, fetch, AbortSignal */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * Reuse a pull request's CI result on `main` when the files are exactly the same (ADR 0069).
 *
 * A green pull request run saves a tiny artifact whose name holds the hash of the Git tree
 * it tested. The run on `main` looks for that name. The same hash means the same content of every
 * file, the workflow and the checks included, so a second run could only repeat the first. When
 * `main` moved in between, the hash differs and everything runs.
 *
 * Nothing found, an expired result, another workflow, a run that is not green and any error all
 * mean: run everything. This script never fails the job.
 *
 *   node ops/qa/ciEvidence.mjs name SCOPE    prints the artifact's name for this checkout
 *   node ops/qa/ciEvidence.mjs find SCOPE    sets `verified` to the run that tested this tree, if any
 */

const WORKFLOW = ".github/workflows/ci.yml";

/** A docs-only or Sotto-only run checked less, so its result never stands in for a full one. */
export function evidenceName(scope, tree) {
  if (!/^[0-9a-f]{40}$/.test(tree)) throw new Error("not a tree hash");
  return `verified-${scope === "docs" || scope === "sotto" ? scope : "full"}-${tree}`;
}

/** `get` reads one path under the repository's API. Returns the id of a run that vouches for `name`, or null. */
export async function findEvidence(name, repo, get) {
  const { artifacts = [] } = await get(`/actions/artifacts?name=${name}&per_page=20`);
  for (const artifact of artifacts) {
    if (artifact.name !== name || artifact.expired || !artifact.workflow_run?.id) continue;
    const run = await get(`/actions/runs/${artifact.workflow_run.id}`);
    if (run.path?.split("@")[0] !== WORKFLOW || run.event !== "pull_request" || run.head_repository?.full_name !== repo) continue;
    const { jobs = [] } = await get(`/actions/runs/${run.id}/jobs`);
    if (jobs.some((job) => job.name === "verify" && job.status === "completed" && job.conclusion === "success")) return run.id;
  }
  return null;
}

async function main([command, scope]) {
  const tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();
  const name = evidenceName(scope, tree);
  const output = (line) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
  if (command === "name") {
    output(`name=${name}`);
    console.log(name);
    return;
  }
  const repo = process.env.GITHUB_REPOSITORY;
  const id = await findEvidence(name, repo, async (route) => {
    const res = await fetch(`${process.env.GITHUB_API_URL}/repos/${repo}${route}`, {
      headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(10_000)
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return res.json();
  });
  if (id) output(`verified=${id}`);
  console.log(id ? `ci evidence: run ${id} already checked exactly these files (tree ${tree})` : `ci evidence: none for tree ${tree}; running the checks`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).catch((err) => console.log(`ci evidence: not usable (${err instanceof Error ? err.message : String(err)}); running the checks`));
}
