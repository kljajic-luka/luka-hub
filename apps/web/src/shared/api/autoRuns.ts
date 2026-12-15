import type { AutoRunFindingView, AutoRunState } from "../types/autoRunGlance.ts";
import type { AutoRunView } from "../types/autoRuns.ts";
import type { AutoRunCohortView, AutoRunJobPick, AutoRunOutcomeView, OutcomeVerdict } from "../types/autoRunStats.ts";
import { apiJson, buildHeaders } from "./client.ts";
import { readSseFrames, sleep, waitUntilVisible } from "./stream.ts";

// ---- Auto-run supervisor (ADR 0027) ----

export type AutoRunStateOrOff = AutoRunState | { enabled: false };

export async function fetchAutoRuns(): Promise<AutoRunStateOrOff> {
  return apiJson<AutoRunStateOrOff>("/api/auto-runs");
}

/**
 * Follows the supervisor's state stream, reconnecting after dropped connections and
 * waiting while the page is hidden (iOS suspends hidden web views). Each snapshot is
 * complete, so nothing has to be replayed. Resolves when `signal` aborts.
 */
/**
 * How the auto-run stream stands, for Home's freshness (Calm slice 10a): `live` once a snapshot
 * arrives, `off` when this hub has no auto-runs (404), `down` while it cannot be reached.
 */
export type AutoRunLink = "live" | "off" | "down";

