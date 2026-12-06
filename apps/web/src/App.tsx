import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  GitBranch,
  Minimize2,
  PanelLeft,
  PanelRight,
  Plus,
  Send,
  Sparkles,
  Square,
  SquarePen,
  Volume2,
  VolumeX,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  captureContext,
  compactThreadSession,
  createThread,
  deleteOutput,
  deleteThread,
  ensureWorktree,
  fetchBrainSyncStatus,
  fetchContext,
  fetchDecisions,
  fetchGitStatus,
  fetchGrokPending,
  fetchGrokPersonas,
  fetchLessons,
  fetchMeWithPolicy,
  fetchOutputs,
  fetchReviewItems,
  fetchTelemetry,
  fetchThread,
  fetchThreads,
  fetchWorkspaces,
  getSavedToken,
  packGrokPrompt,
  registerWorkspace,
  updateWorkspaceRoles,
  resetThreadSession,
  runHandoff,
  setSavedToken,
  cancelRun,
  fetchActiveRun,
  fetchActiveRuns,
  fetchMascotManifest,
  streamChat,
  streamRun,
  submitGrokReply,
  submitMessageQuestionAnswers,
  switchThreadCapacity,
  triggerBrainSync,
  updateThread
} from "./api.ts";
import { AgentStatusBar } from "./components/AgentStatusBar.tsx";
import {
  isAccountAgent,
  ModelPicker,
  ThinkingPicker,
  UsageHeaderPill,
  useAccounts
} from "./components/AccountControls.tsx";
import { CapacitySwitcherBanner } from "./components/CapacitySwitcherBanner.tsx";
import { CaptureModal, type CaptureDraft } from "./components/CaptureModal.tsx";
import { ChainStrip } from "./components/ChainStrip.tsx";
import { CommandPalette } from "./components/CommandPalette.tsx";
import { CompanyHub } from "./components/CompanyHub.tsx";
import { ContextRing } from "./components/ContextRing.tsx";
import { DecisionHistoryModal } from "./components/DecisionHistoryModal.tsx";
import { DiffDrawer } from "./components/DiffDrawer.tsx";
import { DistillReviewSheet } from "./components/DistillReviewSheet.tsx";
import { InspectorPanel, type InspectorTab } from "./components/InspectorPanel.tsx";
import { MascotLabModal } from "./components/MascotLabModal.tsx";
import { MessageList } from "./components/MessageList.tsx";
import { OutputPreviewModal } from "./components/OutputPreviewModal.tsx";
import { RoamingMascotDock } from "./components/RoamingMascotDock.tsx";
import { VoiceButton } from "./components/VoiceButton.tsx";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.tsx";
import type {
  ActiveChainState,
  AuthIdentity,
  BrainSyncResult,
  BrainSyncStatus,
  ContextPayload,
  DecisionRecord,
  DiscoveredRepo,
  GitStatusResult,
  GrokPersonaInfo,
  GrokRequestRecord,
  LessonRecord,
  MascotManifestResponse,
  ReviewItemRecord,
  RoleSourceView,
  RunOutputRecord,
  RunSnapshot,
  TelemetryPayload,
  ThreadMessage,
  ThreadMode,
  ThreadRecord,
  TwoStepChainPreset,
  WorkspaceRolePaths,
  WorkspaceWithMeta
} from "./types.ts";
import {
  isSoundEnabled,
  playSound,
  setSoundEnabled as persistSoundEnabled,
  triggerHaptic
} from "./utils/feedback.ts";
import {
  capacityTrigger,
  loadDismissedCapacityKeys,
  rankCapacityOptions,
  saveDismissedCapacityKeys,
  type CapacityOption
} from "./utils/capacity.ts";
import { copyToClipboard, inferContextWindowClient } from "./utils/format.ts";
import { deriveMascotMood } from "./utils/mascot.ts";
import { applyStreamEventToMessage } from "./utils/streamReducer.ts";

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
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [lessons, setLessons] = useState<LessonRecord[]>([]);
  const [decisionsSource, setDecisionsSource] = useState<RoleSourceView | null>(null);
  const [lessonsSource, setLessonsSource] = useState<RoleSourceView | null>(null);
  const [reviewItems, setReviewItems] = useState<ReviewItemRecord[]>([]);
  const [outputs, setOutputs] = useState<RunOutputRecord[]>([]);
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
  const [decisionModalOpen, setDecisionModalOpen] = useState(false);
  const [decisionModalTopic, setDecisionModalTopic] = useState<string | null>(null);
  const [distillSheetOpen, setDistillSheetOpen] = useState(false);
  const [previewOutput, setPreviewOutput] = useState<RunOutputRecord | null>(null);
  const [mascotManifest, setMascotManifest] = useState<MascotManifestResponse | null>(null);
  const [mascotLabOpen, setMascotLabOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get("lab") === "mascot";
    } catch {
      return false;
    }
  });
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(isSoundEnabled);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activeRuns, setActiveRuns] = useState<RunSnapshot[]>([]);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [compacting, setCompacting] = useState(false);
  const [capacityBusyId, setCapacityBusyId] = useState<string | null>(null);
  const [dismissedCapacityKeys, setDismissedCapacityKeys] = useState<string[]>(() => loadDismissedCapacityKeys());
  const [dismissedNudgeKey, setDismissedNudgeKey] = useState<string | null>(null);
  const [queuedPrompts, setQueuedPrompts] = useState<
    Array<{ id: string; text: string; agent: string; persona?: string; threadId: string }>
  >([]);
  const [finishedDockBanner, setFinishedDockBanner] = useState<{
    threadId: string | null;
    title: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef<string | null>(null);
  const streamingIdRef = useRef<string | null>(null);
  const streamingThreadRef = useRef<string | null>(null);
  const lastGitRefreshRef = useRef<number>(0);
  const isNearBottomRef = useRef<boolean>(true);
  const autoPopOnStopRef = useRef<boolean>(false);
  const skipNextAutoQueueRef = useRef<boolean>(false);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const prevActiveRunsRef = useRef<RunSnapshot[]>([]);
  const [alwaysEdit, setAlwaysEdit] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const reloadMascotManifest = useCallback(async () => {
    const data = await fetchMascotManifest();
    setMascotManifest(data);
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabledState((prev) => {
      const next = !prev;
      persistSoundEnabled(next);
      if (next) playSound("pop", true);
      return next;
    });
  }, []);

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
          decisionsCount: 0,
          lessonsCount: 0,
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
      const [ctx, tel, personaList, pendingReqs, syncSt, decList, lessonList, revList, outList] =
        await Promise.all([
          fetchContext(wsId),
          fetchTelemetry(wsId),
          fetchGrokPersonas(wsId),
          fetchGrokPending({ workspaceId: wsId, status: "pending" }),
          fetchBrainSyncStatus().catch(() => null),
          fetchDecisions({ workspaceId: wsId, status: "current" }).catch(() => ({
            decisions: [],
            source: null
          })),
          fetchLessons(wsId).catch(() => ({ lessons: [], source: null })),
          fetchReviewItems({ workspaceId: wsId, status: "pending" }).catch(() => []),
          fetchOutputs({ workspaceId: wsId }).catch(() => [])
        ]);
      setContextData(ctx);
      setTelemetry(tel);
      setPersonas(personaList);
      setPendingGrokRequests(pendingReqs);
      setDecisions(decList.decisions);
      setDecisionsSource(decList.source);
      setLessons(lessonList.lessons);
      setLessonsSource(lessonList.source);
      setReviewItems(revList);
      setOutputs(outList);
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
    setMessages((prev) => {
      const liveId = streamingIdRef.current;
      if (liveId && streamingThreadRef.current === threadId) {
        const liveMsg = prev.find((m) => m.id === liveId);
        if (liveMsg && !data.messages.some((m) => m.id === liveMsg.id)) {
          return [...data.messages, liveMsg];
        }
      }
      return data.messages;
    });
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
    void reloadMascotManifest().catch(() => undefined);
  }, [refreshAll, reloadMascotManifest]);

  // Poll active runs lightly when busy, watching background runs, or on CompanyHub
  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const current = await fetchActiveRuns();
        if (cancelled) return;
        const prev = prevActiveRunsRef.current;
        const endedBg = prev.find(
          (p) =>
            !current.some((c) => c.id === p.id) &&
            (p.threadId !== activeThreadId || viewMode !== "thread")
        );
        if (endedBg) {
          const matchedThread = endedBg.threadId
            ? threads.find((t) => t.id === endedBg.threadId)
            : undefined;
          setFinishedDockBanner({
            threadId: endedBg.threadId ?? null,
            title: matchedThread ? `${matchedThread.title} finished!` : "Background run finished!"
          });
          playSound("success");
          triggerHaptic("success");
        }
        prevActiveRunsRef.current = current;
        setActiveRuns(current);
      } catch {
        // Ignore transient polling failures
      }
    }
    void poll();
    const shouldPollFast = busy || activeRuns.length > 0 || viewMode === "hub";
    const interval = window.setInterval(poll, shouldPollFast ? 3500 : 12000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [busy, activeRuns.length, viewMode, activeThreadId, threads]);

  useEffect(() => {
    if (!finishedDockBanner) return;
    const t = window.setTimeout(() => setFinishedDockBanner(null), 8500);
    return () => window.clearTimeout(t);
  }, [finishedDockBanner]);

  const streamingMsgSnapshot = useMemo(
    () => (streamingMessageId ? messages.find((m) => m.id === streamingMessageId) ?? null : null),
    [messages, streamingMessageId]
  );
  const streamingContentLen = streamingMsgSnapshot?.content.length ?? 0;
  const streamingActivityLen = Array.isArray(streamingMsgSnapshot?.metadata?.activity)
    ? streamingMsgSnapshot.metadata.activity.length
    : 0;

  useEffect(() => {
    if (!isNearBottomRef.current) return;
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, streamingMessageId]);

  useEffect(() => {
    if (!streamingMessageId || !isNearBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [streamingMessageId, streamingContentLen, streamingActivityLen]);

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

  const refreshGitStatusDebounced = useCallback((workspaceId: string, threadId: string) => {
    const now = Date.now();
    if (now - lastGitRefreshRef.current < 2500) return;
    lastGitRefreshRef.current = now;
    void fetchGitStatus({ workspaceId, threadId })
      .then((git) => setGitStatus(git))
      .catch(() => undefined);
  }, []);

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

      streamingIdRef.current = assistantId;
      streamingThreadRef.current = opts.threadId;
      setMessages((prev) => [...prev, userMsg, placeholder]);
      setStreamingMessageId(assistantId);
      const ac = new AbortController();
      abortRef.current = ac;

      let currentMsg: ThreadMessage = placeholder;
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
            if (typeof ev.data.runId === "string") {
              runIdRef.current = ev.data.runId;
              setActiveRunId(ev.data.runId);
            }
          } else if (ev.type === "reconnecting") {
            showToast("Connection dropped — the agent keeps running, reconnecting…");
          } else if (ev.type === "end") {
            if (ev.data.status === "expired") {
              streamErr = "Lost track of this run; reloading the thread from the server.";
            }
          } else {
            const res = applyStreamEventToMessage(currentMsg, ev);
            currentMsg = res.msg;
            const nextMsg = currentMsg;
            if (nextMsg.content) finalText = nextMsg.content;

            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? nextMsg : m))
            );

            if (res.worktreeBranch || res.liveContextUsage) {
              setThreads((prev) =>
                prev.map((t) =>
                  t.id === opts.threadId
                    ? {
                        ...t,
                        ...(res.worktreeBranch ? { worktreeBranch: res.worktreeBranch } : {}),
                        ...(res.liveContextUsage ? { contextUsage: res.liveContextUsage } : {})
                      }
                    : t
                )
              );
            }
            if (res.gitDirty) {
              refreshGitStatusDebounced(opts.workspaceId, opts.threadId);
            }
            if (res.error) {
              streamErr = res.error;
              setError(res.error);
            }
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          streamErr = err instanceof Error ? err.message : "Streaming failed";
          setError(streamErr);
        }
      } finally {
        if (streamingIdRef.current === assistantId) {
          streamingIdRef.current = null;
          streamingThreadRef.current = null;
        }
        setStreamingMessageId(null);
        abortRef.current = null;
        runIdRef.current = null;
        setActiveRunId(null);
      }

      if (streamErr) {
        playSound("error");
        triggerHaptic("error");
      } else if (!ac.signal.aborted) {
        playSound("success");
        triggerHaptic("success");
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
    [loadThreadMessages, loadWorkspaceDetails, refreshGitStatusDebounced, showToast]
  );

  // Re-attach to a run that is still going on the server (e.g. the PWA was reloaded
  // after an iPhone screen lock or thread switch). Replays the run's buffered events.
  useEffect(() => {
    if (!activeThreadId || abortRef.current) return;
    const threadId = activeThreadId;
    const ac = new AbortController();
    let cancelled = false;
    let reattachedBusy = false;

    void (async () => {
      const run = await fetchActiveRun(threadId).catch(() => null);
      if (!run || cancelled || abortRef.current) return;
      abortRef.current = ac;
      runIdRef.current = run.id;
      const assistantId = `local-run-${run.id}`;
      streamingIdRef.current = assistantId;
      streamingThreadRef.current = threadId;
      reattachedBusy = true;
      setBusy(true);
      setActiveRunId(run.id);
      setStreamingMessageId(assistantId);
      const initialMsg: ThreadMessage = {
        id: assistantId,
        threadId,
        role: "assistant",
        agent: run.agent,
        content: "",
        metadata: null,
        createdAt: run.startedAt
      };
      let currentMsg: ThreadMessage = initialMsg;
      setMessages((prev) => (prev.some((m) => m.id === assistantId) ? prev : [...prev, initialMsg]));

      try {
        for await (const ev of streamRun(run.id, ac.signal)) {
          if (ev.type === "reconnecting") {
            showToast("Connection dropped — the agent keeps running, reconnecting…");
            continue;
          }
          if (ev.type === "end" || ev.type === "run" || ev.type === "ping") {
            continue;
          }
          const res = applyStreamEventToMessage(currentMsg, ev);
          currentMsg = res.msg;
          const nextMsg = currentMsg;

          setMessages((prev) =>
            prev.some((m) => m.id === assistantId)
              ? prev.map((m) => (m.id === assistantId ? nextMsg : m))
              : [...prev, nextMsg]
          );

          if (res.worktreeBranch || res.liveContextUsage) {
            setThreads((prev) =>
              prev.map((t) =>
                t.id === threadId
                  ? {
                      ...t,
                      ...(res.worktreeBranch ? { worktreeBranch: res.worktreeBranch } : {}),
                      ...(res.liveContextUsage ? { contextUsage: res.liveContextUsage } : {})
                    }
                  : t
              )
            );
          }
          if (res.gitDirty) {
            refreshGitStatusDebounced(run.workspaceId, threadId);
          }
          if (res.error) {
            setError(res.error);
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") setError((err as Error).message);
      } finally {
        if (streamingIdRef.current === assistantId) {
          streamingIdRef.current = null;
          streamingThreadRef.current = null;
        }
        if (abortRef.current === ac) {
          abortRef.current = null;
          runIdRef.current = null;
          setActiveRunId(null);
          setStreamingMessageId(null);
        }
        if (reattachedBusy) {
          setBusy(false);
        }
      }
      if (!cancelled) {
        await Promise.all([
          loadThreadMessages(threadId).catch(() => undefined),
          loadWorkspaceDetails(run.workspaceId, threadId).catch(() => undefined)
        ]);
      }
    })();

    return () => {
      cancelled = true;
      if (abortRef.current === ac) {
        ac.abort();
        abortRef.current = null;
        runIdRef.current = null;
        if (streamingIdRef.current?.startsWith("local-run-")) {
          streamingIdRef.current = null;
          streamingThreadRef.current = null;
        }
        setActiveRunId(null);
        setStreamingMessageId(null);
        if (reattachedBusy) setBusy(false);
      }
    };
  }, [activeThreadId, loadThreadMessages, loadWorkspaceDetails, refreshGitStatusDebounced, showToast]);

  function stopGeneration(allowAutoQueue = false) {
    // Closing the stream alone no longer stops the agent (runs survive disconnects),
    // so cancel the server-side run explicitly.
    if (!allowAutoQueue) {
      skipNextAutoQueueRef.current = true;
    }
    const runId = runIdRef.current;
    if (runId) void cancelRun(runId).catch(() => undefined);
    abortRef.current?.abort();
  }

  const executePromptInThread = useCallback(
    async (opts: {
      promptText: string;
      agent: string;
      persona?: string;
      threadId: string;
      workspaceId: string;
      mode: ThreadMode;
    }) => {
      setBusy(true);
      setError(null);
      try {
        await runStreamingTurn(opts);
      } finally {
        setBusy(false);
      }
    },
    [runStreamingTurn]
  );

  // Auto-pop next queued follow-up prompt when current turn finishes
  useEffect(() => {
    if (busy || abortRef.current || !activeThreadId) return;
    if (skipNextAutoQueueRef.current && !autoPopOnStopRef.current) {
      skipNextAutoQueueRef.current = false;
      return;
    }
    skipNextAutoQueueRef.current = false;
    autoPopOnStopRef.current = false;

    const next = queuedPrompts.find((q) => q.threadId === activeThreadId);
    if (!next) return;
    const thread = threads.find((t) => t.id === activeThreadId);
    if (!thread) return;

    setQueuedPrompts((prev) => prev.filter((q) => q.id !== next.id));
    void executePromptInThread({
      promptText: next.text,
      agent: next.agent,
      persona: next.persona,
      threadId: thread.id,
      workspaceId: thread.workspaceId,
      mode: thread.mode
    });
  }, [busy, activeThreadId, queuedPrompts, threads, executePromptInThread]);

  async function handleSend(e?: FormEvent) {
    e?.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed) return;

    if (busy) {
      if (!activeThread) return;
      const queuedItem = {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: trimmed,
        agent: selectedAgent,
        persona: selectedAgent === "grok" ? selectedPersona : undefined,
        threadId: activeThread.id
      };
      setQueuedPrompts((prev) => [...prev, queuedItem]);
      setPrompt("");
      showToast("Queued — will send when current turn finishes");
      return;
    }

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

  async function handleAnswerQuestions(
    messageId: string,
    answers: Record<string, string | string[]>,
    formattedReply: string
  ) {
    if (busy || !activeThread) return;
    setBusy(true);
    setError(null);
    try {
      if (!messageId.startsWith("local-")) {
        const updated = await submitMessageQuestionAnswers(messageId, answers);
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      }
      await runStreamingTurn({
        promptText: formattedReply,
        agent: selectedAgent,
        persona: selectedAgent === "grok" ? selectedPersona : undefined,
        threadId: activeThread.id,
        workspaceId: activeThread.workspaceId,
        mode: activeThread.mode
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit answer");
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

  async function handleSaveWorkspaceRoles(workspaceId: string, roles: WorkspaceRolePaths | null) {
    const updated = await updateWorkspaceRoles(workspaceId, roles);
    await refreshAll();
    if (workspaceId === activeWorkspaceId) {
      await loadWorkspaceDetails(workspaceId, activeThreadId);
    }
    showToast(roles ? `Saved file map for ${updated.name}` : `Reset file map for ${updated.name}`);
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
  const totalAdditions =
    activeWorkspace.kind === "repo"
      ? (gitStatus?.totalAdditions ??
        (gitStatus?.files ?? []).reduce((sum, f) => sum + (f.additions ?? 0), 0))
      : 0;
  const totalDeletions =
    activeWorkspace.kind === "repo"
      ? (gitStatus?.totalDeletions ??
        (gitStatus?.files ?? []).reduce((sum, f) => sum + (f.deletions ?? 0), 0))
      : 0;

  const handleResetSession = useCallback(async () => {
    if (!activeThread) return;
    try {
      const updated = await resetThreadSession(activeThread.id, selectedAgent);
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      showToast("Started fresh CLI session for next turn");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset CLI session");
    }
  }, [activeThread, selectedAgent, showToast]);

  const handleCompactSession = useCallback(async () => {
    if (!activeThread || compacting) return;
    setCompacting(true);
    setError(null);
    try {
      const res = await compactThreadSession(activeThread.id, selectedAgent);
      setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
      await loadThreadMessages(activeThread.id);
      showToast("Session compacted — fresh CLI context ready");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to compact session");
    } finally {
      setCompacting(false);
    }
  }, [activeThread, compacting, loadThreadMessages, selectedAgent, showToast]);

  // Smart Capacity Switcher (ADR 0012): ranked ways to keep going when a quota pool runs low.
  const capacityOptions = useMemo(
    () =>
      rankCapacityOptions({
        accounts: accountsState.accounts,
        selectedAgent,
        hasThread: Boolean(activeThread),
        isAgentAvailable: (id) => telemetry?.agents.find((a) => a.id === id)?.available ?? true
      }),
    [accountsState.accounts, activeThread, selectedAgent, telemetry?.agents]
  );
  const capacityAlert = useMemo(
    () =>
      capacityTrigger({
        accounts: accountsState.accounts,
        selectedAgent,
        threadId: activeThread?.id ?? null,
        messages: activeThread ? messages : []
      }),
    [accountsState.accounts, activeThread, messages, selectedAgent]
  );
  const showCapacityBanner =
    capacityAlert !== null && !busy && !dismissedCapacityKeys.includes(capacityAlert.dismissKey);

  const dismissCapacityBanner = useCallback(() => {
    if (!capacityAlert) return;
    setDismissedCapacityKeys((prev) => {
      const next = [...prev.filter((k) => k !== capacityAlert.dismissKey), capacityAlert.dismissKey];
      saveDismissedCapacityKeys(next);
      return next;
    });
  }, [capacityAlert]);

  const handlePickCapacity = useCallback(
    async (option: CapacityOption) => {
      if (option.disabled || capacityBusyId) return;
      if (busy) {
        showToast("Wait for the current turn to finish, then switch");
        return;
      }
      setCapacityBusyId(option.id);
      setError(null);
      try {
        // No thread on agy yet: a pool hop is a model pick, an account switch just the account.
        if (option.kind !== "cross_agent" && (!activeThread || activeThread.activeAgent !== "antigravity")) {
          if (option.account !== undefined && !(await accountsState.pickAgyAccount(option.account))) return;
          if (option.model) await accountsState.select("antigravity", { model: option.model, effort: option.effort });
          showToast(`${option.label} (${option.detail})`);
          return;
        }
        if (!activeThread) return;
        const res = await switchThreadCapacity(activeThread.id, {
          targetAgent: option.targetAgent,
          ...(option.model ? { model: option.model } : {}),
          ...(option.effort !== undefined ? { effort: option.effort } : {}),
          ...(option.account !== undefined ? { account: option.account } : {})
        });
        setThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
        if (res.account) accountsState.apply(res.account);
        if (res.switchType === "cross_agent") {
          setSelectedAgent(res.thread.activeAgent);
          await loadThreadMessages(activeThread.id);
          showToast(`Handed off to ${option.label.replace(/^Hand off to /, "")}: same thread and worktree, with a compacted brief`);
        } else if (res.switchType === "account_switch") {
          showToast(`${option.label}: the next turn picks up this conversation (or a handoff brief if agy can't resume it)`);
        } else {
          showToast(`${option.label}: same agy session, nothing lost`);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Capacity switch failed");
      } finally {
        setCapacityBusyId(null);
      }
    },
    [accountsState, activeThread, busy, capacityBusyId, loadThreadMessages, showToast]
  );

  const handleContinueInterrupted = useCallback(
    async (interruptedPrompt?: string) => {
      if (!activeThread || busy) return;
      const resumeText = interruptedPrompt?.trim()
        ? `Continue from the interrupted turn. Original request: ${interruptedPrompt.trim().slice(0, 350)}`
        : "Continue where you left off from the interrupted turn.";
      await executePromptInThread({
        promptText: resumeText,
        agent: selectedAgent,
        persona: selectedAgent === "grok" ? selectedPersona : undefined,
        threadId: activeThread.id,
        workspaceId: activeThread.workspaceId,
        mode: activeThread.mode
      });
    },
    [activeThread, busy, executePromptInThread, selectedAgent, selectedPersona]
  );

  const handleOpenWorkspaceFile = useCallback(
    (relPath: string) => {
      const hasDiff = gitStatus?.files.some((f) => f.path === relPath);
      if (hasDiff) {
        openDiff(relPath);
        return;
      }
      void copyToClipboard(relPath).then((ok) => {
        showToast(ok ? `Copied path: ${relPath}` : relPath);
      });
    },
    [gitStatus?.files, openDiff, showToast]
  );

  const activeAccountModel = useMemo(() => {
    if (!isAccountAgent(selectedAgent)) return undefined;
    return accountsState.accounts?.find((a) => a.agent === selectedAgent)?.selection.model;
  }, [accountsState.accounts, selectedAgent]);

  const activeCtxUsage =
    activeThread?.contextUsage && activeThread.contextUsage.agent === selectedAgent
      ? activeThread.contextUsage
      : null;
  const activeEffectiveWindow =
    activeCtxUsage?.contextWindow && activeCtxUsage.contextWindow > 0
      ? activeCtxUsage.contextWindow
      : inferContextWindowClient(selectedAgent, activeCtxUsage?.model ?? activeAccountModel);
  const contextFraction =
    activeCtxUsage && activeEffectiveWindow && activeEffectiveWindow > 0
      ? activeCtxUsage.usedTokens / activeEffectiveWindow
      : 0;
  const currentNudgeKey = activeThread
    ? `${activeThread.id}:${activeThread.agentSessions?.[selectedAgent] ?? "fresh"}`
    : null;
  const showContextNudge =
    Boolean(activeThread) &&
    contextFraction >= 0.75 &&
    !compacting &&
    currentNudgeKey !== null &&
    dismissedNudgeKey !== currentNudgeKey;
  const threadQueue = activeThreadId
    ? queuedPrompts.filter((q) => q.threadId === activeThreadId)
    : [];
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
      decisions={decisions}
      lessons={lessons}
      decisionsSource={decisionsSource}
      lessonsSource={lessonsSource}
      outputs={outputs}
      pendingReviewCount={reviewItems.length}
      telemetry={telemetry}
      gitStatus={gitStatus}
      brainSyncStatus={brainSyncStatus}
      brainSyncBusy={brainSyncBusy}
      lastBrainSyncResult={lastBrainSyncResult}
      identity={identity}
      theme={theme}
      alwaysEdit={alwaysEdit}
      savedToken={getSavedToken()}
      onSyncBrain={handleSyncBrain}
      onOpenDiffDrawer={() => openDiff(null)}
      onOpenCapture={(kind) => {
        setCaptureDraft({ kind });
        setCaptureModalOpen(true);
      }}
      onOpenDecisionHistory={(topic) => {
        setDecisionModalTopic(topic);
        setDecisionModalOpen(true);
      }}
      onOpenDistillReview={() => setDistillSheetOpen(true)}
      onOpenOutput={(out) => setPreviewOutput(out)}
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
              {showAccountControls && (
                <UsageHeaderPill
                  state={accountsState}
                  selectedAgent={selectedAgent}
                  capacityOptions={capacityOptions}
                  capacityBusyId={capacityBusyId}
                  onPickCapacity={(o) => void handlePickCapacity(o)}
                />
              )}

              <button
                type="button"
                onClick={toggleSound}
                aria-label={soundEnabled ? "Mute companion sounds" : "Enable companion sounds"}
                title={soundEnabled ? "Companion sounds: On" : "Companion sounds: Muted"}
                className="btn-icon"
              >
                {soundEnabled ? (
                  <Volume2 className="h-[17px] w-[17px]" />
                ) : (
                  <VolumeX className="h-[17px] w-[17px] text-[var(--text-subtle)]" />
                )}
              </button>

              {viewMode === "thread" && (
                <button
                  type="button"
                  onClick={() => setDistillSheetOpen(true)}
                  title="Distill thread and review proposals"
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Sparkles className="h-4 w-4" />
                  <span className="hidden sm:inline">Distill</span>
                  {reviewItems.length > 0 && (
                    <span className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                      {reviewItems.length}
                    </span>
                  )}
                </button>
              )}

              {viewMode === "thread" && changedCount > 0 && (
                <button
                  type="button"
                  onClick={() => openDiff(null)}
                  title={`Review ${changedCount} changed file${changedCount === 1 ? "" : "s"} (+${totalAdditions} −${totalDeletions})`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-[var(--bg-card)] px-2.5 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <GitBranch className="h-3.5 w-3.5 shrink-0" />
                  <span>{changedCount}</span>
                  <span className="hidden sm:inline">
                    {changedCount === 1 ? "file" : "files"}
                  </span>
                  <span className="font-mono text-[11.5px] text-[var(--diff-add-fg)]">
                    +{totalAdditions}
                  </span>
                  <span className="hidden font-mono text-[11.5px] text-[var(--diff-del-fg)] sm:inline">
                    −{totalDeletions}
                  </span>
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
            onSaveRoles={handleSaveWorkspaceRoles}
            onOpenBrainTab={() => {
              setActiveWorkspaceId("global");
              setActiveThreadId(null);
              void loadWorkspaceDetails("global", null, "brain");
              openInspector("brain");
            }}
          />
        ) : (
          <>
            <main
              ref={mainScrollRef}
              onScroll={() => {
                const el = mainScrollRef.current;
                if (!el) return;
                const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                const near = distFromBottom < 110;
                isNearBottomRef.current = near;
                setIsNearBottom(near);
              }}
              className="flex-1 overflow-y-auto thin-scroll"
            >
              <MessageList
                messages={messages}
                pendingGrokRequests={pendingGrokRequests}
                personas={personas}
                busy={busy}
                streamingMessageId={streamingMessageId}
                activeRunId={activeRunId}
                threadId={activeThreadId}
                workspaceId={activeWorkspaceId}
                workspaceName={activeWorkspace.name}
                workspacePath={activeWorkspace.path}
                worktreePath={activeThread?.worktreePath}
                agentName={agentDisplayName}
                canEdit={activeWorkspace.kind === "repo"}
                mascotManifest={mascotManifest}
                onOpenMascotLab={() => setMascotLabOpen(true)}
                onOpenWorkspaceFile={(rel) => handleOpenWorkspaceFile(rel)}
                onContinueInterrupted={handleContinueInterrupted}
                onHandoff={handleHandoff}
                onCaptureFromMessage={handleCaptureFromMessage}
                onCopyForGrok={handleCopyForGrok}
                onSubmitGrokReply={handleSubmitGrokReply}
                onOpenFileDiff={(filePath) => openDiff(filePath)}
                onOpenOutput={(out) => setPreviewOutput(out)}
                onAnswerQuestions={handleAnswerQuestions}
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

                {threadQueue.length > 0 && (
                  <div className="mb-2 space-y-1.5">
                    {threadQueue.map((item, idx) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-2 rounded-xl bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] hairline anim-rise"
                      >
                        <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-fg)]">
                          Queued {threadQueue.length > 1 ? `#${idx + 1}` : ""}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                          {item.text}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setQueuedPrompts((prev) => [
                              item,
                              ...prev.filter((q) => q.id !== item.id)
                            ]);
                            autoPopOnStopRef.current = true;
                            stopGeneration(true);
                          }}
                          className="btn btn-ghost btn-sm !h-6 !px-2 !text-[11.5px] text-[var(--accent-fg)]"
                        >
                          <Send className="h-3 w-3" />
                          Send now
                        </button>
                        <button
                          type="button"
                          aria-label="Remove queued message"
                          onClick={() =>
                            setQueuedPrompts((prev) => prev.filter((q) => q.id !== item.id))
                          }
                          className="btn-icon btn-icon-sm !h-6 !w-6"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {showCapacityBanner && capacityAlert && (
                  <CapacitySwitcherBanner
                    trigger={capacityAlert}
                    options={capacityOptions}
                    busyId={capacityBusyId}
                    onPick={(o) => void handlePickCapacity(o)}
                    onDismiss={dismissCapacityBanner}
                  />
                )}

                {showContextNudge && (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] text-[var(--text-secondary)] hairline anim-rise">
                    <span className="flex items-center gap-2">
                      <span className="dot bg-[var(--status-warn)]" />
                      Context at {Math.round(contextFraction * 100)}% — compact to keep answers fast and sharp.
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleCompactSession()}
                        className="btn btn-sm !h-6 !px-2.5 !text-[11.5px]"
                      >
                        <Minimize2 className="h-3 w-3" />
                        Compact session
                      </button>
                      <button
                        type="button"
                        aria-label="Dismiss context nudge"
                        onClick={() => setDismissedNudgeKey(currentNudgeKey)}
                        className="btn-icon btn-icon-sm !h-6 !w-6"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )}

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

                    <div className="ml-auto flex items-center gap-0.5">
                      <ContextRing
                        thread={activeThread}
                        selectedAgent={selectedAgent}
                        activeModel={activeAccountModel}
                        contextBudget={telemetry?.contextBudget ?? null}
                        hasMessages={messages.length > 0}
                        compacting={compacting}
                        onCompactSession={handleCompactSession}
                        onResetSession={handleResetSession}
                      />
                      <VoiceButton onTranscript={handleVoiceTranscript} onError={showToast} />
                      {busy && prompt.trim() && (
                        <button
                          type="submit"
                          aria-label="Queue follow-up message"
                          title="Queue follow-up"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-fg)] transition-opacity hover:opacity-85"
                        >
                          <ArrowUp className="h-4 w-4" strokeWidth={2.25} />
                        </button>
                      )}
                      {busy ? (
                        <button
                          type="button"
                          onClick={() => stopGeneration(false)}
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
        onOpenDistillReview={() => setDistillSheetOpen(true)}
        onNewDecision={() => {
          setDecisionModalTopic(null);
          setDecisionModalOpen(true);
        }}
        onOpenOutputs={() => openInspector("outputs")}
        pendingReviewCount={reviewItems.length}
        onOpenDiffDrawer={() => openDiff(null)}
        onSyncBrain={() => void handleSyncBrain("sync", false)}
        onToggleTheme={toggleTheme}
        soundEnabled={soundEnabled}
        onToggleSound={toggleSound}
        onOpenMascotLab={() => setMascotLabOpen(true)}
        onStartChain={(preset, goal) => void handleStartChain(preset, goal)}
      />

      {(() => {
        const streamingMsg = streamingMessageId
          ? messages.find((m) => m.id === streamingMessageId) ?? null
          : null;
        const bgRun = activeRuns.find(
          (r) => r.threadId !== activeThreadId || viewMode !== "thread"
        );
        const showScrolledCurrent = Boolean(
          viewMode === "thread" && streamingMsg && !isNearBottom
        );
        const showBg = Boolean(!showScrolledCurrent && bgRun);
        const showFinished = Boolean(!showScrolledCurrent && !showBg && finishedDockBanner);

        const bgThread = bgRun?.threadId
          ? threads.find((t) => t.id === bgRun.threadId) ?? null
          : null;

        const currentMood = streamingMsg
          ? deriveMascotMood({
              streaming: true,
              activity: Array.isArray(streamingMsg.metadata?.activity)
                ? streamingMsg.metadata.activity
                : [],
              elapsedSec: Math.max(
                0,
                Math.floor((Date.now() - Date.parse(streamingMsg.createdAt)) / 1000)
              )
            })
          : null;

        const dockVisible = showScrolledCurrent || showBg || showFinished;
        const dockState = showScrolledCurrent && currentMood
          ? currentMood.state
          : showBg
            ? "terminal"
            : "celebrating";
        const dockTitle = showScrolledCurrent && currentMood
          ? currentMood.narration
          : showBg
            ? bgThread
              ? `Working in ${bgThread.title}`
              : `${bgRun?.agent ?? "Agent"} is running`
            : finishedDockBanner?.title ?? "Run finished!";
        const dockSubtitle = showScrolledCurrent
          ? "Jump back to live stream"
          : showBg
            ? "Switch to running thread"
            : "Click to view reply";

        const targetThreadId = showScrolledCurrent
          ? activeThreadId
          : showBg
            ? bgRun?.threadId ?? null
            : finishedDockBanner?.threadId ?? null;

        return (
          <RoamingMascotDock
            visible={dockVisible}
            state={dockState}
            title={dockTitle}
            subtitle={dockSubtitle}
            isFinishedBanner={showFinished}
            isCurrentThread={showScrolledCurrent}
            manifest={mascotManifest}
            threadId={targetThreadId}
            workspaceId={bgRun?.workspaceId ?? activeWorkspaceId}
            agent={showScrolledCurrent ? streamingMsg?.agent : bgRun?.agent ?? selectedAgent}
            runId={showScrolledCurrent ? activeRunId : bgRun?.id ?? null}
            activity={
              showScrolledCurrent && Array.isArray(streamingMsg?.metadata?.activity)
                ? streamingMsg.metadata.activity
                : []
            }
            partialText={showScrolledCurrent ? streamingMsg?.content : undefined}
            startedAt={showScrolledCurrent ? streamingMsg?.createdAt : bgRun?.startedAt}
            onOpenMascotLab={() => setMascotLabOpen(true)}
            onDismiss={() => setFinishedDockBanner(null)}
            onJump={() => {
              if (showScrolledCurrent) {
                messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
              } else if (targetThreadId) {
                const t = threads.find((th) => th.id === targetThreadId);
                if (t) void handleSelectThread(t);
                setFinishedDockBanner(null);
              }
            }}
          />
        );
      })()}

      <MascotLabModal
        open={mascotLabOpen}
        onOpenChange={setMascotLabOpen}
        manifest={mascotManifest}
        onReloadManifest={reloadMascotManifest}
        onToast={showToast}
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

      <DecisionHistoryModal
        open={decisionModalOpen}
        onOpenChange={setDecisionModalOpen}
        workspaceId={activeWorkspaceId}
        workspaceName={activeWorkspace.name}
        initialTopic={decisionModalTopic}
        fileSource={decisionsSource?.kind === "file" ? decisionsSource : null}
        onSaved={async (msg) => {
          await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
          showToast(msg);
        }}
      />

      <DistillReviewSheet
        open={distillSheetOpen}
        onOpenChange={setDistillSheetOpen}
        workspaceName={activeWorkspace.name}
        threadId={activeThreadId}
        items={reviewItems}
        onRefresh={async () => {
          await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
        }}
        onToast={showToast}
      />

      <OutputPreviewModal
        output={previewOutput}
        onClose={() => setPreviewOutput(null)}
        onDelete={async (id) => {
          await deleteOutput(id);
          await loadWorkspaceDetails(activeWorkspaceId, activeThreadId);
          if (activeThreadId) await loadThreadMessages(activeThreadId);
          showToast("Deleted output");
        }}
      />
    </div>
  );
}
