import { CircleAlert, CircleCheck, ExternalLink, GitPullRequest, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchLessonCheck, fetchReviewItems } from "../api.ts";
import type { CheckBuildState, ReviewItemRecord } from "../types.ts";

/** How often an open sheet asks the hub about checks still on their way (zero quota: git and gh). */
const POLL_MS = 20_000;

const LABEL: Record<CheckBuildState["status"], string> = {
  building: "Building",
  "pr-open": "PR open",
  "owner-review": "Owner review",
  merged: "Merged",
  "needs-you": "Needs you"
};

function buildOf(item: ReviewItemRecord): CheckBuildState | null {
  const b = item.payload.checkBuild as CheckBuildState | undefined;
  return b && typeof b === "object" && typeof b.threadId === "string" ? b : null;
}

/**
 * Checks Luka approved from a retro card (ADR 0072), one chip each: building, PR open, merged or
 * needs you. While the sheet is open it asks the hub for the ones still on their way.
 */
export function CheckBuildChips({
  workspaceId,
  threadId,
  refreshKey
}: {
  workspaceId?: string;
  threadId: string | null;
  /** Bumped after a new build starts, so its chip shows at once. */
  refreshKey: number;
}) {
  const [items, setItems] = useState<ReviewItemRecord[]>([]);

  useEffect(() => {
    let alive = true;
    void fetchReviewItems({ workspaceId, threadId: threadId ?? undefined, status: "approved" })
      .then((all) => {
        if (alive) setItems(all.filter((i) => buildOf(i)));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [workspaceId, threadId, refreshKey]);

  const pending = items.filter((i) => buildOf(i)?.status !== "merged").map((i) => i.id).join(",");
  useEffect(() => {
    if (!pending) return;
    let alive = true;
    const tick = async () => {
      const fresh = await Promise.all(pending.split(",").map((id) => fetchLessonCheck(id).then((r) => r.item, () => null)));
      if (!alive) return;
      setItems((prev) => prev.map((i) => fresh.find((f) => f?.id === i.id) ?? i));
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [pending]);

  if (items.length === 0) return null;
  return (
    <section aria-label="Checks being added" className="flex flex-wrap gap-1.5">
      {items.map((item) => {
        const build = buildOf(item)!;
        const Icon =
          build.status === "merged" ? CircleCheck : build.status === "needs-you" ? CircleAlert : (build.status === "pr-open" || build.status === "owner-review") ? GitPullRequest : Loader2;
        const tone = build.status === "needs-you" ? "text-danger-fg" : build.status === "merged" ? "text-success-fg" : "text-fg-2";
        const body = (
          <>
            <Icon className={`h-3.5 w-3.5 shrink-0 ${tone} ${build.status === "building" ? "animate-spin" : ""}`} aria-hidden />
            <span className="font-medium">{LABEL[build.status]}</span>
            {build.prNumber && <span className="text-fg-3">#{build.prNumber}</span>}
            <span className="min-w-0 truncate text-fg-3">· {item.title}</span>
            {build.prUrl && <ExternalLink className="h-3 w-3 shrink-0 text-fg-3" aria-hidden />}
          </>
        );
        const className = "hit-44 inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface-selected px-2.5 py-1 text-caption text-fg";
        return build.prUrl ? (
          <a key={item.id} href={build.prUrl} target="_blank" rel="noreferrer" title={build.reason ?? item.title} className={`${className} hover:bg-surface-hover`}>
            {body}
          </a>
        ) : (
          <span key={item.id} title={build.reason ?? item.title} className={className}>
            {body}
          </span>
        );
      })}
    </section>
  );
}
