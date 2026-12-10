import type { MessageMetadata, TurnCardAct } from "../types.ts";
import { formatBatonSpeakerLabel } from "./BatonStrip.tsx";

type TurnCard = NonNullable<MessageMetadata["baton"]>;

const ACT_LABELS: Record<TurnCardAct, string> = {
  propose: "Proposes",
  critique: "Critiques",
  approve: "Approves",
  ask_luka: "Asks Luka",
  handoff: "Hands off",
  done: "Done"
};

function formatNextLabel(next: string): string {
  if (next === "luka" || next === "none") return "Luka";
  if (next === "session") return "session";
  return formatBatonSpeakerLabel(next);
}

/** One-line chip text for a turn card (ADR 0041); ADR 0040 blocks keep "Baton → X". */
export function formatTurnCardChip(card: TurnCard): string {
  const target = formatNextLabel(card.next);
  if (!card.act) return `Baton → ${target}`;
  const parts = [ACT_LABELS[card.act]];
  if (typeof card.confidence === "number") parts.push(`${Math.round(card.confidence * 100)}%`);
  const head = parts.join(" · ");
  if (card.act === "ask_luka" || (card.act === "done" && target === "Luka")) return head;
  return `${head} → ${target}`;
}

/** Tooltip lines: note, artifacts and pending state ops. */
export function formatTurnCardTitle(card: TurnCard): string | undefined {
  const lines: string[] = [];
  if (card.note) lines.push(card.note);
  if (card.artifacts && card.artifacts.length > 0) lines.push(`Artifacts: ${card.artifacts.join(", ")}`);
  if (card.stateOps && card.stateOps.length > 0) {
    lines.push(
      `State: ${card.stateOps
        .map((op) => `${op.op}${op.text ? ` "${op.text}"` : op.steps ? ` (${op.steps.length} steps)` : ""}`)
        .join("; ")}`
    );
  }
  if (typeof card.turnsLeft === "number") lines.push(`Turns left: ${card.turnsLeft}`);
  return lines.length > 0 ? lines.join("\n") : undefined;
}

export function TurnCardChip({ card }: { card: TurnCard }) {
  return (
    <span
      title={formatTurnCardTitle(card)}
      data-testid="turn-card-chip"
      className="inline-flex shrink-0 items-center rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)] hairline"
    >
      {formatTurnCardChip(card)}
    </span>
  );
}
