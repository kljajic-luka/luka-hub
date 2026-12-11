import { parseFrontmatter } from "@luka-ai-hub/core";
import type { ParsedBatonDirective } from "./baton.js";
import { extractTurnCard, turnCardFromFrontmatter, type InvalidTurnCard, type TurnCard } from "./turnCard.js";
import type { GrokRequestRecord, HubDatabase } from "./db.js";

export type GrokDropFetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface ParsedGrokDropReply {
  requestId: string | null;
  persona: string | null;
  threadId: string | null;
  createdAt: string | null;
  next: string | null;
  turnsLeft: number | null;
  handoffNote: string | null;
  baton: TurnCard | null;
  /** Set when the reply carried a turn card the hub could not read (ADR 0041). */
  invalidCard: InvalidTurnCard | null;
  reply: string;
}

export interface GitHubDirEntry {
  name: string;
  path: string;
  sha?: string;
  type: string;
}

export interface GitHubFileResponse {
  type?: unknown;
  encoding?: unknown;
  content?: unknown;
  sha?: unknown;
}

export interface GrokDropPollResult {
  polled: boolean;
  ingested: number;
  skipped: number;
  notModified: boolean;
}

export interface GrokDropStatus {
  configured: boolean;
  repo?: string;
  running?: boolean;
  lastPollAt?: string | null;
  stats?: {
    requests: number;
    notModified: number;
    errors: number;
    ingested: number;
    skipped: number;
    rateLimitRemaining: number | null;
    requestsWritten?: number;
    writeErrors?: number;
  };
}

export interface GrokDropPollerOptions {
  repo: string;
  token: string;
  db: HubDatabase;
  /**
   * Poll `replies/` for Grok persona replies (default true). False when only
   * `HUB_GROK_RESEARCH` is on: the client then only serves `research/` (ADR 0044 decision 13).
   */
  replies?: boolean;
  onReply: (input: {
    id: string;
    reply: string;
    personaId: string;
    threadId?: string;
    workspaceId: string;
    filePath: string;
    baton?: ParsedBatonDirective | null;
    invalidCard?: InvalidTurnCard | null;
  }) => Promise<void>;
  pollMs?: number;
  apiBase?: string;
  timeoutMs?: number;
  fetch?: GrokDropFetchLike;
  log?: (msg: string) => void;
}

