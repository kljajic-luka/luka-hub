/**
 * One JSON call to the hub for Home's commands (Calm slices 10c and 10d). A network failure or a
 * server error is `status: 0` (unknown), never a refusal: the hub may have acted, so the caller
 * reconciles before acting again.
 */
import { getSavedToken } from "../api.ts";

export interface HubResponse<T> {
  /** 0 when the request never got an answer: the outcome is unknown. */
  status: number;
  body: T;
}

export async function hubCall<T>(path: string, body?: object): Promise<HubResponse<T>> {
  const token = getSavedToken();
  try {
    const res = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const parsed = (await res.json().catch(() => ({}))) as T;
    return { status: res.status >= 500 ? 0 : res.status, body: parsed };
  } catch {
    return { status: 0, body: {} as T };
  }
}
