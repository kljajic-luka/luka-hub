/* global console */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import process from "node:process";
import { pathToFileURL } from "node:url";

/**
 * Sample data for the QA kit's throwaway hub (ADR 0028): a small project repo with a
 * STATE.md, a workspace and two threads, so Home, the sidebar and a thread look like
 * they do for Luka. `seedAutoRuns` adds a supervisor ledger (A1 to A3) for screenshots
 * of the auto-run pill and sheet. Nothing here touches the real `.hub`.
 */

const QA_GIT = ["-c", "user.name=QA Kit", "-c", "user.email=qa@example.invalid", "-c", "commit.gpgsign=false"];

function git(cwd, args) {
  execFileSync("git", [...QA_GIT, ...args], { cwd, stdio: "ignore" });
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** A small git repo with history, a STATE.md with open questions and one uncommitted edit. */
export function seedProjectRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  // A decision the simulator's Tidy up can clash with (ADR 0061, slice 5).
  write(path.join(dir, "docs/adr/0002-practice-log.md"), "# 0002. The practice log stays on the device\n\n- Status: Accepted\n\n## Decision\n\nThe practice log is never copied to the cloud: it stays on the device.\n");
  write(path.join(dir, "README.md"), "# Rhythm\n\nA practice companion for drummers: streaks, a metronome and lesson notes.\n");
  write(path.join(dir, "src", "streaks.ts"), "export function streak(days: boolean[]): number {\n  let n = 0;\n  for (const d of days) n = d ? n + 1 : 0;\n  return n;\n}\n");
  write(
    path.join(dir, "STATE.md"),
    [
      "# State",
      "",
      "## Done",
      "- Metronome with tap tempo",
      "",
      "## In flight",
      "- Practice streaks on the home screen",
      "",
      "## Next",
      "- Weekly summary card",
      "- Lesson notes synced to the phone",
      "",
      "## Open questions",
      "- Should a missed day reset the streak, or allow one free day a week?",
      "- Light or dark default for the practice timer?",
      ""
    ].join("\n")
  );
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "feat: metronome with tap tempo"]);
  write(path.join(dir, "src", "summary.ts"), "export const weekly = (minutes: number[]) => minutes.reduce((a, b) => a + b, 0);\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "feat: weekly practice minutes"]);
  // One uncommitted edit, so the diff pill and "changes" surfaces have something to show.
  fs.appendFileSync(path.join(dir, "src", "streaks.ts"), "\nexport const best = (runs: number[]) => Math.max(0, ...runs);\n");
  // A second one that no thread's last turn made, so a turn and Uncommitted differ (ADR 0058).
  fs.appendFileSync(path.join(dir, "src", "summary.ts"), "export const average = (minutes: number[]) => (minutes.length ? weekly(minutes) / minutes.length : 0);\n");
  return dir;
}

/** Two run outputs on disk and in the database: a report and a sketch. */
function seedRunOutputs(db, hubDir, ids) {
  const files = [
    {
      runId: "qa-run-click-1",
      kind: "report",
      title: "Click sound comparison",
      filename: "click-sounds.md",
      mimeType: "text/markdown",
      body: "# Click sounds\n\n| Sound | Feel in headphones |\n|---|---|\n| Woodblock | Soft, round |\n| Rimshot | Bright, cuts through |\n"
    },
    {
      runId: "qa-run-click-1",
      kind: "image",
      title: "Waveform sketch",
      filename: "waveform.svg",
      mimeType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120"><rect width="320" height="120" fill="#1d1d22"/><path d="M0 60 Q20 10 40 60 T80 60 T120 60 T160 60 T200 60 T240 60 T280 60 T320 60" stroke="#8b8cf5" stroke-width="3" fill="none"/></svg>'
    }
  ];
  for (const f of files) {
    const dir = path.join(hubDir, ".hub", "runs", f.runId, "outputs");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, f.filename), f.body);
    db.addRunOutput({
      runId: f.runId,
      workspaceId: ids.workspaceId,
      threadId: ids.threadId,
      messageId: ids.messageId,
      agent: "claude",
      kind: f.kind,
      title: f.title,
      filename: f.filename,
      relPath: f.filename,
      mimeType: f.mimeType,
      sizeBytes: Buffer.byteLength(f.body),
      previewText: f.kind === "report" ? f.body.slice(0, 200) : null
    });
  }
}

