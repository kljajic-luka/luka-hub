import * as Popover from "@radix-ui/react-popover";
import { plainEngineReason } from "../utils/plainReason.ts";
import { ENGINE_CANNOT_TAKE_FILES_SHORT } from "../utils/attachmentReview.ts";
import { ArrowRightLeft, Check, ChevronDown, GitBranch, Lock, Zap } from "lucide-react";
import { ModelWheels } from "./ModelWheels.tsx";
import { PickerUsage } from "./PickerUsage.tsx";
import type { AccountsState } from "./AccountControls.tsx";
import { useState, type ReactNode } from "react";
import { AgentIcon } from "./AgentIcon.tsx";
import { AgyAccountBadge, MiniUsage, activeAgyAccountLabel, isAccountAgent } from "./AccountControls.tsx";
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
import type { ModelChangeHint } from "../utils/sendHints.ts";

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
  /** Files wait in the composer: explain engines that cannot receive them beside the engine (F62). */
  hasAttachments?: boolean;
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
  /** ADR 0075 F30: "82% used" or "Out of usage" beside the engine, from 80% only. Never a gate. */
  usageNotice?: string | null;
  /** Set inside a warm thread over the threshold (agents plan, slice d): thinking is listed first. */
  modelHint?: ModelChangeHint | null;
  /**
   * Calm UI (ADR 0066 decision 1): one pill says engine, model and thinking, and the menu
   * holds every pick: agent, model, thinking, Ask or Edit, and the worktree branch.
   */
  combined?: boolean;
  phone?: boolean;
  scope: string;
  onPickPair: AccountsState["savePair"];
  onPreview: (preview: boolean) => void;
  accountBusy?: boolean;
  coldHint?: string;
}

