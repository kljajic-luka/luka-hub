export interface DistillOfferThreadState {
  dismissedAtCount?: number;
  distilledAtCount?: number;
}

const STORAGE_KEY = "luka-hub-distill-offer-v1";

/**
 * Pure gate for the post-run Distill offer ("Save what we learned?"):
 * shown once per thread until new messages arrive, and suppressed when Distill
 * already ran on the latest messages.
 */
export function shouldOfferDistill(opts: {
  threadId: string | null | undefined;
  messageCount: number;
  hasAssistantMessage: boolean;
  isRunning: boolean;
  lastDistilledMessageCount?: number;
  dismissedMessageCount?: number;
}): boolean {
  if (!opts.threadId || opts.isRunning || !opts.hasAssistantMessage) return false;
  if (opts.messageCount <= 0) return false;
  if (
    typeof opts.lastDistilledMessageCount === "number" &&
    opts.lastDistilledMessageCount >= opts.messageCount
  ) {
    return false;
  }
  if (
    typeof opts.dismissedMessageCount === "number" &&
    opts.dismissedMessageCount >= opts.messageCount
  ) {
    return false;
  }
  return true;
}

function readAllState(): Record<string, DistillOfferThreadState> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, DistillOfferThreadState>)
      : {};
  } catch {
    return {};
  }
}

function writeAllState(map: Record<string, DistillOfferThreadState>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / privacy mode failures.
  }
}

export function readDistillOfferState(threadId: string | null | undefined): DistillOfferThreadState {
  if (!threadId) return {};
  return readAllState()[threadId] ?? {};
}

export function markDistillOfferDismissed(threadId: string, messageCount: number): void {
  if (!threadId) return;
  const all = readAllState();
  const prev = all[threadId] ?? {};
  all[threadId] = {
    ...prev,
    dismissedAtCount: Math.max(prev.dismissedAtCount ?? 0, messageCount)
  };
  writeAllState(all);
}

export function markThreadDistilled(threadId: string, messageCount: number): void {
  if (!threadId) return;
  const all = readAllState();
  const prev = all[threadId] ?? {};
  all[threadId] = {
    ...prev,
    distilledAtCount: Math.max(prev.distilledAtCount ?? 0, messageCount)
  };
  writeAllState(all);
}
