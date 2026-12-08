import type { ThreadRecord } from "../types.ts";

type SearchableThread = Pick<ThreadRecord, "id" | "title" | "workspaceId" | "worktreeBranch" | "updatedAt">;

function normalize(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "dj");
}

export function searchThreads<T extends SearchableThread>(
  threads: T[],
  workspaceNames: ReadonlyMap<string, string>,
  query: string
): T[] {
  const phrase = normalize(query.trim()).replace(/\s+/g, " ");
  if (!phrase) return [];
  const terms = phrase.split(" ");

  return threads.flatMap((thread) => {
    const title = normalize(thread.title);
    const context = normalize(`${workspaceNames.get(thread.workspaceId) ?? ""} ${thread.worktreeBranch ?? ""}`);
    if (!terms.every((term) => title.includes(term) || context.includes(term))) return [];
    const rank = title === phrase ? 0
      : title.startsWith(phrase) ? 1
      : terms.every((term) => title.includes(term)) ? 2
      : 3;
    return [{ thread, rank }];
  }).sort((a, b) => a.rank - b.rank || b.thread.updatedAt.localeCompare(a.thread.updatedAt))
    .map(({ thread }) => thread);
}
