#!/usr/bin/env node
/* global console */
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { LayeredContextStore } from "../packages/core/dist/index.js";

function expandHome(p) {
  if (!p) return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

const brainDir = path.resolve(expandHome(process.env.BRAIN_DIR || "~/luka-brain"));
const store = new LayeredContextStore({ brainDir });
await store.ensureSeeded();

const existing = await store.globalStore.listDecisions({ status: "all" });
if (existing.length > 0) {
  console.log(`[migrate] ${brainDir}/decisions already has ${existing.length} decision record(s); skipping.`);
  process.exit(0);
}

// Chronological entries: later records on the same topic automatically supersede earlier ones.
const entries = [
  {
    id: "2026-12-06-hub-architecture-adr-0001",
    topic: "Hub Architecture",
    decision: "Monorepo hub (packages/core, apps/server, apps/web) with repo-as-hub Markdown store.",
    why: "Keep all agent state local, inspectable, and decoupled from vendor lock-in (ADR 0001).",
    date: "2026-12-06",
    source: "adr-0001"
  },
  {
    id: "2026-12-06-hub-architecture",
    topic: "Hub Architecture",
    decision:
      "Hono + Node 22 built-in node:sqlite + Tailscale Serve auth + two-layer Global Brain (~/luka-brain) and per-project repos.",
    why: "Single-user personal hub across Mac, iPad, and iPhone with $0 extra API spend and clean separation between Global Brain and project code (ADR 0003).",
    changeSummary: "Supersedes ADR 0001 draft defaults with concrete v1 stack and two-layer brain.",
    date: "2026-12-06",
    source: "adr-0003"
  },
  {
    id: "2026-12-06-notion-store",
    topic: "Notion Store",
    decision: "Keep NotionStore as a typed stub pointing to the official Notion MCP (https://mcp.notion.com/mcp).",
    why: "Local Markdown + SQLite is the source of truth in v1; Notion sync can plug into ContextStore later without coupling (ADR 0002).",
    date: "2026-12-06",
    source: "adr-0002"
  },
  {
    id: "2026-12-06-ux-ui-design-adr-0004",
    topic: "UX & UI Design",
    decision: "Monochrome Studio adaptive 3-zone PWA with per-agent accent colours and Agent Fuel Bar.",
    why: "Fast mobile-first PWA across iPhone, iPad, and Desktop with Company Hub home (ADR 0004).",
    date: "2026-12-06",
    source: "adr-0004"
  },
  {
    id: "2026-12-06-ux-ui-design-adr-0005",
    topic: "UX & UI Design",
    decision:
      "Quiet Studio PWA: monochrome tokens + single iris Edit accent, agent monograms, honest telemetry status labels (no fake quota bars), and isolated worktree diff drawer.",
    why: "Never show fabricated percentages; reduce visual noise and keep status honest (ADR 0005 + UI spec).",
    changeSummary: "Replaces per-agent accent colours and Agent Fuel Bar from ADR 0004.",
    date: "2026-12-06",
    source: "adr-0005"
  },
  {
    id: "2026-12-06-ux-ui-design",
    topic: "UX & UI Design",
    decision:
      "Show provider-reported 5-hour and weekly usage bars above the composer plus Model and Thinking (--effort) pickers for Claude Code and Antigravity.",
    why: "Give real visibility into Claude and Antigravity quota windows and reasoning effort without fabricating numbers (ADR 0008).",
    changeSummary: "Amends ADR 0004/0005 telemetry bar with real provider-reported quota windows and model/effort pickers.",
    date: "2026-12-06",
    source: "adr-0008"
  },
  {
    id: "2026-12-06-hardening-auth-guards",
    topic: "Auth & Agent Guards",
    decision:
      "No wildcard CORS; Host allowlist + cross-site Origin block; Claude isolated to CLAUDE_CONFIG_DIR (~/.claude-personal); git push/gh/Cloudflare blocked for local agents; detached server-side RunManager.",
    why: "Prevent DNS rebinding/CSRF, protect HireAI company credentials, prevent accidental pushes, and survive iPhone lock-screen disconnects (ADR 0006).",
    date: "2026-12-06",
    source: "adr-0006"
  },
  {
    id: "2026-12-06-voice-input",
    topic: "Voice Input",
    decision:
      "Local English-only whisper.cpp (medium.en, Metal) via on-demand whisper-server on a unix socket; transcript fills the composer without auto-send.",
    why: "$0 extra spend, zero cloud audio leakage, and Luka reviews transcript before sending (ADR 0007).",
    date: "2026-12-06",
    source: "adr-0007"
  },
  {
    id: "2026-12-06-push-policy",
    topic: "Git Push Policy",
    decision:
      "Local hub agents never push; future cloud agents may push only their own claude/* or agy/* branches with main protected by GitHub rulesets.",
    why: "Keep main under Luka's explicit merge control (ADR 0007).",
    date: "2026-12-06",
    source: "adr-0007"
  },
  {
    id: "2026-12-06-desktop-app-adr-0007",
    topic: "Desktop App",
    decision: "Safari Add to Dock on MacBook paired with launchd background service and Mac Mini later.",
    why: "Native-like app icon without maintaining an Electron wrapper (ADR 0007).",
    date: "2026-12-06",
    source: "adr-0007"
  },
  {
    id: "2026-12-06-desktop-app",
    topic: "Desktop App",
    decision:
      "Safari Add to Dock on http://127.0.0.1:3001, started and stopped by hand on the MacBook (no launchd service on the laptop).",
    why: "Keep the MacBook clean without background daemons while deferring a native menu-bar wrapper (One Brain brainstorm + ADR 0009).",
    changeSummary: "Supersedes ADR 0007 launchd-on-MacBook setup with manual start/stop.",
    date: "2026-12-06",
    source: "one-brain-rhythm"
  },
  {
    id: "2026-12-06-memory-model",
    topic: "Memory Model",
    decision:
      "Store decisions as YAML-frontmatter Markdown records (current vs superseded) with bidirectional links; inject only current decisions into agent context.",
    why: "Prevent stale or contradictory decisions from polluting prompts while preserving why decisions changed (ADR 0009).",
    date: "2026-12-06",
    source: "one-brain-rhythm"
  },
  {
    id: "2026-12-06-capture-workflow",
    topic: "Capture & Lessons",
    decision:
      "Thread Distill + trailing hub-lessons proposals queue decisions, ideas, and lessons for Luka's explicit approve/edit/drop review before entering the brain.",
    why: "Zero extra quota overhead for per-turn lessons and full human control over what becomes durable memory (ADR 0009).",
    date: "2026-12-06",
    source: "one-brain-rhythm"
  },
  {
    id: "2026-12-06-agent-outputs",
    topic: "Agent Outputs",
    decision:
      "Every run gets .hub/runs/<id>/outputs/; post-run indexing surfaces image, HTML mockup, and report cards inline in threads and in an Outputs panel.",
    why: "Make simulator screenshots, mockups, and reports first-class artifacts in the hub (ADR 0009).",
    date: "2026-12-06",
    source: "one-brain-rhythm"
  },
  {
    id: "2026-12-06-rhythm-workspace",
    topic: "Rhythm Workspace",
    decision:
      "Register /Users/luka/Desktop/MaliRitam as workspace Rhythm via HUB_WORKSPACE_ROOTS with its own project brain and Claude simulator verification.",
    why: "Make Rhythm the first real project running on the two-layer brain and isolated worktrees (ADR 0009).",
    date: "2026-12-06",
    source: "one-brain-rhythm"
  }
];

for (const entry of entries) {
  await store.globalStore.addDecision(entry);
}

const current = await store.globalStore.listDecisions({ status: "current" });
const all = await store.globalStore.listDecisions({ status: "all" });
console.log(`[migrate] Created ${all.length} decision records in ${brainDir}/decisions (${current.length} current, ${all.length - current.length} superseded).`);
