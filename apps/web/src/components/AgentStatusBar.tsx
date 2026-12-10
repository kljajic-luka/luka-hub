import * as Popover from "@radix-ui/react-popover";
import { ArrowRightLeft, Check, ChevronDown, GitBranch, Lock, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { AgentIcon } from "./AgentIcon.tsx";
import { AgyAccountBadge, MiniUsage, activeAgyAccountLabel } from "./AccountControls.tsx";
import type {
  AccountAgentId,
  AccountSnapshot,
  AgentTelemetry,
  ContextBudgetMeta,
  EffortLevel,
  PersonaEngine,
  PersonaInfo,
  PersonalToolsSnapshot,
  ThreadMode,
  WorkspaceKind
} from "../types.ts";
import {
  formatChars,
  getAgentVisual,
  getHonestTone,
  getToolDotClass,
  toneDotClass
} from "../utils/format.ts";
import { PERSONA_AGENT, PERSONA_ENGINE_OPTIONS, isPersonaSelection } from "../utils/personas.ts";

interface AgentStatusBarProps {
  selectedAgent: string;
  selectedPersona: string;
  personas: PersonaInfo[];
  /** Where this thread's persona turns run. Null = the fast local default. */
  personaEngine: PersonaEngine | null;
  onPickPersonaEngine: (engine: PersonaEngine | null) => void;
  agents: AgentTelemetry[];
  contextBudget: ContextBudgetMeta | null;
  tools: PersonalToolsSnapshot | null;
  mode: ThreadMode;
  /** Hub policy: always Edit with full permissions, so no Ask/Edit toggle. */
  alwaysEdit?: boolean;
  workspaceKind: WorkspaceKind;
  worktreeBranch: string | null;
  pendingGrokCount: number;
  hasLastAssistantMessage: boolean;
  onSelectAgent: (agentId: string) => void;
  onSelectPersona: (personaId: string) => void;
  onToggleMode: (nextMode: ThreadMode) => void;
  onQuickHandoff: (targetAgent: string) => void;
  onOpenWorktreeDiff: () => void;
  /** Subscription usage per account, shown under each agent in the menu. */
  accounts?: AccountSnapshot[];
  /** Model + thinking pickers for the selected agent, right after the agent chip. */
  pickers?: ReactNode;
  /** Inline flat model/thinking selectors on mobile instead of nested popovers. */
  onPickModel?: (agent: AccountAgentId, model: string) => void;
  onPickEffort?: (agent: AccountAgentId, effort: EffortLevel) => void;
  /**
   * Phone only (below `sm`): the chip shows this "model · thinking" label instead of
   * the agent name, and the pickers move into the agent sheet (ADR 0021).
   */
  compactLabel?: string | null;
}

const AGENT_ORDER = ["claude", "antigravity", "grok"] as const;

/**
 * Composer controls: one agent chip (with a calm health dot) that opens the
 * agent/decision popover, plus the Ask/Edit control. Everything else
 * (per-agent status, unavailableReason, handoff, context, host tools) lives
 * in the popover.
 */
export function AgentStatusBar({
  selectedAgent,
  selectedPersona,
  personas,
  personaEngine,
  onPickPersonaEngine,
  agents,
  contextBudget,
  tools,
  mode,
  alwaysEdit = false,
  workspaceKind,
  worktreeBranch,
  pendingGrokCount,
  hasLastAssistantMessage,
  onSelectAgent,
  onSelectPersona,
  onToggleMode,
  onQuickHandoff,
  onOpenWorktreeDiff,
  accounts = [],
  pickers,
  onPickModel,
  onPickEffort,
  compactLabel
}: AgentStatusBarProps) {
  const grokChipLabel = (selectedPersona || "pm").toUpperCase();
  const isEditLocked = workspaceKind === "brain";

  const activeAgentTelemetry = agents.find((a) => a.id === selectedAgent);
  const activeAgentConstrained =
    activeAgentTelemetry &&
    (activeAgentTelemetry.lastStatus === "rate_limited" ||
      activeAgentTelemetry.lastStatus === "error" ||
      !activeAgentTelemetry.available);
  const recommendedFallback =
    activeAgentTelemetry?.suggestedHandoffTo ||
    (selectedAgent === "antigravity" ? "claude" : "antigravity");

  const activeTone = activeAgentTelemetry
    ? getHonestTone(activeAgentTelemetry.statusLabel, activeAgentTelemetry.available)
    : "ok";
  const visual = getAgentVisual(selectedAgent);
  const agyAccount = activeAgyAccountLabel(accounts);
  const engineLabel =
    PERSONA_ENGINE_OPTIONS.find((option) => option.id === personaEngine)?.label ?? "Fast";
  const chipLabel =
    selectedAgent === "grok"
      ? `Grok · ${grokChipLabel}`
      : selectedAgent === PERSONA_AGENT
        ? `@${selectedPersona} · ${engineLabel}`
        : visual.shortName;
  const modeLabel = mode === "edit" ? "Edit" : "Ask";

  // Grok Bot is off unless the server registers it (HUB_GROK_BOT=on).
  const rows = AGENT_ORDER.map((id) => ({
    id,
    visual: getAgentVisual(id),
    telemetry: agents.find((a) => a.id === id)
  })).filter((row) => row.id !== "grok" || row.telemetry);
  const modeControl = !alwaysEdit && (
    <div
      className="segmented shrink-0"
      role="radiogroup"
      aria-label="Thread mode"
      title={
        isEditLocked
          ? "Global Brain is Markdown-only, so it stays in Ask. Repos support Edit in an isolated worktree."
          : "Ask is read-only. Edit lets the agent work inside this thread's isolated git worktree."
      }
    >
      <button
        type="button"
        role="radio"
        aria-checked={mode === "ask"}
        data-active={mode === "ask" ? "true" : undefined}
        onClick={() => onToggleMode("ask")}
      >
        Ask
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={mode === "edit"}
        disabled={isEditLocked}
        data-accent={mode === "edit" ? "true" : undefined}
        onClick={() => onToggleMode("edit")}
      >
        {isEditLocked && <Lock className="h-3 w-3" />}
        Edit
      </button>
    </div>
  );

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Popover.Root>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={`Agent: ${chipLabel}${pendingGrokCount ? `, ${pendingGrokCount} waiting` : ""}${modeControl && !isEditLocked ? `, ${modeLabel} mode` : ""}. Open agent status`}
            className="hit-44 inline-flex h-8 min-w-0 items-center gap-1.5 rounded-[10px] px-2 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)] sm:gap-2 sm:px-2.5"
          >
            <AgentIcon agentId={selectedAgent} size={18} />
            <span className={`dot shrink-0 ${toneDotClass(activeTone)}`} />
            {compactLabel ? (
              <>
                <span className="max-w-[54vw] truncate sm:hidden">{compactLabel}</span>
                <span className="hidden truncate sm:inline">{chipLabel}</span>
              </>
            ) : (
              <span className="truncate">{chipLabel}</span>
            )}
            {selectedAgent === "antigravity" && agyAccount && (
              <span className={compactLabel ? "hidden sm:inline-flex" : "inline-flex"}>
                <AgyAccountBadge label={agyAccount} active />
              </span>
            )}
            {pendingGrokCount > 0 && (
              <span className="shrink-0 text-[11.5px] font-normal text-[var(--text-muted)]">
                · {pendingGrokCount}<span className="max-[420px]:hidden"> waiting</span>
              </span>
            )}
            {modeControl && !isEditLocked && (
              <span className="hidden shrink-0 rounded-md bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] max-[420px]:inline">
                {modeLabel}
              </span>
            )}
            {compactLabel && <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] sm:hidden" />}
            <ChevronDown className="hidden h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] sm:block" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="top"
            align="start"
            sideOffset={10}
            collisionPadding={12}
            className="menu anim-pop max-h-[min(78vh,40rem)] w-[min(22rem,calc(100vw-16px))] overflow-y-auto p-1.5"
          >
            {modeControl && (
              <div className="hidden items-center justify-between gap-2 px-2.5 pb-1 pt-1 max-[420px]:flex">
                <span className="text-[12px] text-[var(--text-muted)]">Thread mode</span>
                {modeControl}
              </div>
            )}
            {(() => {
              const activeSnap =
                selectedAgent === "claude" || selectedAgent === "antigravity"
                  ? accounts.find((a) => a.agent === selectedAgent)
                  : undefined;
              if (activeSnap && onPickModel && onPickEffort) {
                const currentModel = activeSnap.models.find((m) => m.id === activeSnap.selection.model);
                const efforts = currentModel?.efforts ?? [];
                return (
                  <div className="sm:hidden">
                    <div className="menu-label">Model &amp; thinking</div>
                    <div className="space-y-1.5 px-2 pb-2">
                      <div className="flex flex-wrap gap-1">
                        {activeSnap.models.map((m) => {
                          const active = m.id === activeSnap.selection.model;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => onPickModel(activeSnap.agent, m.id)}
                              className={`min-h-[34px] rounded-lg px-2.5 text-[12px] font-medium transition-colors ${
                                active
                                  ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                                  : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                              }`}
                            >
                              {m.label}
                            </button>
                          );
                        })}
                      </div>
                      {efforts.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {efforts.map((eff) => {
                            const active = eff === activeSnap.selection.effort;
                            return (
                              <button
                                key={eff}
                                type="button"
                                onClick={() => onPickEffort(activeSnap.agent, eff)}
                                className={`min-h-[30px] rounded-md px-2 text-[11.5px] font-medium capitalize transition-colors ${
                                  active
                                    ? "bg-[var(--accent-soft)] text-[var(--accent-fg)]"
                                    : "bg-[var(--bg-card)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                                }`}
                              >
                                {eff}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div className="menu-sep" />
                  </div>
                );
              }
              return pickers ? (
                <div className="sm:hidden">
                  <div className="menu-label">Model &amp; thinking</div>
                  <div className="flex flex-wrap items-center gap-1 px-1 pb-1">{pickers}</div>
                  <div className="menu-sep" />
                </div>
              ) : null;
            })()}
            <div className="menu-label">Agents</div>
            {rows.map(({ id, visual: v, telemetry: t }) => {
              const tone = t ? getHonestTone(t.statusLabel, t.available) : "ok";
              const unavailable = t && !t.available;
              const hint = (unavailable && t?.unavailableReason) || t?.lastHint || v.roleHint;
              const isSelected = selectedAgent === id;
              const canQuickHandoff =
                hasLastAssistantMessage && id !== selectedAgent && (t?.available ?? true);
              return (
                <div key={id}>
                  <div className="menu-item !items-start" data-active={isSelected ? "true" : undefined}>
                    <button
                      type="button"
                      onClick={() => onSelectAgent(id)}
                      className="flex min-h-[44px] min-w-0 flex-1 items-start gap-2.5 text-left sm:min-h-0"
                    >
                      <AgentIcon agentId={id} size={22} className="mt-px" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="font-medium">{t?.displayName ?? v.shortName}</span>
                          {id === "antigravity" && agyAccount && <AgyAccountBadge label={agyAccount} />}
                          <span className={`dot ${toneDotClass(tone)}`} />
                          <span className="text-[12px] text-[var(--text-muted)]">
                            {t?.statusLabel ?? "Ready"}
                          </span>
                        </span>
                        <span
                          className={`mt-0.5 block text-[12px] leading-snug ${
                            unavailable && t?.unavailableReason
                              ? "text-[var(--status-warn)]"
                              : "text-[var(--text-muted)]"
                          }`}
                        >
                          {hint}
                        </span>
                        {(id === "claude" || id === "antigravity") && (
                          <MiniUsage snap={accounts.find((a) => a.agent === id)} />
                        )}
                        {t && t.turns > 0 && (
                          <span className="mt-0.5 block text-[11.5px] text-[var(--text-subtle)]">
                            {t.turns} {t.turns === 1 ? "turn" : "turns"} this workspace
                          </span>
                        )}
                      </span>
                      {isSelected && <Check className="mt-0.5 h-4 w-4 shrink-0 !text-[var(--text-primary)]" />}
                    </button>
                    {canQuickHandoff && (
                      <button
                        type="button"
                        onClick={() => onQuickHandoff(id)}
                        className="btn btn-sm hit-44 shrink-0 !h-7 !px-2 !text-[12px]"
                        title={`Hand the last answer to ${v.shortName}`}
                      >
                        <ArrowRightLeft className="h-3 w-3" />
                        Hand off
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {personas.length > 0 && (
              <div className="px-1 pb-1">
                <div className="menu-sep" />
                <div className="menu-label">Personas</div>
                <div className="flex flex-wrap gap-1 px-1.5">
                  {personas.map((p) => {
                    const active = isPersonaSelection(selectedAgent) && selectedPersona === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={active}
                        title={`${p.name}: ${p.role}`}
                        onClick={() => {
                          onSelectPersona(p.id);
                          onSelectAgent(PERSONA_AGENT);
                        }}
                        className={`hit-44 h-7 rounded-lg px-2.5 text-[12px] font-medium transition-colors ${
                          active
                            ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                            : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {p.handle}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1 px-1.5">
                  <span className="mr-1 text-[12px] text-[var(--text-muted)]">Runs on</span>
                  <div role="radiogroup" aria-label="Persona engine for this thread" className="contents">
                    {PERSONA_ENGINE_OPTIONS.filter(
                      (option) => option.id !== "grok" || agents.some((a) => a.id === "grok")
                    ).map((option) => {
                      const active = option.id === personaEngine;
                      const offline =
                        option.id !== null &&
                        agents.find((a) => a.id === option.id)?.available === false;
                      return (
                        <button
                          key={option.label}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={offline && !active}
                          title={offline ? `${option.label} is unavailable` : option.title}
                          onClick={() => onPickPersonaEngine(option.id)}
                          className={`hit-44 h-7 rounded-md px-2 text-[11.5px] font-medium transition-colors disabled:opacity-40 ${
                            active
                              ? "bg-[var(--accent-soft)] text-[var(--accent-fg)]"
                              : "bg-[var(--bg-card)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                          }`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeAgentConstrained && hasLastAssistantMessage && (
              <div className="mx-1 mt-1.5 flex items-center justify-between gap-2 rounded-[10px] bg-[var(--bg-card)] px-3 py-2 text-[12.5px]">
                <span className="text-[var(--text-secondary)]">
                  {activeAgentTelemetry?.displayName} is {activeAgentTelemetry?.statusLabel.toLowerCase()}.
                </span>
                <button
                  type="button"
                  onClick={() => onQuickHandoff(recommendedFallback)}
                  className="btn btn-primary btn-sm min-h-[44px] sm:min-h-0 sm:!h-7"
                >
                  Hand off to {getAgentVisual(recommendedFallback).shortName}
                </button>
              </div>
            )}

            <div className="menu-sep" />
            <div className="space-y-1.5 px-2.5 pb-1.5 pt-0.5 text-[12px] text-[var(--text-muted)]">
              {alwaysEdit && (
                <div
                  className="flex items-center justify-between gap-2"
                  title={
                    workspaceKind === "brain"
                      ? "Full access: agents edit the Global Brain directly, with all permissions auto-approved."
                      : "Full access: agents edit inside this thread's isolated git worktree, with all permissions auto-approved. Pushing stays with you."
                  }
                >
                  <span>Permissions</span>
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--accent-fg)]">
                    <Zap className="h-3 w-3" />
                    Full access
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span>Context loaded</span>
                <span className="font-mono text-[11.5px]">
                  {contextBudget
                    ? contextBudget.injected === false
                      ? "AGENTS.md direct (0 prefix)"
                      : `${formatChars(contextBudget.usedChars)} of ${formatChars(contextBudget.maxChars)}`
                    : "—"}
                </span>
              </div>
              {tools && (
                <div className="flex items-start justify-between gap-3">
                  <span className="shrink-0">Host tools</span>
                  <span className="flex flex-wrap justify-end gap-x-3 gap-y-1">
                    {[tools.gh, tools.cloudflare, tools.git].map((tool) => (
                      <span
                        key={tool.id}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap"
                        title={`${tool.name}: ${tool.detail || tool.status}`}
                      >
                        <span className={`dot !h-1.5 !w-1.5 ${getToolDotClass(tool.status)}`} />
                        {tool.name.replace(/\s*\(.*\)$/, "")}
                      </span>
                    ))}
                  </span>
                </div>
              )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {pickers && <div className={compactLabel ? "hidden min-w-0 items-center sm:flex" : "flex min-w-0 items-center"}>{pickers}</div>}

      {modeControl && <div className="shrink-0 max-[420px]:hidden">{modeControl}</div>}

      {mode === "edit" && worktreeBranch && (
        <button
          type="button"
          onClick={onOpenWorktreeDiff}
          title={`Isolated worktree: ${worktreeBranch}. Review changes`}
          className="hidden h-8 min-w-0 items-center gap-1.5 rounded-[10px] px-2 font-mono text-[11.5px] text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-soft)] md:inline-flex"
        >
          <GitBranch className="h-3.5 w-3.5 shrink-0" />
          <span className="max-w-[160px] truncate">{worktreeBranch}</span>
        </button>
      )}
    </div>
  );
}
