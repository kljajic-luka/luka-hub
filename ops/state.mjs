#!/usr/bin/env node
/* global console, process */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { generateState } from "../packages/core/src/store/stateMarkdown.ts";

/**
 * Where the project stands, built when you ask (ADR 0068). Nobody writes STATE.md: Done is the last
 * merged pull requests, In flight is the open ones, and Next and Open questions are the files in
 * docs/state/.
 *
 *   npm run state                 fetches origin/main and asks GitHub first
 *   npm run state -- --offline    only what this checkout already knows
 */

const root = path.resolve(import.meta.dirname, "..");
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] });

const args = process.argv.slice(2);
const unknown = args.filter((a) => a !== "--offline");
if (unknown.length) {
  console.error(`state: unknown option ${unknown.join(" ")}. Usage: npm run state -- [--offline]`);
  process.exit(2);
}

function openPullRequests() {
  if (args.includes("--offline")) return ["- Open pull requests: not checked (--offline)"];
  try {
    return JSON.parse(run("gh", ["pr", "list", "--limit", "20", "--json", "number,title,headRefName,mergeable,isDraft"])).map((pr) => {
      const notes = [pr.isDraft && "draft", pr.mergeable === "CONFLICTING" && "conflicts with main"].filter(Boolean);
      return `- #${pr.number} ${pr.title} (\`${pr.headRefName}\`)${notes.length ? `: ${notes.join(", ")}` : ""}`;
    });
  } catch {
    return ["- Open pull requests: not checked, GitHub could not be reached"];
  }
}

if (!args.includes("--offline")) {
  try {
    run("git", ["fetch", "--quiet", "origin", "main"]);
  } catch {
    console.error("state: could not fetch origin, so merged work may be missing");
  }
}
const state = (await generateState(root)).trimEnd();
const open = openPullRequests();
console.log(open.length ? state.replace(/^## In flight\n(?:- None\n)?/m, () => `## In flight\n${open.join("\n")}\n`) : state);

try {
  const behind = Number(run("git", ["rev-list", "--count", "HEAD..origin/main"]));
  if (behind > 0) console.log(`\nThis checkout is ${behind} commit(s) behind origin/main, so Next and Open questions may be out of date.`);
} catch {
  // No origin/main here.
}
