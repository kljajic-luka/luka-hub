import { timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import {
  endSession,
  Orchestrator,
  routePrompt,
  type AdrInput,
  type AgentAdapter,
  type AgentSummary,
  type ContextStore,
  type GrokBotAdapter,
  type IdeaInput,
  type Plan,
  type SessionSummary
} from "@luka-ai-hub/core";

export interface AppServerDeps {
  adapters: AgentAdapter[];
  contextStore: ContextStore;
  grokBotAdapter?: GrokBotAdapter;
  hubToken?: string;
  webDistDir?: string;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendSse(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

async function readJsonBody<T>(req: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpError(413, "Request body too large");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, "Invalid JSON request body");
  }
}

function isAuthorized(req: IncomingMessage, expectedToken?: string): boolean {
  if (!expectedToken) return true;
  const auth = req.headers.authorization;
  const headerToken =
    typeof req.headers["x-hub-token"] === "string" ? req.headers["x-hub-token"] : undefined;
  const provided = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : headerToken?.trim();
  if (!provided) return false;

  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function serveStatic(
  reqPath: string,
  webDistDir: string,
  res: ServerResponse
): Promise<boolean> {
  const cleanRel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
  const root = path.resolve(webDistDir);
  const candidate = path.resolve(root, cleanRel);
  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    sendJson(res, 403, { error: "Forbidden" });
    return true;
  }

  let fileToServe = candidate;
  try {
    const stat = await fs.stat(fileToServe);
    if (stat.isDirectory()) {
      fileToServe = path.join(fileToServe, "index.html");
      await fs.access(fileToServe);
    }
  } catch {
    // SPA fallback to index.html for client routes
    if (!path.extname(cleanRel)) {
      fileToServe = path.join(root, "index.html");
      try {
        await fs.access(fileToServe);
      } catch {
        return false;
      }
    } else {
      return false;
    }
  }

  const ext = path.extname(fileToServe).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const content = await fs.readFile(fileToServe);
  res.writeHead(200, {
    "content-type": contentType,
    "content-length": content.length
  });
  res.end(content);
  return true;
}

export function createAppServer(deps: AppServerDeps) {
  const adapterMap = new Map<string, AgentAdapter>(
    deps.adapters.map((adapter) => [adapter.id, adapter])
  );
  const orchestrator = new Orchestrator({
    adapters: deps.adapters,
    contextStore: deps.contextStore
  });

  const listAgentSummaries = async (): Promise<AgentSummary[]> =>
    Promise.all(
      deps.adapters.map(async (a) => ({
        id: a.id,
        displayName: a.displayName,
        capabilities: a.capabilities,
        stub: a.stub,
        mode: a.mode,
        available: await a.available().catch(() => false)
      }))
    );

  const server = http.createServer(async (req, res) => {
    const method = req.method || "GET";
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = url.pathname;

    // Minimal permissive headers for local Vite dev server
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type, authorization, x-hub-token");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");

    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (pathname.startsWith("/api/")) {
        if (pathname === "/api/health" && method === "GET") {
          sendJson(res, 200, { ok: true });
          return;
        }

        if (!isAuthorized(req, deps.hubToken)) {
          sendJson(res, 401, { error: "Unauthorized: valid HUB_TOKEN required" });
          return;
        }

        if (pathname === "/api/agents" && method === "GET") {
          const agents = await listAgentSummaries();
          sendJson(res, 200, { agents });
          return;
        }

        if (pathname === "/api/route" && method === "POST") {
          const body = await readJsonBody<{ prompt?: string }>(req);
          if (!body.prompt?.trim()) {
            throw new HttpError(400, "prompt is required");
          }
          const availableAgents = await orchestrator.getAvailableAgentIds();
          const decision = routePrompt(body.prompt, { availableAgents });
          sendJson(res, 200, decision);
          return;
        }

        if (pathname === "/api/chat" && method === "POST") {
          const body = await readJsonBody<{
            agent?: string;
            prompt?: string;
            conversationId?: string;
            includeContext?: boolean;
          }>(req);
          if (!body.prompt?.trim()) {
            throw new HttpError(400, "prompt is required");
          }
          const requested = body.agent || "auto";
          const availableAgents = await orchestrator.getAvailableAgentIds();
          const route =
            requested === "auto"
              ? routePrompt(body.prompt, { availableAgents })
              : {
                  agentId: requested,
                  reason: "Explicit selection",
                  scores: {},
                  explicitOverride: true
                };
          const adapter = adapterMap.get(route.agentId);
          if (!adapter) {
            throw new HttpError(404, `Unknown agent: ${route.agentId}`);
          }
          const context =
            body.includeContext === false
              ? undefined
              : await deps.contextStore.buildContextBundle();
          const response = await adapter.send({
            prompt: body.prompt,
            context,
            conversationId: body.conversationId
          });
          if (!response.error && response.text) {
            await deps.contextStore.recordTurn?.({
              timestamp: new Date().toISOString(),
              agent: adapter.id,
              prompt: body.prompt,
              output: response.text
            });
          }
          sendJson(res, response.error ? 502 : 200, { route, response });
          return;
        }

        if (pathname === "/api/chat/stream" && method === "POST") {
          const body = await readJsonBody<{
            agent?: string;
            prompt?: string;
            conversationId?: string;
            includeContext?: boolean;
          }>(req);
          if (!body.prompt?.trim()) {
            throw new HttpError(400, "prompt is required");
          }
          const requested = body.agent || "auto";
          const availableAgents = await orchestrator.getAvailableAgentIds();
          const route =
            requested === "auto"
              ? routePrompt(body.prompt, { availableAgents })
              : {
                  agentId: requested,
                  reason: "Explicit selection",
                  scores: {},
                  explicitOverride: true
                };
          const adapter = adapterMap.get(route.agentId);
          if (!adapter) {
            throw new HttpError(404, `Unknown agent: ${route.agentId}`);
          }

          const context =
            body.includeContext === false
              ? undefined
              : await deps.contextStore.buildContextBundle();

          const ac = new AbortController();
          req.on("close", () => ac.abort());

          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-cache, no-transform",
            connection: "keep-alive"
          });
          sendSse(res, "route", route);

          let fullText = "";
          for await (const ev of adapter.stream({
            prompt: body.prompt,
            context,
            conversationId: body.conversationId,
            signal: ac.signal
          })) {
            if (ev.type === "delta" && ev.text) fullText += ev.text;
            if ((ev.type === "message" || ev.type === "done") && ev.text && !fullText) {
              fullText = ev.text;
            }
            sendSse(res, ev.type, ev);
          }

          if (fullText) {
            await deps.contextStore.recordTurn?.({
              timestamp: new Date().toISOString(),
              agent: adapter.id,
              prompt: body.prompt,
              output: fullText
            });
          }
          res.end();
          return;
        }

        if (pathname === "/api/handoff" && method === "POST") {
          const body = await readJsonBody<{
            from?: string;
            to?: string;
            output?: string;
            instruction?: string;
          }>(req);
          if (!body.from || !body.to || !body.output) {
            throw new HttpError(400, "from, to, and output are required");
          }
          const result = await orchestrator.handoff({
            from: body.from,
            to: body.to,
            output: body.output,
            instruction: body.instruction
          });
          sendJson(res, result.ok ? 200 : 502, result);
          return;
        }

        if (pathname === "/api/plan" && method === "POST") {
          const body = await readJsonBody<Plan>(req);
          if (!Array.isArray(body.steps) || body.steps.length === 0) {
            throw new HttpError(400, "steps array is required");
          }
          const result = await orchestrator.runPlan(body);
          sendJson(res, result.ok ? 200 : 502, result);
          return;
        }

        if (pathname === "/api/agents/grok/reply" && method === "POST") {
          const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
          if (!grok || typeof grok.submitReply !== "function") {
            throw new HttpError(404, "GrokBotAdapter not registered");
          }
          const body = await readJsonBody<{ id?: string; reply?: string }>(req);
          if (!body.id || !body.reply) {
            throw new HttpError(400, "id and reply are required");
          }
          const response = await grok.submitReply(body.id, body.reply);
          await deps.contextStore.recordTurn?.({
            timestamp: new Date().toISOString(),
            agent: "grok",
            prompt: `(reply for ${body.id})`,
            output: body.reply
          });
          sendJson(res, 200, { response });
          return;
        }

        if (pathname === "/api/context" && method === "GET") {
          const [rules, state, ideas, bundle] = await Promise.all([
            deps.contextStore.readRules(),
            deps.contextStore.readState(),
            deps.contextStore.listIdeas(),
            deps.contextStore.buildContextBundle()
          ]);
          sendJson(res, 200, { rules, state, ideas, bundle });
          return;
        }

        if (pathname === "/api/context/state" && method === "POST") {
          const body = await readJsonBody<
            Partial<SessionSummary> & { adr?: AdrInput }
          >(req);
          const summary: SessionSummary = {
            done: Array.isArray(body.done) ? body.done : [],
            inFlight: Array.isArray(body.inFlight) ? body.inFlight : [],
            next: Array.isArray(body.next) ? body.next : [],
            openQuestions: Array.isArray(body.openQuestions) ? body.openQuestions : []
          };
          const result = await endSession(deps.contextStore, summary, body.adr);
          sendJson(res, 200, result);
          return;
        }

        if (pathname === "/api/context/ideas" && method === "POST") {
          const body = await readJsonBody<Partial<IdeaInput>>(req);
          if (!body.title?.trim() || !body.body?.trim()) {
            throw new HttpError(400, "title and body are required");
          }
          const created = await deps.contextStore.appendIdea({
            agent: body.agent || "user",
            title: body.title,
            body: body.body
          });
          sendJson(res, 201, created);
          return;
        }

        if (pathname === "/api/context/adr" && method === "POST") {
          const body = await readJsonBody<Partial<AdrInput>>(req);
          if (!body.title?.trim() || !body.context?.trim() || !body.decision?.trim()) {
            throw new HttpError(400, "title, context, and decision are required");
          }
          const created = await deps.contextStore.addAdr({
            title: body.title,
            context: body.context,
            decision: body.decision,
            consequences: body.consequences || "None noted."
          });
          sendJson(res, 201, created);
          return;
        }

        sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
        return;
      }

      if (method === "GET" && deps.webDistDir) {
        const served = await serveStatic(pathname, deps.webDistDir, res);
        if (served) return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : "Internal server error";
      if (!res.headersSent) {
        sendJson(res, 500, { error: message });
      } else {
        sendSse(res, "error", { type: "error", error: message });
        res.end();
      }
    }
  });

  return { server, orchestrator, adapterMap };
}