/** Sets how full the sample thread's context window is (ADR 0066 slice 05: Context shows from 70%). */
export async function seedContextFraction(root, dbPath, fraction) {
  const { HubDatabase } = await import(pathToFileURL(path.join(root, "apps", "server", "dist", "db.js")).href);
  const db = new HubDatabase(dbPath);
  try {
    const thread = db.listThreads().find((t) => t.title === "Practice streaks on the home screen");
    db.updateThread(thread.id, {
      contextUsage: { usedTokens: Math.round(fraction * 1_000_000), contextWindow: 1_000_000, agent: "antigravity", model: "gemini-4-hydrogen", updatedAt: new Date().toISOString() }
    });
  } finally {
    db.close();
  }
}

/** Workspace and threads, written straight into the throwaway hub's database. */
export async function seedDatabase(root, dbPath, repoDir, calmFixture) {
  const { HubDatabase } = await import(pathToFileURL(path.join(root, "apps", "server", "dist", "db.js")).href);
  const db = new HubDatabase(dbPath);
  try {
    // New uses the project default. Match the agent whose two quota windows seedCalm supplies.
    const measured = calmFixture === "idle" || calmFixture === "active" || calmFixture === "attention" || calmFixture === "replay";
    const ws = db.upsertWorkspace({ id: "qa-rhythm", name: "Rhythm", path: repoDir, kind: "repo", ...(measured ? { defaultAgent: "claude" } : {}) });
    if (measured) {
      await seedCalm(db, path.dirname(dbPath), repoDir, ws, calmFixture !== "idle");
      if (calmFixture === "attention") seedAttention(db);
      if (calmFixture === "replay") seedReplay(db);
      return;
    }
    const t1 = db.createThread({ workspaceId: ws.id, title: "Practice streaks on the home screen", activeAgent: "antigravity", mode: "edit" });
    db.addMessage({ threadId: t1.id, role: "user", content: "Show my practice streak on the home screen, and keep it honest when I skip a day." });
    db.addMessage({
      threadId: t1.id,
      role: "assistant",
      agent: "antigravity",
      content:
        "Added a **streak** helper and a home card.\n\n- `src/streaks.ts` counts consecutive practice days\n- A missed day resets the count (see the open question in `STATE.md`)\n\nNext: the weekly summary card.",
      metadata: {
        model: "gemini-4-hydrogen",
        durationMs: 184_000,
        changedFiles: [{ path: "src/streaks.ts", status: "M", staged: false, unstaged: true, untracked: false, additions: 2, deletions: 0 }]
      }
    });
    const t2 = db.createThread({ workspaceId: ws.id, title: "Onboarding copy for the first lesson", activeAgent: "claude", mode: "ask" });
    db.addMessage({ threadId: t2.id, role: "user", content: "Draft three onboarding lines for someone who has never held sticks." });
    db.addMessage({
      threadId: t2.id,
      role: "assistant",
      agent: "claude",
      content: "1. Hold the sticks like you would hold a bird: firm enough that it can't fly away, loose enough not to hurt it.\n2. Start slower than feels useful.\n3. Five minutes today beats an hour on Sunday."
    });
    // Pin the old screenshot's read state. Otherwise the assistant write may cross a
    // millisecond boundary after thread creation and add a Review update on Home.
    if (calmFixture === "legacy") {
      db.markThreadReviewed(t1.id);
      db.markThreadReviewed(t2.id);
    }
    // A thread waiting on Luka, so the sidebar's "Needs you" group shows (ADR 0038).
    const t3 = db.createThread({ workspaceId: ws.id, title: "Metronome click sound", activeAgent: "claude", mode: "edit", titleSource: "model" });
    db.addMessage({ threadId: t3.id, role: "user", content: "Give the metronome a softer click, it sounds harsh in headphones." });
    const t3reply = db.addMessage({
      threadId: t3.id,
      role: "assistant",
      agent: "claude",
      content: "Two softer sounds are ready. Which one should the metronome use?",
      metadata: {
        activity: [
          { kind: "tool", title: "Read", detail: "src/metronome.ts", status: "done" },
          { kind: "tool", title: "Read", detail: "STATE.md", status: "done" }
        ],
        questions: [
          {
            id: "q1",
            question: "Use the woodblock or the rimshot for the click?",
            options: [
              { label: "Woodblock", reason: "Softest in headphones", recommended: true },
              { label: "Rimshot", reason: "Cuts through louder music" }
            ]
          }
        ]
      }
    });
    // A context reading and two files from the run, for the Context and Files drill-ins (ADR 0048 D5).
    db.updateThread(t3.id, {
      contextUsage: { usedTokens: 84_000, contextWindow: 200_000, agent: "claude", model: "opus", updatedAt: new Date().toISOString() }
    });
    // Warm, cold with a reason, and (t1) not measured, plus today's hub calls (agents plan, slice c).
    const cacheAt = (min, over) => ({
      lastRequestAt: new Date(Date.now() - min * 60_000).toISOString(), windowSec: 3300, resumed: true, cacheBreak: null,
      first: { promptTokens: 84_000, cacheReadTokens: 79_800, cacheWriteTokens: 4_200 }, ...over
    });
    db.updateThread(t3.id, { agentSessions: { claude: "qa-session-3" } });
    db.setThreadCache(t3.id, "claude", cacheAt(3, {}));
    db.updateThread(t2.id, {
      agentSessions: { claude: "qa-session-2" },
      contextUsage: { usedTokens: 31_000, contextWindow: 200_000, agent: "claude", model: "sonnet", updatedAt: new Date().toISOString() }
    });
    db.setThreadCache(t2.id, "claude", cacheAt(90, { first: { promptTokens: 31_000, cacheReadTokens: 0, cacheWriteTokens: 31_000 }, cacheBreak: { cause: "idle", changes: [] } }));
    db.updateThread(t1.id, {
      agentSessions: { antigravity: "qa-session-1" },
      contextUsage: { usedTokens: 22_000, contextWindow: 1_000_000, agent: "antigravity", model: "gemini-4-hydrogen", updatedAt: new Date().toISOString() }
    });
    db.recordAgentUsage({ agent: "claude", kind: "btw", model: "haiku", inputTokens: 3_100, outputTokens: 420, response: { text: "ok" } });
    db.recordAgentUsage({ agent: "claude", kind: "thread_name", model: "haiku", inputTokens: 900, outputTokens: 12, response: { text: "ok" } });
    db.recordAgentUsage({ agent: "antigravity", kind: "narrator", model: "gemini-4-hydrogen", response: { text: "ok" } });
    seedRunOutputs(db, path.dirname(path.dirname(dbPath)), { workspaceId: ws.id, threadId: t3.id, messageId: t3reply.id });
    // Every thread state (ADR 0048 A5/B1), so the gallery and the craft gate see each glyph.
    const t4 = db.createThread({ workspaceId: ws.id, title: "Lesson plan for week two", activeAgent: "claude", mode: "edit", titleSource: "model" });
    db.addMessage({ threadId: t4.id, role: "user", content: "Plan week two of the beginner lessons." });
    db.addMessage({ threadId: t4.id, role: "assistant", agent: "claude", content: "Here is a plan for week two: rudiments on Monday, a first groove on Wednesday, a recap on Friday. Approve it and I'll write the lessons.",
      // Markdown and a saved location, as a real plan has them (ADR 0075 F34).
      metadata: { kickoffPlan: { v1Summary: "Week two of the **beginner** lessons", startingStep: "Write Monday's rudiments lesson", nextSteps: ["Wednesday: a **first** groove", "Friday: recap"], savedTo: "STATE.md" } } });
    const t5 = db.createThread({ workspaceId: ws.id, title: "Sync the practice log to iCloud", activeAgent: "antigravity", mode: "edit", titleSource: "model" });
    db.addMessage({ threadId: t5.id, role: "user", content: "Sync the practice log to iCloud." });
    // A pinned thread and an archived one (ADR 0048 B4).
    const t6 = db.createThread({ workspaceId: ws.id, title: "Release checklist", activeAgent: "claude", mode: "ask", titleSource: "manual" });
    db.addMessage({ threadId: t6.id, role: "user", content: "Keep the release checklist here." });
    db.setThreadPinned(t6.id, true);
    const t7 = db.createThread({ workspaceId: ws.id, title: "Old tempo experiments", activeAgent: "claude", mode: "ask", titleSource: "manual" });
    db.addMessage({ threadId: t7.id, role: "user", content: "Try a few tempo ideas." });
    db.setThreadArchived(t7.id, true);
    const at = (min) => new Date(Date.now() - min * 60_000).toISOString();
    db.threadStatus.apply(t1.id, { type: "run-finished", outcome: "done" }, at(6));
    db.threadStatus.apply(t3.id, { type: "run-finished", outcome: "done", wait: "question" }, at(3));
    db.threadStatus.apply(t4.id, { type: "run-finished", outcome: "done", wait: "plan" }, at(9));
    db.threadStatus.apply(t5.id, { type: "run-finished", outcome: "error", error: "The model rate-limited the run" }, at(14));
  } finally {
    db.close();
  }
}

