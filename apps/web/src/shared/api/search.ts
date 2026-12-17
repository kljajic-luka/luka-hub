import { apiJson } from "./client.ts";

/** The best passage of one thread for a search (hub: `apps/server/src/infra/db/messageSearch.ts`). */
export interface MessageSearchHit {
  threadId: string;
  workspaceId: string;
  messageId: string;
  /** Paragraph index in the message; with the id, a stable address for the passage. */
  passage: number;
  passageId: string;
  role: "user" | "assistant";
  snippet: string;
  /** `[start, end)` of each matched word in `snippet`. */
  ranges: Array<[number, number]>;
  matches: number;
  createdAt: string;
}

export interface MessageSearchResult {
  terms: string[];
  hits: MessageSearchHit[];
  /** False when more messages matched than one search reads. */
  complete: boolean;
}

/** Local search in the hub's own index (ADR 0075 F29): no model, nothing logged, never in a URL. */
export function searchMessages(query: string, opts: { workspaceId?: string; signal?: AbortSignal } = {}): Promise<MessageSearchResult> {
  return apiJson<MessageSearchResult>("/api/search/messages", {
    method: "POST",
    body: JSON.stringify({ query, ...(opts.workspaceId ? { workspaceId: opts.workspaceId } : {}) }),
    signal: opts.signal
  });
}
