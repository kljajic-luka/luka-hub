import type { LayeredContextStore, RoleCard } from "@luka-ai-hub/core";
import type { PreparedSentAttachments } from "../../attachments/send.js";
import type { ThreadBatonRecord } from "../../baton.js";
import type { MessageRecord, ThreadRecord, WorkspaceRecord } from "../../db.js";
import type { InteractiveQuestion } from "../../distill.js";
import type { LocalPersonaEngine } from "../../personaTurn.js";
import type { KickoffPlan } from "../../projects.js";
import type { ResearchService } from "../../research/service.js";
import type { PreparedMarks } from "../../runFiles/marks.js";
import type { RunExecutor } from "../../runs.js";
import type { PreparedTurn, TurnRouteDeps } from "../../turnRouteDeps.js";
import type { AttachmentRouteDeps } from "../attachments/index.js";
import type { HubServices } from "../hub/index.js";
import type { createQuotaWall } from "../threads/index.js";

/** A baton hop to a persona or a Grok persona (ADR 0041). */
interface BatonHop {
  thread: ThreadRecord;
  personaId: string;
  fromSpeaker: string;
  replyText: string;
  note: string | null;
  /** Replaces the handoff prompt (turn-card repair, ADR 0041). */
  promptOverride?: string;
}

/** The turn helpers that only the turn modules call on each other. */
interface TurnExtras {
  researchService: ResearchService | undefined;
  announceBudgetExhausted(thread: ThreadRecord, workspaceName: string, baton: ThreadBatonRecord): void;
  claimBatonTurn(
    hop: Pick<BatonHop, "thread" | "fromSpeaker" | "note">, nextHolder: string, status: "running" | "waiting_grok",
    workspaceName: () => string
  ): ThreadBatonRecord | null;
  dispatchBatonToGrok(opts: BatonHop): Promise<void>;
  dispatchBatonToPersona(opts: BatonHop & { engine: LocalPersonaEngine }): Promise<void>;
  pauseBaton(threadId: string, lastSpeaker: string, lastStopReason: string): void;
  onResearchReply(thread: ThreadRecord, messageId: string, agent: "claude" | "antigravity", text: string): Promise<void>;
  resolvePreviewDelivery: AttachmentRouteDeps["resolvePreviewDelivery"];
  resumeAfterReset: ReturnType<typeof createQuotaWall>["resumeAfterReset"];
  /**
   * One persona turn on a local engine (ADR 0041): the role card, the shared thread
   * state and a recent transcript, run read-only with no saved CLI session.
   */
  startPersonaRun(opts: {
    workspace: WorkspaceRecord;
    store: LayeredContextStore;
    thread: ThreadRecord | null;
    card: RoleCard;
    cards: RoleCard[];
    engine: LocalPersonaEngine;
    prompt: string;
    cwd?: string;
    priorMessages: MessageRecord[];
    baton: ThreadBatonRecord | null;
    reason: string;
    viaBaton: boolean;
    runId?: string;
    files?: PreparedSentAttachments;
    marks?: PreparedMarks;
  }): Promise<Omit<Extract<Awaited<ReturnType<TurnRouteDeps["startPersonaChatTurn"]>>, { duplicate: null }>, "duplicate">>;
  startResearchDecisionTurn(runId: string): Promise<"started" | "busy" | "skipped">;
  syncKickoffStateFromReply(opts: {
    workspace: WorkspaceRecord;
    store: LayeredContextStore;
    thread?: ThreadRecord | null;
    cleanedText: string;
    questions: InteractiveQuestion[];
    precomputedPlan?: KickoffPlan | null;
  }): Promise<string | null>;
  waitThenStartResearchDecisionTurn(runId: string, since: number): void;
}

/**
 * Everything a turn helper can reach (ADR 0070 A8): the hub's services, the helpers the route
 * modules take, and the ones only the turn modules share. Helpers are read from it when called,
 * so each factory can use one that a later factory adds.
 */
export type TurnEngine = HubServices & Omit<TurnRouteDeps, keyof HubServices> & TurnExtras;

/** What a coding agent's baton turn carries from its dispatch into the run. */
export interface CodingTurn extends PreparedTurn {
  opts: Parameters<TurnEngine["dispatchBatonToCodingAgent"]>[0];
  handoffPrompt: string;
}

export type RunCodingTurn = (turn: CodingTurn, ...run: Parameters<RunExecutor>) => Promise<void>;
