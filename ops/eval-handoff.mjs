#!/usr/bin/env node
/* global Buffer, console, performance, AbortSignal */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
let dbPath;
let live = false;
let checkpoint = "return";
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--live") live = true;
  else if (args[i] === "--db" && args[i + 1] && !args[i + 1].startsWith("--")) dbPath = path.resolve(args[++i]);
  else if (args[i] === "--checkpoint" && ["fresh", "return"].includes(args[i + 1])) checkpoint = args[++i];
  else if (args[i] === "--help") {
    console.log("npm run eval:handoff -- [--db <sqlite-export>] [--live [--checkpoint fresh|return]]");
    console.log("Set HANDOFF_EVAL_AGY_HOME to use an existing personal Antigravity account folder.");
    process.exit(0);
  } else throw new Error(`Unknown or incomplete option ${args[i]}`);
}
if (live && process.env.CI) throw new Error("Live handoff evaluation is manual only.");

execFileSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"), "-b", "packages/core", "apps/server"], {
  cwd: root, stdio: "inherit"
});
const { HubDatabase } = await import("../apps/server/dist/db.js");
const { compactThreadSession } = await import("../apps/server/dist/compact.js");
const { captureHandoffLedger, prepareHandoff } = await import("../apps/server/dist/handoff/service.js");
const { chooseHandoffSyncMode } = await import("../apps/server/dist/handoff/router.js");
const { BRIEF_TOKEN_LIMIT, DELTA_TOKEN_LIMIT, SENT_FILES_HEADER, SENT_FILES_TOKEN_CAP, estimateHandoffTokens, renderLivingHandoffLedger } =
  await import("../apps/server/dist/handoff/render.js");
const { makeLivingHandoffLedger } = await import("../apps/server/dist/handoff/capture.js");

const scratch = await mkdtemp(path.join(os.tmpdir(), "hub-handoff-eval-"));
const hubDir = path.join(scratch, "hub");
const cwd = path.join(scratch, "repo");
const db = new HubDatabase(":memory:");
const pin = "The review must preserve the stable receipt key HandoffLime17.";
const trace = "Exit code 9\n" + "verification stack that must remain unmasked\n".repeat(150);
let passed = 0;
let maximum = 0;
let pinned = 0;
let observedPaths = 0;
function pass(name) {
  passed += 1;
  console.log(`PASS ${name}`);
}

let maximumDelta = 0;
function assertBudget(markdown, limit = BRIEF_TOKEN_LIMIT) {
  const estimate = estimateHandoffTokens(markdown);
  assert.ok(estimate <= limit, `Exceeded the ${limit}-token limit: ${estimate}`);
  if (limit === DELTA_TOKEN_LIMIT) maximumDelta = Math.max(maximumDelta, estimate);
  else maximum = Math.max(maximum, estimate);
}

function checkBrief(payload, reason, files = [], decision = pin) {
  assert.equal(payload.decisionReason, reason);
  assert.deepEqual(payload.invalidatedFiles, files);
  assert.equal(payload.budget.maxTokens, payload.syncMode === "resume_delta" ? DELTA_TOKEN_LIMIT : BRIEF_TOKEN_LIMIT);
  assertBudget(payload.editableBriefMarkdown, payload.budget.maxTokens);
  assert.equal(payload.budget.estimatedTokens, estimateHandoffTokens(payload.editableBriefMarkdown));
  assert.ok(payload.editableBriefMarkdown.includes(decision), "Pinned decision lost");
  pinned += 1;
  observedPaths += files.length;
}

