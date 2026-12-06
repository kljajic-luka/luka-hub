import * as Popover from "@radix-ui/react-popover";
import {
  ArrowRightLeft,
  BookmarkPlus,
  Check,
  Copy,
  FileText,
  Layers,
  MoreHorizontal,
  Send
} from "lucide-react";
import { useState } from "react";
import type {
  GrokPersonaInfo,
  GrokRequestRecord,
  ThreadMessage
} from "../types.ts";
import { copyToClipboard, getAgentVisual } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";

interface MessageListProps {
  messages: ThreadMessage[];
  pendingGrokRequests: GrokRequestRecord[];
  personas: GrokPersonaInfo[];
  busy: boolean;
  streamingMessageId: string | null;
  workspaceName?: string;
  agentName?: string;
  canEdit?: boolean;
  onHandoff: (msg: ThreadMessage, targetAgent: string, targetPersona?: string) => Promise<void>;
  onCaptureFromMessage: (msg: ThreadMessage, kind: "idea" | "adr" | "state") => Promise<void>;
  onCopyForGrok: (msg: ThreadMessage) => Promise<void>;
  onSubmitGrokReply: (opts: {
    grokRequestId: string;
    reply: string;
    personaId?: string;
  }) => Promise<void>;
  onOpenFileDiff: (filePath: string | null) => void;
}

