import path from "node:path";
import type { AgentEvent, HandoffIntentMode } from "@luka-ai-hub/core";
import type { HubDatabase, MessageRecord, ThreadRecord } from "../db.js";
import {
  captureGitHandoff, captureTurnEvidence, getThreadHandoffDir, gitCursorIsAncestor, readWorktreeMergeBase,
  makeLivingHandoffLedger, readHandoffHead, writeHandoffFile, writeHandoffPointer
} from "./capture.js";
import { budgetSections, CRITIQUE_HEADER, estimateHandoffTokens, HANDOFF_TOKEN_LIMIT, INVALIDATED_FILES_HEADER,
  ledgerSections, renderDeltaPatch, renderLivingHandoffLedger
} from "./render.js";
import { chooseHandoffSyncMode, CLAUDE_CREDITS_TTL_SEC, CLAUDE_SUBSCRIPTION_TTL_SEC, suggestHandoffIntent } from "./router.js";
import type { AgentSessionCursor, HandoffAgent, HandoffSeamPayload, LivingHandoffLedger } from "./types.js";

export class HandoffOverrideBudgetError extends Error {}

interface HandoffThreadInput {
  db: HubDatabase;
  hubDir: string;
  thread: ThreadRecord;
  cwd?: string;
  repoRoot?: string;
}

function cumulativePath(dir: string): string {
  return path.join(dir, "patches", "thread_cumulative.diff");
}

function handoffInputs(input: HandoffThreadInput, messages: MessageRecord[]) {
  const { db, hubDir, thread } = input;
  const dir = getThreadHandoffDir(hubDir, thread.id);
  const prior = db.handoffs.ledger(thread.id)?.data;
  const { turnSeq, ledgerVersion } = db.handoffs.watermarks(thread.id);
  // A role card on a local engine (ADR 0041) is not that agent's session talking.
  const lastAssistant = messages.findLast(
    (message) => message.role === "assistant" && !message.metadata?.pending && !message.metadata?.personaEngine
  );
  return { dir, prior, turnSeq, ledgerVersion, lastAssistant };
}

