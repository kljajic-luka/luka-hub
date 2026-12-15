import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AgentEvent, HandoffIntentMode } from "@luka-ai-hub/core";
import type { HubDatabase, MessageRecord, ThreadRecord } from "../db.js";
import {
  answeredCardGroups, captureGitHandoff, captureTurnEvidence, getThreadHandoffDir, gitCursorIsAncestor, readWorktreeMergeBase,
  makeLivingHandoffLedger, readHandoffHead, writeHandoffFile, writeHandoffPointer
} from "./capture.js";
import { BRIEF_TOKEN_LIMIT, CRITIQUE_HEADER, DELTA_TOKEN_LIMIT, estimateHandoffTokens, INVALIDATED_FILES_HEADER,
  ledgerSections, renderDeltaPatch, renderLivingHandoffLedger
} from "./render.js";
import { chooseHandoffSyncMode, suggestHandoffIntent, warmWindowSec } from "./router.js";
import type { AgentSessionCursor, HandoffAgent, HandoffSeamPayload, LivingHandoffLedger, StoredHandoffSeam } from "./types.js";

export class HandoffOverrideBudgetError extends Error {}

/** What a reply keeps of the seam it started with, so the timeline can draw one line and open the brief. */
export function seamMessageMeta(payload: HandoffSeamPayload | undefined, fellBack = false) {
  if (!payload) return {};
  const { syncMode, decisionReason, intent, provenance, budget } = payload;
  return {
    handoff: {
      syncMode, decisionReason, intent, fromAgent: provenance.fromAgent, toAgent: provenance.toAgent,
      turnSeq: provenance.turnSeq, estimatedTokens: budget.estimatedTokens, ...(fellBack ? { fellBack } : {})
    }
  };
}

/**
 * The brief exactly as a turn's engine received it: the stored seam of that turn, or the
 * full brief it fell back to when the engine refused the saved session.
 */
