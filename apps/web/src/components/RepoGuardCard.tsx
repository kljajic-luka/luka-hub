import { ShieldAlert } from "lucide-react";
import { useState } from "react";
import { decideRepoGuard } from "../api.ts";
import type { RepoGuardCardData } from "../types.ts";

interface RepoGuardCardProps {
  messageId: string;
  text: string;
  card: RepoGuardCardData;
  decisions?: Record<string, "allow" | "block">;
}

/**
 * The repo preflight (ADR 0051 decision 4): a repo's own Claude hooks and `.mcp.json` servers
 * the hub has not seen. They stay off for hub turns until Luka allows them; he decides each
 * one once, here.
 */
export function RepoGuardCard({ messageId, text, card, decisions }: RepoGuardCardProps) {
  const [local, setLocal] = useState<Record<string, "allow" | "block">>(decisions ?? {});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (itemId: string, decision: "allow" | "block") => {
    setBusyId(itemId);
    setError(null);
    try {
      await decideRepoGuard(messageId, itemId, decision);
      setLocal((prev) => ({ ...prev, [itemId]: decision }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The hub did not save that. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div data-craft="repo-guard-card" className="my-2 rounded-lg bg-surface-raised px-4 py-3 hairline">
      <div className="flex items-start gap-2.5">
        <ShieldAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-attention" />
        <p className="text-ui text-fg">{text}</p>
      </div>
      <ul className="mt-3 space-y-2.5">
        {card.items.map((item) => {
          const decided = local[item.id];
          return (
            <li key={item.id} className="rounded-md bg-surface-canvas px-3 py-2 hairline">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ui font-semibold text-fg">
                  {item.kind === "hooks" ? "Hooks" : `MCP server ${item.name}`}
                  <span className="ml-1.5 font-normal text-meta text-fg-3">{item.files.join(", ")}</span>
                </span>
                {decided ? (
                  <span className={`text-meta font-medium ${decided === "allow" ? "text-success-fg" : "text-fg-3"}`}>
                    {decided === "allow" ? "Allowed" : "Blocked"}
                  </span>
                ) : (
                  <span className="flex gap-1.5">
                    {(["allow", "block"] as const).map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void decide(item.id, choice)}
                        className={`hit-44 rounded-full px-3 py-1 text-meta font-medium press hairline disabled:opacity-50 ${
                          choice === "allow" ? "bg-accent-tint text-fg hover:bg-surface-hover" : "text-fg-3 hover:bg-surface-hover hover:text-fg"
                        }`}
                      >
                        {choice === "allow" ? "Allow" : "Block"}
                      </button>
                    ))}
                  </span>
                )}
              </div>
              <ul className="mt-1.5 space-y-0.5">
                {item.lines.map((line, i) => (
                  <li key={i} className="truncate font-mono text-meta text-fg-3" title={line}>
                    {line}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
      {card.items.some((i) => i.kind === "mcp") && (
        <p className="mt-2.5 text-meta text-fg-3">
          While a server here is off, Claude Code also leaves your claude.ai connectors out of turns in this repo.
        </p>
      )}
      {error && <p className="mt-2 text-meta text-danger-fg">{error}</p>}
    </div>
  );
}