export async function prepareHandoff(input: HandoffThreadInput & {
  toAgent: HandoffAgent;
  messages: MessageRecord[];
  intent?: HandoffIntentMode;
  override?: string;
  onUsageCredits: boolean;
  preview?: boolean;
  suppliedSession?: string;
}): Promise<{ dir: string; baseHead: string | null; conversationId?: string; payload?: HandoffSeamPayload; freshFallbackMarkdown?: string }> {
  const { db, thread, cwd, messages, toAgent, override } = input;
  const { dir, prior, turnSeq, ledgerVersion, lastAssistant } = handoffInputs(input, messages);
  const fromAgent = lastAssistant?.agent ?? null;
  const switched = Boolean(fromAgent && fromAgent !== toAgent);
  const saved = input.suppliedSession ?? thread.agentSessions?.[toAgent];
  const suggestedIntent = suggestHandoffIntent(lastAssistant?.metadata);
  const intent = input.intent ?? (switched ? suggestedIntent : "continue");
  const needsSeam = switched || intent !== "continue" || override !== undefined ||
    (!saved && (lastAssistant || thread.compactedSummary));
  if (!needsSeam && !input.preview) {
    return { dir, conversationId: saved, baseHead: await readHandoffHead(cwd) };
  }

  const cursor = db.handoffs.cursor(thread.id, toAgent);
  const cumulative = await captureGitHandoff(cwd, prior?.git.base ?? await readWorktreeMergeBase(cwd, input.repoRoot));
  const canCheckAncestry = toAgent === "claude" && intent !== "critique" && cursor?.cliSessionId === saved;
  const ancestor = canCheckAncestry && cursor ? await gitCursorIsAncestor(cwd, cumulative.truth, cursor) : false;
  const deltaGit = ancestor && cursor?.lastSeenHeadSha && cursor.lastSeenHeadSha !== cumulative.truth.base
    ? await captureGitHandoff(cwd, cursor.lastSeenHeadSha)
    : cumulative;
  const invalidatedFiles = deltaGit.truth.files.map((file) => file.path);
  const patchPointer = {
    path: cumulativePath(dir),
    lines: cumulative.patch ? cumulative.patch.split("\n").length - Number(cumulative.patch.endsWith("\n")) : 0,
    summary: "cumulative Git patch"
  };
  const ledger = makeLivingHandoffLedger({
    title: thread.title, messages, git: cumulative.truth,
    verification: prior?.verification,
    pointers: [
      ...(cumulative.complete || cumulative.patch ? [patchPointer] : []),
      ...(prior?.pointers.filter((pointer) => pointer.summary !== "cumulative Git patch") ?? [])
    ],
    lastError: suggestedIntent === "unstick" ? prior?.lastError : undefined
  });
  const interveningTurns = cursor ? Math.max(0, turnSeq - cursor.lastSeenTurnSeq) : 0;
  const deltaLedger: LivingHandoffLedger = {
    ...ledger, git: deltaGit.truth, recentTurns: ledger.recentTurns.slice(0, interveningTurns),
    verification: ledger.verification.filter((receipt) => receipt.failed || receipt.turnSeq > (cursor?.lastSeenTurnSeq ?? 0))
  };
  const manifestPath = path.join(dir, "manifest.json");
  const evidencePath = path.join(dir, "turns", `handoff_${String(turnSeq + 1).padStart(4, "0")}.md`);
  const invalidations = invalidatedFiles.length ? invalidatedFiles.map((file) => `- ${JSON.stringify(file)}`) : ["None"];
  const invalidationSection = [INVALIDATED_FILES_HEADER, ...invalidations];
  const deltaPatchTokens = estimateHandoffTokens([
    ...invalidationSection, ...ledgerSections(deltaLedger, intent).flat()
  ].join("\n"));
  const fitsInvalidationList = estimateHandoffTokens([
    ...invalidationSection, "", `Read the complete handoff evidence at ${evidencePath}.`
  ].join("\n")) <= HANDOFF_TOKEN_LIMIT;
  const decision = chooseHandoffSyncMode({
    toAgent, intentMode: intent,
    cursor: cursor?.cliSessionId === saved ? cursor : undefined,
    gitBranchChangedOrReset: !ancestor || !deltaGit.complete,
    nowMs: Date.now(), onUsageCredits: input.onUsageCredits, interveningTurns,
    deltaPatchTokens: fitsInvalidationList ? deltaPatchTokens : Number.POSITIVE_INFINITY
  });
  const warm = decision.syncMode === "resume_delta";
  const invalidated = warm ? invalidatedFiles : [];
  const completeSections = warm
    ? [invalidationSection, ...ledgerSections(deltaLedger, intent)]
    : ledgerSections(ledger, intent);
  if (!prior && thread.compactedSummary?.trim() && intent !== "critique") {
    completeSections.splice(1, 0, ["## Previous compacted handoff", thread.compactedSummary.trim()]);
  }
  const generated = warm
    ? renderDeltaPatch({ invalidatedFiles: invalidated, ledger: deltaLedger }, intent, evidencePath)
    : budgetSections(completeSections, evidencePath);
  const edited = override?.trim();
  // Keep routing-owned instructions even when the user replaces the rest of the brief.
  const editedHasInvalidations = edited?.startsWith(INVALIDATED_FILES_HEADER) &&
    invalidations.every((line) => edited.split("\n").includes(line));
  const editableBriefMarkdown = edited === undefined ? generated : [
    ...(warm && !editedHasInvalidations ? [INVALIDATED_FILES_HEADER, ...invalidations, ""] : []),
    ...(intent === "critique" && !edited.startsWith(CRITIQUE_HEADER) ? [CRITIQUE_HEADER, ""] : []),
    edited
  ].join("\n");
  if (estimateHandoffTokens(editableBriefMarkdown) > HANDOFF_TOKEN_LIMIT) {
    throw new HandoffOverrideBudgetError("The handoff brief and required instructions exceed 1500 estimated tokens");
  }
  const payload: HandoffSeamPayload = {
    ...decision, cacheState: warm ? "warm_candidate" : "fresh",
    budget: { estimatedTokens: estimateHandoffTokens(editableBriefMarkdown), maxTokens: HANDOFF_TOKEN_LIMIT },
    provenance: { fromAgent, toAgent, turnSeq: turnSeq + 1, ledgerVersion, synthesisStatus: "deterministic_only" },
    invalidatedFiles: invalidated, editableBriefMarkdown,
    pointerManifestPath: manifestPath, suggestedIntent, intent
  };
  if (!input.preview) {
    const patch = await writeHandoffPointer(dir, "patches/thread_cumulative.diff", cumulative.patch, patchPointer.summary);
    const evidence = await writeHandoffPointer(dir, path.relative(dir, evidencePath),
      completeSections.filter((section) => section.length > 1).map((section) => section.join("\n")).join("\n\n"),
      `${intent} handoff evidence`);
    await writeHandoffFile(manifestPath, JSON.stringify({
      turnSeq, ledgerVersion, pointers: intent === "critique"
        ? [patch, evidence, ...ledger.verification.flatMap((receipt) => receipt.pointer ? [receipt.pointer] : [])]
        : [patch, evidence, ...ledger.pointers.filter((pointer) => pointer.path !== patch.path)]
    }, null, 2));
    const seamPath = path.join(dir, "turns", `handoff_${String(turnSeq + 1).padStart(4, "0")}.json`);
    await writeHandoffFile(seamPath, JSON.stringify(payload, null, 2));
    db.handoffs.recordEvent(thread.id, payload, override !== undefined, seamPath);
  }
  return {
    dir, baseHead: cumulative.truth.head, conversationId: warm ? cursor?.cliSessionId : undefined, payload,
    ...(warm ? { freshFallbackMarkdown: edited ? editableBriefMarkdown : renderLivingHandoffLedger(ledger, intent, evidencePath) } : {})
  };
}