export function MessageList({
  messages,
  pendingGrokRequests,
  personas,
  busy,
  streamingMessageId,
  workspaceName,
  agentName,
  canEdit,
  onHandoff,
  onCaptureFromMessage,
  onCopyForGrok,
  onSubmitGrokReply,
  onOpenFileDiff
}: MessageListProps) {
  const [grokReplyDrafts, setGrokReplyDrafts] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [capturingKey, setCapturingKey] = useState<string | null>(null);

  const pendingById = new Map(pendingGrokRequests.map((r) => [r.id, r]));
  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id;

  async function handleCopy(id: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    }
  }

  async function capture(msg: ThreadMessage, kind: "idea" | "adr" | "state") {
    setCapturingKey(`${msg.id}-${kind}`);
    try {
      await onCaptureFromMessage(msg, kind);
    } finally {
      setCapturingKey(null);
    }
  }

  if (messages.length === 0) {
    return (
      <div className="mx-auto flex h-full w-full max-w-2xl flex-col items-center justify-center px-6 pb-10 text-center anim-rise">
        <h2 className="text-[22px] font-semibold tracking-[-0.015em] text-[var(--text-primary)] sm:text-[26px]">
          What are we working on?
        </h2>
        <p className="mt-2 max-w-md text-[14px] leading-relaxed text-[var(--text-muted)]">
          Ask {agentName ?? "an agent"}
          {workspaceName ? ` about ${workspaceName}` : ""}.{" "}
          {canEdit
            ? "Switch to Edit to let it work in an isolated worktree; you review the diff before anything merges."
            : "Pick another agent or a Grok persona from the composer at any time."}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-7 px-4 pb-8 pt-4 sm:px-6 sm:pt-8">
      {messages.map((msg) => {
        const isUser = msg.role === "user";
        const visual = getAgentVisual(msg.agent);
        const meta = msg.metadata ?? {};
        const grokReqId = meta.grokRequestId;
        const pendingGrokRecord = grokReqId ? pendingById.get(grokReqId) : undefined;
        const isPendingGrok = Boolean(
          pendingGrokRecord?.status === "pending" || (meta.pending && !pendingGrokRecord)
        );
        const packedPrompt = pendingGrokRecord?.packedPrompt || meta.packedPrompt || msg.content;
        const changedFiles = Array.isArray(meta.changedFiles) ? meta.changedFiles : [];
        const isStreamingThis = streamingMessageId === msg.id;
        const showActions = Boolean(msg.content) && !isPendingGrok && !isStreamingThis;

        if (isUser) {
          return (
            <div key={msg.id} className="flex justify-end anim-rise">
              <div className="max-w-[85%] rounded-[20px] rounded-br-md bg-[var(--user-bubble)] px-4 py-2.5 text-[15px] leading-relaxed text-[var(--text-primary)] sm:max-w-[75%]">
                <div className="whitespace-pre-wrap break-words">{msg.content}</div>
              </div>
            </div>
          );
        }

        const subtitle = meta.personaRole || meta.routeReason;

        return (
          <article key={msg.id} className="group anim-rise">
            {/* Speaker line */}
            <div className="mb-2 flex min-w-0 items-center gap-2">
              <span className="monogram" aria-hidden>
                {visual.monogram}
              </span>
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                {meta.personaHandle || visual.shortName}
              </span>
              {meta.chainStep && (
                <span className="text-[12px] text-[var(--text-muted)]">{meta.chainStep}</span>
              )}
              {subtitle && (
                <span className="min-w-0 truncate text-[12px] text-[var(--text-subtle)]">{subtitle}</span>
              )}
              {meta.worktreeBranch && (
                <span className="ml-auto hidden shrink-0 font-mono text-[11px] text-[var(--text-subtle)] sm:inline">
                  {meta.worktreeBranch}
                </span>
              )}
            </div>

            {/* Body */}
            {msg.content ? (
              <Markdown>{msg.content}</Markdown>
            ) : isStreamingThis ? (
              <div className="typing-dots py-2" aria-label="Thinking">
                <span />
                <span />
                <span />
              </div>
            ) : null}

            {/* Changed files → Diff drawer */}
            {changedFiles.length > 0 && (
              <div className="mt-4 overflow-hidden rounded-xl bg-[var(--bg-surface)] hairline">
                <div className="flex items-center justify-between gap-2 py-1.5 pl-3.5 pr-1.5">
                  <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                    {changedFiles.length} {changedFiles.length === 1 ? "file" : "files"} changed
                  </span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenFileDiff(null)}>
                    Review
                  </button>
                </div>
                <div className="hairline-t">
                  {changedFiles.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => onOpenFileDiff(f.path)}
                      className="flex w-full items-center gap-3 px-3.5 py-2 text-left font-mono text-[12px] transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <span className="w-3 shrink-0 text-[var(--text-subtle)]">{f.status}</span>
                      <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">{f.path}</span>
                      {(f.additions > 0 || f.deletions > 0) && (
                        <span className="shrink-0 text-[11px]">
                          <span className="text-[var(--diff-add-fg)]">+{f.additions}</span>{" "}
                          <span className="text-[var(--diff-del-fg)]">−{f.deletions}</span>
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Grok pending: copy the packed prompt, paste the reply back */}
            {isPendingGrok && grokReqId && (
              <div className="mt-4 space-y-3 rounded-xl bg-[var(--bg-surface)] p-3.5 hairline">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                    <span className="dot bg-[var(--status-warn)]" />
                    Waiting for {meta.personaHandle || "@grok-pm"}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy(`pack-${msg.id}`, packedPrompt)}
                    className="btn btn-sm"
                  >
                    {copiedId === `pack-${msg.id}` ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy prompt
                      </>
                    )}
                  </button>
                </div>

                <textarea
                  rows={3}
                  placeholder="Paste Grok's reply here…"
                  value={grokReplyDrafts[grokReqId] ?? ""}
                  onChange={(e) =>
                    setGrokReplyDrafts((prev) => ({ ...prev, [grokReqId]: e.target.value }))
                  }
                  className="field resize-none"
                />

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy || !(grokReplyDrafts[grokReqId] ?? "").trim()}
                    onClick={async () => {
                      const reply = (grokReplyDrafts[grokReqId] ?? "").trim();
                      if (!reply) return;
                      await onSubmitGrokReply({
                        grokRequestId: grokReqId,
                        reply,
                        personaId: meta.personaId
                      });
                      setGrokReplyDrafts((prev) => ({ ...prev, [grokReqId]: "" }));
                    }}
                    className="btn btn-primary btn-sm"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Log reply
                  </button>
                </div>
              </div>
            )}

            {/* Actions: copy, hand off, and the rest behind ⋯ */}
            {showActions && (
              <div
                className="reveal-on-hover -ml-2 mt-2 flex items-center gap-0.5"
                data-force={msg.id === lastAssistantId ? "true" : undefined}
              >
                <button
                  type="button"
                  className="btn-icon btn-icon-sm"
                  aria-label={copiedId === msg.id ? "Copied" : "Copy message"}
                  title="Copy"
                  onClick={() => void handleCopy(msg.id, msg.content)}
                >
                  {copiedId === msg.id ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </button>

                <Popover.Root>
                  <Popover.Trigger asChild>
                    <button
                      type="button"
                      disabled={busy}
                      className="btn btn-ghost btn-sm"
                      aria-label="Hand off to another agent"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" />
                      Hand off
                    </button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content side="top" align="start" sideOffset={6} className="menu anim-pop w-60">
                      <div className="menu-label">Continue with</div>
                      {(["claude", "antigravity"] as const).map((id) => {
                        const v = getAgentVisual(id);
                        return (
                          <Popover.Close asChild key={id}>
                            <button type="button" className="menu-item" onClick={() => void onHandoff(msg, id)}>
                              <span className="monogram">{v.monogram}</span>
                              <span className="flex-1">{v.shortName}</span>
                            </button>
                          </Popover.Close>
                        );
                      })}
                      {personas.length > 0 && <div className="menu-sep" />}
                      {personas.map((p) => (
                        <Popover.Close asChild key={p.id}>
                          <button
                            type="button"
                            className="menu-item"
                            onClick={() => void onHandoff(msg, "grok", p.id)}
                          >
                            <span className="monogram">G</span>
                            <span className="flex-1 truncate">{p.handle}</span>
                            <span className="text-[11.5px] text-[var(--text-subtle)]">{p.role}</span>
                          </button>
                        </Popover.Close>
                      ))}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>

                <Popover.Root>
                  <Popover.Trigger asChild>
                    <button type="button" className="btn-icon btn-icon-sm" aria-label="More actions" title="More">
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content side="top" align="start" sideOffset={6} className="menu anim-pop w-56">
                      <Popover.Close asChild>
                        <button
                          type="button"
                          className="menu-item"
                          disabled={busy || capturingKey !== null}
                          onClick={() => void capture(msg, "idea")}
                        >
                          <BookmarkPlus className="h-4 w-4" />
                          Save as idea
                        </button>
                      </Popover.Close>
                      <Popover.Close asChild>
                        <button
                          type="button"
                          className="menu-item"
                          disabled={busy || capturingKey !== null}
                          onClick={() => void capture(msg, "adr")}
                        >
                          <FileText className="h-4 w-4" />
                          Draft ADR
                        </button>
                      </Popover.Close>
                      <Popover.Close asChild>
                        <button
                          type="button"
                          className="menu-item"
                          disabled={busy || capturingKey !== null}
                          onClick={() => void capture(msg, "state")}
                        >
                          <Layers className="h-4 w-4" />
                          Update STATE.md
                        </button>
                      </Popover.Close>
                      <div className="menu-sep" />
                      <Popover.Close asChild>
                        <button type="button" className="menu-item" onClick={() => void onCopyForGrok(msg)}>
                          <Copy className="h-4 w-4" />
                          Copy for Grok
                        </button>
                      </Popover.Close>
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>

                {capturingKey?.startsWith(`${msg.id}-`) && (
                  <span className="ml-1 text-[12px] text-[var(--text-muted)]">
                    {capturingKey.endsWith("-adr")
                      ? "Drafting ADR…"
                      : capturingKey.endsWith("-state")
                        ? "Updating STATE…"
                        : "Saving idea…"}
                  </span>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
