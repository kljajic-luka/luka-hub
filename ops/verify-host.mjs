/* global console */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");
const EXPECTED_GITHUB_USER = process.env.EXPECTED_GITHUB_USER || "kljajic-luka";
const COMPANY_PATTERN = /hireai|nebcore|nebguard/i;

function expandHome(p) {
  if (!p) return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

function tryExec(cmd, args) {
  try {
    const out = execFileSync(cmd, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 4000
    });
    return { ok: true, stdout: out.trim(), stderr: "" };
  } catch (err) {
    return {
      ok: false,
      stdout: typeof err.stdout === "string" ? err.stdout.trim() : "",
      stderr: typeof err.stderr === "string" ? err.stderr.trim() : String(err.message || err)
    };
  }
}

function logRow(level, name, detail) {
  const tag = level.padEnd(4);
  console.log(`[${tag}] ${name}: ${detail}`);
}

async function verifyEphemeralServer() {
  const serverDist = path.join(ROOT, "apps/server/dist/server.js");
  const webDist = path.join(ROOT, "apps/web/dist");
  if (!fs.existsSync(serverDist) || !fs.existsSync(path.join(webDist, "index.html"))) {
    logRow("FAIL", "build-artifacts", "Run `npm run build` first so dist outputs exist.");
    return false;
  }

  const { createAppServer } = await import(pathToFileURL(serverDist).href);
  const { PersonalToolsMonitor } = await import(
    pathToFileURL(path.join(ROOT, "apps/server/dist/tools.js")).href
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-verify-"));
  const brainDir = path.join(tmpDir, "brain");
  const projectsRoot = path.join(tmpDir, "projects");
  fs.mkdirSync(brainDir, { recursive: true });
  fs.mkdirSync(projectsRoot, { recursive: true });

  const tailscaleAllowedUser = "owner@example.test";
  const tailscaleProxySecret = randomBytes(32).toString("hex");
  const { app, db } = createAppServer({
    adapters: [],
    toolsMonitor: new PersonalToolsMonitor({
      expectedGithubUser: EXPECTED_GITHUB_USER,
      execFileFn: async () => ({ stdout: "", stderr: "", exitCode: 1 })
    }),
    hubToken: randomBytes(32).toString("hex"),
    tailscaleAllowedUser,
    tailscaleProxySecret,
    trustTailscaleHeader: true,
    dbPath: ":memory:",
    brainDir,
    projectsRoot,
    webDistDir: webDist,
    getRemoteAddress: () => "127.0.0.1"
  });

  try {
    const serveHeaders = {
      Host: "mac.tailnet.ts.net",
      "X-Forwarded-For": "100.64.0.1"
    };
    const identityHeaders = { ...serveHeaders, "Tailscale-User-Login": tailscaleAllowedUser };
    const proofHeader = { "X-Hub-Tailscale-Proxy-Secret": tailscaleProxySecret };

    const tagged = await app.request("/api/me", { headers: { ...serveHeaders, ...proofHeader } });
    const forwarded = await app.request("/api/me", { headers: identityHeaders });
    if (tagged.status !== 401 || forwarded.status !== 401) {
      logRow("FAIL", "tailscale-auth-deny", `Expected 401 for tagged or unverified requests, got ${tagged.status} and ${forwarded.status}`);
      return false;
    }

    const authed = await app.request("/api/me", { headers: { ...identityHeaders, ...proofHeader } });
    const authedJson = await authed.json();
    if (authed.status !== 200 || authedJson?.identity?.authMethod !== "tailscale") {
      logRow("FAIL", "tailscale-auth-allow", "Tailscale-User-Login auth check failed");
      return false;
    }

    const localHeaders = { Host: "127.0.0.1" };
    const [htmlRes, manifestRes, swRes] = await Promise.all([
      app.request("/", { headers: localHeaders }),
      app.request("/manifest.webmanifest", { headers: localHeaders }),
      app.request("/sw.js", { headers: localHeaders })
    ]);
    if (htmlRes.status !== 200 || manifestRes.status !== 200 || swRes.status !== 200) {
      logRow(
        "FAIL",
        "pwa-assets",
        `Expected 200 for /, manifest, sw.js (got ${htmlRes.status}, ${manifestRes.status}, ${swRes.status})`
      );
      return false;
    }

    logRow("PASS", "ephemeral-server", "Tailscale proxy proof and PWA static assets verified");
    return true;
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  console.log("=== Luka AI Hub — Host Preflight & Portability Check ===\n");
  let hardFailures = 0;

  // 1. Node 22+ check
  const major = Number.parseInt(process.versions.node.split(".")[0], 10);
  if (major >= 22) {
    logRow("PASS", "node", `v${process.versions.node} (built-in node:sqlite supported)`);
  } else {
    logRow("FAIL", "node", `v${process.versions.node} — Node 22+ required`);
    hardFailures += 1;
  }

  // 2. Build artifacts
  const hasServer = fs.existsSync(path.join(ROOT, "apps/server/dist/index.js"));
  const hasWeb = fs.existsSync(path.join(ROOT, "apps/web/dist/index.html"));
  if (hasServer && hasWeb) {
    logRow("PASS", "dist", "apps/server/dist and apps/web/dist present");
  } else {
    logRow("WARN", "dist", "Missing build artifacts — run `npm run build`");
  }

  // 3. Personal Git identity isolation (repo-local + global/env)
  const repoGitName = tryExec("git", ["-C", ROOT, "config", "--local", "user.name"]).stdout;
  const repoGitEmail = tryExec("git", ["-C", ROOT, "config", "--local", "user.email"]).stdout;
  if (COMPANY_PATTERN.test(repoGitName) || COMPANY_PATTERN.test(repoGitEmail)) {
    logRow("FAIL", "repo-git-identity", `Blocked company git identity in repo (${repoGitEmail})`);
    hardFailures += 1;
  } else if (repoGitName && repoGitEmail) {
    logRow("PASS", "repo-git-identity", `${repoGitName} <${repoGitEmail}>`);
  }

  const gitName =
    process.env.PERSONAL_GIT_NAME?.trim() || tryExec("git", ["config", "--global", "user.name"]).stdout;
  const gitEmail =
    process.env.PERSONAL_GIT_EMAIL?.trim() || tryExec("git", ["config", "--global", "user.email"]).stdout;
  if (COMPANY_PATTERN.test(gitName) || COMPANY_PATTERN.test(gitEmail)) {
    logRow(
      "WARN",
      "global-git-identity",
      `Global git identity (${gitEmail}) matches work pattern; set PERSONAL_GIT_NAME/EMAIL in .env or use a personal OS profile on target host`
    );
  } else if (gitName && gitEmail) {
    logRow("PASS", "global-git-identity", `${gitName} <${gitEmail}>`);
  } else {
    logRow("WARN", "global-git-identity", "Global git user.name / user.email not set");
  }

  // 3b. Claude config isolation (the hub refuses to spawn claude without it)
  const claudeDirRaw = process.env.CLAUDE_CONFIG_DIR?.trim() ?? "";
  const claudeDir = claudeDirRaw ? path.resolve(expandHome(claudeDirRaw)) : "";
  const hostClaudeDir = path.join(os.homedir(), ".claude");
  if (!claudeDir) {
    logRow("FAIL", "claude-config", "CLAUDE_CONFIG_DIR not set — use ~/.claude-personal and sign in once");
    hardFailures += 1;
  } else if (claudeDir === path.resolve(hostClaudeDir)) {
    logRow("FAIL", "claude-config", "CLAUDE_CONFIG_DIR is the host default ~/.claude (may be a work login)");
    hardFailures += 1;
  } else if (!fs.existsSync(claudeDir)) {
    logRow("WARN", "claude-config", `${claudeDir} missing — run: CLAUDE_CONFIG_DIR=${claudeDirRaw} claude, then /login`);
  } else {
    logRow("PASS", "claude-config", claudeDir);
  }

  // 4. GitHub CLI personal-only isolation
  const ghVer = tryExec("gh", ["--version"]);
  if (!ghVer.ok) {
    logRow("WARN", "gh", "gh CLI not found on PATH");
  } else {
    const ghAuth = tryExec("gh", ["auth", "status"]);
    const combined = `${ghAuth.stdout}\n${ghAuth.stderr}`;
    if (COMPANY_PATTERN.test(combined)) {
      logRow("WARN", "gh-auth", "Company-related account text seen in `gh auth status`; isolate profile!");
    } else if (combined.toLowerCase().includes(EXPECTED_GITHUB_USER.toLowerCase())) {
      logRow("PASS", "gh-auth", `Authenticated with ${EXPECTED_GITHUB_USER}`);
    } else {
      logRow("WARN", "gh-auth", `Not logged in as ${EXPECTED_GITHUB_USER}`);
    }
  }

  // 4b. Voice input (ADR 0007): whisper.cpp server + model
  if (process.env.HUB_VOICE === "false") {
    logRow("PASS", "voice", "disabled (HUB_VOICE=false)");
  } else {
    const whisperBin = expandHome(process.env.WHISPER_SERVER_BIN || "whisper-server");
    const whisperModel = path.resolve(
      expandHome(process.env.WHISPER_MODEL || path.join(os.homedir(), ".local/share/whisper/ggml-medium.en.bin"))
    );
    const whisperVadModel = path.resolve(
      expandHome(process.env.WHISPER_VAD_MODEL || path.join(os.homedir(), ".local/share/whisper/ggml-silero-v6.2.0.bin"))
    );
    const whisperFound = whisperBin.includes("/") ? fs.existsSync(whisperBin) : tryExec("which", [whisperBin]).ok;
    if (!whisperFound) {
      logRow("WARN", "voice", `${whisperBin} not found — build whisper.cpp (see docs/voice-input.md) or set HUB_VOICE=false`);
    } else if (!fs.existsSync(whisperModel)) {
      logRow("WARN", "voice", `model missing at ${whisperModel} — set WHISPER_MODEL`);
    } else if (!fs.existsSync(whisperVadModel)) {
      logRow("WARN", "voice", `silence filter missing at ${whisperVadModel} — see docs/voice-input.md`);
    } else {
      logRow("PASS", "voice", `${whisperBin} + ${path.basename(whisperModel)}`);
    }
  }

  // 5. Agent & Tool binaries
  for (const [label, bin] of [
    ["claude-cli", process.env.CLAUDE_BIN || "claude"],
    ["agy-cli", process.env.AGY_BIN || "agy"],
    ["wrangler-cli", "wrangler"],
    ["tailscale-cli", "tailscale"]
  ]) {
    const which = tryExec("which", [bin]);
    if (which.ok) {
      logRow("PASS", label, which.stdout);
    } else {
      logRow("WARN", label, `${bin} not found on PATH (install/sign in on target host)`);
    }
  }

  // 6. Tailscale Serve check (if tailscale CLI exists)
  const tsStatus = tryExec("tailscale", ["status", "--json"]);
  if (tsStatus.ok) {
    try {
      const parsed = JSON.parse(tsStatus.stdout);
      const dns = parsed?.Self?.DNSName || "unknown";
      logRow("PASS", "tailscale-node", `BackendState=${parsed.BackendState}, DNS=${dns}`);
      const serveStatus = tryExec("tailscale", ["serve", "status"]);
      if (serveStatus.ok && serveStatus.stdout) {
        logRow("PASS", "tailscale-serve", serveStatus.stdout.replace(/\s+/g, " "));
      } else {
        logRow("WARN", "tailscale-serve", "No active serve rule yet (run `tailscale serve --bg http://127.0.0.1:3001`)");
      }
    } catch {
      logRow("WARN", "tailscale-node", "Unable to parse `tailscale status --json`");
    }
  }

  // 7. BRAIN_DIR & PROJECTS_ROOT
  const brainDir = path.resolve(expandHome(process.env.BRAIN_DIR || "~/luka-brain"));
  const projectsRoot = path.resolve(expandHome(process.env.PROJECTS_ROOT || "~/projects"));
  logRow(
    fs.existsSync(brainDir) ? "PASS" : "WARN",
    "BRAIN_DIR",
    fs.existsSync(brainDir) ? brainDir : `${brainDir} (not created yet — auto-seeded on first server start)`
  );
  logRow(
    fs.existsSync(projectsRoot) ? "PASS" : "WARN",
    "PROJECTS_ROOT",
    fs.existsSync(projectsRoot) ? projectsRoot : `${projectsRoot} (not created yet)`
  );

  // 8. Ephemeral server + Tailscale header auth + PWA static assets
  const serverOk = await verifyEphemeralServer();
  if (!serverOk) hardFailures += 1;

  console.log("");
  if (hardFailures > 0) {
    console.error(`Preflight failed with ${hardFailures} error(s).`);
    process.exit(1);
  }
  console.log("Preflight completed cleanly (warnings reflect host tools not yet installed on this machine).");
}

void main();
