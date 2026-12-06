import type {
  AdrInput,
  AdrResult,
  IdeaEntry,
  IdeaInput,
  SessionSummary,
  TurnRecord
} from "../types.js";

export interface ContextStore {
  readRules(): Promise<string>;
  readState(): Promise<string>;
  writeState(summary: SessionSummary): Promise<string>;
  appendIdea(idea: IdeaInput): Promise<{ path: string; filename: string }>;
  listIdeas(): Promise<IdeaEntry[]>;
  addAdr(adr: AdrInput): Promise<AdrResult>;
  buildContextBundle(maxChars?: number): Promise<string>;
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
