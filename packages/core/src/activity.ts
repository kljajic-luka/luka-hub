import type { AgentActivityItem } from "./types.js";

// Display only. Unknown syntax stays visible as an action.
const SHELL = /^(?:bash|shell|terminal|(?:run|execute)[_ -]command|command)$/i;
const INSPECT = /^(?:git (?:status(?: --short| -s)?|diff(?: --stat| --name-only)?|log(?: --oneline)?|branch(?: --show-current)?)|(?:ls|pwd)|(?:cat|rg|grep|ls)(?: [\w./][\w./-]*)+)$/;
const CHECK = /^(?:(?:npm|pnpm|yarn|bun) (?:run )?|npx )?(typecheck|tsc|eslint|lint|test|vitest|jest|pytest|node --test|build|vite build|check)(?: [\w./:=@-]+)*$/;
export type StepKind = "read" | "search" | "edit" | "command" | "web" | "plan" | "other";

export function classifyStep(item: AgentActivityItem): StepKind {
  const title = item.title.trim();
  const detail = item.detail?.trim() ?? "";
  if (/^(?:todo_?write|update_?plan|todo)$/i.test(title)) return "plan";
  if (SHELL.test(title)) return INSPECT.test(detail) ? "search" : "command";
  if (/^(?:read|view)(?:[_ -](?:file|files|code|text|file_outline))?$/i.test(title)) return "read";
  if (/^(?:glob|grep|ls|find|search|list)(?:[_ -](?:file|files|directory|dir|by_name|in_file|in_files|web|tool))?$/i.test(title)) return "search";
  if (/^(?:web[_ -]?(?:fetch|search)|fetch|browse)$/i.test(title)) return "web";
  if (/^(?:(?:edit|write|replace|patch|create|delete|multi_?edit|notebook_?edit)(?:_file|_to_file|_file_content)?|apply_patch|str_replace(?:_based_edit_tool)?)$/i.test(title)) return "edit";
  return "other";
}

export function checkName(item: AgentActivityItem): string | undefined {
  if (item.kind !== "tool" || !SHELL.test(item.title)) return;
  const name = CHECK.exec(item.detail?.trim() ?? "")?.[1];
  if (!name) return;
  if (/^(typecheck|tsc)$/.test(name)) return "Typecheck";
  if (/lint/.test(name)) return "Lint";
  if (/build/.test(name)) return "Build";
  return name === "check" ? "Checks" : "Tests";
}

/** The tool call itself waits for a job that runs in the background. */
export function isBackgroundWait(item: AgentActivityItem): boolean {
  return item.kind === "tool" && /^(?:task_?output|bash_?output|agent_?output(?:_?tool)?|command_status)$/i.test(item.title.trim());
}

/** Rehydrate just the check identities for warnings and the saved run summary. */
export function withEarlierChecks(items: readonly AgentActivityItem[]): readonly AgentActivityItem[] {
  const scopes = items[0]?.earlierFailedChecks;
  if (!scopes?.length) return items;
  const earlier = scopes.map((detail): AgentActivityItem => ({ kind: "tool", title: "Bash", detail, status: "error" }));
  return [...earlier, ...items];
}

export function unresolvedFailures(items: readonly AgentActivityItem[]) {
  const failures = new Map<string | AgentActivityItem, AgentActivityItem>();
  for (const item of withEarlierChecks(items)) {
    if (item.kind !== "tool") continue;
    const key = checkName(item) ? item.detail!.trim() : item;
    if (item.status === "done") failures.delete(key);
    if (item.status !== "error") continue;
    if (classifyStep(item) === "search" && /^(?:no (?:matches|results|files)(?: found)?|0 matches)\.?$/i.test(item.outputPreview?.trim() ?? "")) continue;
    failures.set(key, item);
  }
  return [...failures.values()];
}

/** The newest action always gets a slot. Drop the oldest item of equal priority. */
export function trimActivity(items: AgentActivityItem[], limit: number) {
  if (items.length <= limit) return;
  if (limit <= 0) {
    items.length = 0;
    return;
  }
  const failures = new Set(unresolvedFailures(items));
  function priority(item: AgentActivityItem) {
    // A running check needs its id until the result arrives. A failure can
    // survive in the compact scope list if its preview must give way.
    if (item.status === "running") return checkName(item) ? 4 : 2;
    if (!failures.has(item)) return 0;
    return checkName(item) ? 3 : 1;
  }
  for (let rank = 0; rank <= 4 && items.length > limit; rank++) {
    for (let i = 0; i < items.length - 1 && items.length > limit;) {
      if (priority(items[i]!) === rank) items.splice(i, 1);
      else i++;
    }
  }
  // If even failed checks outnumber the slots, carry only unresolved scopes.
  // Recompute on every roll so a successful retry cannot later resurrect a warning.
  const earlierFailedChecks: string[] = [];
  for (const item of items) failures.delete(item);
  for (const item of failures) {
    if (checkName(item)) earlierFailedChecks.push(item.detail!.trim());
  }
  items[0] = { ...items[0]!, historyTruncated: true, earlierFailedChecks: earlierFailedChecks.length ? earlierFailedChecks : undefined };
}

/** Ephemeral display state shared by live events and in-memory reconnect snapshots. */
export interface ReplyProgress {
  firstModelEventAt?: number;
  lastModelEventAt?: number;
  lastModelEvent?: "text" | "thinking" | "tool" | "todos";
  /** End of the last prose burst preceding a tool, in JS string offsets. */
  toolBoundary?: number;
  lastToolId?: string;
  lastToolStatus?: "done" | "error" | "running";
  /** Output bursts of `outputToolId`, as its engine reported them (ADR 0077). */
  outputCount?: number;
  outputToolId?: string;
  /** The model has stopped and the engine waits for this many background jobs. 0: not waiting. */
  backgroundJobs?: number;
  /** Changes of that count, so an update has an identity of its own. */
  backgroundUpdates?: number;
}

export function replyProgress(previous: ReplyProgress | undefined, event: string, data: Record<string, unknown>, now: number, textLength: number): ReplyProgress | undefined {
  const text = typeof data.text === "string" && data.text.length > 0;
  const clock = { firstModelEventAt: previous?.firstModelEventAt ?? now, lastModelEventAt: now };
  if (event === "tool_output" && typeof data.toolId === "string") {
    return { ...clock, outputToolId: data.toolId, outputCount: (previous?.outputCount ?? 0) + 1 };
  }
  if (event === "background" && typeof data.waiting === "number") {
    return { ...clock, backgroundJobs: data.waiting, backgroundUpdates: (previous?.backgroundUpdates ?? 0) + 1 };
  }
  // Words, thinking or a tool: the model is at work again.
  const timing = { ...clock, ...(previous?.backgroundJobs ? { backgroundJobs: 0 } : {}) };
  if (event === "tool" && text && data.text !== "Fresh conversation") {
    return {
      ...timing, lastModelEvent: "tool", toolBoundary: textLength,
      lastToolId: typeof data.toolId === "string" ? data.toolId : undefined,
      lastToolStatus: data.toolStatus === "done" || data.toolStatus === "error" ? data.toolStatus : "running"
    };
  }
  if (event === "todos" && Array.isArray(data.todos) && data.todos.length) return { ...timing, lastModelEvent: "todos" };
  if (text && event === "thinking") return { ...timing, lastModelEvent: "thinking" };
  if (text && (event === "delta" || event === "message")) return { ...timing, lastModelEvent: "text" };
}
