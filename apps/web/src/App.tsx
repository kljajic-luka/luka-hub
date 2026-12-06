import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  GitBranch,
  PanelLeft,
  PanelRight,
  Plus,
  Square,
  SquarePen,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  captureContext,
  createThread,
  deleteThread,
  ensureWorktree,
  fetchBrainSyncStatus,
  fetchContext,
  fetchGitStatus,
  fetchGrokPending,
  fetchGrokPersonas,
  fetchMeWithPolicy,
  fetchTelemetry,
  fetchThread,
  fetchThreads,
  fetchWorkspaces,
  getSavedToken,
  packGrokPrompt,
  registerWorkspace,
  runHandoff,
  setSavedToken,
  cancelRun,
  fetchActiveRun,
  streamChat,
  streamRun,
  submitGrokReply,
  triggerBrainSync,
  updateThread
} from "./api.ts";
import { AgentStatusBar } from "./components/AgentStatusBar.tsx";
import {
  isAccountAgent,
  ModelPicker,
  ThinkingPicker,
  UsageStrip,
  useAccounts
} from "./components/AccountControls.tsx";
import { CaptureModal, type CaptureDraft } from "./components/CaptureModal.tsx";
import { ChainStrip } from "./components/ChainStrip.tsx";
import { CommandPalette } from "./components/CommandPalette.tsx";
import { CompanyHub } from "./components/CompanyHub.tsx";
import { DiffDrawer } from "./components/DiffDrawer.tsx";
import { InspectorPanel, type InspectorTab } from "./components/InspectorPanel.tsx";
import { MessageList } from "./components/MessageList.tsx";
import { VoiceButton } from "./components/VoiceButton.tsx";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.tsx";
import type {
  ActiveChainState,
  AuthIdentity,
  BrainSyncResult,
  BrainSyncStatus,
  ContextPayload,
  DiscoveredRepo,
  GitStatusResult,
  GrokPersonaInfo,
  GrokRequestRecord,
  TelemetryPayload,
  ThreadMessage,
  ThreadMode,
  ThreadRecord,
  TwoStepChainPreset,
  WorkspaceWithMeta
} from "./types.ts";
import { copyToClipboard } from "./utils/format.ts";

const LAST_THREAD_KEY = "luka_last_thread_id";
const THEME_KEY = "luka_hub_theme";

function getInitialTheme(): "dark" | "light" {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore storage errors
  }
  try {
    if (window.matchMedia("(prefers-color-scheme: light)").matches) return "light";
  } catch {
    // matchMedia unavailable
  }
  return "dark";
}

const INSPECTOR_KEY = "luka_hub_inspector_open";

function getInitialInspectorOpen(): boolean {
  try {
    return localStorage.getItem(INSPECTOR_KEY) === "1";
  } catch {
    return false;
  }
}

function getSavedLastThreadId(): string | null {
  try {
    return localStorage.getItem(LAST_THREAD_KEY);
  } catch {
    return null;
  }
}

function saveLastThreadId(id: string | null): void {
  try {
    if (id) localStorage.setItem(LAST_THREAD_KEY, id);
    else localStorage.removeItem(LAST_THREAD_KEY);
  } catch {
    // Ignore storage errors
  }
}

function deriveThreadTitle(prompt: string): string {
  const clean = prompt.trim().replace(/\s+/g, " ");
  if (!clean) return "New thread";
  return clean.length > 48 ? `${clean.slice(0, 45)}...` : clean;
}

