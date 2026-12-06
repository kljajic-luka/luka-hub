export interface AgentSummary {
  id: string;
  displayName: string;
  capabilities: string[];
  stub: boolean;
  mode: string;
  available: boolean;
}

export interface RouteDecision {
  agentId: string;
  reason: string;
  explicitOverride: boolean;
}

export interface IdeaEntry {
  filename: string;
  path: string;
  title: string;
  date: string;
  agent: string;
  content: string;
}

export interface ContextPayload {
  rules: string;
  state: string;
  ideas: IdeaEntry[];
  bundle: string;
}

export interface StreamEvent {
  type: "route" | "start" | "delta" | "message" | "tool" | "pending" | "done" | "error";
  data: Record<string, unknown>;
}

const TOKEN_STORAGE_KEY = "luka_hub_token";

export function getSavedToken(): string {
  return localStorage.getItem(TOKEN_STORAGE_KEY) ?? "";
}

export function setSavedToken(token: string): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

function buildHeaders(extra?: Record<string, string>): Record<string, string> {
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

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: buildHeaders(init?.headers as Record<string, string> | undefined)
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchAgents(): Promise<AgentSummary[]> {
  const data = await apiJson<{ agents: AgentSummary[] }>("/api/agents");
  return data.agents;
}

export async function fetchContext(): Promise<ContextPayload> {
  return apiJson<ContextPayload>("/api/context");
}

export async function updateState(summary: {
  done: string[];
  inFlight: string[];
  next: string[];
  openQuestions: string[];
}): Promise<{ state: string }> {
  return apiJson<{ state: string }>("/api/context/state", {
    method: "POST",
    body: JSON.stringify(summary)
  });
}

export async function appendIdea(idea: {
  agent: string;
  title: string;
  body: string;
}): Promise<{ path: string }> {
  return apiJson<{ path: string }>("/api/context/ideas", {
    method: "POST",
    body: JSON.stringify(idea)
  });
}

export async function addAdr(adr: {
  title: string;
  context: string;
  decision: string;
  consequences: string;
}): Promise<{ filename: string; path: string }> {
  return apiJson<{ filename: string; path: string }>("/api/context/adr", {
    method: "POST",
    body: JSON.stringify(adr)
  });
}

export async function submitGrokReply(id: string, reply: string): Promise<{ text: string }> {
  const data = await apiJson<{ response: { text: string } }>("/api/agents/grok/reply", {
    method: "POST",
    body: JSON.stringify({ id, reply })
  });
  return data.response;
}

export async function runHandoff(payload: {
  from: string;
  to: string;
  output: string;
  instruction?: string;
}): Promise<{ ok: boolean; finalOutput: string; error?: string; results: Array<{ resolvedAgent: string }> }> {
  return apiJson("/api/handoff", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function* streamChat(req: {
  agent: string;
  prompt: string;
  conversationId?: string;
}): AsyncIterable<StreamEvent> {
  const res = await fetch("/api/chat/stream", {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify(req)
  });
  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(errText || `Stream failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      if (!frame.trim()) continue;
      let eventType: StreamEvent["type"] = "message";
      let dataStr = "";
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) {
          eventType = line.slice(6).trim() as StreamEvent["type"];
        } else if (line.startsWith("data:")) {
          dataStr += line.slice(5).trim();
        }
      }
      if (dataStr) {
        yield {
          type: eventType,
          data: JSON.parse(dataStr) as Record<string, unknown>
        };
      }
    }
  }
}
