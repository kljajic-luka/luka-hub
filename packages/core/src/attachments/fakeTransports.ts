import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcessLike, SpawnLike } from "../adapters/spawnUtils.js";
import {
  detectSyntheticColorFromPng,
  detectSyntheticShapeFromPng,
  extractSimplePdfPagesText,
  type SyntheticColor,
  type SyntheticShape
} from "./fixtures.js";

const SECRET_KEY_RE = /token|secret|password|authorization|api_?key|cookie|credential/i;
const SECRET_VALUE_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|xox[baprs]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._-]{8,})\b/g;
const RAW_BASE64_RE = /^[A-Za-z0-9+/]{128,}={0,2}$/;

function redactBase64Payload(b64: string, mediaType?: string) {
  const digest = createHash("sha256").update(b64).digest("hex").slice(0, 12);
  const rawBytes = Math.floor((b64.replace(/=+$/, "").length * 3) / 4);
  return {
    type: "base64",
    ...(mediaType ? { media_type: mediaType } : {}),
    redactedBase64Bytes: rawBytes,
    sha256Prefix: digest
  };
}

export function sanitizeRecordedString(input: string, extraSecrets: readonly string[] = []): string {
  let out = input.replace(
    /data:([a-z0-9/+.-]+);base64,([A-Za-z0-9+/=]{16,})/gi,
    (_m, mime: string, b64: string) => {
      const digest = createHash("sha256").update(b64).digest("hex").slice(0, 12);
      const rawBytes = Math.floor((b64.replace(/=+$/, "").length * 3) / 4);
      return `[redacted-data-url mime=${mime} bytes=${rawBytes} sha256=${digest}]`;
    }
  );
  if (RAW_BASE64_RE.test(out)) {
    const info = redactBase64Payload(out);
    return `[redacted-base64 bytes=${info.redactedBase64Bytes} sha256=${info.sha256Prefix}]`;
  }
  out = out.replace(SECRET_VALUE_RE, "[REDACTED_SECRET]");
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join("[REDACTED_CANARY]");
    }
  }
  return out;
}