export async function readSentHandoffBrief(input: {
  db: HubDatabase; hubDir: string; threadId: string; turnSeq: number; fellBack?: boolean;
}): Promise<{ markdown: string; seam: HandoffSeamPayload } | null> {
  const file = input.db.handoffs.eventFile(input.threadId, input.turnSeq);
  const dir = getThreadHandoffDir(input.hubDir, input.threadId);
  // The path comes from the hub's own table; it is still held to the thread's folder.
  if (!file || path.relative(dir, path.resolve(file)).startsWith("..")) return null;
  let stored: StoredHandoffSeam;
  try {
    stored = JSON.parse(await readFile(file, "utf8")) as StoredHandoffSeam;
  } catch {
    return null;
  }
  if (typeof stored.editableBriefMarkdown !== "string") return null;
  const { freshFallbackMarkdown, ...seam } = stored;
  return { markdown: input.fellBack && freshFallbackMarkdown ? freshFallbackMarkdown : seam.editableBriefMarkdown, seam };
}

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
  // Antigravity always starts fresh, so its cursor is never compared with Git.
  const canCheckAncestry = toAgent !== "antigravity" && intent !== "critique" && cursor?.cliSessionId === saved;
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
    lastError: suggestedIntent === "unstick" ? prior?.lastError : undefined,
    fileStates: (ids) => db.handoffs.sentFileStates(thread.id, ids)
  });
  // The turn file holds the last exchange in full, for a reply too long to carry whole.
  if (ledger.lastExchange && prior?.lastExchange?.pointer && prior.lastExchange.assistant === ledger.lastExchange.assistant) {
    ledger.lastExchange.pointer = prior.lastExchange.pointer;
  }
  const interveningTurns = cursor ? Math.max(0, turnSeq - cursor.lastSeenTurnSeq) : 0;
  // A resumed session knows the goal and every card answered before it last spoke. It has
  // not seen the answers to its own last card, or anything the other engines asked since.
  const seenAt = cursor?.lastSeenMessageId ? messages.findIndex((message) => message.id === cursor.lastSeenMessageId) : -1;
  const unseenCards = answeredCardGroups(seenAt >= 0 ? messages.slice(seenAt) : messages);
  // Files the resumed session never saw: those sent after it last spoke, to any engine.
  const unseenMessages = new Set((seenAt >= 0 ? messages.slice(seenAt + 1) : messages).map((message) => message.id));
  const unseenFiles = ledger.sentFiles?.filter((file) => unseenMessages.has(file.messageId)) ?? [];
  const deltaLedger: LivingHandoffLedger = {
    ...ledger, goal: "", sentFiles: unseenFiles, git: deltaGit.truth, recentTurns: ledger.recentTurns.slice(0, interveningTurns),
    pinnedDecisions: unseenCards.flat(), decisionGroups: unseenCards.map((cards) => cards.length),
    lastExchange: interveningTurns > 0 ? ledger.lastExchange : undefined,
    verification: ledger.verification.filter((receipt) => receipt.failed || receipt.turnSeq > (cursor?.lastSeenTurnSeq ?? 0))
  };
  const manifestPath = path.join(dir, "manifest.json");
  const evidencePath = path.join(dir, "turns", `handoff_${String(turnSeq + 1).padStart(4, "0")}.md`);
  const invalidations = invalidatedFiles.length ? invalidatedFiles.map((file) => `- ${JSON.stringify(file)}`) : ["None"];
  const invalidationSection = [INVALIDATED_FILES_HEADER, ...invalidations];
  // The whole delta as it would be sent with nothing left out: over the limit means a fresh start.
  const deltaPatchTokens = estimateHandoffTokens(renderDeltaPatch(
    { invalidatedFiles, ledger: deltaLedger }, intent, evidencePath, Number.POSITIVE_INFINITY
  ));
  const fitsInvalidationList = estimateHandoffTokens([
    ...invalidationSection, "", `Read the complete handoff evidence at ${evidencePath}.`
  ].join("\n")) <= DELTA_TOKEN_LIMIT;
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
  const compactedLead = !prior && thread.compactedSummary?.trim() && intent !== "critique"
    ? [["## Previous compacted handoff", thread.compactedSummary.trim()]] : [];
  if (compactedLead.length) completeSections.splice(1, 0, compactedLead[0]!);
  const generated = warm
    ? renderDeltaPatch({ invalidatedFiles: invalidated, ledger: deltaLedger }, intent, evidencePath)
    : renderLivingHandoffLedger(ledger, intent, evidencePath, { lead: compactedLead });
  const maxTokens = warm ? DELTA_TOKEN_LIMIT : BRIEF_TOKEN_LIMIT;
  const edited = override?.trim();
  // Keep routing-owned instructions even when the user replaces the rest of the brief.
  const editedHasInvalidations = edited?.startsWith(INVALIDATED_FILES_HEADER) &&
    invalidations.every((line) => edited.split("\n").includes(line));
  const editableBriefMarkdown = edited === undefined ? generated : [
    ...(warm && !editedHasInvalidations ? [INVALIDATED_FILES_HEADER, ...invalidations, ""] : []),
    ...(intent === "critique" && !edited.startsWith(CRITIQUE_HEADER) ? [CRITIQUE_HEADER, ""] : []),
    edited
  ].join("\n");
  // An edited brief may be as long as a fresh one, also on a warm return.
  if (estimateHandoffTokens(editableBriefMarkdown) > (edited === undefined ? maxTokens : BRIEF_TOKEN_LIMIT)) {
    throw new HandoffOverrideBudgetError(`The handoff brief and required instructions exceed ${BRIEF_TOKEN_LIMIT} estimated tokens`);
  }
  const payload: HandoffSeamPayload = {
    ...decision, cacheState: warm ? "warm_candidate" : "fresh",
    budget: { estimatedTokens: estimateHandoffTokens(editableBriefMarkdown), maxTokens },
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
  }
  const freshFallbackMarkdown = !warm ? undefined
    : edited ? editableBriefMarkdown : renderLivingHandoffLedger(ledger, intent, evidencePath, { lead: compactedLead });
  if (!input.preview) {
    const seamPath = path.join(dir, "turns", `handoff_${String(turnSeq + 1).padStart(4, "0")}.json`);
    const stored: StoredHandoffSeam = { ...payload, ...(freshFallbackMarkdown ? { freshFallbackMarkdown } : {}) };
    await writeHandoffFile(seamPath, JSON.stringify(stored, null, 2));
    db.handoffs.recordEvent(thread.id, payload, override !== undefined, seamPath);
  }
  return {
    dir, baseHead: cumulative.truth.head, conversationId: warm ? cursor?.cliSessionId : undefined, payload,
    ...(freshFallbackMarkdown ? { freshFallbackMarkdown } : {})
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
    ...evidence, fileStates: (ids) => db.handoffs.sentFileStates(thread.id, ids),
    pointers: [
      ...(cumulative.complete || cumulative.patch ? [patch] : []),
      ...(evidence.pointers?.filter((pointer) => pointer.path !== patch.path) ?? [])
    ]
  });
  if (turn) {
    const number = String(seq).padStart(4, "0");
    const turnPatch = turn.baseHead && turn.baseHead !== cumulative.truth.base
      ? await captureGitHandoff(cwd, turn.baseHead) : cumulative;
    // The whole exchange, so a brief that had to cut a long reply can point at all of it.
    const last = ledger.lastExchange;
    const turnFile = await writeHandoffPointer(dir, `turns/${number}_${turn.agent}.md`,
      [
        "# User request", last?.user, "# Assistant reply", last?.assistant,
        ...(ledger.lastError?.pointer ? ["# Failure evidence", ledger.lastError.pointer.path] : [])
      ].filter(Boolean).join("\n"), "the whole turn");
    if (last) last.pointer = turnFile.path;
    // Newest first, after the cumulative patch: this turn, then the turns and outputs before it.
    ledger.pointers.splice(cumulative.complete || cumulative.patch ? 1 : 0, 0, turnFile, ...(turnPatch.complete || turnPatch.patch
      ? [await writeHandoffPointer(dir, `patches/turn_${number}.diff`, turnPatch.patch, "Git patch from start-of-turn HEAD")] : []));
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
        estimatedCtxTokens: turn.contextTokens ?? 0,
        cacheTtlSec: warmWindowSec(turn.agent, turn.onUsageCredits),
        sessionCompacted: Boolean(turn.compacted)
      }
    : undefined;
  db.handoffs.save({
    threadId: thread.id, turnSeq: seq, ledger, markdown, tokenEstimate: estimateHandoffTokens(markdown),
    cursor, agent: turn?.agent
  });
  return markdown;
}