/**
 * Out of usage and the two send hints (agents plan, slice d). Opt-in (`--guards`), because a
 * used-up Claude reading changes what every other screenshot shows. Written before the hub
 * starts: it reads the two usage files at startup and puts their windows on the reset clock.
 */
export async function seedGuards(root, dbPath, stateDir) {
  const { HubDatabase } = await import(pathToFileURL(path.join(root, "apps", "server", "dist", "db.js")).href);
  const db = new HubDatabase(dbPath);
  const now = Date.now();
  const iso = (min) => new Date(now + min * 60_000).toISOString();
  try {
    const cacheAt = (min, tokens) => ({
      lastRequestAt: iso(-min), windowSec: 3300, resumed: true, cacheBreak: null,
      first: { promptTokens: tokens, cacheReadTokens: Math.round(tokens * 0.95), cacheWriteTokens: Math.round(tokens * 0.05) }
    });
    const sized = (title, tokens, idleMin) => {
      const t = db.createThread({ workspaceId: "qa-rhythm", title, activeAgent: "claude", mode: "edit", titleSource: "model" });
      db.addMessage({ threadId: t.id, role: "user", content: `${title}: keep going from the notes in STATE.md.` });
      db.addMessage({ threadId: t.id, role: "assistant", agent: "claude", content: "Done so far: the data shape and the first screen. Next is the empty state." });
      db.updateThread(t.id, {
        agentSessions: { claude: `qa-${tokens}` },
        contextUsage: { usedTokens: tokens, contextWindow: 1_000_000, agent: "claude", model: "opus", updatedAt: iso(-idleMin) }
      });
      db.setThreadCache(t.id, "claude", cacheAt(idleMin, tokens));
    };
    // Cold and over 100k tokens: the composer offers "Fresh with brief".
    sized("Weekly summary card", 140_000, 90);
    // Warm and over 50k tokens: the model picker lists Thinking first.
    sized("Lesson notes on the phone", 62_000, 3);

    // A turn that stopped on Claude's session limit after it had changed a file and run the tests.
    const wall = db.createThread({ workspaceId: "qa-rhythm", title: "Tap tempo from the keyboard", activeAgent: "claude", mode: "edit", titleSource: "model" });
    db.addMessage({ threadId: wall.id, role: "user", content: "Let me tap the tempo on the space bar, then run the tests and write the result to NOTES.md." });
    db.addMessage({
      threadId: wall.id,
      role: "assistant",
      agent: "claude",
      content: "",
      metadata: {
        model: "opus",
        durationMs: 95_000,
        error: "You've hit your session limit · resets 3:45pm",
        usage: { status: "rate_limited", code: "quota_exceeded", cooldownUntil: iso(160) },
        interruptedWork: { files: ["src/tap.ts"], moreFiles: 0, commands: [{ command: "npm test", exitCode: 0 }], earlierCommands: 0 },
        activity: [
          { kind: "tool", title: "Edit", detail: "src/tap.ts", status: "done" },
          { kind: "tool", title: "Bash", detail: "npm test", status: "done" }
        ]
      }
    });
    db.threadStatus.apply(wall.id, { type: "run-finished", outcome: "error", error: "Claude is out of usage" }, iso(0));
  } finally {
    db.close();
  }
  const windows = (five, week) => [
    { window: "5h", usedFraction: five, resetsAt: iso(160), ...(five >= 1 ? { status: "rejected" } : {}) },
    { window: "week", usedFraction: week, resetsAt: iso(4 * 24 * 60) }
  ];
  write(path.join(stateDir, "claude-usage.json"), JSON.stringify({ observedAt: iso(0), status: "rejected", usingOverage: false, windows: windows(1, 0.61) }));
  write(path.join(stateDir, "codex-usage.json"), JSON.stringify({ observedAt: iso(0), planType: "team", allowed: true, windows: windows(0.58, 0.2) }));
}

