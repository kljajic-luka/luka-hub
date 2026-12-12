import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

/**
 * The local model for walk capture (ADR 0042 decision 9, ADR 0024): Qwen3.5-9B Q4_K_M under
 * `llama-server`, started on demand on a unix socket inside `.hub/` (no TCP port), and stopped
 * after a short idle time so the 16 GB Mac mini gets its memory back. Never Ollama (`M16`).
 *
 * It shares one `LocalComputeLock` with whisper, so speech-to-text and extraction never run at
 * the same time. Nothing here leaves the Mac.
 */

/** One queue for every local model on the Mac (whisper, Qwen): one inference at a time. */
export class LocalComputeLock {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export class LocalModelUnavailableError extends Error {}

export interface LocalModelStatus {
  available: boolean;
  running: boolean;
  model: string;
  reason?: string;
}

export interface LocalChatRequest {
  system: string;
  user: string;
  /** JSON schema the answer must follow (llama-server grammar-constrains the output). */
  schema?: Record<string, unknown>;
  maxTokens?: number;
  temperature?: number;
}

export interface LocalChatModel {
  status(): LocalModelStatus;
  chat(req: LocalChatRequest): Promise<string>;
  close(): void;
}

export interface LlamaServerModelOptions {
  bin: string;
  modelPath: string;
  socketPath: string;
  /** Context per request. A 2,500-token chunk plus prompt and answer fits in 8K; 32K is the cap. */
  ctxSize?: number;
  /** Stop the server after this long without requests (ms). 0 keeps it running. */
  idleMs?: number;
  startupTimeoutMs?: number;
  requestTimeoutMs?: number;
  lock?: LocalComputeLock;
  spawnFn?: typeof spawn;
}

export const LOCAL_MODEL_MAX_CTX = 32_768;

export class LlamaServerModel implements LocalChatModel {
  private child?: ChildProcess;
  private starting?: Promise<void>;
  private idleTimer?: NodeJS.Timeout;
  private lastError?: string;
  private readonly lock: LocalComputeLock;
  private readonly spawnFn: typeof spawn;

  constructor(private readonly opts: LlamaServerModelOptions) {
    this.lock = opts.lock ?? new LocalComputeLock();
    this.spawnFn = opts.spawnFn ?? spawn;
  }

  status(): LocalModelStatus {
    const base = { running: Boolean(this.child && this.child.exitCode === null), model: path.basename(this.opts.modelPath) };
    const reason = this.unavailableReason();
    return reason ? { ...base, available: false, reason } : { ...base, available: true, reason: this.lastError };
  }

  private unavailableReason(): string | undefined {
    if (!this.opts.modelPath || !fs.existsSync(this.opts.modelPath)) {
      return `Local model not found at ${this.opts.modelPath || "(unset)"} (set LOCAL_MODEL_PATH)`;
    }
    if (path.isAbsolute(this.opts.bin) && !fs.existsSync(this.opts.bin)) {
      return `llama-server not found at ${this.opts.bin} (set LLAMA_SERVER_BIN)`;
    }
    return undefined;
  }

  chat(req: LocalChatRequest): Promise<string> {
    return this.lock.run(async () => {
      await this.ensureStarted();
      this.touch();
      try {
        return await this.post(req);
      } finally {
        this.touch();
      }
    });
  }

