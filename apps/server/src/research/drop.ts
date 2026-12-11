import { grokWebhookHeaders } from "@luka-ai-hub/core";
import type { GitHubDirEntry } from "../grokDrop.js";
import type { ResearchRunRecord } from "./store.js";

/**
 * The hub's side of the `hub-drop` exchange with the Gemini Grok Bot (ADR 0044):
 * the hub writes `research/<id>/request.md` and wakes the bot; the bot writes
 * `status.json`, `plan.md`, `report.md`, `sources.md` and `assets/` beside it.
 */

/** The GitHub client in `grokDrop.ts`, narrowed to `research/`. */
export interface ResearchDropFiles {
  readonly repo: string;
  writeResearchRequest(input: { id: string; markdown: string; title?: string }): Promise<{ repo: string; requestPath: string }>;
  readResearchFile(path: string, opts?: { cache?: boolean }): Promise<Buffer | null>;
  listResearchDir(path: string): Promise<GitHubDirEntry[]>;
}

export type WebhookFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; statusText: string }>;

export type ResearchWakeKind = "research-start" | "research-collect";

/** The setting that holds the Gemini Grok Bot's webhook, named in every setup message. */
export const GEMINI_WEBHOOK_ENV = "GROK_BOT_WEBHOOK_URL_GROK_GEMINI";

/**
 * Why the Gemini Grok Bot can't be woken with this webhook setting, or null when it can.
 * Checked before anything is written to `hub-drop`, so a bad setting costs no Gemini run.
 */
export function webhookUrlProblem(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return `${GEMINI_WEBHOOK_ENV} is not set in .env`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    const hint = /^<.*>$/.test(raw) || /\s/.test(raw) ? " (it still holds placeholder text)" : "";
    return `${GEMINI_WEBHOOK_ENV} in .env is not a URL${hint}: paste the webhook URL from the Gemini automation's trigger settings`;
  }
  if (url.protocol !== "https:") return `${GEMINI_WEBHOOK_ENV} in .env must be an https:// URL`;
  return null;
}

/**
 * A webhook URL carries its secret in the path, so errors show only the host
 * (`https://api2.cursor.sh/…`). Anything else that looks like the URL is cut too.
 */
export function redactWebhookUrl(text: string, url: string | undefined): string {
  const raw = url?.trim();
  if (!raw) return text;
  let shown = "<webhook URL>";
  try {
    shown = `${new URL(raw).origin}/…`;
  } catch {
    /* not a URL: the placeholder label stands in */
  }
  return text.split(raw).join(shown);
}

export const STATUS_STATES = ["researching", "done", "failed"] as const;
export type StatusState = (typeof STATUS_STATES)[number];

/** `research/<id>/status.json`, written by the Grok Bot. */
export interface ResearchStatusFile {
  requestId: string | null;
  state: StatusState;
  chatUrl: string | null;
  note: string | null;
  error: string | null;
  updatedAt: string | null;
}

export interface ResearchAsset {
  name: string;
  bytes: Buffer;
}

const MAX_ASSETS = 30;
const ASSET_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(?:png|jpe?g|gif|webp|svg)$/i;
const MAX_NOTE = 500;

export function researchPaths(id: string) {
  const base = `research/${id}`;
  return {
    base,
    request: `${base}/request.md`,
    status: `${base}/status.json`,
    plan: `${base}/plan.md`,
    report: `${base}/report.md`,
    sources: `${base}/sources.md`,
    assets: `${base}/assets`
  };
}

/** Only a Gemini chat link is kept; anything else in `chat_url` is dropped. */
export function safeGeminiChatUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && url.hostname === "gemini.google.com" ? url.toString() : null;
  } catch {
    return null;
  }
}

function clip(value: unknown, max = MAX_NOTE): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function parseStatusFile(text: string): { ok: true; status: ResearchStatusFile } | { ok: false; reason: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: "status.json is not valid JSON" };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, reason: "status.json is not an object" };
  const d = data as Record<string, unknown>;
  const state = typeof d.state === "string" ? d.state.trim().toLowerCase() : "";
  if (!(STATUS_STATES as readonly string[]).includes(state)) {
    return { ok: false, reason: `status.json state "${state}" is not researching, done or failed` };
  }
  return {
    ok: true,
    status: {
      requestId: typeof d.request_id === "string" ? d.request_id.trim() : null,
      state: state as StatusState,
      chatUrl: safeGeminiChatUrl(d.chat_url),
      note: clip(d.note),
      error: clip(d.error),
      updatedAt: typeof d.updated_at === "string" ? d.updated_at : null
    }
  };
}

