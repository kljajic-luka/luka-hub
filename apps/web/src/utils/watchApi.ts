import { hubCall } from "./hubCall.ts";

export interface WatchReading {
  subject: string;
  lastSeenAt: string;
  data: {
    repo: string;
    headSha?: string;
    number?: number;
    runId?: number;
    title?: string;
    workflow?: string;
    checks?: string;
    state?: string;
    conclusion?: string;
    status?: string;
  };
}

export async function fetchWatchReviews() {
  const { status, body } = await hubCall<{ enabled: boolean; latest?: { prs: WatchReading[]; ci: WatchReading[] } }>("/api/watch/status");
  if (status !== 200 || typeof body.enabled !== "boolean") throw new Error("Watch service unavailable");
  return body;
}
