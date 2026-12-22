/** Which prompts were copied, on this device: the next one is still marked after a reload. */
const KEY = "hub-queue-copied";
const KEPT = 300;

export function readCopied(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : [];
  } catch {
    return []; // Private mode or damaged data: nothing is marked.
  }
}

export function noteCopied(id: string): string[] {
  const ids = [...readCopied().filter((other) => other !== id), id].slice(-KEPT);
  try {
    localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // It stays marked until the reply is drawn again.
  }
  return ids;
}
