import type {
  AddDecisionResult,
  AdrEntry,
  AdrInput,
  AdrResult,
  ContextBundleResult,
  CreateDecisionInput,
  CreateLessonInput,
  DecisionRecord,
  DecisionStatus,
  IdeaEntry,
  IdeaInput,
  LessonRecord,
  PersonaEntry,
  SessionSummary,
  TurnRecord,
  WorkspaceContextSummary
} from "../types.js";

export interface ContextStore {
  readRules(): Promise<string>;
  readProfile?(): Promise<string>;
  readState(): Promise<string>;
  writeState(summary: SessionSummary): Promise<string>;
  appendIdea(idea: IdeaInput): Promise<{ path: string; filename: string }>;
  listIdeas(): Promise<IdeaEntry[]>;
  addAdr(adr: AdrInput): Promise<AdrResult>;
  listAdrs?(): Promise<AdrEntry[]>;
  addDecision?(input: CreateDecisionInput): Promise<AddDecisionResult>;
  listDecisions?(opts?: { status?: DecisionStatus | "all"; topic?: string }): Promise<DecisionRecord[]>;
  getDecisionHistory?(topicOrSlug: string): Promise<DecisionRecord[]>;
  addLesson?(input: CreateLessonInput): Promise<LessonRecord>;
  listLessons?(): Promise<LessonRecord[]>;
  listPersonas?(): Promise<PersonaEntry[]>;
  buildContextBundle(maxChars?: number): Promise<string>;
  buildContextBundleWithMeta?(maxChars?: number): Promise<ContextBundleResult>;
  getSummary?(): Promise<WorkspaceContextSummary>;
  recordTurn?(turn: TurnRecord): Promise<void>;
}

/**
 * Updates STATE.md at the end of a session and optionally records an ADR.
 */
export async function endSession(
  store: ContextStore,
  summary: SessionSummary,
  adr?: AdrInput
): Promise<{ state: string; adr?: AdrResult }> {
  const state = await store.writeState(summary);
  const createdAdr = adr ? await store.addAdr(adr) : undefined;
  return { state, adr: createdAdr };
}
