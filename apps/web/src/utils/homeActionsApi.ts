/**
 * Home's one-tap commands (Calm slice 10c). Ids only: the hub builds the words. A network failure
 * is returned as `status: 0` (unknown), never as a refusal: the caller reconciles before acting.
 */
import type { HomeActionReply } from "../shared/types/homeActions.ts";
import { hubCall, type HubResponse } from "./hubCall.ts";

export type HomeActionResponse = HubResponse<HomeActionReply>;

const post = (path: string, body: Record<string, string>): Promise<HomeActionResponse> => hubCall<HomeActionReply>(path, body);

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
