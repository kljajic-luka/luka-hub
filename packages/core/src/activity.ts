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

export function unresolvedFailures(items: readonly AgentActivityItem[]) {
  const failures = new Map<string | AgentActivityItem, AgentActivityItem>();
  for (const item of items) {
    if (item.kind !== "tool") continue;
    const key = checkName(item) ? item.detail!.trim() : item;
    if (item.status === "done") failures.delete(key);
    if (item.status !== "error") continue;
    if (classifyStep(item) === "search" && /^(?:no (?:matches|results|files)(?: found)?|0 matches)\.?$/i.test(item.outputPreview?.trim() ?? "")) continue;
    failures.set(key, item);
  }
  return [...failures.values()];
}

/** Keep the bounded preview and pin unresolved failures even across reconnects. */
export function trimActivity(items: AgentActivityItem[], limit: number) {
  if (items.length <= limit) return;
  const pinned = new Set(unresolvedFailures(items));
  // An older in-flight operation still owns its completion. Never discard the newest
  // action because earlier failures filled the entire preview.
  for (const item of items) if (item.status === "running") pinned.add(item);
  let excess = items.length - limit;
  for (let i = 0; i < items.length - 1 && excess; ) {
    if (pinned.has(items[i]!)) i++;
    else { items.splice(i, 1); excess--; }
  }
  // Keep scoped checks even in a storm of distinct tool errors. Ordinary failed
  // inspections roll off only when nothing else can give up its slot.
  for (let i = 0; i < items.length - 1 && excess; ) {
    const item = items[i]!;
    if (checkName(item) || item.status === "running") i++;
    else { items.splice(i, 1); excess--; }
  }
  if (items[0]) items[0] = { ...items[0], historyTruncated: true };
}