export function App() {
  const [theme, setTheme] = useState<"dark" | "light">(getInitialTheme);
  const [identity, setIdentity] = useState<AuthIdentity | null>(null);
  const [authBlocked, setAuthBlocked] = useState(false);

  const [workspaces, setWorkspaces] = useState<WorkspaceWithMeta[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredRepo[]>([]);
  const [threads, setThreads] = useState<ThreadRecord[]>([]);

  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>("global");
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"hub" | "thread">("hub");
  const [messages, setMessages] = useState<ThreadMessage[]>([]);

  const [selectedAgent, setSelectedAgent] = useState<string>("claude");
  const [selectedPersona, setSelectedPersona] = useState<string>("grok-pm");
  const [personas, setPersonas] = useState<GrokPersonaInfo[]>([]);
  const [pendingGrokRequests, setPendingGrokRequests] = useState<GrokRequestRecord[]>([]);

  const [contextData, setContextData] = useState<ContextPayload | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryPayload | null>(null);
  const [gitStatus, setGitStatus] = useState<GitStatusResult | null>(null);
  const [brainSyncStatus, setBrainSyncStatus] = useState<BrainSyncStatus | null>(null);
  const [lastBrainSyncResult, setLastBrainSyncResult] = useState<BrainSyncResult | null>(null);
  const [brainSyncBusy, setBrainSyncBusy] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const [activeChain, setActiveChain] = useState<ActiveChainState | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Adaptive Layout Drawers & Modals
  const [desktopInspectorOpen, setDesktopInspectorOpen] = useState(getInitialInspectorOpen);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("brain");
  const [diffDrawerOpen, setDiffDrawerOpen] = useState(false);
  const [diffInitialFile, setDiffInitialFile] = useState<string | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [captureModalOpen, setCaptureModalOpen] = useState(false);
  const [captureDraft, setCaptureDraft] = useState<CaptureDraft | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef<string | null>(null);
  const [alwaysEdit, setAlwaysEdit] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2600);
  }, []);

  // Apply Monochrome Studio Dark Graphite / Light Mode tokens
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", theme === "dark" ? "#0b0b0d" : "#fbfbfa");
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(INSPECTOR_KEY, desktopInspectorOpen ? "1" : "0");
    } catch {
      // Ignore storage errors
    }
  }, [desktopInspectorOpen]);

  // Auto-grow the composer up to its max height
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [prompt, viewMode]);

  // Global Cmd+K / Ctrl+K Command Palette shortcut
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const activeWorkspace = useMemo(
    () =>
      workspaces.find((w) => w.id === activeWorkspaceId) ??
      workspaces[0] ?? {
        id: "global",
        name: "Global Brain",
        path: "~/luka-brain",
        kind: "brain" as const,
        defaultAgent: "claude",
        createdAt: "",
        updatedAt: "",
        summary: {
          stateHeadline: "",
          openQuestionsCount: 0,
          ideasCount: 0,
          adrsCount: 0,
          lastUpdated: null
        },
        pendingGrokCount: 0,
        gitChangedCount: 0
      },
    [workspaces, activeWorkspaceId]
  );

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId]
  );

  const loadWorkspaceDetails = useCallback(
    async (wsId: string, threadId?: string | null, wsKindHint?: "brain" | "repo") => {
      const [ctx, tel, personaList, pendingReqs, syncSt] = await Promise.all([
        fetchContext(wsId),
        fetchTelemetry(wsId),
        fetchGrokPersonas(wsId),
        fetchGrokPending({ workspaceId: wsId, status: "pending" }),
        fetchBrainSyncStatus().catch(() => null)
      ]);
      setContextData(ctx);
      setTelemetry(tel);
      setPersonas(personaList);
      setPendingGrokRequests(pendingReqs);
      if (syncSt) setBrainSyncStatus(syncSt);

      const kind = wsKindHint ?? ctx.workspace.kind;
      if (kind === "repo") {
        try {
          const git = await fetchGitStatus({
            workspaceId: wsId,
            threadId: threadId ?? undefined
          });
          setGitStatus(git);
        } catch {
          setGitStatus(null);
        }
      } else {
        setGitStatus(null);
      }
    },
    []
  );

  const loadThreadMessages = useCallback(async (threadId: string) => {
    const data = await fetchThread(threadId);
    setMessages(data.messages);
    setSelectedAgent(data.thread.activeAgent || "claude");
    return data.thread;
  }, []);

  const refreshAll = useCallback(
    async (opts?: { initialBoot?: boolean }) => {
      try {
        const { identity: me, policy } = await fetchMeWithPolicy();
        setIdentity(me);
        setAlwaysEdit(policy.alwaysEdit);
        setAuthBlocked(false);

        const [{ workspaces: wsList, discovered: discList }, threadList] = await Promise.all([
          fetchWorkspaces(true),
          fetchThreads()
        ]);
        setWorkspaces(wsList);
        setDiscovered(discList);
        setThreads(threadList);

        let targetThread: ThreadRecord | null = null;
        if (opts?.initialBoot) {
          const savedId = getSavedLastThreadId();
          targetThread =
            (savedId ? threadList.find((t) => t.id === savedId) : null) ??
            threadList[0] ??
            null;

          if (targetThread) {
            setActiveWorkspaceId(targetThread.workspaceId);
            setActiveThreadId(targetThread.id);
            setViewMode("thread");
            saveLastThreadId(targetThread.id);
            await Promise.all([
              loadThreadMessages(targetThread.id),
              loadWorkspaceDetails(targetThread.workspaceId, targetThread.id)
            ]);
          } else {
            setActiveWorkspaceId("global");
            setActiveThreadId(null);
            setViewMode("hub");
            await loadWorkspaceDetails("global", null, "brain");
          }
        } else {
          await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
          if (activeThreadId) {
            await loadThreadMessages(activeThreadId);
          }
        }
        setError(null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setAuthBlocked(true);
          setError("Authentication required: open Inspector → Status → Access token to enter HUB_TOKEN.");
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load hub data");
      }
    },
    [activeWorkspaceId, activeThreadId, loadThreadMessages, loadWorkspaceDetails]
  );

  const initialBootedRef = useRef(false);
  useEffect(() => {
    if (initialBootedRef.current) return;
    initialBootedRef.current = true;
    void refreshAll({ initialBoot: true });
  }, [refreshAll]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, streamingMessageId]);

  const handleSelectThread = useCallback(
    async (thread: ThreadRecord) => {
      setActiveWorkspaceId(thread.workspaceId);
      setActiveThreadId(thread.id);
      setViewMode("thread");
      setMobileNavOpen(false);
      saveLastThreadId(thread.id);
      try {
        await Promise.all([
          loadThreadMessages(thread.id),
          loadWorkspaceDetails(thread.workspaceId, thread.id)
        ]);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load thread");
      }
    },
    [loadThreadMessages, loadWorkspaceDetails]
  );

  const handleNewThread = useCallback(
    async (workspaceId: string) => {
      const ws = workspaces.find((w) => w.id === workspaceId);
      try {
        const created = await createThread({
          workspaceId,
          title: "New thread",
          activeAgent: ws?.defaultAgent || "claude",
          mode: "ask"
        });
        setThreads((prev) => [created, ...prev]);
        setActiveWorkspaceId(workspaceId);
        setActiveThreadId(created.id);
        setMessages([]);
        setSelectedAgent(created.activeAgent);
        setViewMode("thread");
        setMobileNavOpen(false);
        saveLastThreadId(created.id);
        await loadWorkspaceDetails(workspaceId, created.id, ws?.kind);
        composerRef.current?.focus();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to create thread");
      }
    },
    [workspaces, loadWorkspaceDetails]
  );

  const handleOpenWorkspace = useCallback(
    async (workspaceId: string) => {
      const existing = threads.find((t) => t.workspaceId === workspaceId);
      if (existing) {
        await handleSelectThread(existing);
      } else {
        await handleNewThread(workspaceId);
      }
    },
    [threads, handleSelectThread, handleNewThread]
  );

  const handleDeleteThread = useCallback(
    async (threadId: string) => {
      try {
        await deleteThread(threadId);
        const remaining = threads.filter((t) => t.id !== threadId);
        setThreads(remaining);
        if (activeThreadId === threadId) {
          const next = remaining.find((t) => t.workspaceId === activeWorkspaceId) ?? remaining[0];
          if (next) {
            await handleSelectThread(next);
          } else {
            setActiveThreadId(null);
            setMessages([]);
            setViewMode("hub");
            saveLastThreadId(null);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to delete thread");
      }
    },
    [threads, activeThreadId, activeWorkspaceId, handleSelectThread]
  );

  const handleToggleMode = useCallback(
    async (nextMode: ThreadMode) => {
      if (!activeThread || activeWorkspace.kind === "brain") return;
      try {
        let updated = await updateThread(activeThread.id, { mode: nextMode });
        if (nextMode === "edit") {
          const wt = await ensureWorktree({
            workspaceId: activeWorkspace.id,
            threadId: activeThread.id
          });
          if (wt.thread) updated = wt.thread;
          showToast(`Worktree ready: ${wt.worktreeBranch}`);
        }
        setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        await loadWorkspaceDetails(activeWorkspace.id, updated.id, activeWorkspace.kind);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to switch mode");
      }
    },
    [activeThread, activeWorkspace, loadWorkspaceDetails, showToast]
  );

  const handleSelectAgent = useCallback(
    async (agentId: string, personaId?: string) => {
      setSelectedAgent(agentId);
      if (personaId) setSelectedPersona(personaId);
      if (activeThread && activeThread.activeAgent !== agentId) {
        try {
          const updated = await updateThread(activeThread.id, { activeAgent: agentId });
          setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        } catch {
          // Non-fatal UI sync
        }
      }
    },
    [activeThread]
  );

  // Dictated text is appended to whatever is already in the composer; never auto-sent.
  // Subscription usage bars + model/thinking pickers (Claude Code, Antigravity; not Grok Bot).
  const accountsState = useAccounts({ busy, selectedAgent, onError: showToast });
  const showAccountControls = isAccountAgent(selectedAgent);

  const handleVoiceTranscript = useCallback((text: string) => {
    setPrompt((cur) => (cur.trim() ? `${cur.replace(/\s+$/, "")} ${text}` : text));
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, []);

  // Auto-detect @grok-<persona> in prompt input for smooth persona switching
  function handlePromptChange(value: string) {
    setPrompt(value);
    const mention = value.match(/@(grok-[a-z0-9_-]+)/i);
    if (mention) {
      const candidate = mention[1].toLowerCase();
      if (personas.some((p) => p.id.toLowerCase() === candidate)) {
        setSelectedAgent("grok");
        setSelectedPersona(candidate);
      }
    } else if (/@claude\b/i.test(value)) {
      setSelectedAgent("claude");
    } else if (/@antigravity\b/i.test(value)) {
      setSelectedAgent("antigravity");
    }
  }

  const runStreamingTurn = useCallback(
    async (opts: {
      promptText: string;
      agent: string;
      persona?: string;
      threadId: string;
      workspaceId: string;
      mode: ThreadMode;
    }): Promise<{ text: string; error?: string }> => {
      const userMsg: ThreadMessage = {
        id: `local-u-${Date.now()}`,
        threadId: opts.threadId,
        role: "user",
        agent: "luka",
        content: opts.promptText,
        metadata: null,
        createdAt: new Date().toISOString()
      };
      const assistantId = `local-a-${Date.now()}`;
      const placeholder: ThreadMessage = {
        id: assistantId,
        threadId: opts.threadId,
        role: "assistant",
        agent: opts.agent,
        content: "",
        metadata: opts.persona
          ? {
              personaId: opts.persona,
              personaHandle: `@${opts.persona}`
            }
          : null,
        createdAt: new Date().toISOString()
      };

      setMessages((prev) => [...prev, userMsg, placeholder]);
      setStreamingMessageId(assistantId);
      const ac = new AbortController();
      abortRef.current = ac;

      let finalText = "";
      let streamErr: string | undefined;

      try {
        for await (const ev of streamChat(
          {
            agent: opts.agent,
            persona: opts.persona,
            prompt: opts.promptText,
            threadId: opts.threadId,
            workspaceId: opts.workspaceId,
            mode: opts.mode
          },
          ac.signal
        )) {
          if (ev.type === "run") {
            if (typeof ev.data.runId === "string") runIdRef.current = ev.data.runId;
          } else if (ev.type === "reconnecting") {
            showToast("Connection dropped — the agent keeps running, reconnecting…");
          } else if (ev.type === "end") {
            if (ev.data.status === "expired") {
              streamErr = "Lost track of this run; reloading the thread from the server.";
            }
          } else if (ev.type === "route") {
            const routedAgent = String(ev.data.agentId ?? opts.agent);
            const reason = String(ev.data.reason ?? "");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      agent: routedAgent,
                      metadata: { ...m.metadata, routeReason: reason }
                    }
                  : m
              )
            );
          } else if (ev.type === "delta") {
            const chunk = String(ev.data.text ?? "");
            finalText += chunk;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + chunk } : m
              )
            );
          } else if (ev.type === "message" || ev.type === "done") {
            const txt = typeof ev.data.text === "string" ? ev.data.text : "";
            // `message` = one finished step (append); `done` text = the CLI's final
            // answer, which replaces step-by-step narration.
            const isFinal = ev.type === "done" && txt.trim().length > 0;
            if (ev.type === "message" && txt) {
              finalText = finalText ? `${finalText.replace(/\n?$/, "\n")}\n${txt}` : txt;
            } else if (isFinal) {
              finalText = txt;
            }
            const nextContent = finalText;
            const changedFiles = Array.isArray(ev.data.changedFiles)
              ? (ev.data.changedFiles as NonNullable<ThreadMessage["metadata"]>["changedFiles"])
              : undefined;
            const worktreeBranch =
              typeof ev.data.worktreeBranch === "string" ? ev.data.worktreeBranch : undefined;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: nextContent || m.content,
                      metadata: {
                        ...m.metadata,
                        ...(changedFiles ? { changedFiles } : {}),
                        ...(worktreeBranch ? { worktreeBranch } : {})
                      }
                    }
                  : m
              )
            );
          } else if (ev.type === "pending") {
            const txt = String(ev.data.text ?? "");
            finalText = txt;
            const grokRequestId =
              typeof ev.data.conversationId === "string" ? ev.data.conversationId : undefined;
            const resultPath =
              typeof ev.data.resultPath === "string" ? ev.data.resultPath : undefined;
            const packedPrompt =
              typeof ev.data.packedPrompt === "string" ? ev.data.packedPrompt : undefined;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: txt,
                      metadata: {
                        ...m.metadata,
                        pending: true,
                        grokRequestId,
                        resultPath,
                        packedPrompt
                      }
                    }
                  : m
              )
            );
          } else if (ev.type === "error") {
            streamErr = String(ev.data.error ?? "Agent error");
            setError(streamErr);
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          streamErr = err instanceof Error ? err.message : "Streaming failed";
          setError(streamErr);
        }
      } finally {
        setStreamingMessageId(null);
        abortRef.current = null;
        runIdRef.current = null;
      }

      // Sync persisted DB messages, thread metadata, git status & telemetry
      const [refreshedThreadList] = await Promise.all([
        fetchThreads(),
        loadThreadMessages(opts.threadId),
        loadWorkspaceDetails(opts.workspaceId, opts.threadId)
      ]);
      setThreads(refreshedThreadList);
      return { text: finalText, error: streamErr };
    },
    [loadThreadMessages, loadWorkspaceDetails, showToast]
  );

  // Re-attach to a run that is still going on the server (e.g. the PWA was reloaded
  // after an iPhone screen lock). Replays the run's buffered events from the start.
  useEffect(() => {
    if (!activeThreadId || abortRef.current) return;
    const threadId = activeThreadId;
    const ac = new AbortController();
    let cancelled = false;
    void (async () => {
      const run = await fetchActiveRun(threadId).catch(() => null);
      if (!run || cancelled || abortRef.current) return;
      abortRef.current = ac;
      runIdRef.current = run.id;
      const assistantId = `local-run-${run.id}`;
      setMessages((prev) => [
        ...prev,
        {
          id: assistantId,
          threadId,
          role: "assistant",
          agent: run.agent,
          content: "",
          metadata: null,
          createdAt: run.startedAt
        }
      ]);
      setStreamingMessageId(assistantId);
      let text = "";
      try {
        for await (const ev of streamRun(run.id, ac.signal)) {
          if (ev.type === "delta") text += String(ev.data.text ?? "");
          else if (ev.type === "message" && typeof ev.data.text === "string" && ev.data.text) {
            text = text ? `${text.replace(/\n?$/, "\n")}\n${ev.data.text}` : ev.data.text;
          } else if (ev.type === "done" && typeof ev.data.text === "string" && ev.data.text.trim()) {
            text = ev.data.text;
          } else if (ev.type === "error") setError(String(ev.data.error ?? "Agent error"));
          else continue;
          const snapshot = text;
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: snapshot } : m))
          );
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") setError((err as Error).message);
      } finally {
        if (abortRef.current === ac) {
          abortRef.current = null;
          runIdRef.current = null;
          setStreamingMessageId(null);
        }
      }
      if (!cancelled) await loadThreadMessages(threadId).catch(() => undefined);
    })();
    return () => {
      cancelled = true;
      if (abortRef.current === ac) {
        ac.abort();
        abortRef.current = null;
        runIdRef.current = null;
        setStreamingMessageId(null);
      }
    };
  }, [activeThreadId, loadThreadMessages]);

  function stopGeneration() {
    // Closing the stream alone no longer stops the agent (runs survive disconnects),
    // so cancel the server-side run explicitly.
    const runId = runIdRef.current;
    if (runId) void cancelRun(runId).catch(() => undefined);
    abortRef.current?.abort();
  }

  async function handleSend(e?: FormEvent) {
    e?.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || busy) return;

    setBusy(true);
    setError(null);
    setPrompt("");

    try {
      let thread = activeThread;
      if (!thread || thread.workspaceId !== activeWorkspaceId) {
        thread = await createThread({
          workspaceId: activeWorkspaceId,
          title: deriveThreadTitle(trimmed),
          activeAgent: selectedAgent,
          mode: "ask"
        });
        setThreads((prev) => [thread!, ...prev]);
        setActiveThreadId(thread.id);
        setViewMode("thread");
        saveLastThreadId(thread.id);
      } else if (thread.title === "New thread") {
        const renamed = await updateThread(thread.id, { title: deriveThreadTitle(trimmed) });
        thread = renamed;
        setThreads((prev) => prev.map((t) => (t.id === renamed.id ? renamed : t)));
      }

      await runStreamingTurn({
        promptText: trimmed,
        agent: selectedAgent,
        persona: selectedAgent === "grok" ? selectedPersona : undefined,
        threadId: thread.id,
        workspaceId: thread.workspaceId,
        mode: thread.mode
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleHandoff(
    msg: ThreadMessage,
    targetAgent: string,
    targetPersona?: string
  ) {
    if (!msg.content.trim() || busy || !activeThread) return;
    setBusy(true);
    setError(null);
    try {
      const res = await runHandoff({
        from: msg.agent || "assistant",
        to: targetAgent,
        persona: targetPersona,
        output: msg.content,
        instruction: "Continue from previous agent output.",
        workspaceId: activeWorkspaceId,
        threadId: activeThread.id,
        mode: activeThread.mode
      });
      await runStreamingTurn({
        promptText: `Handed off from ${msg.agent || "agent"}:\n\n${msg.content}`,
        agent: targetAgent,
        persona: targetPersona,
        threadId: activeThread.id,
        workspaceId: activeWorkspaceId,
        mode: activeThread.mode
      }).catch(() => undefined);
      if (res.error) setError(res.error);
      showToast(`Handed off → ${targetPersona ? `@${targetPersona}` : targetAgent}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Handoff failed");
    } finally {
      setBusy(false);
    }
  }

  // Quick handoff from Decision Popover / Agent Status Bar
  async function handleQuickHandoff(targetAgent: string) {
    const lastAssistant = [...messages]
      .reverse()
      .find((m) => m.role === "assistant" && m.content.trim());
    if (!lastAssistant) {
      await handleSelectAgent(targetAgent);
      return;
    }
    await handleSelectAgent(targetAgent);
    await handleHandoff(lastAssistant, targetAgent);
  }

  // 1-tap capture with assist: true + graceful fallback to CaptureModal if offline
  async function handleCaptureFromMessage(msg: ThreadMessage, kind: "idea" | "adr" | "state") {
    try {
      await captureContext({
        kind,
        workspaceId: activeWorkspaceId,
        threadId: activeThreadId ?? undefined,
        messageId: msg.id.startsWith("local-") ? undefined : msg.id,
        content: msg.content,
        assist: true,
        mergeState: kind === "state" ? true : undefined
      });
      await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
      showToast(
        kind === "idea"
          ? "Distilled & saved Idea"
          : kind === "adr"
            ? "Distilled & drafted ADR"
            : "Distilled & updated STATE.md"
      );
    } catch {
      // Graceful fallback to prefilled manual dialog
      const firstLine = msg.content.split("\n").find((l) => l.trim())?.slice(0, 80) ?? "";
      setCaptureDraft({
        kind,
        title: firstLine.replace(/^#+\s*/, ""),
        body: msg.content,
        context: msg.content,
        sourceNote: "Agent distillation unavailable — review & save directly."
      });
      setCaptureModalOpen(true);
    }
  }

  async function handleCopyForGrok(msg: ThreadMessage) {
    try {
      const packed = await packGrokPrompt({
        prompt: msg.content,
        persona: selectedPersona,
        workspaceId: activeWorkspaceId,
        threadId: activeThreadId ?? undefined
      });
      const ok = await copyToClipboard(packed.packedPrompt);
      showToast(ok ? `Copied ${packed.persona.handle} prompt` : "Copy failed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to pack Grok prompt");
    }
  }

  async function handleSubmitGrokReply(opts: {
    grokRequestId: string;
    reply: string;
    personaId?: string;
  }) {
    setBusy(true);
    setError(null);
    try {
      await submitGrokReply({
        id: opts.grokRequestId,
        reply: opts.reply,
        workspaceId: activeWorkspaceId,
        threadId: activeThreadId ?? undefined,
        personaId: opts.personaId
      });
      if (activeThreadId) {
        await loadThreadMessages(activeThreadId);
      }
      await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
      showToast("Grok reply logged into thread");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit Grok reply");
    } finally {
      setBusy(false);
    }
  }

  // 2-Step Review Chain Execution (Always pauses between Step 1 and Step 2)
  async function handleStartChain(preset: TwoStepChainPreset, goalPrompt: string) {
    if (busy) return;
    setBusy(true);
    setError(null);

    try {
      let thread = activeThread;
      if (!thread || thread.workspaceId !== activeWorkspaceId) {
        thread = await createThread({
          workspaceId: activeWorkspaceId,
          title: deriveThreadTitle(goalPrompt),
          activeAgent: preset.step1Agent,
          mode: "ask"
        });
        setThreads((prev) => [thread!, ...prev]);
        setActiveThreadId(thread.id);
        setViewMode("thread");
        saveLastThreadId(thread.id);
      }

      const step1FullPrompt = `${preset.step1Instruction}\n\nGoal:\n${goalPrompt}`;
      setActiveChain({
        presetId: preset.id,
        label: preset.label,
        workspaceId: activeWorkspaceId,
        threadId: thread.id,
        phase: "step1_running",
        step1Agent: preset.step1Agent,
        step1Persona: preset.step1Persona,
        step1Prompt: step1FullPrompt,
        step1Output: "",
        step2Agent: preset.step2Agent,
        step2Persona: preset.step2Persona,
        step2Prompt: "",
        step2NeedsEdit: preset.step2NeedsEdit
      });

      const step1Result = await runStreamingTurn({
        promptText: step1FullPrompt,
        agent: preset.step1Agent,
        persona: preset.step1Persona,
        threadId: thread.id,
        workspaceId: activeWorkspaceId,
        mode: "ask"
      });

      if (step1Result.error) {
        setActiveChain((prev) =>
          prev ? { ...prev, phase: "error", error: step1Result.error } : null
        );
        return;
      }

      const step2DefaultPrompt = `${preset.step2Instruction}\n\nApproved Step 1 Output:\n${step1Result.text}`;
      setActiveChain((prev) =>
        prev
          ? {
              ...prev,
              phase: "awaiting_approval",
              step1Output: step1Result.text,
              step2Prompt: step2DefaultPrompt
            }
          : null
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveChainStep2(approvedPrompt: string) {
    if (!activeChain || busy) return;
    setBusy(true);
    setError(null);
    setActiveChain((prev) => (prev ? { ...prev, phase: "step2_running" } : null));

    try {
      let mode: ThreadMode = activeThread?.mode ?? "ask";
      if (activeChain.step2NeedsEdit && activeWorkspace.kind === "repo" && mode !== "edit") {
        await handleToggleMode("edit");
        mode = "edit";
      }

      const res = await runStreamingTurn({
        promptText: approvedPrompt,
        agent: activeChain.step2Agent,
        persona: activeChain.step2Persona,
        threadId: activeChain.threadId,
        workspaceId: activeChain.workspaceId,
        mode
      });

      if (res.error) {
        setActiveChain((prev) => (prev ? { ...prev, phase: "error", error: res.error } : null));
      } else {
        setActiveChain(null);
        showToast("2-step chain completed");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncBrain(action: "pull" | "push" | "sync", confirmPush = false) {
    setBrainSyncBusy(true);
    setError(null);
    try {
      const res = await triggerBrainSync({ action, confirmPush });
      setBrainSyncStatus(res.status);
      setLastBrainSyncResult(res);
      await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
      if (res.pushed) {
        showToast("Brain pushed to GitHub");
      } else if (res.committed) {
        showToast(`Committed Markdown (${res.commitSha})`);
      } else if (res.pulled) {
        showToast("Brain pulled cleanly");
      } else {
        showToast("Global Brain is up to date");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Brain sync failed");
    } finally {
      setBrainSyncBusy(false);
    }
  }

  async function handleRegisterRepo(repo: DiscoveredRepo) {
    try {
      const created = await registerWorkspace({
        name: repo.name,
        path: repo.path,
        defaultAgent: "antigravity"
      });
      await refreshAll();
      showToast(`Registered ${created.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register repository");
    }
  }

  const lastAssistantAvailable = useMemo(
    () => messages.some((m) => m.role === "assistant" && m.content.trim().length > 0),
    [messages]
  );

  const toggleTheme = useCallback(() => setTheme((t) => (t === "dark" ? "light" : "dark")), []);
  const openDiff = useCallback((filePath: string | null = null) => {
    setDiffInitialFile(filePath);
    setDiffDrawerOpen(true);
  }, []);
  const openInspector = useCallback((tab?: InspectorTab) => {
    if (tab) setInspectorTab(tab);
    if (window.matchMedia("(min-width: 1024px)").matches) {
      setDesktopInspectorOpen(true);
    } else {
      setMobileInspectorOpen(true);
    }
  }, []);

  const changedCount =
    activeWorkspace.kind === "repo" ? (gitStatus?.changedCount ?? 0) : 0;
  const agentDisplayName =
    selectedAgent === "grok"
      ? `@${selectedPersona}`
      : (telemetry?.agents.find((a) => a.id === selectedAgent)?.displayName ??
        (selectedAgent === "antigravity" ? "Antigravity" : "Claude"));
  const isEditMode = activeThread?.mode === "edit" && activeWorkspace.kind === "repo";

  const sidebarContent = (
    <WorkspaceSidebar
      workspaces={workspaces}
      threads={threads}
      activeWorkspaceId={activeWorkspaceId}
      activeThreadId={activeThreadId}
      viewMode={viewMode}
      identity={identity}
      theme={theme}
      onGoHome={() => {
        setViewMode("hub");
        setMobileNavOpen(false);
      }}
      onSelectWorkspace={(wsId) => {
        void handleOpenWorkspace(wsId);
      }}
      onSelectThread={(t) => {
        void handleSelectThread(t);
      }}
      onNewThread={(wsId) => {
        void handleNewThread(wsId);
      }}
      onDeleteThread={(id) => {
        void handleDeleteThread(id);
      }}
      onToggleTheme={toggleTheme}
      onOpenCommandPalette={() => {
        setMobileNavOpen(false);
        setCommandOpen(true);
      }}
    />
  );

  const renderInspector = (onClose?: () => void) => (
    <InspectorPanel
      tab={inspectorTab}
      onTabChange={setInspectorTab}
      contextData={contextData}
      telemetry={telemetry}
      gitStatus={gitStatus}
      brainSyncStatus={brainSyncStatus}
      brainSyncBusy={brainSyncBusy}
      lastBrainSyncResult={lastBrainSyncResult}
      identity={identity}
      theme={theme}
      savedToken={getSavedToken()}
      onSyncBrain={handleSyncBrain}
      onOpenDiffDrawer={() => openDiff(null)}
      onOpenCapture={(kind) => {
        setCaptureDraft({ kind });
        setCaptureModalOpen(true);
      }}
      onToggleTheme={toggleTheme}
      onSaveToken={(token) => {
        setSavedToken(token);
        void refreshAll();
      }}
      onRefreshTools={async () => {
        const tel = await fetchTelemetry(activeWorkspaceId, true);
        setTelemetry(tel);
        showToast("Refreshed host tool health");
      }}
      onClose={onClose}
    />
  );

  return (
    <div className="studio-shell flex w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop left rail (>= 1024px) */}
      <aside className="safe-pt hidden w-[264px] shrink-0 flex-col bg-[var(--bg-sidebar)] hairline-r lg:flex">
        {sidebarContent}
      </aside>

      {/* Center canvas */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="safe-pt shrink-0">
          <div className="flex h-[52px] items-center gap-1 px-2 sm:px-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open companies and threads"
              className="btn-icon lg:hidden"
            >
              <PanelLeft className="h-[18px] w-[18px]" />
            </button>

            {/* Title: tap to jump anywhere (command palette) */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="group flex min-w-0 items-center gap-1.5 rounded-[10px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
            >
              {viewMode === "hub" ? (
                <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">Home</span>
              ) : (
                <>
                  <span
                    className={`truncate text-[14px] ${
                      activeThread ? "hidden text-[var(--text-muted)] sm:inline" : "font-semibold text-[var(--text-primary)]"
                    }`}
                  >
                    {activeWorkspace.name}
                  </span>
                  {activeThread && (
                    <>
                      <span className="hidden text-[var(--text-subtle)] sm:inline">/</span>
                      <span className="max-w-[52vw] truncate text-[14px] font-semibold text-[var(--text-primary)] sm:max-w-[420px]">
                        {activeThread.title}
                      </span>
                    </>
                  )}
                </>
              )}
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)] transition-colors group-hover:text-[var(--text-muted)]" />
            </button>

            <div className="ml-auto flex items-center gap-0.5">
              {viewMode === "thread" && changedCount > 0 && (
                <button
                  type="button"
                  onClick={() => openDiff(null)}
                  title="Review changes"
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <GitBranch className="h-4 w-4" />
                  <span>{changedCount}</span>
                  <span className="hidden sm:inline">changed</span>
                </button>
              )}

              {viewMode === "thread" && (
                <button
                  type="button"
                  onClick={() => void handleNewThread(activeWorkspaceId)}
                  aria-label="New thread"
                  title="New thread"
                  className="btn-icon"
                >
                  <SquarePen className="h-[18px] w-[18px]" />
                </button>
              )}

              {/* Inspector: sheet below lg, side panel on lg+ */}
              <button
                type="button"
                onClick={() => setMobileInspectorOpen(true)}
                aria-label="Open inspector"
                title="Inspector"
                className="btn-icon lg:hidden"
              >
                <PanelRight className="h-[18px] w-[18px]" />
              </button>
              <button
                type="button"
                onClick={() => setDesktopInspectorOpen((v) => !v)}
                aria-label={desktopInspectorOpen ? "Hide inspector" : "Show inspector"}
                aria-pressed={desktopInspectorOpen}
                title={desktopInspectorOpen ? "Hide inspector" : "Show inspector"}
                className={`btn-icon hidden lg:inline-flex ${desktopInspectorOpen ? "!text-[var(--text-primary)]" : ""}`}
              >
                <PanelRight className="h-[18px] w-[18px]" />
              </button>
            </div>
          </div>
        </header>

        {/* Auth fallback (only when the server really returns 401) */}
        {authBlocked && (
          <div className="mx-auto mt-1 flex w-full max-w-3xl px-4 sm:px-6">
            <div className="flex flex-1 flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--bg-card)] px-4 py-3 text-[13px] text-[var(--text-secondary)]">
              <span className="flex items-center gap-2">
                <span className="dot bg-[var(--status-warn)]" />
                The server asked for a HUB_TOKEN.
              </span>
              <button type="button" onClick={() => openInspector("usage")} className="btn btn-primary btn-sm">
                Enter token
              </button>
            </div>
          </div>
        )}

        {error && !authBlocked && (
          <div className="mx-auto mt-1 flex w-full max-w-3xl px-4 sm:px-6 anim-rise" role="alert">
            <div className="flex flex-1 items-start gap-2.5 rounded-xl bg-[var(--bg-card)] py-2.5 pl-3.5 pr-1.5 text-[13px] text-[var(--text-secondary)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-err)]" />
              <span className="min-w-0 flex-1 break-words pt-px">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
                className="btn-icon btn-icon-sm !h-6 !w-6"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {toast && (
          <div
            role="status"
            className="pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+60px)] z-[70] inline-flex -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--bg-elevated)] px-4 py-2 text-[13px] font-medium text-[var(--text-primary)] shadow-[var(--shadow-elevated)] anim-rise"
          >
            <Check className="h-4 w-4 text-[var(--status-ok)]" />
            <span>{toast}</span>
          </div>
        )}

        {viewMode === "hub" ? (
          <CompanyHub
            workspaces={workspaces}
            discovered={discovered}
            threads={threads}
            brainSyncStatus={brainSyncStatus}
            brainSyncBusy={brainSyncBusy}
            lastBrainSyncResult={lastBrainSyncResult}
            onSyncBrain={handleSyncBrain}
            onOpenWorkspace={(wsId) => void handleOpenWorkspace(wsId)}
            onNewThread={(wsId) => void handleNewThread(wsId)}
            onRegisterRepo={handleRegisterRepo}
            onOpenBrainTab={() => openInspector("brain")}
          />
        ) : (
          <>
            <main className="flex-1 overflow-y-auto thin-scroll">
              <MessageList
                messages={messages}
                pendingGrokRequests={pendingGrokRequests}
                personas={personas}
                busy={busy}
                streamingMessageId={streamingMessageId}
                workspaceName={activeWorkspace.name}
                agentName={agentDisplayName}
                canEdit={activeWorkspace.kind === "repo"}
                onHandoff={handleHandoff}
                onCaptureFromMessage={handleCaptureFromMessage}
                onCopyForGrok={handleCopyForGrok}
                onSubmitGrokReply={handleSubmitGrokReply}
                onOpenFileDiff={(filePath) => openDiff(filePath)}
              />
              <div ref={messagesEndRef} />
            </main>

            {/* Composer */}
            <footer className="safe-pb shrink-0 px-3 sm:px-6">
              <div className="mx-auto max-w-3xl">
                {activeChain && (
                  <ChainStrip
                    chain={activeChain}
                    onApproveStep2={(p) => void handleApproveChainStep2(p)}
                    onCancel={() => setActiveChain(null)}
                  />
                )}

                {showAccountControls && <UsageStrip state={accountsState} selectedAgent={selectedAgent} />}

                <form
                  onSubmit={handleSend}
                  className={`rounded-[20px] bg-[var(--bg-surface)] shadow-[var(--shadow-soft)] transition-[border-color] duration-200 border ${
                    isEditMode ? "border-[var(--accent-soft)]" : "border-[var(--border-hairline)]"
                  } focus-within:border-[var(--border-strong)]`}
                >
                  <textarea
                    ref={composerRef}
                    rows={1}
                    aria-label="Message"
                    placeholder={
                      selectedAgent === "grok"
                        ? `Message @${selectedPersona}…`
                        : isEditMode
                          ? `Describe the change for ${activeWorkspace.name}…`
                          : `Ask ${agentDisplayName} anything…`
                    }
                    value={prompt}
                    onChange={(e) => handlePromptChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    className="block max-h-[200px] min-h-[48px] w-full resize-none bg-transparent px-4 pb-1 pt-3.5 text-[16px] leading-[1.5] text-[var(--text-primary)] placeholder:text-[var(--text-subtle)] focus:outline-none sm:text-[15px]"
                  />

                  <div className="flex items-center gap-1 px-2 pb-2">
                    <button
                      type="button"
                      onClick={() => setCommandOpen(true)}
                      aria-label="Actions and review chains"
                      title="Actions and review chains (⌘K)"
                      className="btn-icon btn-icon-sm !h-8 !w-8"
                    >
                      <Plus className="h-[18px] w-[18px]" />
                    </button>

                    <AgentStatusBar
                      selectedAgent={selectedAgent}
                      selectedPersona={selectedPersona}
                      personas={personas}
                      agents={telemetry?.agents ?? []}
                      contextBudget={telemetry?.contextBudget ?? null}
                      tools={telemetry?.tools ?? null}
                      mode={alwaysEdit ? "edit" : (activeThread?.mode ?? "ask")}
                      alwaysEdit={alwaysEdit}
                      workspaceKind={activeWorkspace.kind}
                      worktreeBranch={activeThread?.worktreeBranch ?? gitStatus?.worktreeBranch ?? null}
                      pendingGrokCount={pendingGrokRequests.length}
                      hasLastAssistantMessage={lastAssistantAvailable}
                      onSelectAgent={(id) => void handleSelectAgent(id)}
                      onSelectPersona={(pid) => setSelectedPersona(pid)}
                      onToggleMode={(m) => void handleToggleMode(m)}
                      onQuickHandoff={(to) => void handleQuickHandoff(to)}
                      onOpenWorktreeDiff={() => openDiff(null)}
                      accounts={accountsState.accounts ?? []}
                      pickers={
                        showAccountControls ? (
                          <>
                            <ModelPicker state={accountsState} selectedAgent={selectedAgent} />
                            <ThinkingPicker state={accountsState} selectedAgent={selectedAgent} />
                          </>
                        ) : null
                      }
                    />

                    <div className="ml-auto flex items-center">
                      <VoiceButton onTranscript={handleVoiceTranscript} onError={showToast} />
                      {busy ? (
                        <button
                          type="button"
                          onClick={stopGeneration}
                          aria-label="Stop generation"
                          title="Stop"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--bg-canvas)] transition-opacity hover:opacity-85"
                        >
                          <Square className="h-3 w-3 fill-current" />
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={!prompt.trim()}
                          aria-label="Send message"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--bg-canvas)] transition-[opacity,transform] hover:opacity-85 active:scale-95 disabled:bg-[var(--bg-active)] disabled:text-[var(--text-subtle)] disabled:opacity-100"
                        >
                          <ArrowUp className="h-4 w-4" strokeWidth={2.25} />
                        </button>
                      )}
                    </div>
                  </div>
                </form>
              </div>
            </footer>
          </>
        )}
      </div>

      {/* Desktop right inspector (>= 1024px), collapsed by default */}
      {desktopInspectorOpen && (
        <aside className="safe-pt hidden w-[340px] shrink-0 flex-col bg-[var(--bg-sidebar)] hairline-l lg:flex">
          {renderInspector()}
        </aside>
      )}

      {/* iPad & iPhone: left drawer (companies + threads) */}
      <Dialog.Root open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-[var(--scrim)] lg:hidden" />
          <Dialog.Content
            aria-describedby={undefined}
            className="anim-drawer-left safe-pt fixed inset-y-0 left-0 z-50 w-[300px] max-w-[86vw] bg-[var(--bg-sidebar)] shadow-[var(--shadow-elevated)] lg:hidden"
          >
            <Dialog.Title className="sr-only">Companies and threads</Dialog.Title>
            {sidebarContent}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* iPhone bottom sheet / iPad right sheet: Brain, Changes, Status */}
      <Dialog.Root open={mobileInspectorOpen} onOpenChange={setMobileInspectorOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="anim-overlay fixed inset-0 z-40 bg-[var(--scrim)] lg:hidden" />
          <Dialog.Content
            aria-describedby={undefined}
            className="anim-sheet fixed inset-x-0 bottom-0 z-50 flex h-[86dvh] flex-col overflow-hidden rounded-t-[20px] bg-[var(--bg-sidebar)] shadow-[var(--shadow-elevated)] md:inset-y-0 md:left-auto md:right-0 md:h-auto md:w-[380px] md:rounded-none md:border-l md:border-[var(--border-hairline)] md:pt-[env(safe-area-inset-top)] lg:hidden"
          >
            <div className="sheet-grabber shrink-0 md:hidden" />
            <Dialog.Title className="sr-only">Inspector</Dialog.Title>
            <div className="min-h-0 flex-1">{renderInspector(() => setMobileInspectorOpen(false))}</div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <DiffDrawer
        open={diffDrawerOpen}
        onOpenChange={setDiffDrawerOpen}
        workspaceId={activeWorkspaceId}
        workspaceName={activeWorkspace.name}
        threadId={activeThreadId}
        initialFilePath={diffInitialFile}
        onAfterMutate={async () => {
          await refreshAll();
        }}
      />

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        workspaces={workspaces}
        personas={personas}
        theme={theme}
        activeWorkspaceKind={activeWorkspace.kind}
        onGoHome={() => setViewMode("hub")}
        onSelectWorkspace={(wsId) => void handleOpenWorkspace(wsId)}
        onNewThread={() => void handleNewThread(activeWorkspaceId)}
        onSelectAgent={(agentId, personaId) => void handleSelectAgent(agentId, personaId)}
        onOpenCapture={(kind) => {
          setCaptureDraft({ kind });
          setCaptureModalOpen(true);
        }}
        onOpenDiffDrawer={() => openDiff(null)}
        onSyncBrain={() => void handleSyncBrain("sync", false)}
        onToggleTheme={toggleTheme}
        onStartChain={(preset, goal) => void handleStartChain(preset, goal)}
      />

      <CaptureModal
        open={captureModalOpen}
        onOpenChange={setCaptureModalOpen}
        workspaceId={activeWorkspaceId}
        workspaceName={activeWorkspace.name}
        draft={captureDraft}
        onSaved={async (msg) => {
          await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
          showToast(msg);
        }}
      />
    </div>
  );
}