/** Signed-in account folders for A1 to A3, before the hub starts (ADR 0013 layout). */
export function seedAccounts(stateDir) {
  for (const n of [1, 3]) fs.mkdirSync(path.join(stateDir, "agy-accounts", String(n)), { recursive: true });
  write(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { 1: "luka.a1@example.com", 3: "luka.a3@example.com" } }, null, 2));
}

/**
 * A supervisor ledger with two working runs, one merged with screenshots and one held
 * from yesterday. Written after the hub started, so its crash recovery leaves it alone.
 */
export function seedAutoRunLedger(stateDir, { receiptShotsDir } = {}) {
  const now = Date.now();
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const day = (d) => {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  };
  const today = day(new Date(now));
  const yesterday = day(new Date(now - 24 * 3_600_000));
  const dir = path.join(stateDir, "auto-run");
  const merged = `a3-${today}-qa0003`;
  if (receiptShotsDir && fs.existsSync(receiptShotsDir)) {
    const shots = path.join(dir, "runs", merged, "shots");
    fs.mkdirSync(shots, { recursive: true });
    for (const f of fs.readdirSync(receiptShotsDir).filter((n) => n.endsWith(".png")).slice(0, 6)) {
      fs.copyFileSync(path.join(receiptShotsDir, f), path.join(shots, f));
    }
  }
  const owner = { pid: process.pid, kind: "cli" };
  const runs = [
    {
      id: `a1-${yesterday}-qa0000`,
      slot: 1,
      lane: "day-one",
      startedAt: iso(26 * 60),
      finishedAt: iso(25 * 60),
      status: "held",
      title: "Sync the kickoff plan into STATE.md",
      claim: { topic: "Sync the kickoff plan and open questions into STATE.md" },
      reasons: ["Changes 891 lines (limit 800).", "(Still failing after 2 repair turns.)"],
      repairs: [{ at: iso(25 * 60 + 10), kind: "guardrails", summary: "Fixing the guardrails: Changes 891 lines (limit 800).", endedAt: iso(25 * 60 + 2) }]
    },
    {
      id: merged,
      slot: 3,
      lane: "on-the-phone",
      startedAt: iso(95),
      finishedAt: iso(71),
      status: "merged",
      title: "One-handed phone diff wrapping and clean merge verdicts",
      notice: "Reviewing changes on your phone now wraps long diff lines and suggests a commit message you can tap in once.",
      claim: {
        topic: "On the phone: one-handed diff reading and clean merge verdicts",
        promise: "Today, when I review a branch on my 390 px phone, long diff lines force horizontal panning. After this change, diffs wrap cleanly and Merge stays in reach."
      },
      prUrl: "https://github.com/kljajic-luka/luka-hub/pull/42",
      mergeCommit: "7494ccb54fc3a5b18b93a437c809f785faf95d9a",
      repairs: [{ at: iso(80), kind: "conflict", summary: "Resolving conflicts with main in App.tsx", endedAt: iso(77) }],
      diff: { lines: 547, files: 4 },
      usage: {
        turns: [
          { stage: "agent", startedAt: iso(95), endedAt: iso(82), durationMs: 13 * 60_000, tokens: { input: 338_000, output: 61_000, thinking: 23_000, cacheRead: 10_200_000 }, toolCalls: 99 },
          { stage: "repair", startedAt: iso(80), endedAt: iso(77), durationMs: 3 * 60_000, tokens: { input: 60_000, output: 6_000, thinking: 2_000, cacheRead: 1_100_000 }, toolCalls: 14 }
        ],
        total: { input: 398_000, output: 67_000, thinking: 25_000, cacheRead: 11_300_000 },
        toolCalls: 113
      }
    },
    {
      id: `a1-${today}-qa0001`,
      slot: 1,
      lane: "day-one",
      startedAt: iso(14),
      status: "running",
      phase: "building",
      owner,
      claim: {
        topic: "Day one: turn the kickoff reply into a first plan in STATE.md",
        promise: "Today, when I start a project from one sentence, I have to copy the plan into STATE.md myself. After this change, the kickoff fills it in and Home shows what to decide."
      },
      filesTouched: ["apps/server/src/projects.ts", "apps/web/src/components/StartProjectCard.tsx", "apps/server/test/projects.test.ts"],
      diff: { lines: 668, files: 3 },
      repairs: [{ at: iso(2), kind: "checks", summary: "Fixing a red check: npm run lint failed" }],
      usage: {
        turns: [{ stage: "agent", startedAt: iso(14), endedAt: iso(3), durationMs: 11 * 60_000, tokens: { input: 380_000, output: 62_000, thinking: 24_000, cacheRead: 9_800_000 }, toolCalls: 120 }],
        total: { input: 380_000, output: 62_000, thinking: 24_000, cacheRead: 9_800_000 },
        toolCalls: 120,
        now: {
          stage: "repair",
          startedAt: iso(2),
          tokens: { input: 212_000, output: 31_000, thinking: 9_000, cacheRead: 4_000_000 },
          toolCalls: 74,
          ceilings: { inputTokens: 820_000, outputTokens: 108_000, toolCalls: 120, timeMs: 20 * 60_000 }
        }
      }
    },
    {
      id: `claude-${today}-qa0002`,
      slot: 9,
      lane: "coming-back",
      startedAt: iso(22),
      status: "running",
      phase: "waiting-ci",
      owner,
      prUrl: "https://github.com/kljajic-luka/luka-hub/pull/43",
      claim: {
        topic: "Coming back: pending retro and distill proposals on Home",
        promise: "Today, when I come back after an idle retro, its lessons wait unseen. After this change, Home shows them with one Review button."
      },
      filesTouched: ["apps/web/src/utils/resumableThreads.ts", "apps/web/src/components/CompanyHub.tsx"],
      diff: { lines: 238, files: 6 },
      repairs: [{ at: iso(9), kind: "checks", summary: "Fixing a red check: npm run lint failed (see checks.log).", endedAt: iso(7) }]
    }
  ];
  write(path.join(dir, "ledger.json"), `${JSON.stringify({ runs, pausedUntil: {}, pauseReasons: {}, settings: { cap: 6 } }, null, 2)}\n`);
  console.log(`QA kit: seeded ${runs.length} auto-runs`);
}

