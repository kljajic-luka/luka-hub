import { trackHub } from "./reach.ts";

const TOKEN_STORAGE_KEY = "luka_hub_token";

export function getSavedToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setSavedToken(token: string): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function buildHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...extra
  };
  const token = getSavedToken();
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  return headers;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The JSON the server sent with the error, when it sent any. */
    readonly body?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  // Every answer says the hub is there; a slow or failed call starts one health check (F64).
  const res = await trackHub(fetch(path, {
    ...init,
    headers: buildHeaders(init?.headers as Record<string, string> | undefined)
  }));
  let data: (T & { error?: string }) | null = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text) as T & { error?: string };
    } catch {
      if (!res.ok) {
        throw new ApiError(res.status, text || `Request failed (${res.status})`);
      }
      throw new ApiError(res.status, "Invalid JSON response from server");
    }
  }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data ?? undefined);
  }
  return (data ?? {}) as T;
}

export async function readErrorBody(res: Response): Promise<{ text: string; body?: unknown }> {
  const raw = await res.text().catch(() => "");
  if (!raw) return { text: res.statusText };
  try {
    const body = JSON.parse(raw) as { error?: string };
    return { text: body.error || raw, body };
  } catch {
    return { text: raw };
  }
}

export async function readErrorText(res: Response): Promise<string> {
  return (await readErrorBody(res)).text;
}

/** The hub's short name for an error, when it sent one. */
export function errorCode(err: unknown): string | undefined {
  const code = err instanceof ApiError ? (err.body as { code?: unknown } | undefined)?.code : undefined;
  return typeof code === "string" ? code : undefined;
}
