const STORAGE_KEY = "luka-hub-composer-drafts-v1";

function parseDraftMap(raw: string | null): Record<string, string> {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, draft]) => typeof draft === "string"));
  } catch {
    return {};
  }
}

export function loadComposerDrafts(): Record<string, string> {
  try {
    const fromLocal = window.localStorage.getItem(STORAGE_KEY);
    if (fromLocal !== null) return parseDraftMap(fromLocal);
    return parseDraftMap(window.sessionStorage.getItem(STORAGE_KEY));
  } catch {
    return {};
  }
}

export function saveComposerDrafts(drafts: Record<string, string>): void {
  try {
    if (Object.keys(drafts).length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
      window.sessionStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // The composer continues to work when browser storage is unavailable.
  }
}
