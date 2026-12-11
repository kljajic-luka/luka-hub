import { useState } from "react";
import { Loader2, ShieldAlert, ShieldCheck, ShieldX, X } from "lucide-react";
import type { ClaudeGuardState } from "../api.ts";

/**
 * Claude guard strip above the composer (ADR 0051 A04, ADR 0052 T05). A repo's new hooks and
 * MCP servers are off in hub turns until Luka picks Allow or Block once; a sign-in alarm
 * stays until he dismisses it or it clears.
 */
export function ClaudeGuardBanner({
  state,
  busyRepo,
  dismissedAlarms,
  onDecide,
  onDismissAlarm
}: {
  state: ClaudeGuardState;
  busyRepo: string | null;
  dismissedAlarms: readonly string[];
  onDecide: (repo: string, decision: "allow" | "block") => void;
  onDismissAlarm: (key: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const alarms = state.alarms.filter((a) => !dismissedAlarms.includes(claudeAlarmKey(a)));
  if (alarms.length === 0 && state.pending.length === 0) return null;
  return (
    <div className="mb-2 flex flex-col gap-1.5">
      {alarms.map((a) => (
        <div
          key={claudeAlarmKey(a)}
          role="alert"
          className="flex items-start gap-2 rounded-lg bg-surface-raised px-3 py-1.5 text-meta text-fg-2 hairline anim-rise"
        >
          <span className={`dot mt-1.5 ${a.keptSignIn ? "bg-attention" : "bg-danger"}`} />
          <span className="min-w-0 flex-1">
            <span className="text-fg">{a.line}.</span> <span className="text-fg-3">{a.detail}</span>
          </span>
          <button
            type="button"
            aria-label="Dismiss Claude sign-in alarm"
            onClick={() => onDismissAlarm(claudeAlarmKey(a))}
            className="btn-icon btn-icon-sm !h-6 !w-6"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ))}
      {state.pending.map((p) => {
        const hooks = p.items.filter((i) => i.kind === "hook").length;
        const servers = p.items.length - hooks;
        const what = [hooks ? plural(hooks, "hook") : "", servers ? plural(servers, "MCP server") : ""].filter(Boolean).join(" and ");
        const busy = busyRepo === p.repo;
        return (
          <div key={p.repo} role="status" className="rounded-lg bg-surface-raised px-3 py-1.5 text-meta text-fg-2 hairline anim-rise">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="flex min-w-0 items-center gap-2">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-attention" />
                <span className="truncate">
                  <span className="text-fg">{p.repoName}</span> has {what} the hub hasn't approved.
                  <span className="text-fg-3"> They stay off in Claude turns until you choose.</span>
                </span>
              </span>
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost !h-6 !px-2 !text-caption"
                  aria-expanded={open === p.repo}
                  onClick={() => setOpen(open === p.repo ? null : p.repo)}
                >
                  {open === p.repo ? "Hide" : "Show"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDecide(p.repo, "block")}
                  title="Keep them off in hub turns"
                  className="btn btn-sm !h-6 !px-2.5 !text-caption"
                >
                  {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldX className="h-3 w-3" />}
                  Block
                  <span className="rounded-full bg-surface-selected px-1.5 text-caption text-fg-2">Recommended</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDecide(p.repo, "allow")}
                  title="Run them in hub turns from now on"
                  className="btn btn-sm btn-ghost !h-6 !px-2.5 !text-caption"
                >
                  <ShieldCheck className="h-3 w-3" />
                  Allow
                </button>
              </div>
            </div>
            {open === p.repo && (
              <ul className="mt-1.5 flex flex-col gap-1 border-t border-hairline pt-1.5">
                {p.items.map((i) => (
                  <li key={i.id} className="min-w-0">
                    <span className="text-fg">{i.kind === "hook" ? `Hook ${i.name}` : `MCP server ${i.name}`}</span>
                    <span className="text-fg-3"> · {i.file}</span>
                    <code className="mt-0.5 block truncate font-mono text-caption text-fg-3" title={i.detail}>
                      {i.detail}
                    </code>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function claudeAlarmKey(a: { kind: string; at: string }): string {
  return `${a.kind}@${a.at}`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
