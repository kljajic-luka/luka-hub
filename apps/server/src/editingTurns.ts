import type { FileChangeSummary } from "@luka-ai-hub/core";
import type { ChangeHistory, TurnReview, TurnStatus } from "./changeHistory.js";
import type { HubDatabase, ThreadRecord, WorkspaceRecord } from "./db.js";
import { getGitStatus, isGitRepoWithHead } from "./git.js";
import type { Selection } from "./uncommitted.js";
import type { Writer, WriterQueue } from "./writers.js";

/**
 * The one way an editing run starts and ends (ADR 0058, slice 3): take the folder's writer slot,
 * capture the files as they are, run, capture the frozen end, release. Every entry point (chat,
 * stream, baton, hand-off, plan, auto-run) goes through here, so no edit escapes its boundaries.
 */
export interface EditingTurn {
  /** Capture the end and release the folder. Later calls return the first result. */
  end(status: TurnStatus): Promise<TurnEnd>;
}
export interface TurnEnd {
  /** Exactly what this turn changed, from the two captures. Absent when they are not both there. */
  files?: FileChangeSummary[];
  /** What the message keeps so its footer can find this turn's evidence later. */
  review?: TurnReview;
}
export interface EditingStart {
  workspace: Pick<WorkspaceRecord, "id" | "path" | "kind">;
  thread: ThreadRecord | null;
  executionMode: "ask" | "edit";
  cwd?: string;
  runId: string;
  label: string;
  signal?: AbortSignal;
  /** Called once when another writer has the folder, to explain the wait. */
  onWait?: (holder: Writer) => void;
}

export class EditingTurns {
  private readonly legacy = new Map<string, boolean>();

  constructor(private readonly deps: {
    db: HubDatabase; history: ChangeHistory; writers: WriterQueue;
    /** The folder got or lost its writer, so who may act on it and what it holds may be new. */
    onWriter?: (cwd: string) => void;
  }) {}

  /** The live checkout of a thread that has its own worktree, as history captures it. */
  selection(workspace: Pick<WorkspaceRecord, "id" | "path" | "kind">, thread: ThreadRecord | null, cwd?: string): Selection | null {
    if (workspace.kind !== "repo" || !thread?.worktreePath || !thread.worktreeBranch) return null;
    if (cwd && cwd !== thread.worktreePath) return null;
    return { workspaceId: workspace.id, threadId: thread.id, root: workspace.path, cwd: thread.worktreePath, branch: thread.worktreeBranch };
  }

  /** Whether a thread edited files before history existed. Its past cannot change, so it is kept. */
  editedBefore(threadId: string): boolean {
    let known = this.legacy.get(threadId);
    if (known === undefined) {
      known = this.deps.db.listMessages(threadId).some((m) => m.role === "assistant" &&
        Boolean(m.metadata?.worktreePath || (Array.isArray(m.metadata?.changedFiles) && m.metadata.changedFiles.length)));
      this.legacy.set(threadId, known);
      if (this.legacy.size > 2048) this.legacy.delete(this.legacy.keys().next().value!);
    }
    return known;
  }

  /** Null for a read-only run. Rejects only when the wait is cancelled. */
  async start(opts: EditingStart): Promise<EditingTurn | null> {
    if (opts.executionMode !== "edit" || !opts.cwd) return null;
    const writer: Writer = { label: opts.label, threadId: opts.thread?.id ?? null };
    const release = await this.deps.writers.acquire(opts.cwd, writer, { signal: opts.signal, onWait: opts.onWait });
    const s = this.selection(opts.workspace, opts.thread, opts.cwd);
    let ending: Promise<TurnEnd> | undefined;
    try {
      // The legacy check runs before this turn adds its own message.
      if (s) await this.deps.history.begin(s, opts.runId, !this.deps.history.state(s.threadId!) && this.editedBefore(s.threadId!));
    } catch (error) {
      release();
      throw error;
    }
    const cwd = opts.cwd;
    this.deps.onWriter?.(cwd);
    return {
      end: (status) => ending ??= (async () => {
        try {
          if (!s) {
            // The brain is edited in place and has no Changes review: report Git's own status.
            return (await isGitRepoWithHead(cwd)) ? { files: (await getGitStatus(cwd)).files } : {};
          }
          const ended = await this.deps.history.finish(s, opts.runId, status);
          this.legacy.set(s.threadId!, true);
          this.follow(s, ended.branch);
          return { files: ended.files, review: ended.review };
        } catch {
          return {};
        } finally {
          release();
          this.deps.onWriter?.(cwd);
        }
      })()
    };
  }

  /** Run fn as one editing turn; a throw ends it as an error. */
  async around<T>(opts: EditingStart, fn: (turn: EditingTurn | null) => Promise<T>): Promise<T> {
    const turn = await this.start(opts);
    try {
      return await fn(turn);
    } finally {
      await turn?.end("error");
    }
  }

  /** A branch renamed inside the run (by the agent or a shell) stays this thread's branch. */
  private follow(s: Selection, branch: string | undefined) {
    if (!branch || branch === "HEAD" || branch === s.branch) return;
    const thread = this.deps.db.getThread(s.threadId!);
    if (thread?.worktreePath === s.cwd && thread.worktreeBranch === s.branch) {
      this.deps.db.updateThread(thread.id, { worktreeBranch: branch });
    }
  }
}
