import type { ProofNeeds, ProofView } from "../types/proof.ts";
import { apiJson } from "./client.ts";

const at = (threadId: string) => `/api/threads/${encodeURIComponent(threadId)}/proof`;
/** A question older than this is a dead connection. */
const DEADLINE_MS = 20_000;
/** Stop answers once nothing of the check runs any more. */
const STOP_MS = 60_000;
const post = (body: object, ms = DEADLINE_MS) => ({ method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });

/** `log` asks for the end of the output too. */
export const fetchProof = (threadId: string, log: boolean) =>
  apiJson<ProofView>(`${at(threadId)}${log ? "?log=1" : ""}`, { signal: AbortSignal.timeout(DEADLINE_MS) });
/** Without a command: the one he confirmed. */
export const runProof = (threadId: string, opts: { command?: string; confirmed?: boolean }) =>
  apiJson<ProofView | ProofNeeds>(`${at(threadId)}/run`, post(opts));
export const stopProof = (threadId: string) => apiJson<ProofView>(`${at(threadId)}/stop`, post({}, STOP_MS));
export const confirmProof = (threadId: string, runId: string) => apiJson<ProofView>(`${at(threadId)}/confirm`, post({ runId }));