// ADR 0066. The old --auto-runs scene remains separate from these matched samples.
/**
 * Home with real work on it (ADR 0075 F14, F16, F17, F65): a plan waiting, two failures in two
 * projects, and an Antigravity thread the replayed stream can run. All sample words.
 */
function seedAttention(db) {
  const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
  const threads = db.listThreads ? db.listThreads() : [];
  const byTitle = (title) => threads.find((t) => t.title === title);
  const plan = db.createThread({ workspaceId: "qa-rhythm", title: "Lesson plan for week two", activeAgent: "claude", mode: "edit" });
  db.addMessage({ threadId: plan.id, role: "user", content: "Plan week two of the drum lessons." });
  db.addMessage({ threadId: plan.id, role: "assistant", agent: "claude", content: "Week two: rudiments on Monday, a slow groove on Wednesday, and a short recording on Friday. Shall I go ahead?" });
  db.markThreadReviewed(plan.id);
  db.threadStatus.apply(plan.id, { type: "run-finished", outcome: "done", wait: "plan" }, at(-30));
  const failed = [
    [byTitle("Tap tempo"), "Claude could not sign in", -12],
    [byTitle("Session notes"), "The run timed out", -6]
  ];
  for (const [thread, error, minutes] of failed) {
    if (!thread) continue;
    db.addMessage({ threadId: thread.id, role: "user", content: "Keep going from where we stopped." });
    db.addMessage({ threadId: thread.id, role: "assistant", agent: "claude", content: "", metadata: { error } });
    db.markThreadReviewed(thread.id);
    db.threadStatus.apply(thread.id, { type: "run-finished", outcome: "error", error }, at(minutes));
  }
  const rehearsal = byTitle("Arrange a rehearsal");
  if (rehearsal) db.updateThread(rehearsal.id, { activeAgent: "antigravity" });
}