/** What the bot does on each wake. The full bot instructions live in Grok (slice 2). */
export function formatResearchRequest(
  run: ResearchRunRecord,
  opts: { workspaceName?: string; parentChatUrl?: string | null; createdAt: string }
): string {
  const p = researchPaths(run.id);
  const yaml = (v: string | null | undefined) => (v === null || v === undefined || v === "" ? "null" : JSON.stringify(v));
  return [
    "---",
    `request_id: ${yaml(run.id)}`,
    "kind: research",
    `title: ${yaml(run.title)}`,
    `area: ${yaml(run.area)}`,
    `topic: ${yaml(run.topic)}`,
    `depth: ${run.depth}`,
    `parent: ${yaml(run.parent)}`,
    `parent_chat_url: ${yaml(opts.parentChatUrl ?? null)}`,
    `thread_id: ${yaml(run.threadId)}`,
    `workspace: ${yaml(opts.workspaceName ?? null)}`,
    `sent_by: ${run.sentBy}`,
    `status_path: ${p.status}`,
    `created_at: ${opts.createdAt}`,
    "---",
    "",
    `# Deep Research request (${run.id})`,
    "",
    `**${run.title}**`,
    "",
    "## Start (`kind: research-start`)",
    "",
    opts.parentChatUrl
      ? `1. Open the earlier Gemini chat at ${opts.parentChatUrl} and continue it with Deep Research.`
      : "1. Open the Gemini web app and start a new chat with Deep Research.",
    run.depth === "max"
      ? "2. Depth `max`: pick the strongest model or thinking option the app offers for Deep Research."
      : "2. Depth `standard`: keep the app's default Deep Research model.",
    "3. Paste the prompt exactly as written: everything after the prompt marker, the last HTML comment line of this file.",
    `4. Save the research plan Gemini proposes, unedited, to \`${p.plan}\`. Never change the plan.`,
    "5. Click Start research.",
    `6. Write \`${p.status}\`: \`{ "request_id": "${run.id}", "state": "researching", "chat_url": "<the chat link>", "note": "<Gemini's latest progress line>", "updated_at": "<ISO time>" }\`.`,
    "",
    "## Collect (`kind: research-collect`)",
    "",
    "1. Open the chat link from `status.json`.",
    "2. Not done yet: update `note` and `updated_at` in `status.json`.",
    `3. Done: copy the report exactly as Gemini wrote it into \`${p.report}\` (no rewriting, no summary), the numbered sources into \`${p.sources}\`, and each chart into \`${p.assets}/fig-NN-<what>.png\` in report order. Then set \`"state": "done"\`.`,
    '4. Gemini failed or refused: set `"state": "failed"` with an `"error"` line saying what the page showed.',
    "",
    "<!-- prompt -->",
    "",
    run.sentPrompt.trim(),
    ""
  ].join("\n");
}

export interface ResearchDropOptions {
  files: ResearchDropFiles;
  /** `GROK_BOT_WEBHOOK_URL_GROK_GEMINI`. */
  webhookUrl?: string;
  webhookSecret?: string;
  webhookAuthHeader?: string;
  fetch?: WebhookFetch;
  now?: () => number;
  timeoutMs?: number;
}

export class ResearchDrop {
  private readonly fetchImpl: WebhookFetch;
  private readonly now: () => number;

  constructor(private readonly opts: ResearchDropOptions) {
    this.fetchImpl = opts.fetch ?? ((url, init) => fetch(url, init));
    this.now = opts.now ?? (() => Date.now());
  }

  get repo(): string {
    return this.opts.files.repo;
  }

  /** Why the bot can't be woken (bad or missing webhook setting), or null. */
  get problem(): string | null {
    return webhookUrlProblem(this.opts.webhookUrl);
  }

  async writeRequest(run: ResearchRunRecord, opts: { workspaceName?: string; parentChatUrl?: string | null }): Promise<string> {
    const markdown = formatResearchRequest(run, { ...opts, createdAt: new Date(this.now()).toISOString() });
    const { requestPath } = await this.opts.files.writeResearchRequest({ id: run.id, markdown, title: run.title });
    return requestPath;
  }

