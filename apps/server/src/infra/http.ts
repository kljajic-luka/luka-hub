import fs from "node:fs/promises";
import path from "node:path";
import { createAdaptorServer } from "@hono/node-server";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { checkRequestOrigin, evaluateAuth, tailscaleCandidate, type AuthConfig } from "./auth.js";
import { isLocalSocket } from "./listeners.js";
import type { TailscaleServeVerifier } from "./tailscaleAuth.js";
import type { AppEnv, AppHono, SharedRouteDeps } from "./context.js";

const DEFAULT_JSON_BODY_LIMIT_BYTES = 2 * 1024 * 1024;

type HttpErrorStatus = 400 | 401 | 403 | 404 | 409 | 410 | 413 | 415 | 500 | 502 | 503 | 507;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ErrorCtor<T extends Error> = abstract new (...args: any[]) => T;

interface StatusLikeError extends Error {
  readonly status: number;
}

interface StructuredStatusError extends StatusLikeError {
  readonly code: string;
  readonly details?: Record<string, unknown>;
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
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon"
};

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export async function readJsonBody<T>(
  c: Context,
  maxBytes = DEFAULT_JSON_BODY_LIMIT_BYTES
): Promise<T> {
  const contentLength = Number(c.req.header("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new HttpError(413, "Request body too large");
  }
  const raw = await c.req.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    throw new HttpError(413, "Request body too large");
  }
  const trimmed = raw.trim();
  if (!trimmed) return {} as T;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new HttpError(400, "Invalid JSON request body");
  }
}

export async function readJsonObjectBody<T extends Record<string, unknown>>(
  c: Context,
  maxBytes = DEFAULT_JSON_BODY_LIMIT_BYTES
): Promise<T> {
  const parsed = await readJsonBody<unknown>(c, maxBytes);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "Request body must be a JSON object");
  }
  return parsed as T;
}

export function readOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new HttpError(400, `${field} must be a string`);
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}


export function readRequiredNonNegInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new HttpError(400, `${field} must be a non-negative integer`);
  }
  return value;
}

export function readOptionalNonNegInt(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new HttpError(400, `${field} must be a non-negative integer`);
  }
  return value;
}

export function createBodyLimitMiddleware(
  maxSize: number,
  payload: Record<string, unknown>
): MiddlewareHandler<AppEnv> {
  return bodyLimit({
    maxSize,
    onError: (c) => c.json(payload, 413)
  });
}

async function readStaticFile(reqPath: string, webDistDir: string): Promise<Response | null> {
  const cleanRel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
  const root = path.resolve(webDistDir);
  const candidate = path.resolve(root, cleanRel);
  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  let fileToServe = candidate;
  try {
    const stat = await fs.stat(fileToServe);
    if (stat.isDirectory()) {
      fileToServe = path.join(fileToServe, "index.html");
      await fs.access(fileToServe);
    }
  } catch {
    if (!path.extname(cleanRel) && !cleanRel.startsWith("assets/") && !cleanRel.startsWith("icons/")) {
      fileToServe = path.join(root, "index.html");
      try {
        await fs.access(fileToServe);
      } catch {
        return null;
      }
    } else {
      return null;
    }
  }

  const ext = path.extname(fileToServe).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const baseName = path.basename(fileToServe);
  const isNoCache = baseName === "index.html" || baseName === "sw.js" || baseName === "manifest.webmanifest" || baseName === "version.json";
  const cacheControl = isNoCache
    ? "no-cache"
    : cleanRel.startsWith("assets/")
      ? "public, max-age=31536000, immutable"
      : "public, max-age=3600";
  const content = await fs.readFile(fileToServe);
  return new Response(new Uint8Array(content), {
    status: 200,
    headers: {
      "content-type": contentType,
      "content-length": String(content.length),
      "cache-control": cacheControl
    }
  });
}

export interface CoreHttpMiddlewareOptions extends AuthConfig {
  verifyTailscaleServe?: TailscaleServeVerifier;
  allowedHosts?: readonly string[];
  getRemoteAddress?: (c: Context) => string | undefined;
  pingDb: () => boolean;
  bootId: string;
  getCommit?: () => string | null | undefined;
  maxBodyBytes?: number;
}

/**
 * Registers the hub's base HTTP middleware and core system routes in exact order:
 * 1. Origin/Host CSRF & DNS-rebinding check (`*`)
 * 2. Default 2 MiB JSON body size limit (`/api/*`, skipping streaming/chunked upload routes)
 * 3. Unauthenticated `GET /api/health`
 * 4. Tailscale/token authentication (`/api/*`, skipping `/api/health`)
 * 5. Authenticated `GET /api/me` and `GET /api/agents`
 */