/**
 * The dock's main-outcome replay (ADR 0079, `dock-replay.mjs`) on top of the active sample: a
 * long Studio conversation to read and scroll, a Studio thread on Antigravity for the replay to
 * keep running, four Studio questions besides Rhythm's, waiting oldest first, and an archived
 * thread for Find older. Sample words.
 */
function seedReplay(db) {
  const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
  const threads = db.listThreads();
  const byTitle = (title) => threads.find((t) => t.title === title);
  const notes = byTitle("Session notes");
  for (let i = 1; i <= 12; i += 1) {
    db.addMessage({ threadId: notes.id, role: "user", content: `Notes from take ${i}: what should change before the next one?` });
    db.addMessage({
      threadId: notes.id, role: "assistant", agent: "claude",
      content: `Take ${i}: the groove sat well behind the click, and the fills rushed a little into the chorus.\n\n` +
        "- Keep the hi-hat lighter in the verse\n- Count the last bar of each fill out loud\n- Leave the crash for the downbeat\n\n" +
        "Try one more pass at the same tempo before moving the click up."
    });
  }
  db.markThreadReviewed(notes.id);
  db.updateThread(byTitle("Arrange a rehearsal").id, { activeAgent: "antigravity" });
  // An archived thread whose words only its messages hold, for Find older.
  const old = db.createThread({ workspaceId: "qa-studio", title: "Old setlist ideas", activeAgent: "claude", mode: "ask", titleSource: "manual" });
  db.addMessage({ threadId: old.id, role: "user", content: "Should the encore use the tambourine?" });
  db.setThreadArchived(old.id, true);
  const waiting = [
    ["Mic setup for the live room", "Which microphone goes on the snare?", [{ label: "SM57", reason: "Takes the hits and is cheap to replace", recommended: true }, { label: "Beta 57A", reason: "Brighter, with more presence" }]],
    ["Room booking for Friday", "Book the big room or the small one?", [{ label: "Big room", reason: "Space for the full kit", recommended: true }, { label: "Small room" }]],
    ["Setlist order", "Open with the fast song or the slow one?", [{ label: "Fast", recommended: true }, { label: "Slow" }]],
    ["Load-in time", "Load in at five or at six?", [{ label: "Five", recommended: true }, { label: "Six" }]]
  ];
  for (const [i, [title, question, options]] of waiting.entries()) {
    const t = db.createThread({ workspaceId: "qa-studio", title, activeAgent: "claude", mode: "edit" });
    db.addMessage({ threadId: t.id, role: "user", content: `${title}: what do you need from me?` });
    db.addMessage({ threadId: t.id, role: "assistant", agent: "claude", content: "One thing to settle first.", metadata: { questions: [{ id: `q${i + 1}`, question, options }] } });
    db.markThreadReviewed(t.id);
    db.threadStatus.apply(t.id, { type: "run-finished", outcome: "done", wait: "question" }, at(-20 + i));
  }
}

