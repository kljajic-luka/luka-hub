const STORAGE_KEY = "luka-hub-composer-drafts-v1";

export function loadComposerDrafts(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, draft]) => typeof draft === "string"));
  } catch {
    return {};
  }
}

export function saveComposerDrafts(drafts: Record<string, string>): void {
  try {
    if (Object.keys(drafts).length === 0) window.sessionStorage.removeItem(STORAGE_KEY);
    else window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // The composer continues to work when browser storage is unavailable.
  }
}