  private post(req: LocalChatRequest): Promise<string> {
    const body = JSON.stringify({
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.user }
      ],
      temperature: req.temperature ?? 0.1,
      max_tokens: req.maxTokens ?? 1500,
      // Qwen3.5 thinks by default; extraction needs the answer, not the thinking.
      chat_template_kwargs: { enable_thinking: false },
      ...(req.schema ? { response_format: { type: "json_schema", json_schema: { name: "answer", schema: req.schema } } } : {})
    });
    return new Promise((resolve, reject) => {
      const httpReq = http.request(
        {
          socketPath: this.opts.socketPath,
          path: "/v1/chat/completions",
          method: "POST",
          headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
          timeout: this.opts.requestTimeoutMs ?? 300_000
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            if ((res.statusCode ?? 500) >= 400) {
              reject(new Error(`llama-server HTTP ${res.statusCode}: ${text.slice(0, 300)}`));
              return;
            }
            try {
              const parsed = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> };
              resolve(parsed.choices?.[0]?.message?.content ?? "");
            } catch {
              reject(new Error(`Unexpected response from llama-server: ${text.slice(0, 200)}`));
            }
          });
        }
      );
      httpReq.on("timeout", () => httpReq.destroy(new Error("The local model timed out")));
      httpReq.on("error", reject);
      httpReq.end(body);
    });
  }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const idleMs = this.opts.idleMs ?? 2 * 60_000;
    if (idleMs > 0) {
      this.idleTimer = setTimeout(() => this.stopChild(), idleMs);
      this.idleTimer.unref();
    }
  }

  private ensureStarted(): Promise<void> {
    if (this.child && this.child.exitCode === null && !this.starting) return Promise.resolve();
    if (this.starting) return this.starting;
    const reason = this.unavailableReason();
    if (reason) return Promise.reject(new LocalModelUnavailableError(reason));
    this.starting = this.startChild().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  /** The arguments the hub runs llama-server with (exported for the test and the probe). */
  args(): string[] {
    const ctx = Math.min(this.opts.ctxSize ?? 8192, LOCAL_MODEL_MAX_CTX);
    return [
      "-m", this.opts.modelPath,
      "--host", this.opts.socketPath,
      "-c", String(ctx),
      "-np", "1",
      "--no-mmproj",
      "--reasoning", "off",
      "--no-webui"
    ];
  }

  private async startChild(): Promise<void> {
    fs.mkdirSync(path.dirname(this.opts.socketPath), { recursive: true });
    fs.rmSync(this.opts.socketPath, { force: true });
    const child = this.spawnFn(this.opts.bin, this.args(), {
      stdio: ["ignore", "ignore", "pipe"],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" }
    });
    this.child = child;
    let stderrTail = "";
    child.stderr?.on("data", (d: Buffer) => {
      stderrTail = (stderrTail + d.toString("utf8")).slice(-2000);
    });
    const exited = new Promise<never>((_, reject) => {
      child.once("error", (err) => reject(new LocalModelUnavailableError(`llama-server failed to start: ${err.message}`)));
      child.once("exit", (code) => reject(new LocalModelUnavailableError(`llama-server exited (code ${code ?? "?"}): ${lastLine(stderrTail)}`)));
    });
    exited.catch(() => undefined);
    child.once("exit", () => {
      if (this.child === child) {
        this.child = undefined;
        fs.rmSync(this.opts.socketPath, { force: true });
      }
    });
    try {
      await Promise.race([this.waitReady(this.opts.startupTimeoutMs ?? 180_000), exited]);
      this.lastError = undefined;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.stopChild();
      throw err;
    }
  }

  private async waitReady(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.health()) return;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new LocalModelUnavailableError("llama-server did not become ready in time");
  }

  /** `/health` answers 503 while the model loads and 200 once it can serve. */
  private health(): Promise<boolean> {
    if (!fs.existsSync(this.opts.socketPath)) return Promise.resolve(false);
    return new Promise((resolve) => {
      const req = http.request({ socketPath: this.opts.socketPath, path: "/health", method: "GET", timeout: 1000 }, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on("timeout", () => req.destroy());
      req.on("error", () => resolve(false));
      req.end();
    });
  }

  private stopChild(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    const child = this.child;
    this.child = undefined;
    if (child && child.exitCode === null) child.kill("SIGTERM");
    fs.rmSync(this.opts.socketPath, { force: true });
  }

  close(): void {
    this.stopChild();
  }
}

function lastLine(text: string): string {
  const lines = text.trim().split("\n").filter(Boolean);
  return lines[lines.length - 1] ?? "no output";
}