export async function captureHandoffLedger(input: HandoffThreadInput & {
  turn?: {
    agent: HandoffAgent; events: AgentEvent[]; error?: string; cancelled?: boolean;
    sessionId?: string; compacted?: boolean; contextTokens?: number;
    messageId: string | null; baseHead?: string | null; onUsageCredits: boolean;
  };
}): Promise<string> {
  const { db, thread, cwd, turn } = input;
  const messages = db.listMessages(thread.id);
  const { dir, prior, turnSeq, ledgerVersion } = handoffInputs(input, messages);
  const seq = turn ? turnSeq + 1 : turnSeq;
  const initialBase = prior?.git.base ?? await readWorktreeMergeBase(cwd, input.repoRoot) ?? turn?.baseHead;
  const cumulative = await captureGitHandoff(cwd, initialBase);
  const patch = await writeHandoffPointer(dir, "patches/thread_cumulative.diff", cumulative.patch, "cumulative Git patch");
  const evidence = turn ? await captureTurnEvidence({
    dir, seq, events: turn.events, prior, error: turn.error, cancelled: turn.cancelled
  }) : { verification: prior?.verification, pointers: prior?.pointers, lastError: prior?.lastError };
  const ledger = makeLivingHandoffLedger({
    title: thread.title, messages, git: cumulative.truth,
    ...evidence,
    pointers: [
      ...(cumulative.complete || cumulative.patch ? [patch] : []),
      ...(evidence.pointers?.filter((pointer) => pointer.path !== patch.path) ?? [])
    ]
  });
  if (turn) {
    const number = String(seq).padStart(4, "0");
    const turnPatch = turn.baseHead && turn.baseHead !== cumulative.truth.base
      ? await captureGitHandoff(cwd, turn.baseHead) : cumulative;
    if (turnPatch.complete || turnPatch.patch) {
      ledger.pointers.push(await writeHandoffPointer(dir, `patches/turn_${number}.diff`, turnPatch.patch, "Git patch from start-of-turn HEAD"));
    }
    const digest = ledger.recentTurns[0];
    ledger.pointers.push(await writeHandoffPointer(dir, `turns/${number}_${turn.agent}.md`,
      [
        "# User request", digest?.user, "# Assistant conclusion", digest?.assistant,
        ...(ledger.lastError?.pointer ? ["# Failure evidence", ledger.lastError.pointer.path] : [])
      ].filter(Boolean).join("\n"), "turn digest"));
  }

  const completePath = path.join(dir, "ledger.complete.md");
  await writeHandoffFile(completePath, ledgerSections(ledger, "continue").map((section) => section.join("\n")).join("\n\n"));
  const markdown = renderLivingHandoffLedger(ledger, "continue", completePath);
  await writeHandoffFile(path.join(dir, "ledger.latest.md"), markdown);
  await writeHandoffFile(path.join(dir, "manifest.json"), JSON.stringify({
    turnSeq: seq, ledgerVersion: ledgerVersion + 1, completeLedgerPath: completePath, pointers: ledger.pointers
  }, null, 2));

  const cursor: AgentSessionCursor | undefined = turn?.sessionId && !turn.error && !turn.cancelled
    ? {
        cliSessionId: turn.sessionId,
        lastSeenTurnSeq: seq,
        lastSeenMessageId: turn.messageId,
        lastSeenHeadSha: cumulative.complete ? cumulative.truth.head : null,
        lastSeenTreeHash: cumulative.truth.treeHash,
        lastSeenBranch: cumulative.truth.branch,
        lastActiveAtMs: Date.now(),
        // Unknown context must never qualify for cross-agent resume.
        estimatedCtxTokens: turn.contextTokens ?? 40_001,
        cacheTtlSec: turn.onUsageCredits ? CLAUDE_CREDITS_TTL_SEC : CLAUDE_SUBSCRIPTION_TTL_SEC,
        sessionCompacted: Boolean(turn.compacted)
      }
    : undefined;
  db.handoffs.save({
    threadId: thread.id, turnSeq: seq, ledger, markdown, tokenEstimate: estimateHandoffTokens(markdown),
    cursor, agent: turn?.agent
  });
  return markdown;
}