async function seedCalm(db, stateDir, repo, rhythm, active) {
  const other = seedProjectRepo(path.join(path.dirname(repo), "studio"));
  git(other, ["restore", "."]);
  if (!active) git(repo, ["restore", "."]);
  const studio = db.upsertWorkspace({ id: "qa-studio", name: "Studio", path: other, kind: "repo", defaultAgent: "claude" });
  for (const [workspaceId, title] of [[studio.id, "Session notes"], [studio.id, "Arrange a rehearsal"], [rhythm.id, "Tap tempo"]]) {
    db.createThread({ workspaceId, title, activeAgent: "claude", mode: "edit" });
  }
  const thread = db.createThread({ workspaceId: rhythm.id, title: "Practice streaks on the home screen", activeAgent: "claude", mode: "edit" });
  if (active) {
    // Capture a real clean start for the edited file. Otherwise the badge reads
    // "Unavailable" as it should for pre-history threads in the legacy fixture.
    const { ChangeHistory } = await import("../../apps/server/dist/changeHistory.js");
    const { Reviews } = await import("../../apps/server/dist/uncommitted.js");
    const cwd = path.join(fs.realpathSync(path.dirname(stateDir)), "worktrees", thread.id);
    const branch = "feat/practice-streak";
    git(repo, ["worktree", "add", "-q", "-b", branch, cwd]);
    db.updateThread(thread.id, { worktreePath: cwd, worktreeBranch: branch });
    const reviews = new Reviews(60_000, 256 * 1024 ** 2, path.join(stateDir, "changes"));
    try {
      const history = new ChangeHistory({ store: db.changeHistory, reviews });
      await history.track({ workspaceId: rhythm.id, threadId: thread.id, root: fs.realpathSync(repo), cwd, branch }, thread.id);
      fs.copyFileSync(path.join(repo, "src/streaks.ts"), path.join(cwd, "src/streaks.ts"));
    } finally {
      await reviews.close();
    }
  }
  db.addMessage({ threadId: thread.id, role: "user", content: "How should we count practice days?" });
  db.addMessage({
    threadId: thread.id, role: "assistant", agent: "claude",
    content: "Count consecutive practice days. A missed day resets the streak.",
    metadata: active ? {
      changedFiles: [{ path: "src/streaks.ts", status: "M", staged: false, unstaged: true, untracked: false, additions: 2, deletions: 0 }],
      questions: [{ id: "rest", question: "Allow a rest day?", options: [{ label: "No", recommended: true }, { label: "Yes" }] }]
    } : {}
  });
  db.markThreadReviewed(thread.id);
  if (active) db.threadStatus.apply(thread.id, { type: "run-finished", outcome: "done", wait: "question" }, new Date().toISOString());
  const iso = (hours) => new Date(Date.now() + hours * 3600000).toISOString();
  const windows = [
    { window: "5h", usedFraction: active ? 0.95 : 0.22, resetsAt: iso(3) },
    { window: "week", usedFraction: 0.35, resetsAt: iso(72) }
  ];
  write(path.join(stateDir, "claude-usage.json"), JSON.stringify({ observedAt: iso(0), status: "allowed", usingOverage: false, windows }));
}
