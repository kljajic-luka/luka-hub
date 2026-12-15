/**
 * Home's one-tap commands (Calm slice 10c). Ids only: the hub builds the words. A network failure
 * is returned as `status: 0` (unknown), never as a refusal: the caller reconciles before acting.
 */
import { getSavedToken } from "../api.ts";
import type { HomeActionReply } from "../shared/types/homeActions.ts";

export interface HomeActionResponse {
  /** 0 when the request never got an answer: the outcome is unknown. */
  status: number;
  body: HomeActionReply;
}

async function post(path: string, body: Record<string, string>): Promise<HomeActionResponse> {
  const token = getSavedToken();
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body)
    });
    const parsed = (await res.json().catch(() => ({}))) as HomeActionReply;
    // A server error may come after the hub acted: as unknown as a lost answer.
    return { status: res.status >= 500 ? 0 : res.status, body: parsed };
  } catch {
    return { status: 0, body: {} };
  }
}

export function postHomeAnswer(body: {
  threadId: string;
  workspaceId: string;
  messageId: string;
  questionId: string;
  optionId: string;
  revision: string;
  clientSendId: string;
}): Promise<HomeActionResponse> {
  return post("/api/home/answer", body);
}

export function postHomeRetry(body: { threadId: string; workspaceId: string; failedMessageId: string; revision: string }): Promise<HomeActionResponse> {
  return post("/api/home/retry", body);
}