const RESEARCH_FILE = /^research\/[A-Za-z0-9_-]+\/(?:assets\/)?[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const RESEARCH_DIR = /^research\/[A-Za-z0-9_-]+(?:\/assets)?$/;

export function normalizeGrokPersonaId(value: string): string {
  return value.trim().replace(/^@/, "").toLowerCase();
}

export function parseGrokDropReply(markdown: string): ParsedGrokDropReply {
  const { meta, body } = parseFrontmatter(markdown);
  const bodyCard = extractTurnCard(body);
  const { card, invalid } = turnCardFromFrontmatter(meta, bodyCard);
  const frontmatterNote = meta.handoff_note?.trim() || meta.note?.trim() || null;
  const frontmatterTurns = meta.turns_left ?? meta.turnsLeft;

  return {
    requestId: meta.request_id?.trim() || null,
    persona: meta.persona?.trim() || null,
    threadId: meta.thread_id?.trim() || null,
    createdAt: meta.created_at?.trim() || null,
    next: card?.next ?? null,
    turnsLeft:
      card?.turnsLeft ??
      (frontmatterTurns && /^\d+$/.test(frontmatterTurns.trim()) ? Number.parseInt(frontmatterTurns.trim(), 10) : null),
    handoffNote: card?.note ?? frontmatterNote,
    baton: card,
    invalidCard: invalid,
    reply: bodyCard.cleanedText.trim()
  };
}

export function validateDropReplyForPending(
  parsed: ParsedGrokDropReply,
  pending: GrokRequestRecord
): { ok: true } | { ok: false; reason: string } {
  if (!parsed.requestId || parsed.requestId !== pending.id) {
    return {
      ok: false,
      reason: `request_id mismatch (expected ${pending.id}, got ${parsed.requestId ?? "missing"})`
    };
  }
  if (
    !parsed.persona ||
    normalizeGrokPersonaId(parsed.persona) !== normalizeGrokPersonaId(pending.personaId)
  ) {
    return {
      ok: false,
      reason: `persona mismatch (expected ${pending.personaId}, got ${parsed.persona ?? "missing"})`
    };
  }
  if (pending.threadId) {
    if (parsed.threadId !== pending.threadId) {
      return {
        ok: false,
        reason: `thread_id mismatch (expected ${pending.threadId}, got ${parsed.threadId ?? "missing"})`
      };
    }
  } else if (parsed.threadId) {
    return {
      ok: false,
      reason: `thread_id mismatch (expected empty, got ${parsed.threadId})`
    };
  }
  if (!parsed.reply) {
    return { ok: false, reason: "empty reply body" };
  }
  return { ok: true };
}

/**
 * Conditional GitHub REST poller for Grok persona replies stored at
 * `replies/<id>.md` in `HUB_DROP_REPO` (`ETag` / `If-None-Match`).
 * Only issues GET requests; consumed request IDs are tracked in SQLite.
 */
export class GrokDropPoller {
  private readonly apiBase: string;
  private readonly fetchImpl: GrokDropFetchLike;
  private readonly timeoutMs: number;
  private readonly pollMs: number;
  private timer: NodeJS.Timeout | null = null;
  private polling: Promise<GrokDropPollResult> | null = null;
  private lastPollAt: string | null = null;
  readonly stats = {
    requests: 0,
    notModified: 0,
    errors: 0,
    ingested: 0,
    skipped: 0,
    rateLimitRemaining: null as number | null,
    requestsWritten: 0,
    writeErrors: 0
  };

  constructor(private readonly opts: GrokDropPollerOptions) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(opts.repo)) {
      throw new Error(`Invalid HUB_DROP_REPO slug: ${opts.repo}`);
    }
    this.apiBase = (opts.apiBase ?? "https://api.github.com").replace(/\/+$/, "");
    this.fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as GrokDropFetchLike);
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.pollMs = Math.max(1_000, opts.pollMs ?? 10_000);
  }

  status(): GrokDropStatus {
    return {
      configured: true,
      repo: this.opts.repo,
      running: Boolean(this.timer),
      lastPollAt: this.lastPollAt,
      stats: { ...this.stats }
    };
  }

  get repo(): string {
    return this.opts.repo;
  }

  /** True when this client polls persona replies (`HUB_GROK_BOT`). */
  get handlesReplies(): boolean {
    return this.opts.replies !== false;
  }

  start(): void {
    if (this.timer || !this.handlesReplies) return;
    this.timer = setInterval(() => {
      void this.pollOnce().catch((err: unknown) => {
        this.opts.log?.(
          `[grok-drop] poll failed: ${err instanceof Error ? err.message : String(err)}`
        );
      });
    }, this.pollMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async getJson<T>(
    pathAndQuery: string,
    opts: { cache?: boolean } = {}
  ): Promise<{ data: T | null; notModified: boolean; notFound: boolean }> {
    const url = `${this.apiBase}${pathAndQuery}`;
    const useCache = opts.cache !== false;
    const cached = useCache ? this.opts.db.getHttpEtagCache(url) : null;
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "luka-ai-hub-grok-drop",
      Authorization: `Bearer ${this.opts.token}`
    };
    if (cached) {
      headers["If-None-Match"] = cached.etag;
    }

    this.stats.requests += 1;
    let res: Awaited<ReturnType<GrokDropFetchLike>>;
    try {
      res = await this.fetchImpl(url, {
        headers,
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch (error) {
      this.stats.errors += 1;
      throw new Error(
        `GitHub drop request failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    const remaining = Number.parseInt(res.headers.get("x-ratelimit-remaining") ?? "", 10);
    if (Number.isFinite(remaining)) {
      this.stats.rateLimitRemaining = remaining;
    }

    if (res.status === 304 && cached) {
      this.stats.notModified += 1;
      return { data: cached.body as T, notModified: true, notFound: false };
    }
    if (res.status === 404) {
      return { data: null, notModified: false, notFound: true };
    }
    if (res.status !== 200) {
      this.stats.errors += 1;
      let detail = `GitHub ${res.status} for ${pathAndQuery}`;
      try {
        const body = (await res.json()) as { message?: unknown };
        if (typeof body?.message === "string") {
          detail = `${detail}: ${body.message}`;
        }
      } catch {
        // Keep status-only message.
      }
      throw new Error(detail);
    }

    const data = (await res.json()) as T;
    const etag = res.headers.get("etag");
    if (etag && useCache) {
      this.opts.db.putHttpEtagCache(url, etag, data);
    }
    return { data, notModified: false, notFound: false };
  }

  /**
   * Writes the full request markdown to `requests/<id>.md` in `HUB_DROP_REPO`
   * so webhooks only need to carry a slim `drop_pointer` payload (ADR 0040).
   */
  async writeRequestFile(input: {
    id: string;
    markdown: string;
    personaHandle?: string;
  }): Promise<{ repo: string; requestPath: string }> {
    const safeId = input.id.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId) {
      throw new Error("Invalid Grok request id");
    }
    const requestPath = `requests/${safeId}.md`;
    const personaLabel = input.personaHandle ? ` (${input.personaHandle})` : "";
    await this.putFile(requestPath, input.markdown, `hub: request ${safeId}${personaLabel}`);
    this.stats.requestsWritten += 1;
    return { repo: this.opts.repo, requestPath };
  }

  /** Writes a file that sits beside a request (`brief.md`, full transcript; ADR 0041). */
  async writeRequestSidecar(input: { path: string; markdown: string }): Promise<void> {
    const name = /^requests\/([a-zA-Z0-9_-]+\.(?:brief|transcript)\.md)$/.exec(input.path)?.[1];
    if (!name) {
      throw new Error(`Invalid Grok request sidecar path: ${input.path}`);
    }
    await this.putFile(input.path, input.markdown, `hub: ${name}`);
  }

  /** Writes `research/<id>/request.md` (ADR 0044). Only that file: the bot writes the rest. */
  async writeResearchRequest(input: { id: string; markdown: string; title?: string }): Promise<{ repo: string; requestPath: string }> {
    const safeId = input.id.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId || safeId !== input.id) {
      throw new Error(`Invalid research run id: ${input.id}`);
    }
    const requestPath = `research/${safeId}/request.md`;
    await this.putFile(requestPath, input.markdown, `hub: research ${safeId}${input.title ? ` (${input.title.slice(0, 60)})` : ""}`);
    this.stats.requestsWritten += 1;
    return { repo: this.opts.repo, requestPath };
  }

  /**
   * Reads one file under `research/` as bytes; null when it is not there (yet).
   * `cache` keeps the ETag for files read on every tick (`status.json`).
   */
  async readResearchFile(filePath: string, opts: { cache?: boolean } = {}): Promise<Buffer | null> {
    if (!RESEARCH_FILE.test(filePath)) {
      throw new Error(`Invalid research file path: ${filePath}`);
    }
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const res = await this.getJson<GitHubFileResponse>(`/repos/${this.opts.repo}/contents/${encodedPath}`, opts);
    if (res.notFound || !res.data) return null;
    if (res.data.type !== "file" || res.data.encoding !== "base64" || typeof res.data.content !== "string") {
      // The contents API leaves `content` empty for files over 1 MB.
      throw new Error(`${filePath} is not a readable file (over 1 MB?)`);
    }
    return Buffer.from(res.data.content, "base64");
  }

  /** Lists a folder under `research/`; empty when it does not exist. */
  async listResearchDir(dirPath: string): Promise<GitHubDirEntry[]> {
    if (!RESEARCH_DIR.test(dirPath)) {
      throw new Error(`Invalid research folder path: ${dirPath}`);
    }
    const encodedPath = dirPath.split("/").map(encodeURIComponent).join("/");
    const res = await this.getJson<GitHubDirEntry[]>(`/repos/${this.opts.repo}/contents/${encodedPath}`, { cache: false });
    return !res.notFound && Array.isArray(res.data) ? res.data : [];
  }

  private async putFile(filePath: string, markdown: string, message: string): Promise<void> {
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const url = `${this.apiBase}/repos/${this.opts.repo}/contents/${encodedPath}`;
    const contentBase64 = Buffer.from(markdown, "utf8").toString("base64");

    const putFile = async (sha?: string) => {
      const headers: Record<string, string> = {
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "luka-ai-hub-grok-drop",
        Authorization: `Bearer ${this.opts.token}`
      };
      this.stats.requests += 1;
      return this.fetchImpl(url, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          message,
          content: contentBase64,
          ...(sha ? { sha } : {})
        }),
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    };

    try {
      let res = await putFile();
      if (res.status === 422) {
        // File already exists in hub-drop (retry with existing sha).
        const existingRes = await this.fetchImpl(url, {
          method: "GET",
          headers: {
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "luka-ai-hub-grok-drop",
            Authorization: `Bearer ${this.opts.token}`
          },
          signal: AbortSignal.timeout(this.timeoutMs)
        });
        if (existingRes.status === 200) {
          const existing = (await existingRes.json()) as { sha?: unknown };
          if (typeof existing?.sha === "string" && existing.sha) {
            res = await putFile(existing.sha);
          }
        }
      }

      const remaining = Number.parseInt(res.headers.get("x-ratelimit-remaining") ?? "", 10);
      if (Number.isFinite(remaining)) {
        this.stats.rateLimitRemaining = remaining;
      }

      if (res.status !== 200 && res.status !== 201) {
        let detail = `GitHub ${res.status} writing ${filePath}`;
        try {
          const errJson = (await res.json()) as { message?: unknown };
          if (typeof errJson?.message === "string") {
            detail = `${detail}: ${errJson.message}`;
          }
        } catch {
          // Keep status-only detail.
        }
        throw new Error(detail);
      }
    } catch (error) {
      this.stats.writeErrors += 1;
      throw error;
    }
  }

  pollOnce(opts?: { force?: boolean }): Promise<GrokDropPollResult> {
    if (this.polling) return this.polling;
    this.polling = this.runPollOnce(opts).finally(() => {
      this.polling = null;
    });
    return this.polling;
  }

  private async runPollOnce(opts?: { force?: boolean }): Promise<GrokDropPollResult> {
    // Research only (HUB_GROK_BOT off): persona replies are never read, even old pending ones.
    if (!this.handlesReplies) {
      return { polled: false, ingested: 0, skipped: 0, notModified: false };
    }
    const pending = this.opts.db.listGrokRequests({ status: "pending" });
    if (pending.length === 0 && !opts?.force) {
      return { polled: false, ingested: 0, skipped: 0, notModified: false };
    }

    this.lastPollAt = new Date().toISOString();
    const { data, notModified, notFound } = await this.getJson<GitHubDirEntry[]>(
      `/repos/${this.opts.repo}/contents/replies`
    );
    if (notFound || !Array.isArray(data)) {
      return { polled: true, ingested: 0, skipped: 0, notModified };
    }

    const pendingById = new Map(pending.map((r) => [r.id, r]));
    let ingested = 0;
    let skipped = 0;

    for (const entry of data) {
      if (entry.type !== "file") continue;
      if (entry.name.toLowerCase() === "readme.md") continue;
      if (!entry.name.toLowerCase().endsWith(".md")) continue;

      const fileId = entry.name.slice(0, -3);
      if (this.opts.db.isGrokDropConsumed(fileId)) continue;
      const pendingReq = pendingById.get(fileId);
      if (!pendingReq) continue;

      const encodedPath = entry.path.split("/").map(encodeURIComponent).join("/");
      const fileRes = await this.getJson<GitHubFileResponse>(
        `/repos/${this.opts.repo}/contents/${encodedPath}`
      );
      if (
        fileRes.notFound ||
        !fileRes.data ||
        fileRes.data.type !== "file" ||
        fileRes.data.encoding !== "base64" ||
        typeof fileRes.data.content !== "string"
      ) {
        skipped += 1;
        this.stats.skipped += 1;
        this.opts.log?.(`[grok-drop] skipped unreadable file ${entry.path}`);
        continue;
      }

      const markdown = Buffer.from(fileRes.data.content, "base64").toString("utf8");
      const parsed = parseGrokDropReply(markdown);
      const validation = validateDropReplyForPending(parsed, pendingReq);
      if (!validation.ok) {
        skipped += 1;
        this.stats.skipped += 1;
        this.opts.log?.(`[grok-drop] skipped ${entry.path}: ${validation.reason}`);
        continue;
      }

      const claimed = this.opts.db.markGrokDropConsumed({
        requestId: pendingReq.id,
        filePath: entry.path,
        fileSha: entry.sha ?? (typeof fileRes.data.sha === "string" ? fileRes.data.sha : null)
      });
      if (!claimed) continue;

      try {
        await this.opts.onReply({
          id: pendingReq.id,
          reply: parsed.reply,
          personaId: pendingReq.personaId,
          threadId: pendingReq.threadId ?? undefined,
          workspaceId: pendingReq.workspaceId,
          filePath: entry.path,
          baton: parsed.baton,
          invalidCard: parsed.invalidCard
        });
        ingested += 1;
        this.stats.ingested += 1;
      } catch (err) {
        this.stats.errors += 1;
        this.opts.log?.(
          `[grok-drop] failed to ingest ${entry.path}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    return { polled: true, ingested, skipped, notModified };
  }
}