try {
  await Promise.all([mkdir(hubDir), mkdir(cwd)]);
  const git = (...command) => execFileSync("git", ["-c", "user.name=Handoff Replay", "-c", "user.email=handoff@example.invalid",
    "-c", "commit.gpgsign=false", ...command], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-b", "main");
  await writeFile(path.join(cwd, "ledger.ts"), "export const ready = false;\n");
  git("add", ".");
  git("commit", "-m", "Base");
  let base = git("rev-parse", "HEAD");
  const workspace = db.upsertWorkspace({ id: "eval", name: "Handoff replay", kind: "repo", path: cwd });
  let thread = db.createThread({ workspaceId: workspace.id, title: "Handoff replay" });
  const turn = async (agent, prompt, result, opts = {}) => {
    db.addMessage({ threadId: thread.id, role: "user", content: prompt, ...(opts.files ? { metadata: { attachments: opts.files } } : {}) });
    const saved = db.addMessage({ threadId: thread.id, role: "assistant", agent, content: result,
      metadata: opts.metadata ?? (opts.error ? { error: opts.error } : undefined) });
    if (opts.sessionId) {
      thread = db.updateThread(thread.id, { agentSessions: { ...thread.agentSessions, [agent]: opts.sessionId } });
    }
    await captureHandoffLedger({ db, hubDir, cwd, thread, turn: {
      agent, events: opts.events ?? [], error: opts.error, baseHead: base, sessionId: opts.sessionId,
      contextTokens: opts.contextTokens ?? 20_000, onUsageCredits: false, messageId: saved.id
    } });
  };
  const prepare = (toAgent, opts = {}) => prepareHandoff({
    db, hubDir, cwd, thread, toAgent, messages: db.listMessages(thread.id), onUsageCredits: false, preview: true, ...opts
  });

  await turn("claude", "Ship the ledger review", "First pass complete.", {
    sessionId: "claude-session", metadata: {
      questions: [{ id: "receipt", question: "Which receipt constraint applies?" }],
      questionAnswers: { receipt: pin }
    }
  });
  checkBrief((await prepare("antigravity")).payload, "antigravity_requires_fresh");
  pass("Claude → Antigravity starts fresh");

  await turn("antigravity", "Continue the implementation", "OUTGOING RATIONALE", { sessionId: "agy-session" });
  let prepared = await prepare("claude");
  checkBrief(prepared.payload, "claude_warm_delta");
  assert.equal(prepared.conversationId, "claude-session");
  assert.match(prepared.payload.editableBriefMarkdown, /OUTGOING RATIONALE/);
  pass("Claude → Antigravity → Claude resumes warm and retains continuity");

  await writeFile(path.join(cwd, "ledger.ts"), "export const ready = true;\n");
  git("commit", "-am", "Update the ledger");
  await writeFile(path.join(cwd, "dirty.ts"), "export const dirty = true;\n");
  prepared = await prepare("claude");
  checkBrief(prepared.payload, "claude_warm_delta", ["ledger.ts", "dirty.ts"]);
  assert.match(prepared.payload.editableBriefMarkdown, /INVALIDATED FILES — RE-READ BEFORE EDITING/);
  pass("Mid-thread commit and dirty file both invalidate the saved view");

  const cursor = db.handoffs.cursor(thread.id, "claude");
  const route = {
    toAgent: "claude", intentMode: "continue", cursor, gitBranchChangedOrReset: false,
    nowMs: cursor.lastActiveAtMs, onUsageCredits: false, interveningTurns: 1, deltaPatchTokens: 500
  };
  for (const [name, patch, reason] of [
    ["Cold Claude", { nowMs: cursor.lastActiveAtMs + 3_300_001 }, "cache_ttl_expired"],
    ["Claude on usage credits", { nowMs: cursor.lastActiveAtMs + 270_001, onUsageCredits: true }, "cache_ttl_expired"],
    ["Compacted Claude", { cursor: { ...cursor, sessionCompacted: true } }, "session_compacted"],
    ["Seven intervening turns", { interveningTurns: 7 }, "too_many_intervening_turns"],
    ["Oversized delta", { deltaPatchTokens: DELTA_TOKEN_LIMIT + 1 }, "delta_budget_exceeded"],
    ["No cursor", { cursor: undefined }, "no_cursor_session"],
    ["Cold Codex", { toAgent: "codex", nowMs: cursor.lastActiveAtMs + 1_500_001 }, "cache_ttl_expired"]
  ]) {
    assert.deepEqual(chooseHandoffSyncMode({ ...route, ...patch }), { syncMode: "fresh_ledger", decisionReason: reason });
    pass(name);
  }
  assert.equal(chooseHandoffSyncMode({ ...route, cursor: { ...cursor, estimatedCtxTokens: 400_000 } }).syncMode, "resume_delta");
  pass("A large Claude session still resumes (no context ceiling)");

  const critique = (await prepare("claude", { intent: "critique" })).payload;
  checkBrief(critique, "critique_requires_fresh");
  assert.match(critique.editableBriefMarkdown, /Independent audit/);
  assert.doesNotMatch(critique.editableBriefMarkdown, /OUTGOING RATIONALE|Continue the implementation/);
  pass("Critique strips outgoing rationale");

  git("checkout", "-b", "switched");
  checkBrief((await prepare("claude")).payload, "git_branch_changed_or_reset");
  pass("Switched branches start fresh");
  git("checkout", "main");
  await turn("claude", "Inspect the committed change", "Reviewed.", { sessionId: "claude-session" });
  checkBrief((await prepare("antigravity")).payload, "antigravity_requires_fresh");
  pass("Antigravity returns fresh even with an existing cursor");
  git("reset", "--hard", base);
  await turn("antigravity", "Verify it", "", { error: trace, events: [{
    type: "tool", agent: "antigravity", text: "run_command", toolCommand: "npm test", toolStatus: "error", toolExitCode: 9, rawToolOutput: trace
  }] });
  const unstuck = await prepare("claude");
  checkBrief(unstuck.payload, "git_branch_changed_or_reset");
  assert.equal(unstuck.payload.suggestedIntent, "unstick");
  assert.match(unstuck.payload.editableBriefMarkdown, /exit 9/);
  const failure = db.handoffs.ledger(thread.id).data.lastError.pointer;
  assert.ok((await readFile(failure.path, "utf8")).startsWith(trace));
  pass("Reset and Unstick preserve the exact failing trace and exit code");

  // ADR 0057 decision 1: a Claude plan and its answered cards reach another engine in full.
  const mainThread = thread;
  thread = db.createThread({ workspaceId: workspace.id, title: "Plan, then build on another engine" });
  const goal = "Build the receipt export.\n" + Array.from({ length: 40 }, (_, i) => `Requirement ${i + 1}: the export keeps column ${i + 1} stable.`).join("\n");
  const plan = Array.from({ length: 150 }, (_, i) => `Plan step ${i + 1}: change module ${i + 1}, then run its checks.`).join("\n");
  const planTokens = estimateHandoffTokens(plan);
  assert.ok(planTokens > 1_500 && planTokens < 4_000, `The plan fixture must not fit the old brief: ${planTokens}`);
  const cardPin = "Server first, then the web view.";
  await turn("claude", goal, plan, {
    sessionId: "claude-plan", metadata: {
      questions: [{ id: "order", question: "Which part first?" }, { id: "store", question: "Which store?" }],
      questionAnswers: { order: cardPin, store: "SQLite, no new table." }
    }
  });
  let build = (await prepare("codex")).payload;
  checkBrief(build, "no_cursor_session", [], cardPin);
  for (const part of [goal, plan, "Which store?\n  SQLite, no new table.", "Claude replied:"]) {
    assert.ok(build.editableBriefMarkdown.includes(part), `The brief to Codex lost: ${part.slice(0, 40)}`);
  }
  assert.ok(!build.editableBriefMarkdown.includes("left out here"), "A plan under its cap must not be cut");
  pass("Plan and cards, then build on another engine: goal, cards and plan arrive whole");

  await turn("codex", "Which part first? Server first", "Codex built the server part.\nNext: the web view.", { sessionId: "codex-build" });
  let warm = await prepare("claude");
  checkBrief(warm.payload, "claude_warm_delta", ["dirty.ts"], cardPin);
  assert.equal(warm.conversationId, "claude-plan");
  assert.match(warm.payload.editableBriefMarkdown, /Codex replied:\nCodex built the server part\./);
  assert.ok(!warm.payload.editableBriefMarkdown.includes(plan), "A delta must not repeat what the session already holds");
  assert.doesNotMatch(warm.payload.editableBriefMarkdown, /## Goal/);
  pass("Going back while warm: Claude resumes with the answers it never saw and Codex's reply");

  await turn("claude", "Review it", "Reviewed: one fix needed in module 3.", { sessionId: "claude-plan" });
  warm = await prepare("codex");
  checkBrief(warm.payload, "codex_warm_delta", ["dirty.ts"], "Reviewed: one fix needed in module 3.");
  assert.equal(warm.conversationId, "codex-build");
  pass("Going back while warm: Codex resumes inside its own window");

  const longPlan = Array.from({ length: 600 }, (_, i) => `Long plan step ${i + 1}: change module ${i + 1}, then run its checks.`).join("\n");
  await turn("claude", "Plan the rest", longPlan, { sessionId: "claude-plan" });
  build = (await prepare("antigravity")).payload;
  checkBrief(build, "antigravity_requires_fresh", [], cardPin);
  assert.ok(build.editableBriefMarkdown.includes("Long plan step 1:") && build.editableBriefMarkdown.includes("Long plan step 600:"));
  assert.match(build.editableBriefMarkdown, /left out here\. The whole text: .*turns\/0004_claude\.md/);
  const turnFile = /The whole text: (\S+turns\/0004_claude\.md)/.exec(build.editableBriefMarkdown)[1];
  assert.ok((await readFile(turnFile, "utf8")).includes(longPlan), "The turn file must hold the whole reply");
  pass("A reply over its cap keeps its start and end and points at the whole turn");

  // ADR 0064 decision 15: files sent earlier reach the next engine as a bounded list, never as contents.
  const storage = db.openAttachmentStorage(path.join(hubDir, ".hub", "attachments"));
  thread = db.createThread({ workspaceId: workspace.id, title: "Files across engines" });
  const sendable = async (name) => {
    const bytes = Buffer.from(`FILEBODY ${name}\n`.repeat(40));
    const { upload } = await storage.initUpload({
      workspaceId: workspace.id, threadId: thread.id, filename: name, mimeType: "text/markdown", expectedBytes: bytes.length
    });
    await storage.appendChunk(upload.id, 0, bytes);
    const { blob } = await storage.completeUpload(upload.id);
    return { attachmentId: blob.id, position: 1, filename: name, mimeType: "text/markdown", sizeBytes: bytes.length,
      sha256: blob.sha256, kind: "text", deliveryMode: "inline_text" };
  };
  const files = [];
  for (let i = 0; i < 24; i += 1) files.push(await sendable(`report-${String(i).padStart(2, "0")}.md`));
  const filesSection = (markdown) => {
    const at = markdown.indexOf(SENT_FILES_HEADER);
    return at < 0 ? "" : markdown.slice(at).split("\n\n## ")[0];
  };
  await turn("claude", goal, plan, {
    sessionId: "claude-files", files: files.map((file, index) => ({ ...file, position: index + 1 })), metadata: {
      questions: [{ id: "order", question: "Which part first?" }], questionAnswers: { order: cardPin }
    }
  });
  const withFiles = (await prepare("codex")).payload;
  checkBrief(withFiles, "no_cursor_session", [], cardPin);
  const listed = filesSection(withFiles.editableBriefMarkdown);
  assert.ok(estimateHandoffTokens(listed) <= SENT_FILES_TOKEN_CAP + estimateHandoffTokens(SENT_FILES_HEADER) + 1, "The list is over its share");
  assert.match(listed, /- \d+ earlier files are listed in \S+turns\/handoff_0002\.md/);
  assert.ok(listed.includes('"report-23.md"') && !listed.includes('"report-00.md"'), "The newest files come first to stay");
  for (const part of [goal, plan, cardPin]) assert.ok(withFiles.editableBriefMarkdown.includes(part), `The list crowded out ${part.slice(0, 30)}`);
  assert.ok(!withFiles.editableBriefMarkdown.includes("FILEBODY"), "A file's contents were replayed");
  // Everything above the list is what the same thread would get without files.
  const bare = renderLivingHandoffLedger({ ...db.handoffs.ledger(thread.id).data, sentFiles: undefined }, "continue");
  const before = withFiles.editableBriefMarkdown.slice(0, withFiles.editableBriefMarkdown.indexOf(SENT_FILES_HEADER));
  assert.ok(bare.startsWith(before), "The list changed the brief above it");
  console.log(`     Sent files: 24 on Claude, ${listed.split("\n").filter((line) => line.startsWith("- att_")).length} listed in ${estimateHandoffTokens(listed)} tokens, brief ${withFiles.budget.estimatedTokens}/${BRIEF_TOKEN_LIMIT}`);
  pass("Files sent earlier: a bounded list after the essentials, newest first, never their contents");

  const extra = await sendable("codex-notes.md");
  await turn("codex", "Build it", "Codex built it.", { sessionId: "codex-files", files: [extra] });
  const filesDelta = await prepare("claude");
  checkBrief(filesDelta.payload, "claude_warm_delta", ["dirty.ts"], "Codex built it.");
  const deltaList = filesSection(filesDelta.payload.editableBriefMarkdown);
  assert.match(deltaList, /"codex-notes\.md" \(text, \d+ B\), Codex got: Text sent/);
  assert.ok(!deltaList.includes("report-23.md"), "A warm return repeated files its session already has");
  pass("A warm return lists only the files sent since that engine last spoke");

  const compactedFiles = await compactThreadSession({ db, hubDir, workspace, thread, agent: "claude" });
  assertBudget(compactedFiles.summary);
  assert.ok(compactedFiles.summary.includes('"codex-notes.md"') && !compactedFiles.summary.includes("FILEBODY"));
  pass("Compaction keeps the list within the brief, not the files");
  thread = mainThread;

  const started = performance.now();
  const compacted = await compactThreadSession({ db, hubDir, workspace, thread, agent: "claude" });
  assert.equal(compacted.method, "deterministic");
  assert.equal(db.handoffs.cursor(thread.id, "claude"), undefined);
  assertBudget(compacted.summary);
  console.log(`     Compaction wall time ${(performance.now() - started).toFixed(1)} ms, blocking model time 0 ms`);
  pass("Deterministic compaction and capacity-switch compiler");

  if (dbPath) {
    const imported = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const hasLedger = imported.prepare("SELECT 1 FROM sqlite_master WHERE name = 'thread_handoff_ledgers'").get();
      const rows = hasLedger ? imported.prepare("SELECT deterministic_json, rendered_markdown FROM thread_handoff_ledgers").all() : [];
      for (const row of rows) {
        const ledger = JSON.parse(row.deterministic_json);
        assertBudget(row.rendered_markdown);
        for (const intent of ["continue", "critique", "unstick"]) {
          assertBudget(renderLivingHandoffLedger(ledger, intent));
        }
      }
      const legacyThreads = imported.prepare(`
        SELECT id, title FROM threads ${hasLedger ? "WHERE id NOT IN (SELECT thread_id FROM thread_handoff_ledgers)" : ""}
      `).all();
      const messages = imported.prepare(`
        SELECT id, thread_id AS threadId, role, agent, content, metadata_json, created_at AS createdAt
        FROM messages WHERE thread_id = ? ORDER BY created_at, rowid
      `);
      for (const legacy of legacyThreads) {
        const history = messages.all(legacy.id).map(({ metadata_json, ...message }) =>
          ({ ...message, metadata: metadata_json ? JSON.parse(metadata_json) : null }));
        const ledger = makeLivingHandoffLedger({
          title: legacy.title, messages: history, git: { branch: null, head: null, base: null, treeHash: null, files: [], commits: [] }
        });
        assertBudget(renderLivingHandoffLedger(ledger, "continue"));
      }
      console.log(`SQLite replay: ${rows.length} captured ledgers and ${legacyThreads.length} legacy threads checked (read-only)`);
    } finally {
      imported.close();
    }
  }

  console.log(`${passed} golden scenarios passed · 0 hallucinated paths (${observedPaths} exact invalidations) · ${pinned}/${pinned} pinned decisions retained · max ${maximum}/${BRIEF_TOKEN_LIMIT} estimated tokens in a brief, ${maximumDelta}/${DELTA_TOKEN_LIMIT} in a delta`);
  if (live) {
    const { ClaudeCodeAdapter, AntigravityAdapter } = await import("@luka-ai-hub/core");
    const claude = new ClaudeCodeAdapter({ claudeConfigDir: path.join(os.homedir(), ".claude-personal") });
    const agyHome = process.env.HANDOFF_EVAL_AGY_HOME;
    const antigravity = new AntigravityAdapter({ resolveAccountHome: () => agyHome });
    assert.ok(await claude.available(), "Personal Claude CLI unavailable");
    assert.ok(await antigravity.available(), "Antigravity CLI unavailable");
    base = git("rev-parse", "HEAD");
    thread = db.createThread({ workspaceId: workspace.id, title: "Live handoff checkpoint" });
    const options = { cwd, executionMode: "ask", signal: AbortSignal.timeout(90_000) };
    const receipt = "HandoffLime17";
    const seededPrompt = `Remember this exact receipt key without changing any files: ${receipt}. Reply OK.`;
    const initial = await claude.send({ ...options, prompt: seededPrompt });
    assert.ok(!initial.error && initial.conversationId, initial.error || "Claude provided no session");
    await turn("claude", seededPrompt, initial.text, {
      sessionId: initial.conversationId, contextTokens: initial.contextUsage?.usedTokens ?? 40_001
    });
    const recall = "Reply with only the exact receipt key already established in the thread. Do not change files.";
    for (const adapter of checkpoint === "fresh" ? [antigravity] : [antigravity, claude]) {
      const liveSeam = await prepare(adapter.id, { preview: false });
      const result = await adapter.send({
        ...options, signal: AbortSignal.timeout(90_000), prompt: recall,
        context: liveSeam.payload.editableBriefMarkdown,
        conversationId: liveSeam.conversationId,
        resumeFallbackContext: liveSeam.freshFallbackMarkdown,
        addDirs: [liveSeam.dir]
      });
      assert.ok(!result.error && result.text.trim() === receipt, result.error || `${adapter.id} failed receipt continuity`);
      console.log(`LIVE ${adapter.id} · ${liveSeam.payload.syncMode} · receipt exact · cacheReadTokens ${result.contextUsage?.cacheReadTokens ?? "unreported"}`);
      await turn(adapter.id, recall, result.text, {
        sessionId: result.conversationId, contextTokens: result.contextUsage?.usedTokens ?? 40_001
      });
    }
  }
} finally {
  db.close();
  await rm(scratch, { recursive: true, force: true });
}
