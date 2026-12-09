#!/usr/bin/env node
/* global console, process */
// Read-only inventory for taking the personal setup off a work Mac
// (docs/ideas/2026-12-09-mac-mini-migration.md, step "Clean the work Mac").
//
//   npm run cleanup:work-mac
//
// It lists what is personal, how big it is, and runs the SAFETY GATES that must be green before
// anything is removed: every personal repo fully on GitHub, a real (non-rehearsal) carry file newer
// than the hub database, and the hub stopped. It never deletes, signs out or changes anything.
// The removals themselves are done by hand, group by group, after the Mac mini passes its checklist.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = os.homedir();
const H = (...p) => path.join(home, ...p);

function run(bin, args) {
  const res = spawnSync(bin, args, { encoding: "utf8", timeout: 30000 });
  return { code: res.status ?? -1, out: (res.stdout ?? "").trim() };
}

function sizeOf(p) {
  if (!fs.existsSync(p)) return null;
  const res = run("du", ["-sk", p]);
  const kb = Number(res.out.split(/\s+/)[0]);
  return Number.isFinite(kb) ? kb * 1024 : 0;
}

export function humanSize(bytes) {
  if (bytes == null) return "-";
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

// ---------- groups ----------

export const PERSONAL_GROUPS = [
  {
    name: "Personal repos and scratch",
    paths: ["Desktop/luka-ai-hub", "Desktop/luka-ai-hub-migration", "Desktop/MaliRitam", "luka-brain", "luka-hub-backups", "rive-sandbox", "agy-scratch", "Desktop/pixel-mascot-pack.zip"],
    how: "Delete after the gates are green and the Mac mini has built and run them. `git worktree prune` first."
  },
  {
    name: "Claude personal profile",
    paths: [".claude-personal"],
    extra: [],
    how: "Delete ~/.claude-personal and remove the claude() wrapper block from ~/.zshrc (it is there twice). Sign the personal account out of Claude.app first; the app itself stays if work uses it. ~/.claude (work profile) is never touched."
  },
  {
    name: "Antigravity (3 personal accounts)",
    paths: ["Library/Application Support/Antigravity", ".cache/antigravity", ".local/bin/agy"],
    extra: [".gemini", "/Applications/Antigravity.app"],
    how: "Sign out in the app, quit it, delete the app and ~/.gemini. The three per-account logins live inside Desktop/luka-ai-hub/.hub/agy-accounts and go with the repo."
  },
  {
    name: "ChatGPT app and Codex CLI",
    paths: [".codex", ".cache/codex-runtimes", "Library/Application Support/Codex", "Library/Application Support/OpenAI", "Library/Application Support/com.openai.codex", "Library/Application Support/com.openai.codex.installer", ".local/bin/codex", ".local/bin/codex-code-mode-host"],
    extra: ["/Applications/ChatGPT.app"],
    how: "Sign out of the ChatGPT app and `codex logout` first, then delete the app and these folders."
  },
  {
    name: "Grok Bot",
    paths: [".grokbot", "Library/Application Support/Grok Bot", "Library/Application Support/grok-bot-computer-use"],
    extra: ["/Applications/Grok Bot.app"],
    how: "Sign out, quit, delete."
  },
  {
    name: "Handy (voice typing)",
    paths: ["Library/Application Support/com.pais.handy"],
    extra: ["/Applications/Handy.app"],
    how: "Remove its login item (System Settings > General > Login Items), then delete."
  },
  {
    name: "Tailscale (personal tailnet)",
    paths: [],
    extra: ["/Applications/Tailscale.app"],
    how: "Log out inside the app so this Mac leaves the tailnet, remove its login item, delete the app (Finder or `sudo rm -rf`, which this script never runs)."
  },
  {
    name: "Luka Hub app and voice tools",
    paths: [".local/share/whisper", ".local/bin/whisper-cli", ".local/bin/whisper-server", ".local/bin/xcodegen", ".local/share/xcodegen", "Applications"],
    extra: ["/Applications/Luka Hub.app"],
    how: "Quit Luka Hub first. `~/Applications` holds the Claude Code URL handler and Chrome Apps; check before deleting."
  },
  {
    name: "Personal GitHub login and SSH key",
    paths: [".config/gh", ".config/gh-maliritam", ".ssh/id_ed25519_malirhythm", ".ssh/id_ed25519_malirhythm.pub"],
    extra: [],
    how: "`gh auth logout`, then delete these. Remove the key on GitHub too (Settings > SSH keys). BEFORE logging out, check a HireAI repo does not authenticate through this gh login: run `git fetch` there afterwards."
  }
];

export const WORK_NEVER_TOUCHED = ["~/sources", "~/.nebcore", "~/.aws", "~/.kube", "~/.config/argocd", "~/.claude (work profile)", "~/.gitconfig (work identity)", "Slack, Xcode, Safari, Logi Options+"];
export const NEEDS_A_DECISION = ["Warp (terminal)", "Google Chrome (check which profiles are signed in)", "uTorrent Web"];

// ---------- gates ----------

function repoGate(repo) {
  const problems = [];
  if (!fs.existsSync(repo)) return { skipped: true, problems };
  run("git", ["-C", repo, "fetch", "--quiet", "--prune", "origin"]);
  if (run("git", ["-C", repo, "status", "--porcelain"]).out) problems.push("uncommitted changes");
  if (run("git", ["-C", repo, "stash", "list"]).out) problems.push("a stash");
  const branches = run("git", ["-C", repo, "for-each-ref", "--format=%(refname:short)", "refs/heads"]).out.split("\n").filter(Boolean);
  for (const b of branches) {
    const remote = run("git", ["-C", repo, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${b}`]);
    if (remote.code === 0) {
      const ahead = Number(run("git", ["-C", repo, "rev-list", "--count", `origin/${b}..${b}`]).out);
      if (ahead > 0) problems.push(`${b}: ${ahead} commit(s) not on origin/${b}`);
      continue;
    }
    // No remote branch: fine when its content is already on main (or its PR was squash-merged).
    const unique = run("git", ["-C", repo, "cherry", "origin/main", b]).out.split("\n").filter((l) => l.startsWith("+")).length;
    if (unique === 0) continue;
    const merged = run("gh", ["pr", "list", "--repo", remoteSlug(repo), "--head", b, "--state", "merged", "--json", "number", "--jq", "length"]);
    if (merged.out === "0" || merged.code !== 0) problems.push(`${b}: ${unique} commit(s) that exist only here`);
  }
  return { skipped: false, problems };
}

function remoteSlug(repo) {
  const url = run("git", ["-C", repo, "remote", "get-url", "origin"]).out;
  return url.replace(/^.*github\.com[:/]/, "").replace(/\.git$/, "");
}

function carryGate() {
  const dir = H("luka-carry");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".dmg") && !f.includes("REHEARSAL")) : [];
  if (!files.length) return "no real carry file in ~/luka-carry (run `npm run carry -- export` with the hub stopped)";
  const newest = Math.max(...files.map((f) => fs.statSync(path.join(dir, f)).mtimeMs));
  const dbs = [H("Desktop/luka-ai-hub/.hub/hub.sqlite"), H("Desktop/luka-ai-hub/.hub/hub.sqlite-wal")].filter((f) => fs.existsSync(f));
  const lastWrite = Math.max(0, ...dbs.map((f) => fs.statSync(f).mtimeMs));
  return newest >= lastWrite ? null : "the newest carry file is older than the last hub database write; export again with the hub stopped";
}

function main() {
  console.log("Personal setup on this Mac (read-only; nothing is deleted)\n");
  for (const g of PERSONAL_GROUPS) {
    let total = 0;
    const rows = [];
    for (const rel of g.paths) {
      const p = H(rel);
      const s = sizeOf(p);
      if (s != null) {
        rows.push([p.replace(home, "~"), s]);
        total += s;
      }
    }
    for (const rel of g.extra ?? []) {
      const p = path.isAbsolute(rel) ? rel : H(rel);
      const s = sizeOf(p);
      if (s != null) {
        rows.push([p.startsWith(home) ? p.replace(home, "~") : p, s]);
        total += s;
      }
    }
    if (!rows.length) continue;
    console.log(`■ ${g.name}   (${humanSize(total)})`);
    for (const [p, s] of rows) console.log(`    ${humanSize(s).padStart(8)}  ${p}`);
    console.log(`    how: ${g.how}\n`);
  }
  console.log(`Never touched (work): ${WORK_NEVER_TOUCHED.join(", ")}`);
  console.log(`Needs your decision:  ${NEEDS_A_DECISION.join("; ")}\n`);

  console.log("SAFETY GATES (all must be ✓ before anything is removed)");
  let red = 0;
  const gate = (label, problem) => {
    if (problem && problem.length) {
      red += 1;
      console.log(`  ✗ ${label}`);
      for (const p of [].concat(problem)) console.log(`      - ${p}`);
    } else console.log(`  ✓ ${label}`);
  };
  for (const repo of [H("Desktop/luka-ai-hub"), H("Desktop/MaliRitam"), H("luka-brain")]) {
    const r = repoGate(repo);
    if (!r.skipped) gate(`${repo.replace(home, "~")}: everything is on GitHub`, r.problems);
  }
  gate("a real carry file exists and is newer than the hub database", carryGate() ?? []);
  const running = run("pgrep", ["-fl", "apps/server/dist/index.js|Luka Hub.app"]).out;
  gate("the hub is stopped", running ? [running.split("\n")[0]] : []);
  console.log(`\nAlso confirm yourself: the Mac mini built the hub, ran it, pushed a branch to GitHub and the iPhone reached it.`);
  process.exit(red ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