export async function followAutoRuns(onState: (state: AutoRunState) => void, signal: AbortSignal, onLink?: (link: AutoRunLink) => void): Promise<void> {
  let failures = 0;
  while (!signal.aborted) {
    await waitUntilVisible(signal);
    if (signal.aborted) return;
    try {
      const res = await fetch("/api/auto-runs/stream", { headers: buildHeaders(), signal });
      if (res.status === 404 || res.status === 401) {
        // Off on this hub, or not signed in: check again much later.
        onLink?.(res.status === 404 ? "off" : "down");
        await sleep(60_000, signal);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      for await (const frame of readSseFrames(res, signal)) {
        failures = 0;
        if ((frame.type as string) === "state") {
          onState(frame.data as unknown as AutoRunState);
          onLink?.("live");
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    onLink?.("down");
    failures += 1;
    await sleep(Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)), signal);
  }
}

type WithState<T> = T & { state?: AutoRunState };

export async function stopAutoRun(id: string) {
  return apiJson<WithState<{ phase?: string; waits: boolean }>>(`/api/auto-runs/${encodeURIComponent(id)}/stop`, { method: "POST" });
}

export async function steerAutoRun(id: string, message: string, activeMs?: number) {
  return apiJson<WithState<{ mode: "live" | "resumed" }>>(`/api/auto-runs/${encodeURIComponent(id)}/steer`, {
    method: "POST",
    body: JSON.stringify({ message, ...(activeMs ? { activeMs } : {}) })
  });
}

export async function discardAutoRun(id: string, activeMs?: number) {
  return apiJson<WithState<{ ok: true }>>(`/api/auto-runs/${encodeURIComponent(id)}/discard`, {
    method: "POST",
    body: JSON.stringify(activeMs ? { activeMs } : {})
  });
}

export async function revertAutoRun(id: string, activeMs?: number) {
  return apiJson<WithState<{ status: "running" }>>(`/api/auto-runs/${encodeURIComponent(id)}/revert`, {
    method: "POST",
    body: JSON.stringify(activeMs ? { activeMs } : {})
  });
}

/** One run with its page; null when the hub does not know it. The state stream carries only two days. */
export async function fetchAutoRun(id: string): Promise<AutoRunView | null> {
  const res = await fetch(`/api/auto-runs/${encodeURIComponent(id)}`, { headers: buildHeaders(), cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { run: AutoRunView }).run;
}

/** Luka's decision on a pull request a run left for him (ADR 0065, row 7). */
export async function mergeAutoRun(id: string) {
  return apiJson<WithState<{ ok: true }>>(`/api/auto-runs/${encodeURIComponent(id)}/merge`, { method: "POST" });
}

export async function closeAutoRun(id: string) {
  return apiJson<WithState<{ ok: true }>>(`/api/auto-runs/${encodeURIComponent(id)}/close`, { method: "POST" });
}

/** What "Fix it in a thread" starts from; `threadId` when a thread has the job already. */
export async function fetchAutoRunFix(id: string) {
  return apiJson<{ workspaceId: string; title: string; draft: string; threadId?: string }>(`/api/auto-runs/${encodeURIComponent(id)}/fix`);
}

/** The thread has the job now: it leaves "Needs you". */
export async function handAutoRunToThread(id: string, threadId: string) {
  return apiJson<WithState<{ ok: true }>>(`/api/auto-runs/${encodeURIComponent(id)}/fix`, { method: "POST", body: JSON.stringify({ threadId }) });
}

/** More about a job, or "Still happens" with no words: it runs again and the next agent reads it. */
export async function addJobDetail(jobId: number, detail: { text?: string; runId?: string }) {
  return apiJson<WithState<{ finding: AutoRunFindingView }>>(`/api/findings/${jobId}/detail`, { method: "POST", body: JSON.stringify(detail) });
}

/** Pause: running jobs finish, nothing new starts. Resume lifts it (ADR 0065). */
export async function setAutoRunsPaused(paused: boolean) {
  return apiJson<WithState<{ paused: boolean }>>("/api/auto-runs/pause", { method: "PUT", body: JSON.stringify({ paused }) });
}

/** Luka accepts what the hub found by itself: those jobs start like his own (ADR 0065, decision 13). */
export async function approveQaFindings() {
  return apiJson<WithState<{ approved: AutoRunFindingView[] }>>("/api/findings/approve-qa", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
}

/** One job for Auto-runs, from the card's input (ADR 0065). `joined`: the same thing is already being worked on. */
export async function reportFriction(payload: {
  note: string;
  route: string;
  view?: string;
  width?: number;
  theme?: string;
  threadId?: string;
  messageId?: string;
  pick?: AutoRunJobPick;
  /** The finished run this one follows: the new job knows what that run did. */
  follows?: string;
}) {
  return apiJson<{ finding: AutoRunFindingView; created: boolean; joined?: boolean; message?: string }>("/api/findings/friction", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

/** Point-and-note (ADR 0048 A7): a note on one element becomes a finding tagged `craft`. */
export async function reportCraftNote(payload: {
  note: string;
  route: string;
  component: string;
  view?: string;
  width?: number;
  theme?: string;
  rect?: { x: number; y: number; width: number; height: number };
  image?: string;
}) {
  return apiJson<{ finding: AutoRunFindingView; created: boolean; screenshot: string | null }>("/api/findings/craft-note", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function declineFinding(id: number, reason = "") {
  return apiJson<WithState<{ finding: AutoRunFindingView }>>(`/api/findings/${id}/decline`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason })
  });
}

export async function requeueFinding(id: number) {
  return apiJson<WithState<{ finding: AutoRunFindingView }>>(`/api/findings/${id}/requeue`, { method: "POST" });
}

export async function submitFindingVerdict(
  findingId: number,
  payload: {
    verdict: OutcomeVerdict;
    runId?: string;
    reason?: string;
    via: "receipt" | "brief" | "override";
    partialReversal?: boolean;
    activeMs?: number;
  }
) {
  return apiJson<WithState<{ outcome: AutoRunOutcomeView; finding: AutoRunFindingView }>>(
    `/api/findings/${findingId}/verdict`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }
  );
}

export async function reportFindingExposure(payload: { route: string; surface?: string }): Promise<void> {
  await apiJson("/api/findings/exposure", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function fetchAutoRunOutcomes(): Promise<AutoRunCohortView | { enabled: false }> {
  return apiJson<AutoRunCohortView | { enabled: false }>("/api/auto-runs/outcomes");
}