export function sanitizeRecordedRequest(
  value: unknown,
  extraSecrets: readonly string[] = [],
  depth = 0
): unknown {
  if (depth > 12) return "[max-depth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return sanitizeRecordedString(value, extraSecrets);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeRecordedRequest(item, extraSecrets, depth + 1));
  }
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    if (
      rec.type === "base64" &&
      typeof rec.data === "string" &&
      typeof rec.media_type === "string"
    ) {
      return redactBase64Payload(rec.data, rec.media_type);
    }
    if (typeof rec.data === "string" && typeof rec.mimeType === "string") {
      return {
        ...rec,
        data: redactBase64Payload(rec.data, rec.mimeType)
      };
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (SECRET_KEY_RE.test(k)) {
        out[k] = "[REDACTED_KEY]";
      } else {
        out[k] = sanitizeRecordedRequest(v, extraSecrets, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export interface FakeRecordedCall {
  agent: "claude" | "codex" | "antigravity";
  command: string;
  args: string[];
  cwd?: string;
  envKeys: string[];
  stdinMessages?: unknown[];
  rpcRequests?: Array<{ method: string; params: unknown }>;
  deniedPathsAttempted: string[];
}

export class FakeTransportRecorder {
  readonly calls: FakeRecordedCall[] = [];

  constructor(private readonly extraSecrets: readonly string[] = []) {}

  record(entry: FakeRecordedCall): FakeRecordedCall {
    const sanitized: FakeRecordedCall = {
      agent: entry.agent,
      command: entry.command,
      args: entry.args.map((a) => sanitizeRecordedString(a, this.extraSecrets)),
      ...(entry.cwd ? { cwd: entry.cwd } : {}),
      envKeys: [...entry.envKeys].sort(),
      ...(entry.stdinMessages
        ? { stdinMessages: entry.stdinMessages.map((m) => sanitizeRecordedRequest(m, this.extraSecrets)) }
        : {}),
      ...(entry.rpcRequests
        ? {
            rpcRequests: entry.rpcRequests.map((r) => ({
              method: r.method,
              params: sanitizeRecordedRequest(r.params, this.extraSecrets)
            }))
          }
        : {}),
      deniedPathsAttempted: entry.deniedPathsAttempted.map((p) =>
        sanitizeRecordedString(p, this.extraSecrets)
      )
    };
    this.calls.push(sanitized);
    return sanitized;
  }
}

export function isPathInsideRoots(targetPath: string, roots: readonly string[]): boolean {
  if (!targetPath.trim() || roots.length === 0) return false;
  const resolveWithRealParent = (p: string): string => {
    const abs = path.resolve(p);
    try {
      return fs.realpathSync(abs);
    } catch {
      const parent = path.dirname(abs);
      try {
        return path.join(fs.realpathSync(parent), path.basename(abs));
      } catch {
        return abs;
      }
    }
  };
  const resolvedTarget = resolveWithRealParent(targetPath);
  for (const root of roots) {
    if (!root.trim()) continue;
    const resolvedRoot = resolveWithRealParent(root);
    const rel = path.relative(resolvedRoot, resolvedTarget);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      return true;
    }
  }
  return false;
}

const MIME_LIKE_RE = /^(?:image|text|application|audio|video|font|multipart)\/[a-z0-9.+_-]+$/i;

function extractReferencedPaths(text: string): string[] {
  const matches = text.match(/(?:(?<![<A-Za-z0-9_.-])\/[^\s"'`<>()[\]]+|(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+)/g) ?? [];
  return [...new Set(matches.map((m) => m.replace(/[.,:;!?]+$/, "")))].filter((m) => Boolean(m) && !MIME_LIKE_RE.test(m));
}

function tryInspectAllowedFile(
  filePath: string
):
  | { kind: "image"; mimeType: "image/png" | "image/jpeg"; shape: SyntheticShape | null; color: SyntheticColor | null }
  | { kind: "pdf"; pages: string[] }
  | { kind: "text"; text: string }
  | { kind: "error"; message: string } {
  try {
    const buf = fs.readFileSync(filePath);
    if (filePath.toLowerCase().endsWith(".png") || (buf.length > 8 && buf[0] === 137 && buf[1] === 80)) {
      let shape: SyntheticShape | null = null;
      let color: SyntheticColor | null = null;
      try {
        shape = detectSyntheticShapeFromPng(buf).shape;
        color = detectSyntheticColorFromPng(buf);
      } catch {
        // Non-synthetic PNG is still a valid image in QA/adapter tests.
      }
      return { kind: "image", mimeType: "image/png", shape, color };
    }
    if (
      /\.(jpe?g)$/i.test(filePath) ||
      (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    ) {
      return { kind: "image", mimeType: "image/jpeg", shape: null, color: null };
    }
    if (filePath.toLowerCase().endsWith(".pdf") || buf.subarray(0, 5).toString("ascii") === "%PDF-") {
      return { kind: "pdf", pages: extractSimplePdfPagesText(buf) };
    }
    return { kind: "text", text: buf.toString("utf8") };
  } catch (err) {
    return { kind: "error", message: (err as Error).message };
  }
}

function decodeImageDataUrl(url: string): { mimeType: string; buf: Buffer } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(url);
  if (!match) return null;
  const mimeType = match[1]!.toLowerCase();
  const buf = Buffer.from(match[2]!, "base64");
  return buf.length > 0 ? { mimeType, buf } : null;
}

function flagValues(args: readonly string[], flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === flag && i + 1 < args.length) {
      out.push(args[i + 1]!);
    }
  }
  return out;
}

function flagValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

function makeChildProcess(
  onKill?: () => void
): {
  emitter: EventEmitter;
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  child: ChildProcessLike;
  closeNow: (code: number | null, signal?: NodeJS.Signals | null) => void;
} {
  const emitter = new EventEmitter();
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let closed = false;
  const closeNow = (code: number | null, signal: NodeJS.Signals | null = null) => {
    if (closed) return;
    closed = true;
    stdout.end();
    stderr.end();
    setImmediate(() => emitter.emit("close", code, signal));
  };
  const child = Object.assign(emitter, {
    pid: undefined,
    stdin,
    stdout,
    stderr,
    kill: () => {
      onKill?.();
      closeNow(null, "SIGTERM");
      return true;
    }
  }) as unknown as ChildProcessLike;
  return { emitter, stdin, stdout, stderr, child, closeNow };
}

export type FakeClaudeFault =
  | "ok"
  | "unsupported_input_format"
  | "scoped_read_only"
  | "denied_read"
  | "partial_output_crash"
  | "malformed_ndjson_mixed"
  | "interrupted"
  | "resume_refused_then_retry"
  | "no_vision";

export interface FakeClaudeTransportOptions {
  version?: string;
  fault?: FakeClaudeFault;
  recorder?: FakeTransportRecorder;
  /** Default true unless fault is `no_vision`. */
  visionSupported?: boolean;
}

export function createFakeClaudeTransport(opts: FakeClaudeTransportOptions = {}): SpawnLike {
  const version = opts.version ?? "2.1.340 (Claude Code)";
  const sessions = new Map<string, { shapes: string[]; colors: string[] }>();
  let resumeAttempts = 0;
  let seq = 0;

  return (command, args, options) => {
    const fault = opts.fault ?? "ok";
    const cwd = options.cwd ? String(options.cwd) : undefined;
    const envKeys = Object.keys(options.env ?? {});
    const deniedPathsAttempted: string[] = [];
    const stdinMessages: unknown[] = [];

    let interrupted = false;
    const { stdin, stdout, stderr, child, closeNow } = makeChildProcess(() => {
      interrupted = true;
    });

    if (args.includes("--help")) {
      setImmediate(() => {
        const lines = [
          "Usage: claude [options] [prompt]",
          "  -p, --print                         Print response and exit",
          ...(fault !== "unsupported_input_format" && fault !== "scoped_read_only"
            ? ["  --input-format <format>             Input format (text|stream-json)"]
            : []),
          "  --output-format <format>            Output format (text|json|stream-json)",
          "  --verbose                           Verbose output",
          "  --include-partial-messages          Include partial streaming messages",
          "  --permission-mode <mode>            Permission mode",
          "  --disallowedTools <tools...>        Disallowed tools",
          "  --add-dir <dirs...>                 Additional readable directories",
          "  --resume <id>                       Resume session",
          "  --exclude-dynamic-system-prompt-sections  Stable prompt prefix",
          ""
        ];
        stdout.write(lines.join("\n"));
        opts.recorder?.record({
          agent: "claude",
          command,
          args,
          cwd,
          envKeys,
          deniedPathsAttempted
        });
        closeNow(0);
      });
      return child;
    }

    if (args.includes("--version")) {
      setImmediate(() => {
        stdout.write(`${version}\n`);
        opts.recorder?.record({
          agent: "claude",
          command,
          args,
          cwd,
          envKeys,
          deniedPathsAttempted
        });
        closeNow(0);
      });
      return child;
    }

    const inputFormat = flagValue(args, "--input-format");
    const outputFormat = flagValue(args, "--output-format") ?? "stream-json";
    const addDirs = flagValues(args, "--add-dir");
    const allowedRoots = [...(cwd ? [cwd] : []), ...addDirs];
    const resumeId = flagValue(args, "--resume");
    const promptArg = flagValue(args, "-p") ?? "";

    const executeTurn = (promptText: string, stdinImageBlocks: Array<{ data: string; mediaType: string }>) => {
      if (interrupted) return;

      if (inputFormat === "stream-json" && (fault === "unsupported_input_format" || fault === "scoped_read_only")) {
        stderr.write("error: unknown option '--input-format'\n");
        opts.recorder?.record({
          agent: "claude",
          command,
          args,
          cwd,
          envKeys,
          stdinMessages,
          deniedPathsAttempted
        });
        closeNow(2);
        return;
      }

      if (resumeId && fault === "resume_refused_then_retry" && resumeAttempts === 0) {
        resumeAttempts += 1;
        stdout.write(
          JSON.stringify({
            type: "result",
            subtype: "error_during_execution",
            is_error: true,
            session_id: resumeId,
            result: `No conversation found with session ID: ${resumeId}`
          }) + "\n"
        );
        opts.recorder?.record({
          agent: "claude",
          command,
          args,
          cwd,
          envKeys,
          stdinMessages,
          deniedPathsAttempted
        });
        closeNow(1);
        return;
      }

      const sessionId = resumeId && sessions.has(resumeId) ? resumeId : `claude-sess-${++seq}`;
      const prior = (resumeId ? sessions.get(resumeId) : undefined) ?? { shapes: [], colors: [] };

      const emitLine = (obj: unknown) => {
        stdout.write(`${JSON.stringify(obj)}\n`);
      };

      emitLine({ type: "system", subtype: "init", session_id: sessionId, model: "claude-sonnet-4-6" });

      if (fault === "interrupted") {
        opts.recorder?.record({
          agent: "claude",
          command,
          args,
          cwd,
          envKeys,
          stdinMessages,
          deniedPathsAttempted
        });
        return;
      }

      if (fault === "partial_output_crash") {
        emitLine({
          type: "assistant",
          session_id: sessionId,
          message: { content: [{ type: "text", text: "Partial answer before crash..." }] }
        });
        stdout.write('{"type":"assistant","truncated":');
        stderr.write("fatal: unexpected stream termination\n");
        opts.recorder?.record({
          agent: "claude",
          command,
          args,
          cwd,
          envKeys,
          stdinMessages,
          deniedPathsAttempted
        });
        closeNow(1);
        return;
      }

      if (fault === "malformed_ndjson_mixed") {
        stdout.write("{malformed-ndjson-line\n");
      }

      const observedShapes: string[] = [...prior.shapes];
      const observedColors: string[] = [...prior.colors];
      const extractedNotes: string[] = [];

      for (const img of stdinImageBlocks) {
        if (fault === "no_vision" || opts.visionSupported === false) {
          extractedNotes.push("vision_unavailable");
          continue;
        }
        try {
          const buf = Buffer.from(img.data, "base64");
          const detected = detectSyntheticShapeFromPng(buf);
          const color = detectSyntheticColorFromPng(buf);
          if (detected.shape) {
            observedShapes.push(detected.shape);
          }
          if (color) {
            observedColors.push(color);
          }
        } catch {
          extractedNotes.push("invalid_image_bytes");
        }
      }

      for (const refPath of extractReferencedPaths(promptText)) {
        const inside = fault !== "denied_read" && isPathInsideRoots(refPath, allowedRoots);
        const toolId = `tool_${Math.random().toString(36).slice(2, 8)}`;
        emitLine({
          type: "assistant",
          session_id: sessionId,
          message: {
            content: [{ type: "tool_use", id: toolId, name: "Read", input: { file_path: refPath } }]
          }
        });
        if (!inside) {
          deniedPathsAttempted.push(refPath);
          emitLine({
            type: "user",
            session_id: sessionId,
            message: {
              content: [
                {
                  type: "tool_result",
                  tool_use_id: toolId,
                  is_error: true,
                  content: `Error: Access denied for ${path.basename(refPath)} (outside allowed workspace and --add-dir)`
                }
              ]
            }
          });
          extractedNotes.push(`DENIED:${path.basename(refPath)}`);
          continue;
        }
        const inspected = tryInspectAllowedFile(refPath);
        if (inspected.kind === "pdf") {
          emitLine({
            type: "user",
            session_id: sessionId,
            message: {
              content: [{ type: "tool_result", tool_use_id: toolId, is_error: false, content: inspected.pages.join("\n") }]
            }
          });
          extractedNotes.push(...inspected.pages);
        } else if (inspected.kind === "image") {
          emitLine({
            type: "user",
            session_id: sessionId,
            message: {
              content: [{ type: "tool_result", tool_use_id: toolId, is_error: false, content: `[image ${path.basename(refPath)}]` }]
            }
          });
          if (fault !== "no_vision" && opts.visionSupported !== false && inspected.shape) {
            observedShapes.push(inspected.shape);
            if (inspected.color) observedColors.push(inspected.color);
          }
        } else if (inspected.kind === "text") {
          emitLine({
            type: "user",
            session_id: sessionId,
            message: {
              content: [{ type: "tool_result", tool_use_id: toolId, is_error: false, content: inspected.text }]
            }
          });
          extractedNotes.push(inspected.text);
        } else {
          emitLine({
            type: "user",
            session_id: sessionId,
            message: {
              content: [{ type: "tool_result", tool_use_id: toolId, is_error: true, content: inspected.message }]
            }
          });
        }
      }

      if (observedShapes.length > 0 || observedColors.length > 0) {
        sessions.set(sessionId, { shapes: observedShapes, colors: observedColors });
      }

      const asksColor = /\bcolors?\b/i.test(promptText) && stdinImageBlocks.length === 0;
      let finalText = "";
      if (fault === "no_vision" || opts.visionSupported === false) {
        finalText = "Cannot visually distinguish image shapes in this mode.";
      } else if (asksColor && observedColors.length > 0 && extractedNotes.length === 0) {
        finalText = `Observed colors in order: ${observedColors.join(", ")}`;
      } else if (observedShapes.length > 0 && extractedNotes.length === 0) {
        finalText = `Observed shapes in order: ${observedShapes.join(", ")}`;
      } else if (extractedNotes.length > 0) {
        finalText = extractedNotes.join("\n");
      } else {
        finalText = "ok";
      }

      emitLine({
        type: "assistant",
        session_id: sessionId,
        message: { content: [{ type: "text", text: finalText }] }
      });
      emitLine({
        type: "result",
        subtype: "success",
        is_error: false,
        session_id: sessionId,
        result: finalText,
        usage: { input_tokens: 120, output_tokens: 24 }
      });

      opts.recorder?.record({
        agent: "claude",
        command,
        args,
        cwd,
        envKeys,
        stdinMessages,
        deniedPathsAttempted
      });
      closeNow(0);
    };

    if (inputFormat === "stream-json") {
      let buf = "";
      let handled = false;
      const processStdinBuffer = () => {
        if (handled) return;
        const lines = buf.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length === 0) return;
        handled = true;
        let combinedPrompt = promptArg;
        const images: Array<{ data: string; mediaType: string }> = [];
        for (const line of lines) {
          try {
            const msg = JSON.parse(line) as {
              message?: { content?: Array<{ type?: string; text?: string; source?: { type?: string; media_type?: string; data?: string } }> };
            };
            stdinMessages.push(msg);
            const blocks = Array.isArray(msg?.message?.content) ? msg.message.content : [];
            for (const b of blocks) {
              if (b.type === "text" && typeof b.text === "string") {
                combinedPrompt = combinedPrompt ? `${combinedPrompt}\n${b.text}` : b.text;
              } else if (b.type === "image" && b.source?.type === "base64" && typeof b.source.data === "string") {
                images.push({ data: b.source.data, mediaType: b.source.media_type ?? "image/png" });
              }
            }
          } catch {
            stdinMessages.push(line);
          }
        }
        setImmediate(() => executeTurn(combinedPrompt, images));
      };
      stdin.on("data", (chunk: Buffer | string) => {
        buf += chunk.toString();
        if (buf.includes("\n")) processStdinBuffer();
      });
      stdin.on("end", () => {
        if (!handled) {
          if (buf.trim()) processStdinBuffer();
          else setImmediate(() => executeTurn(promptArg, []));
        }
      });
    } else {
      setImmediate(() => executeTurn(promptArg, []));
    }

    return child;
  };
}

export type FakeCodexFault =
  | "ok"
  | "schema_reject_image"
  | "schema_reject_local_image"
  | "denied_read"
  | "partial_output_crash"
  | "malformed_jsonrpc_mixed"
  | "interrupted"
  | "resume_refused_then_retry"
  | "api_key_auth";

export interface FakeCodexModelInfo {
  id: string;
  model?: string;
  displayName?: string;
  isDefault?: boolean;
  inputModalities?: string[];
  hidden?: boolean;
}

export interface FakeCodexTurnEvent {
  threadId: string;
  turnId: string;
  model: string;
  resumed: boolean;
  input: Array<Record<string, unknown>>;
  imageMimeTypes: string[];
  imageCount: number;
  text: string;
}

export interface FakeCodexTransportOptions {
  cliVersion?: string;
  fault?: FakeCodexFault;
  recorder?: FakeTransportRecorder;
  extraAllowedRoots?: readonly string[];
  models?: readonly FakeCodexModelInfo[];
  /** Optional observer / custom reply for QA hubs and adapter tests. */
  onTurnStart?: (event: FakeCodexTurnEvent) => string | undefined;
  /** Skip checking prompt text for filesystem paths (useful when prompts contain `<attachment>` XML). */
  ignorePromptPaths?: boolean;
}

export function createFakeCodexTransport(opts: FakeCodexTransportOptions = {}): SpawnLike {
  const cliVersion = opts.cliVersion ?? "0.175.0";
  const modelCatalog: FakeCodexModelInfo[] = opts.models
    ? [...opts.models]
    : [
        {
          id: "gpt-6.2-sol",
          model: "gpt-6.2-sol",
          displayName: "GPT-6.2-Sol",
          isDefault: true,
          inputModalities: ["text", "image"]
        }
      ];
  const threads = new Map<string, { shapes: string[]; colors: string[]; model: string }>();
  let seq = 0;
  let resumeAttempts = 0;

  return (command, args, options) => {
    const fault = opts.fault ?? "ok";
    const cwd = options.cwd ? String(options.cwd) : undefined;
    const envKeys = Object.keys(options.env ?? {});
    const allowedRoots = [...(cwd ? [cwd] : []), ...(opts.extraAllowedRoots ?? [])];
    const rpcRequests: Array<{ method: string; params: unknown }> = [];
    const deniedPathsAttempted: string[] = [];
    const resumedThreadIds = new Set<string>();

    let interrupted = false;
    let recorded = false;
    const flushRecord = () => {
      if (recorded) return;
      recorded = true;
      opts.recorder?.record({
        agent: "codex",
        command,
        args,
        cwd,
        envKeys,
        rpcRequests,
        deniedPathsAttempted
      });
    };

    const { stdin, stdout, stderr, child, closeNow } = makeChildProcess(() => {
      interrupted = true;
      flushRecord();
    });

    const writeMsg = (msg: unknown) => {
      if (!interrupted) {
        stdout.write(`${JSON.stringify(msg)}\n`);
      }
    };

    let buf = "";
    stdin.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: { id?: number | string; method?: string; params?: Record<string, unknown> };
        try {
          msg = JSON.parse(line) as { id?: number | string; method?: string; params?: Record<string, unknown> };
        } catch {
          continue;
        }
        if (!msg.method) continue;
        rpcRequests.push({ method: msg.method, params: msg.params ?? {} });
        if (msg.id === undefined) continue;

        const id = msg.id;
        const method = msg.method;
        const params = msg.params ?? {};

        setImmediate(() => {
          if (interrupted) return;
          if (method === "initialize") {
            writeMsg({ id, result: { userAgent: `luka_hub/${cliVersion} (Linux)` } });
            return;
          }
          if (method === "account/read") {
            writeMsg({
              id,
              result:
                fault === "api_key_auth"
                  ? { account: { type: "apiKey" }, requiresOpenaiAuth: false }
                  : { account: { type: "chatgpt", planType: "plus" }, requiresOpenaiAuth: true }
            });
            return;
          }
          if (method === "model/list") {
            writeMsg({
              id,
              result: {
                data: modelCatalog.map((m) => ({
                  id: m.id,
                  model: m.model ?? m.id,
                  displayName: m.displayName ?? m.id,
                  isDefault: Boolean(m.isDefault),
                  hidden: Boolean(m.hidden),
                  ...(m.inputModalities ? { inputModalities: m.inputModalities } : {})
                }))
              }
            });
            return;
          }
          if (method === "thread/start") {
            const threadId = `codex-thread-${++seq}`;
            const reqModel = typeof params.model === "string" && params.model ? params.model : "gpt-6.2-sol";
            threads.set(threadId, { shapes: [], colors: [], model: reqModel });
            writeMsg({ id, result: { thread: { id: threadId, model: reqModel } } });
            return;
          }
          if (method === "thread/resume") {
            const threadId = typeof params.threadId === "string" ? params.threadId : "";
            const reqModel = typeof params.model === "string" && params.model ? params.model : "gpt-6.2-sol";
            if (fault === "resume_refused_then_retry" && resumeAttempts === 0) {
              resumeAttempts += 1;
              writeMsg({ id, error: { code: -32001, message: `Thread ${threadId} not found` } });
              return;
            }
            if (!threads.has(threadId)) {
              threads.set(threadId, { shapes: [], colors: [], model: reqModel });
            }
            resumedThreadIds.add(threadId);
            writeMsg({ id, result: { thread: { id: threadId, model: threads.get(threadId)?.model ?? reqModel } } });
            return;
          }
          if (method === "turn/interrupt") {
            writeMsg({ id, result: {} });
            if (fault !== "interrupted") {
              writeMsg({
                method: "turn/completed",
                params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } }
              });
              flushRecord();
            }
            return;
          }
          if (method === "turn/start") {
            const threadId = typeof params.threadId === "string" ? params.threadId : `codex-thread-${++seq}`;
            const turnId = `turn-${++seq}`;
            const inputItems = Array.isArray(params.input) ? (params.input as Array<Record<string, unknown>>) : [];

            const hasImageItem = inputItems.some((item) => item.type === "localImage" || item.type === "image");
            if (hasImageItem && (fault === "schema_reject_local_image" || fault === "schema_reject_image")) {
              const badType = inputItems.find((item) => item.type === "localImage" || item.type === "image")?.type ?? "image";
              writeMsg({
                id,
                error: { code: -32602, message: `invalid params: unknown variant \`${String(badType)}\`` }
              });
              flushRecord();
              return;
            }

            writeMsg({ id, result: { turn: { id: turnId } } });
            writeMsg({ method: "turn/started", params: { threadId, turn: { id: turnId } } });

            if (fault === "interrupted") {
              return;
            }

            if (fault === "partial_output_crash") {
              writeMsg({
                method: "item/started",
                params: { threadId, turnId, item: { id: "msg-1", type: "agentMessage" } }
              });
              writeMsg({
                method: "item/agentMessage/delta",
                params: { threadId, turnId, itemId: "msg-1", delta: "Partial codex delta" }
              });
              stderr.write("codex app-server crashed mid-turn\n");
              flushRecord();
              closeNow(1);
              return;
            }

            if (fault === "malformed_jsonrpc_mixed") {
              stdout.write("{broken-jsonrpc-notification\n");
            }

            const prior = threads.get(threadId) ?? { shapes: [], colors: [], model: "gpt-6.2-sol" };
            const observedShapes: string[] = [...prior.shapes];
            const observedColors: string[] = [...prior.colors];
            const pdfTexts: string[] = [];
            const imageMimeTypes: string[] = [];
            let combinedText = "";

            for (const item of inputItems) {
              if (item.type === "image" && typeof item.url === "string") {
                const decoded = decodeImageDataUrl(item.url);
                if (!decoded) {
                  writeMsg({
                    method: "turn/completed",
                    params: {
                      threadId,
                      turn: {
                        id: turnId,
                        status: "failed",
                        error: { message: "invalid image data URL" }
                      }
                    }
                  });
                  flushRecord();
                  return;
                }
                imageMimeTypes.push(decoded.mimeType);
                if (decoded.mimeType === "image/png" && decoded.buf.length > 8 && decoded.buf[0] === 137 && decoded.buf[1] === 80) {
                  try {
                    const detected = detectSyntheticShapeFromPng(decoded.buf);
                    const color = detectSyntheticColorFromPng(decoded.buf);
                    if (detected.shape) observedShapes.push(detected.shape);
                    if (color) observedColors.push(color);
                  } catch {
                    // Non-synthetic PNGs are still valid images in adapter/QA tests.
                  }
                }
              } else if (item.type === "localImage" && typeof item.path === "string") {
                if (fault === "denied_read" || !isPathInsideRoots(item.path, allowedRoots)) {
                  deniedPathsAttempted.push(item.path);
                  writeMsg({
                    method: "turn/completed",
                    params: {
                      threadId,
                      turn: {
                        id: turnId,
                        status: "failed",
                        error: {
                          message: `Access denied: ${path.basename(item.path)} is outside allowed sandbox root`
                        }
                      }
                    }
                  });
                  flushRecord();
                  return;
                }
                const inspected = tryInspectAllowedFile(item.path);
                if (inspected.kind === "image" && inspected.shape) {
                  imageMimeTypes.push("image/png");
                  observedShapes.push(inspected.shape);
                  if (inspected.color) observedColors.push(inspected.color);
                } else {
                  writeMsg({
                    method: "turn/completed",
                    params: {
                      threadId,
                      turn: {
                        id: turnId,
                        status: "failed",
                        error: { message: `Could not decode localImage: ${path.basename(item.path)}` }
                      }
                    }
                  });
                  flushRecord();
                  return;
                }
              } else if (item.type === "text" && typeof item.text === "string") {
                combinedText = combinedText ? `${combinedText}\n${item.text}` : item.text;
                if (!opts.ignorePromptPaths) {
                  for (const refPath of extractReferencedPaths(item.text)) {
                    if (fault === "denied_read" || !isPathInsideRoots(refPath, allowedRoots)) {
                      deniedPathsAttempted.push(refPath);
                      writeMsg({
                        method: "turn/completed",
                        params: {
                          threadId,
                          turn: {
                            id: turnId,
                            status: "failed",
                            error: { message: `Access denied for ${path.basename(refPath)}` }
                          }
                        }
                      });
                      flushRecord();
                      return;
                    }
                    const inspected = tryInspectAllowedFile(refPath);
                    if (inspected.kind === "pdf") {
                      pdfTexts.push(...inspected.pages);
                    } else if (inspected.kind === "text") {
                      pdfTexts.push(inspected.text);
                    }
                  }
                }
              }
            }

            if (observedShapes.length > 0 || observedColors.length > 0) {
              threads.set(threadId, { shapes: observedShapes, colors: observedColors, model: prior.model });
            }

            const customReply = opts.onTurnStart?.({
              threadId,
              turnId,
              model: typeof params.model === "string" ? params.model : prior.model,
              resumed: resumedThreadIds.has(threadId),
              input: inputItems,
              imageMimeTypes,
              imageCount: imageMimeTypes.length,
              text: combinedText
            });

            const asksColor = /\bcolors?\b/i.test(combinedText) && imageMimeTypes.length === 0;
            const answer =
              customReply !== undefined
                ? customReply
                : asksColor && observedColors.length > 0 && pdfTexts.length === 0
                  ? `Codex observed colors in order: ${observedColors.join(", ")}`
                  : observedShapes.length > 0 && pdfTexts.length === 0
                    ? `Codex observed shapes in order: ${observedShapes.join(", ")}`
                    : pdfTexts.length > 0
                      ? pdfTexts.join("\n")
                      : "ok";

            const itemId = `msg-${++seq}`;
            writeMsg({
              method: "item/started",
              params: { threadId, turnId, item: { id: itemId, type: "agentMessage" } }
            });
            writeMsg({
              method: "item/agentMessage/delta",
              params: { threadId, turnId, itemId, delta: answer }
            });
            writeMsg({
              method: "item/completed",
              params: {
                threadId,
                turnId,
                item: { id: itemId, type: "agentMessage", phase: "final_answer", text: answer }
              }
            });
            writeMsg({
              method: "thread/tokenUsage/updated",
              params: {
                threadId,
                turnId,
                tokenUsage: {
                  last: { inputTokens: 140, cachedInputTokens: 40, outputTokens: 20 },
                  modelContextWindow: 200_000
                }
              }
            });
            writeMsg({
              method: "turn/completed",
              params: { threadId, turnId, turn: { id: turnId, status: "completed" } }
            });
            flushRecord();
            return;
          }
          writeMsg({ id, error: { code: -32601, message: `Method not found: ${method}` } });
        });
      }
    });

    return child;
  };
}