const AGENT_ORDER = ["claude", "antigravity", "codex", "grok"] as const;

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
  hasAttachments = false,
  onSelectAgent,
  onSelectPersona,
  onToggleMode,
  onQuickHandoff,
  onOpenWorktreeDiff,
  accounts = [],
  pickers,
  onPickModel,
  onPickEffort,
  compactLabel,
  usageNotice = null,
  modelHint,
  scope, onPickPair, onPreview, accountBusy, coldHint,
  phone = false,
  combined = false
}: AgentStatusBarProps) {
  const grokChipLabel = (selectedPersona || "pm").toUpperCase();
  const isEditLocked = workspaceKind === "brain" || workspaceKind === "scratch";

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
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const active = accounts.find(a => a.agent === selectedAgent);
  const wheels = combined && !details;
  const locked = selectedAgent === "antigravity" && !!accountBusy;
  const identity = (id: string, name: string) => (
    <span className="pair-name">
      <span aria-hidden><AgentIcon agentId={id} size={20} /></span>
      {name}
      {id === "antigravity" && agyAccount && <AgyAccountBadge label={agyAccount} active />}
    </span>
  );

  // Grok Bot is off unless the server registers it (HUB_GROK_BOT=on).
  const rows = AGENT_ORDER.map((id) => ({
    id,
    visual: getAgentVisual(id),
    telemetry: agents.find((a) => a.id === id)
  })).filter((row) => (row.id !== "grok" && row.id !== "codex") || row.telemetry);
  const modeControl = !alwaysEdit && (
    <div
      className="segmented shrink-0"
      role="radiogroup"
      aria-label="Thread mode"
      title={
        isEditLocked
          ? workspaceKind === "scratch"
            ? "Scratch is for brainstorming, so it stays in Ask. Move the thread to a repo project to edit code."
            : "Global Brain is Markdown-only, so it stays in Ask. Repos support Edit in an isolated worktree."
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
      <Popover.Root onOpenChange={next => {
        setOpen(next);
        if (!next) setDetails(false);
      }}>
        <Popover.Trigger asChild>
          {combined ? (
          <button
            type="button"
            aria-label={`Agent: ${chipLabel}${compactLabel ? `, ${compactLabel}` : ""}${usageNotice ? `, ${usageNotice}` : ""}${pendingGrokCount ? `, ${pendingGrokCount} waiting` : ""}${modeControl && !isEditLocked ? `, ${modeLabel} mode` : ""}. Open agent status`}
            data-calm-engine
            title={compactLabel ? `${chipLabel} · ${compactLabel}` : chipLabel}
            className="calm-engine hit-44"
          >
            {activeTone !== "ok" && <span className={`dot shrink-0 ${toneDotClass(activeTone)}`} />}
            {compactLabel && <span aria-hidden><AgentIcon agentId={selectedAgent} size={16} /></span>}
            <span className="truncate">{compactLabel ? phone ? compactLabel : `${chipLabel} · ${compactLabel}` : chipLabel}</span>
            {selectedAgent === "antigravity" && agyAccount && <AgyAccountBadge label={agyAccount} active />}
            {usageNotice && <span className="calm-engine-usage shrink-0" data-engine-usage>· {usageNotice}</span>}
            {pendingGrokCount > 0 && <span className="shrink-0 text-fg-3">· {pendingGrokCount} waiting</span>}
            <ChevronDown className="h-3 w-3 shrink-0 text-fg-3" aria-hidden />
          </button>
          ) : (
          <button
            type="button"
            aria-label={`Agent: ${chipLabel}${compactLabel ? `, ${compactLabel}` : ""}${pendingGrokCount ? `, ${pendingGrokCount} waiting` : ""}${modeControl && !isEditLocked ? `, ${modeLabel} mode` : ""}. Open agent status`}
            className="hit-44 inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-ui font-medium text-fg transition-colors hover:bg-surface-hover data-[state=open]:bg-surface-hover sm:gap-2 sm:px-2.5"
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
              <span className="shrink-0 text-caption font-normal text-fg-3">
                · {pendingGrokCount}<span className="max-[420px]:hidden"> waiting</span>
              </span>
            )}
            {modeControl && !isEditLocked && (
              <span className="hidden shrink-0 rounded-sm bg-surface-raised px-1.5 py-0.5 text-caption text-fg-3 max-[420px]:inline">
                {modeLabel}
              </span>
            )}
            {compactLabel && <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-3 sm:hidden" />}
            <ChevronDown className="hidden h-3.5 w-3.5 shrink-0 text-fg-3 sm:block" />
          </button>
          )}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="top"
            align="start"
            sideOffset={10}
            collisionPadding={12}
            // Picking an agent, model or thinking level is one continuous action: the menu stays
            // open until a tap outside or Escape. A refocus of the draft (the field takes focus
            // back after a pick) must not count as "clicking away".
            onOpenAutoFocus={event => {
              if (combined && event.target instanceof HTMLElement) {
                event.preventDefault();
                const focus = !phone && event.target.querySelector<HTMLElement>('.iris-model-list [tabindex="0"]');
                (focus || event.target).focus({ preventScroll: true });
              }
            }}
            onFocusOutside={(event) => event.preventDefault()}
            data-phone-engine-menu={phone || undefined}
            data-iris-menu={combined && !phone || undefined}
            aria-label="Agent and model"
            className={combined ? "menu anim-pop pair-menu" : "menu anim-pop max-h-[min(78vh,40rem)] w-[min(22rem,calc(100vw-16px))] overflow-y-auto p-1.5"}
          >
            {wheels && (
              <>
                <div className="pair-heading">
                  {identity(selectedAgent, chipLabel)}
                  {isAccountAgent(selectedAgent) && <PickerUsage snap={active} />}
                </div>
                {hasAttachments && selectedAgent === "grok" && (
                  <p data-engine-file-reason className="px-2.5 pb-1 text-caption text-attention">
                    {ENGINE_CANNOT_TAKE_FILES_SHORT}. Switch engine or remove the files.
                  </p>
                )}
                {active ? (
                  <ModelWheels key={JSON.stringify([open, scope, selectedAgent, active.activeAccount, locked, active.models])}
                    desktop={!phone} snap={active} save={onPickPair} hint={modelHint?.note ?? coldHint}
                    onPreview={onPreview} locked={locked} />
                ) : <p className="p-2">{isAccountAgent(selectedAgent) ? "Waiting for account details. Check your connection if choices don’t appear." : "This engine doesn’t offer Model or Thinking choices here."}</p>}
                <div className="pair-providers">
                  {rows.filter(row => row.id !== selectedAgent).map(({ id, visual: v, telemetry: t }) => (
                    <button type="button" key={id} onClick={() => onSelectAgent(id)}>
                      {identity(id, v.shortName)}
                      {isAccountAgent(id) && <PickerUsage snap={accounts.find(a => a.agent === id)} />}
                      {hasAttachments && id === "grok" ? (
                        <span data-engine-file-reason className="text-attention">{ENGINE_CANNOT_TAKE_FILES_SHORT}</span>
                      ) : (
                        t && (!t.available || t.lastStatus === "rate_limited") && <span className="text-attention">{t.statusLabel}</span>
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}
            {combined && (
              <div className="pair-footer">
                <span>{activeAgentTelemetry?.statusLabel ?? "Status unknown"} · Quota used</span>
                <button type="button" aria-expanded={details} onClick={e => {
                  e.currentTarget.closest('[role="dialog"]')?.scrollTo(0, 0);
                  setDetails(!details);
                }}>{details ? "Back to picker" : "Usage & handoff"}</button>
              </div>
            )}
            {modeControl && (
              <div className={combined ? "flex items-center justify-between gap-2 px-2.5 pb-1 pt-1" : "hidden items-center justify-between gap-2 px-2.5 pb-1 pt-1 max-[420px]:flex"}>
                <span className="text-meta text-fg-3">Thread mode</span>
                {modeControl}
              </div>
            )}
            {!combined && (() => {
              const activeSnap =
                isAccountAgent(selectedAgent)
                  ? accounts.find((a) => a.agent === selectedAgent)
                  : undefined;
              if (activeSnap && onPickModel && onPickEffort) {
                const currentModel = activeSnap.models.find((m) => m.id === activeSnap.selection.model);
                const efforts = currentModel?.efforts ?? [];
                const modelRow = (
                      <div className="flex flex-wrap gap-1">
                        {activeSnap.models.map((m) => {
                          const active = m.id === activeSnap.selection.model;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              aria-pressed={active} onClick={() => onPickModel(activeSnap.agent, m.id)}
                              className={`min-h-[34px] rounded-md px-2.5 text-meta font-medium transition-colors ${
                                active
                                  ? "bg-fg text-surface-canvas"
                                  : "bg-surface-raised text-fg-2 hover:bg-surface-hover"
                              }`}
                            >
                              {m.label}
                            </button>
                          );
                        })}
                      </div>
                );
                const effortRow = efforts.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {efforts.map((eff) => {
                            const active = eff === activeSnap.selection.effort;
                            return (
                              <button
                                key={eff}
                                type="button"
                                aria-pressed={active} onClick={() => onPickEffort(activeSnap.agent, eff)}
                                className={`min-h-[30px] rounded-sm px-2 text-caption font-medium capitalize transition-colors ${
                                  active
                                    ? "bg-accent-tint text-accent-fg"
                                    : "bg-surface-raised text-fg-3 hover:bg-surface-hover"
                                }`}
                              >
                                {eff}
                              </button>
                            );
                          })}
                        </div>
                      );
                return (
                  <div className={combined ? undefined : "sm:hidden"} data-engine-picks>
                    <div className="menu-label">{modelHint ? "Thinking & model" : "Model & thinking"}</div>
                    <div className="space-y-1.5 px-2 pb-2">
                      {phone && !activeSnap.models.length && <p className="text-meta text-fg-2">Model choices are unavailable for {chipLabel}.</p>}
                      {phone && !efforts.length && <p className="text-meta text-fg-2">No Thinking choices for {currentModel?.label ?? chipLabel}. Choose another model or engine.</p>}
                      {modelHint && <p data-model-hint className="text-caption leading-snug text-fg-3">{modelHint.note}</p>}
                      {modelHint ? effortRow : modelRow}
                      {modelHint ? modelRow : effortRow}
                    </div>
                    <div className="menu-sep" />
                  </div>
                );
              }
              if (phone) return (
                <p className="px-3 py-2 text-meta text-fg-2">
                  {isAccountAgent(selectedAgent)
                    ? "Account details aren’t available yet. Reopen this menu to check Model and Thinking."
                    : "This engine doesn’t offer Model or Thinking choices here. Choose another engine to change them."}
                </p>
              );
              return pickers ? (
                <div className={combined ? undefined : "sm:hidden"}>
                  <div className="menu-label">Model &amp; thinking</div>
                  <div className="flex flex-wrap items-center gap-1 px-1 pb-1">{pickers}</div>
                  <div className="menu-sep" />
                </div>
              ) : null;
            })()}
            {!wheels && <>
            <div className="menu-label">Agents</div>
            {rows.map(({ id, visual: v, telemetry: t }) => {
              const tone = t ? getHonestTone(t.statusLabel, t.available) : "ok";
              const unavailable = t && !t.available;
              const cannotTakeFiles = hasAttachments && id === "grok";
              // Plain words in the menu (F43, F62); Health keeps the hub's own text behind Details.
              const hint = cannotTakeFiles
                ? ENGINE_CANNOT_TAKE_FILES_SHORT
                : (unavailable && t ? plainEngineReason(id, t.unavailableReason, t.displayName) : null) || t?.lastHint || v.roleHint;
              const isSelected = selectedAgent === id;
              const canQuickHandoff =
                hasLastAssistantMessage && id !== selectedAgent && (t?.available ?? true) && !cannotTakeFiles;
              return (
                <div key={id}>
                  <div className="menu-item !items-start" data-active={isSelected ? "true" : undefined}>
                    <button
                      type="button"
                      aria-pressed={isSelected} onClick={() => onSelectAgent(id)}
                      className="flex min-h-[44px] min-w-0 flex-1 items-start gap-2.5 text-left sm:min-h-0"
                    >
                      <AgentIcon agentId={id} size={22} className="mt-px" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="font-medium">{t?.displayName ?? v.shortName}</span>
                          {id === "antigravity" && agyAccount && <AgyAccountBadge label={agyAccount} />}
                          <span className={`dot ${toneDotClass(tone)}`} />
                          <span className="text-meta text-fg-3">
                            {t?.statusLabel ?? "Unknown"}
                          </span>
                        </span>
                        <span
                          data-engine-file-reason={cannotTakeFiles ? "" : undefined}
                          className={`mt-0.5 block text-meta leading-snug ${
                            cannotTakeFiles || (unavailable && t?.unavailableReason)
                              ? "text-attention"
                              : "text-fg-3"
                          }`}
                        >
                          {hint}
                        </span>
                        {isAccountAgent(id) && (
                          combined ? <PickerUsage detail snap={accounts.find(a => a.agent === id)} /> : <MiniUsage snap={accounts.find((a) => a.agent === id)} />
                        )}
                        {t && t.turns > 0 && (
                          <span className="mt-0.5 block text-caption text-fg-3">
                            {t.turns} {t.turns === 1 ? "turn" : "turns"} this workspace
                          </span>
                        )}
                      </span>
                      {isSelected && <Check className="mt-0.5 h-4 w-4 shrink-0 !text-fg" />}
                    </button>
                    {canQuickHandoff && (
                      <button
                        type="button"
                        onClick={() => onQuickHandoff(id)}
                        className="btn btn-sm hit-44 shrink-0 !h-7 !px-2 !text-meta"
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

            </>}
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
                        className={`hit-44 h-7 rounded-md px-2.5 text-meta font-medium transition-colors ${
                          active
                            ? "bg-fg text-surface-canvas"
                            : "bg-surface-raised text-fg-2 hover:bg-surface-hover"
                        }`}
                      >
                        {p.handle}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1 px-1.5">
                  <span className="mr-1 text-meta text-fg-3">Runs on</span>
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
                          className={`hit-44 h-7 rounded-sm px-2 text-caption font-medium transition-colors disabled:opacity-40 ${
                            active
                              ? "bg-accent-tint text-accent-fg"
                              : "bg-surface-raised text-fg-3 hover:bg-surface-hover"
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

            {!wheels && <>
            {activeAgentConstrained && hasLastAssistantMessage && (
              <div className="mx-1 mt-1.5 flex items-center justify-between gap-2 rounded-md bg-surface-raised px-3 py-2 text-meta">
                <span className="text-fg-2">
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
            <div className="space-y-1.5 px-2.5 pb-1.5 pt-0.5 text-meta text-fg-3">
              {alwaysEdit && (
                <div
                  className="flex items-center justify-between gap-2"
                  title={
                    workspaceKind === "scratch"
                      ? "Scratch stays read-only: agents brainstorm in the hub's scratch folder and edit nothing."
                      : workspaceKind === "brain"
                      ? "Full access: agents edit the Global Brain directly, with all permissions auto-approved."
                      : "Full access: agents edit inside this thread's isolated git worktree, with all permissions auto-approved. Pushing stays with you."
                  }
                >
                  <span>Permissions</span>
                  <span className="inline-flex items-center gap-1 font-medium text-accent-fg">
                    <Zap className="h-3 w-3" />
                    Full access
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span>Context loaded</span>
                <span className="font-mono text-caption">
                  {contextBudget
                    ? contextBudget.injected === false
                      ? "AGENTS.md direct (0 prefix)"
                      : `${formatChars(contextBudget.usedChars)} of ${formatChars(contextBudget.maxChars)}`
                    : "—"}
                </span>
              </div>
              {combined && mode === "edit" && worktreeBranch && (
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0">Worktree</span>
                  <button
                    type="button"
                    onClick={onOpenWorktreeDiff}
                    title={`Isolated worktree: ${worktreeBranch}. Review changes`}
                    className="inline-flex min-w-0 items-center gap-1.5 rounded-sm font-mono text-caption text-accent-fg hover:underline"
                  >
                    <GitBranch className="h-3.5 w-3.5 shrink-0" />
                    <span className="max-w-[180px] truncate">{worktreeBranch}</span>
                  </button>
                </div>
              )}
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
            </>}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {!combined && pickers && <div className={compactLabel ? "hidden min-w-0 items-center sm:flex" : "flex min-w-0 items-center"}>{pickers}</div>}

      {!combined && modeControl && <div className="shrink-0 max-[420px]:hidden">{modeControl}</div>}

      {!combined && mode === "edit" && worktreeBranch && (
        <button
          type="button"
          onClick={onOpenWorktreeDiff}
          title={`Isolated worktree: ${worktreeBranch}. Review changes`}
          className="hidden h-8 min-w-0 items-center gap-1.5 rounded-md px-2 font-mono text-caption text-accent-fg transition-colors hover:bg-accent-tint md:inline-flex"
        >
          <GitBranch className="h-3.5 w-3.5 shrink-0" />
          <span className="max-w-[160px] truncate">{worktreeBranch}</span>
        </button>
      )}
    </div>
  );
}