  /** Fires the Gemini Grok Bot's webhook with a slim, routing-first body (as in ADR 0040). */
  async wake(kind: ResearchWakeKind, run: ResearchRunRecord, extra: { parentChatUrl?: string | null } = {}): Promise<void> {
    const p = researchPaths(run.id);
    await this.post(JSON.stringify({
      // An automation webhook hands a string `context` to the agent with its prompt.
      context: `Gemini Deep Research wake: ${kind} for research/${run.id}/. Follow the "${kind === "research-start" ? "Wake A" : "Wake B"}" steps in your instructions.`,
      kind,
      id: run.id,
      request_id: run.id,
      thread_id: run.threadId,
      drop_repo: this.repo,
      request_path: p.request,
      status_path: p.status,
      depth: run.depth,
      title: run.title,
      ...(kind === "research-start" ? { parent_chat_url: extra.parentChatUrl ?? null } : { chat_url: run.chatUrl })
    }));
  }

  /**
   * A connection check: the bot confirms it got the wake, can commit to `hub-drop` and is
   * signed in to Gemini with Deep Research offered, then writes `status.json`. It never
   * submits a prompt, so no Deep Research usage is spent.
   */
  async wakeCheck(id: string): Promise<void> {
    const p = researchPaths(id);
    await this.post(
      JSON.stringify({
        context: `Gemini Deep Research connection check ${id}. Follow the "Connection check" steps in your instructions; never start research.`,
        kind: "research-check",
        id,
        request_id: id,
        drop_repo: this.repo,
        status_path: p.status,
        title: "Connection check (no research)"
      })
    );
  }

  private async post(rawBody: string): Promise<void> {
    const problem = this.problem;
    if (problem) throw new Error(problem);
    const url = this.opts.webhookUrl!.trim();
    const signed = grokWebhookHeaders({
      rawBody,
      secret: this.opts.webhookSecret,
      authHeader: this.opts.webhookAuthHeader,
      nowMs: this.now()
    });
    if (signed.error !== undefined) throw new Error(signed.error);
    let res: Awaited<ReturnType<WebhookFetch>>;
    try {
      res = await this.fetchImpl(url, {
        method: "POST",
        headers: signed.headers,
        body: rawBody,
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000)
      });
    } catch (err) {
      throw new Error(redactWebhookUrl(err instanceof Error ? err.message : String(err), url));
    }
    if (res.ok) return;
    const auth =
      res.status === 401 || res.status === 403 || res.status === 400
        ? `: the webhook ${res.status === 400 ? "rejected the request (a wrong key for this automation answers 400 too)" : "refused the hub's key"}. In the automation's webhook trigger, click Generate auth header, then Copy auth header, and paste that whole line after GROK_BOT_WEBHOOK_SECRET_GROK_GEMINI= in .env`
        : "";
    throw new Error(`the Gemini Grok Bot webhook answered ${res.status} ${res.statusText}`.trim() + auth);
  }

  /** null while the bot has written nothing yet. */
  async readStatus(id: string): Promise<{ ok: true; status: ResearchStatusFile } | { ok: false; reason: string } | null> {
    const bytes = await this.opts.files.readResearchFile(researchPaths(id).status, { cache: true });
    return bytes ? parseStatusFile(bytes.toString("utf8")) : null;
  }

  async readText(id: string, name: "plan.md" | "report.md" | "sources.md"): Promise<string | null> {
    const bytes = await this.opts.files.readResearchFile(`${researchPaths(id).base}/${name}`, { cache: false });
    return bytes ? bytes.toString("utf8") : null;
  }

  /** Charts the bot saved; a file that can't be read is listed in `skipped`, never fatal. */
  async readAssets(id: string): Promise<{ assets: ResearchAsset[]; skipped: string[] }> {
    const entries = (await this.opts.files.listResearchDir(researchPaths(id).assets))
      .filter((e) => e.type === "file")
      .sort((a, b) => a.name.localeCompare(b.name));
    const assets: ResearchAsset[] = [];
    const skipped: string[] = [];
    for (const entry of entries) {
      if (!ASSET_NAME.test(entry.name)) {
        skipped.push(`${entry.name}: not an image name the hub keeps`);
        continue;
      }
      if (assets.length >= MAX_ASSETS) {
        skipped.push(`${entry.name}: more than ${MAX_ASSETS} images`);
        continue;
      }
      try {
        const bytes = await this.opts.files.readResearchFile(`${researchPaths(id).assets}/${entry.name}`, { cache: false });
        if (bytes) assets.push({ name: entry.name, bytes });
      } catch (err) {
        skipped.push(`${entry.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { assets, skipped };
  }
}