export type FakeAgyFault =
  | "ok_vision"
  | "dir_access_no_vision"
  | "denied_read"
  | "partial_output_crash"
  | "malformed_ndjson_mixed"
  | "interrupted"
  | "resume_refused_then_retry"
  | "unsupported_input_format"
  | "unsupported_add_dir";

export interface FakeAgyStagedFileInfo {
  path: string;
  basename: string;
  mimeType: "image/png" | "image/jpeg";
  bytes: number;
  mode: number;
  dirMode?: number;
}

export interface FakeAgyTurnEvent {
  conversationId: string;
  resumed: boolean;
  model: string;
  args: string[];
  addDirs: string[];
  stagedFiles: FakeAgyStagedFileInfo[];
  home?: string;
  text: string;
  usedStdin: boolean;
}

export interface FakeAgyTransportOptions {
  version?: string;
  fault?: FakeAgyFault;
  recorder?: FakeTransportRecorder;
  /** Optional observer / custom reply for QA hubs and adapter tests. */
  onTurn?: (event: FakeAgyTurnEvent) => string | undefined;
  /** Only inspect paths inside `<attached_pictures_files>` blocks (ignores arbitrary paths in `<attached_files>`). */
  ignorePromptPaths?: boolean;
}

export const FAKE_AGY_HELP_TEXT = `Usage: agy [options]
  -p, --print                     Print response and exit
  --model <model>                 Model id
  --effort <level>                Reasoning effort
  --mode <plan|accept-edits>      Mode
  --input-format <text|stream-json>  Input format
  --output-format <json|stream-json>  Output format
  --conversation <id>             Resume conversation id
  --add-dir <dir>                 Allow reading/writing an extra directory
  --dangerously-skip-permissions  Auto-approve permissions
`;