export function registerCoreHttpMiddleware(
  infra: Pick<SharedRouteDeps, "app" | "alwaysEdit" | "attachmentsEnabled" | "filesInReply" | "listAgentSummaries">,
  opts: CoreHttpMiddlewareOptions
): void {
  const { app } = infra;

  // No CORS: the PWA is served same-origin. Block cross-site browser requests
  // (CSRF) and foreign Host headers (DNS rebinding) before anything else runs.
  app.use("*", async (c, next) => {
    const rejection = checkRequestOrigin(c.req.raw.headers, opts.allowedHosts, c.req.method);
    if (rejection) {
      return c.json({ error: rejection }, 403);
    }
    await next();
  });

  const apiBodyLimit = createBodyLimitMiddleware(
    opts.maxBodyBytes ?? DEFAULT_JSON_BODY_LIMIT_BYTES,
    { error: "Request body too large" }
  );
  app.use("/api/*", async (c, next) => {
    if (
      c.req.path === "/api/transcribe" ||
      (c.req.path === "/api/voice/recordings" && c.req.method === "POST") ||
      (infra.attachmentsEnabled &&
        c.req.method === "PUT" &&
        /^\/api\/attachments\/uploads\/[^/]+\/chunks$/.test(c.req.path))
    ) {
      await next();
      return;
    }
    return apiBodyLimit(c, next);
  });

  // `boot` changes on every start, so an open page can tell the hub restarted (ADR 0028).
  // Unauthenticated on purpose: it says only that this boot answers, its database opens, and which commit runs.
  app.get("/api/health", (c) => {
    const alive = opts.pingDb();
    return c.json(
      { ok: alive, db: alive, boot: opts.bootId, commit: opts.getCommit?.()?.slice(0, 7) },
      alive ? 200 : 503
    );
  });

  app.use("/api/*", async (c, next) => {
    if (c.req.path === "/api/health") {
      await next();
      return;
    }
    const headers = c.req.raw.headers;
    const socket = c.env?.incoming?.socket;
    const remoteAddress = opts.getRemoteAddress ? opts.getRemoteAddress(c) : socket?.remoteAddress;
    let identity = evaluateAuth(headers, remoteAddress, opts, isLocalSocket(socket));
    if (!identity && socket && opts.verifyTailscaleServe) {
      const candidate = tailscaleCandidate(headers, remoteAddress, opts);
      if (candidate?.identity.user && await opts.verifyTailscaleServe(socket, candidate.address, candidate.identity.user)) {
        identity = candidate.identity;
      }
    }
    if (!identity) {
      return c.json({ error: "Unauthorized: valid Tailscale identity or HUB_TOKEN required" }, 401);
    }
    c.set("auth", identity);
    await next();
  });

  app.get("/api/me", (c) => {
    return c.json({
      identity: c.get("auth"),
      policy: {
        alwaysEdit: infra.alwaysEdit,
        attachments: infra.attachmentsEnabled,
        filesInReply: infra.filesInReply
      }
    });
  });

  app.get("/api/agents", async (c) => {
    const agents = await infra.listAgentSummaries();
    return c.json({ agents });
  });
}

export function registerFallbackRoutes(app: AppHono, webDistDir?: string): void {
  app.all("/api/*", (c) => {
    return c.json({ error: `Unknown API route: ${c.req.method} ${c.req.path}` }, 404);
  });

  app.get("*", async (c) => {
    if (webDistDir) {
      const staticRes = await readStaticFile(c.req.path, webDistDir);
      if (staticRes) return staticRes;
    }
    return c.json({ error: "Not found" }, 404);
  });
}

export function registerHttpErrorHandler(
  app: AppHono,
  opts: {
    structuredErrors?: ReadonlyArray<ErrorCtor<StructuredStatusError>>;
    statusErrors?: ReadonlyArray<ErrorCtor<StatusLikeError>>;
  } = {}
): void {
  const structuredErrors = opts.structuredErrors ?? [];
  const statusErrors = opts.statusErrors ?? [];
  app.onError((err, c) => {
    for (const Ctor of structuredErrors) {
      if (err instanceof Ctor) {
        return c.json(
          { error: err.message, code: err.code, ...(err.details ?? {}) },
          err.status as HttpErrorStatus
        );
      }
    }
    if (err instanceof HttpError || statusErrors.some((Ctor) => err instanceof Ctor)) {
      const statusErr = err as StatusLikeError;
      return c.json({ error: statusErr.message }, statusErr.status as HttpErrorStatus);
    }
    const message = err instanceof Error ? err.message : "Internal server error";
    return c.json({ error: message }, 500);
  });
}

export function createManagedHttpServer(app: AppHono, onClose: () => void) {
  const server = createAdaptorServer({ fetch: app.fetch });
  server.on("close", onClose);
  return server;
}