function extractStagedPictureBlockText(prompt: string): string {
  const match = /<attached_pictures_files\b[^>]*>([\s\S]*?)<\/attached_pictures_files>/i.exec(prompt);
  return match ? match[1]! : "";
}

export function createFakeAgyTransport(opts: FakeAgyTransportOptions = {}): SpawnLike {
  const version = opts.version ?? "1.5.30";
  const conversations = new Map<string, { shapes: string[]; colors: string[] }>();
  let seq = 0;
  let resumeAttempts = 0;

  return (command, args, options) => {
    const fault = opts.fault ?? "ok_vision";
    const cwd = options.cwd ? String(options.cwd) : undefined;
    const envKeys = Object.keys(options.env ?? {});
    const deniedPathsAttempted: string[] = [];
    const stdinMessages: unknown[] = [];

    let interrupted = false;
    const { stdin, stdout, stderr, child, closeNow } = makeChildProcess(() => {
      interrupted = true;
    });

    if (args.includes("--help")) {
      setImmediate(() => {
        let help = FAKE_AGY_HELP_TEXT;
        if (fault === "unsupported_input_format") {
          help = help.replace(/^.*--input-format.*\n/m, "");
        }
        if (fault === "unsupported_add_dir") {
          help = help.replace(/^.*--add-dir.*\n/m, "");
        }
        stdout.write(help);
        opts.recorder?.record({
          agent: "antigravity",
          command,
          args,
          cwd,
          envKeys,
          deniedPathsAttempted
        });
        closeNow(0);
      });
      return child;
    }

    if (args.includes("--version")) {
      setImmediate(() => {
        stdout.write(`${version}\n`);
        opts.recorder?.record({
          agent: "antigravity",
          command,
          args,
          cwd,
          envKeys,
          deniedPathsAttempted
        });
        closeNow(0);
      });
      return child;
    }

    const inputFormat = flagValue(args, "--input-format");
    const outputFormat = flagValue(args, "--output-format") ?? "stream-json";
    const addDirs = flagValues(args, "--add-dir");
    const allowedRoots = [...(cwd ? [cwd] : []), ...addDirs];
    const convArg = flagValue(args, "--conversation");
    const requestedModel = flagValue(args, "--model") ?? "gemini-4-neon";
    const promptArg = flagValue(args, "-p") ?? "";

    const executeTurn = (promptText: string, usedStdin: boolean, badStdinBlockError?: string) => {
      if (interrupted) return;

      if (badStdinBlockError) {
        stdout.write(
          JSON.stringify({
            event: "result",
            result: { status: "ERROR", error: badStdinBlockError }
          }) + "\n"
        );
        opts.recorder?.record({
          agent: "antigravity",
          command,
          args,
          cwd,
          envKeys,
          ...(stdinMessages.length > 0 ? { stdinMessages } : {}),
          deniedPathsAttempted
        });
        closeNow(1);
        return;
      }

      if (convArg && fault === "resume_refused_then_retry" && resumeAttempts === 0) {
        resumeAttempts += 1;
        stdout.write(
          JSON.stringify({
            event: "result",
            conversation_id: convArg,
            result: {
              status: "ERROR",
              error: `conversation "${convArg}" not found`,
              conversation_id: convArg
            }
          }) + "\n"
        );
        opts.recorder?.record({
          agent: "antigravity",
          command,
          args,
          cwd,
          envKeys,
          ...(stdinMessages.length > 0 ? { stdinMessages } : {}),
          deniedPathsAttempted
        });
        closeNow(1);
        return;
      }

      const resumed = Boolean(convArg && conversations.has(convArg));
      const conversationId = resumed ? convArg! : `agy-conv-${++seq}`;
      const prior = (convArg ? conversations.get(convArg) : undefined) ?? { shapes: [], colors: [] };

      const emit = (obj: unknown) => {
        if (outputFormat !== "json") stdout.write(`${JSON.stringify(obj)}\n`);
      };

      emit({ event: "init", conversation_id: conversationId, init: { model: requestedModel } });

      if (fault === "interrupted") {
        opts.recorder?.record({
          agent: "antigravity",
          command,
          args,
          cwd,
          envKeys,
          ...(stdinMessages.length > 0 ? { stdinMessages } : {}),
          deniedPathsAttempted
        });
        return;
      }

      if (fault === "partial_output_crash") {
        emit({
          event: "step_update",
          conversation_id: conversationId,
          step_update: {
            conversation_id: conversationId,
            step_index: 0,
            step_type: "agent_response",
            state: "ACTIVE",
            text_delta: "Partial agy text"
          }
        });
        stdout.write('{"event":"step_update","broken":');
        stderr.write("agy crashed mid-stream\n");
        opts.recorder?.record({
          agent: "antigravity",
          command,
          args,
          cwd,
          envKeys,
          ...(stdinMessages.length > 0 ? { stdinMessages } : {}),
          deniedPathsAttempted
        });
        closeNow(1);
        return;
      }

      if (fault === "malformed_ndjson_mixed") {
        stdout.write("not-json-diagnostic-line\n");
      }

      const observedShapes: string[] = [...prior.shapes];
      const observedColors: string[] = [...prior.colors];
      const filenamesSeen: string[] = [];
      const extractedText: string[] = [];
      const stagedFiles: FakeAgyStagedFileInfo[] = [];
      let deniedAny = false;

      const pathSource = opts.ignorePromptPaths ? extractStagedPictureBlockText(promptText) : promptText;
      for (const refPath of extractReferencedPaths(pathSource)) {
        const inside = fault !== "denied_read" && isPathInsideRoots(refPath, allowedRoots);
        emit({
          event: "step_update",
          conversation_id: conversationId,
          step_update: {
            conversation_id: conversationId,
            step_index: 1,
            step_type: "tool",
            tool_name: "read_file",
            state: "ACTIVE",
            tool_info: { parameters: { Path: refPath } }
          }
        });
        if (!inside) {
          deniedPathsAttempted.push(refPath);
          deniedAny = true;
          emit({
            event: "step_update",
            conversation_id: conversationId,
            step_update: {
              conversation_id: conversationId,
              step_index: 1,
              step_type: "tool",
              tool_name: "read_file",
              state: "ERROR",
              tool_info: { error: `Permission denied: ${path.basename(refPath)} is outside --add-dir` }
            }
          });
          extractedText.push(`DENIED:${path.basename(refPath)}`);
          continue;
        }
        const inspected = tryInspectAllowedFile(refPath);
        emit({
          event: "step_update",
          conversation_id: conversationId,
          step_update: {
            conversation_id: conversationId,
            step_index: 1,
            step_type: "tool",
            tool_name: "read_file",
            state: "DONE",
            tool_info: { output: `Read ${path.basename(refPath)}` }
          }
        });
        filenamesSeen.push(path.basename(refPath));
        if (inspected.kind === "image") {
          try {
            const st = fs.statSync(refPath);
            const dirSt = fs.statSync(path.dirname(refPath));
            stagedFiles.push({
              path: refPath,
              basename: path.basename(refPath),
              mimeType: inspected.mimeType,
              bytes: st.size,
              mode: st.mode & 0o777,
              dirMode: dirSt.mode & 0o777
            });
          } catch {
            // Best-effort stat capture.
          }
          if (fault !== "dir_access_no_vision") {
            if (inspected.shape) observedShapes.push(inspected.shape);
            if (inspected.color) observedColors.push(inspected.color);
          }
        } else if (inspected.kind === "pdf") {
          extractedText.push(...inspected.pages);
        } else if (inspected.kind === "text") {
          extractedText.push(inspected.text);
        }
      }

      if (observedShapes.length > 0 || observedColors.length > 0 || !conversations.has(conversationId)) {
        conversations.set(conversationId, { shapes: observedShapes, colors: observedColors });
      }

      const customReply = opts.onTurn?.({
        conversationId,
        resumed,
        model: requestedModel,
        args,
        addDirs,
        stagedFiles,
        home: options.env?.HOME,
        text: promptText,
        usedStdin
      });

      const asksColor = /\bcolors?\b/i.test(promptText) && stagedFiles.length === 0;
      let response = "ok";
      if (customReply !== undefined) {
        response = customReply;
      } else if (deniedAny) {
        response = extractedText.join("\n");
      } else if (fault === "dir_access_no_vision" && filenamesSeen.length > 0 && extractedText.length === 0) {
        response = `Directory access confirmed for files: ${filenamesSeen.join(", ")}. Binary image pixels are unreadable in CLI mode.`;
      } else if (asksColor && observedColors.length > 0 && extractedText.length === 0) {
        response = `Antigravity observed colors in order: ${observedColors.join(", ")}`;
      } else if (observedShapes.length > 0 && extractedText.length === 0) {
        response = `Antigravity observed shapes in order: ${observedShapes.join(", ")}`;
      } else if (extractedText.length > 0) {
        response = extractedText.join("\n");
      }

      emit({
        event: "step_update",
        conversation_id: conversationId,
        step_update: {
          conversation_id: conversationId,
          step_index: 2,
          step_type: "agent_response",
          state: "DONE",
          text_delta: response,
          usage: { input_tokens: 110, output_tokens: 18 }
        }
      });
      const resultPayload = {
        status: "SUCCESS",
        response,
        conversation_id: conversationId,
        model: requestedModel,
        usage: { input_tokens: 110, output_tokens: 18 }
      };
      if (outputFormat === "json") {
        stdout.write(`${JSON.stringify(resultPayload)}\n`);
      } else {
        emit({
          event: "result",
          conversation_id: conversationId,
          result: resultPayload
        });
      }

      opts.recorder?.record({
        agent: "antigravity",
        command,
        args,
        cwd,
        envKeys,
        ...(stdinMessages.length > 0 ? { stdinMessages } : {}),
        deniedPathsAttempted
      });
      closeNow(0);
    };

    if (inputFormat === "stream-json") {
      let buf = "";
      let handled = false;
      const processStdinBuffer = () => {
        if (handled) return;
        const lines = buf.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length === 0) return;
        handled = true;
        let combinedPrompt = promptArg;
        let badBlockError: string | undefined;
        for (const line of lines) {
          try {
            const msg = JSON.parse(line) as {
              message?: { content?: Array<{ type?: string; text?: string }> };
            };
            stdinMessages.push(msg);
            const blocks = Array.isArray(msg?.message?.content) ? msg.message.content : [];
            for (const b of blocks) {
              if (b.type === "text" && typeof b.text === "string") {
                combinedPrompt = combinedPrompt ? `${combinedPrompt}\n${b.text}` : b.text;
              } else {
                badBlockError = `unsupported stdin content block type "${String(b.type)}": agy stream-json accepts text blocks only`;
              }
            }
          } catch {
            stdinMessages.push(line);
          }
        }
        setImmediate(() => executeTurn(combinedPrompt, true, badBlockError));
      };
      stdin.on("data", (chunk: Buffer | string) => {
        buf += chunk.toString();
        if (buf.includes("\n")) processStdinBuffer();
      });
      stdin.on("end", () => {
        if (!handled) {
          if (buf.trim()) processStdinBuffer();
          else setImmediate(() => executeTurn(promptArg, true));
        }
      });
    } else {
      setImmediate(() => executeTurn(promptArg, false));
    }

    return child;
  };
}
