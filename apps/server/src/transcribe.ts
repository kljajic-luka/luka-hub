import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

/**
 * Local speech-to-text for the hub's mic button (ADR 0007).
 *
 * The hub starts `whisper-server` (whisper.cpp) on demand, bound to a unix socket
 * inside the hub's private `.hub/` folder, so no TCP port is opened. The model
 * stays loaded between requests and is unloaded after an idle period to give the
 * memory back. Audio never leaves the machine.
 */

export interface TranscriberStatus {
  available: boolean;
  running: boolean;
  model: string;
  language: string;
  reason?: string;
}

export interface TranscriptionResult {
  text: string;
  ms: number;
}

export interface Transcriber {
  status(): TranscriberStatus;
  /** Starts the engine ahead of time (e.g. when the mic button is pressed). */
  warm(): Promise<void>;
  transcribe(wav: Buffer): Promise<TranscriptionResult>;
  close(): void;
}

export class TranscriberUnavailableError extends Error {}

export interface WhisperTranscriberOptions {
  bin: string;
  modelPath: string;
  socketPath: string;
  language?: string;
  prompt?: string;
  threads?: number;
  /** Unload the model after this long without requests (ms). 0 keeps it loaded. */
  idleMs?: number;
  startupTimeoutMs?: number;
  requestTimeoutMs?: number;
  spawnFn?: typeof spawn;
}

/** macOS limits unix socket paths to 104 bytes; fall back to the temp dir. */
export function resolveSocketPath(preferredDir: string, name = "whisper.sock"): string {
  const preferred = path.join(preferredDir, name);
  if (Buffer.byteLength(preferred) < 100) return preferred;
  return path.join(os.tmpdir(), `luka-ai-hub-${process.getuid?.() ?? "u"}-${name}`);
}

/** Minimal RIFF/WAVE check so random uploads never reach the engine. */
export function isWav(buf: Buffer): boolean {
  return (
    buf.length > 44 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WAVE"
  );
}

/** whisper.cpp marks silence/noise with bracketed tags such as "[BLANK_AUDIO]". */
export function cleanTranscript(raw: string): string {
  return raw
    .replace(/\[(BLANK_AUDIO|MUSIC|NOISE|SILENCE|INAUDIBLE)\]/gi, " ")
    .replace(/\((?:silence|music|noise|inaudible)\)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export class WhisperServerTranscriber implements Transcriber {
  private child?: ChildProcess;
  private starting?: Promise<void>;
  private idleTimer?: NodeJS.Timeout;
  private lastError?: string;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly spawnFn: typeof spawn;

  constructor(private readonly opts: WhisperTranscriberOptions) {
    this.spawnFn = opts.spawnFn ?? spawn;
  }

  private get language(): string {
    return this.opts.language || "en";
  }

  status(): TranscriberStatus {
    const base = {
      running: Boolean(this.child && this.child.exitCode === null),
      model: path.basename(this.opts.modelPath),
      language: this.language
    };
    const reason = this.unavailableReason();
    if (reason) return { ...base, available: false, reason };
    return { ...base, available: true, reason: this.lastError };
  }

  private unavailableReason(): string | undefined {
    if (!fs.existsSync(this.opts.modelPath)) {
      return `Whisper model not found at ${this.opts.modelPath} (set WHISPER_MODEL)`;
    }
    if (path.isAbsolute(this.opts.bin) && !fs.existsSync(this.opts.bin)) {
      return `whisper-server not found at ${this.opts.bin} (set WHISPER_SERVER_BIN)`;
    }
    return undefined;
  }

  async warm(): Promise<void> {
    await this.ensureStarted();
    this.touch();
  }

  transcribe(wav: Buffer): Promise<TranscriptionResult> {
    // whisper-server handles one request at a time; queue ours explicitly so
    // timeouts measure inference, not waiting.
    const run = this.queue.then(() => this.transcribeNow(wav));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async transcribeNow(wav: Buffer): Promise<TranscriptionResult> {
    const started = Date.now();
    await this.ensureStarted();
    this.touch();
    try {
      const body = await this.postInference(wav);
      let parsed: { text?: string; error?: string };
      try {
        parsed = JSON.parse(body) as { text?: string; error?: string };
      } catch {
        throw new Error(`Unexpected response from whisper-server: ${body.slice(0, 200)}`);
      }
      if (parsed.error) throw new Error(`whisper-server: ${parsed.error}`);
      this.lastError = undefined;
      return { text: cleanTranscript(parsed.text ?? ""), ms: Date.now() - started };
    } finally {
      this.touch();
    }
  }

  private async postInference(wav: Buffer): Promise<string> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "audio.wav");
    form.append("response_format", "json");
    form.append("temperature", "0.0");
    // Encode the multipart body with the platform's own encoder.
    const encoded = new Response(form);
    const contentType = encoded.headers.get("content-type") ?? "multipart/form-data";
    const payload = Buffer.from(await encoded.arrayBuffer());

    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          socketPath: this.opts.socketPath,
          path: "/inference",
          method: "POST",
          headers: { "content-type": contentType, "content-length": payload.length },
          timeout: this.opts.requestTimeoutMs ?? 120_000
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            if ((res.statusCode ?? 500) >= 400) {
              reject(new Error(`whisper-server HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
            } else {
              resolve(text);
            }
          });
        }
      );
      req.on("timeout", () => req.destroy(new Error("Transcription timed out")));
      req.on("error", reject);
      req.end(payload);
    });
  }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const idleMs = this.opts.idleMs ?? 15 * 60_000;
    if (idleMs > 0) {
      this.idleTimer = setTimeout(() => this.stopChild(), idleMs);
      this.idleTimer.unref();
    }
  }

  private ensureStarted(): Promise<void> {
    if (this.child && this.child.exitCode === null && !this.starting) return Promise.resolve();
    if (this.starting) return this.starting;
    const reason = this.unavailableReason();
    if (reason) return Promise.reject(new TranscriberUnavailableError(reason));

    this.starting = this.startChild().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private async startChild(): Promise<void> {
    fs.mkdirSync(path.dirname(this.opts.socketPath), { recursive: true });
    fs.rmSync(this.opts.socketPath, { force: true });

    const args = [
      "-m",
      this.opts.modelPath,
      "--host",
      this.opts.socketPath,
      "-l",
      this.language,
      "-nt"
    ];
    if (this.opts.threads) args.push("-t", String(this.opts.threads));
    if (this.opts.prompt) args.push("--prompt", this.opts.prompt);

    const child = this.spawnFn(this.opts.bin, args, {
      stdio: ["ignore", "ignore", "pipe"],
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" }
    });
    this.child = child;
    let stderrTail = "";
    child.stderr?.on("data", (d: Buffer) => {
      stderrTail = (stderrTail + d.toString("utf8")).slice(-2000);
    });

    const exited = new Promise<never>((_, reject) => {
      child.once("error", (err) => reject(new TranscriberUnavailableError(`whisper-server failed to start: ${err.message}`)));
      child.once("exit", (code) =>
        reject(
          new TranscriberUnavailableError(
            `whisper-server exited (code ${code ?? "?"}): ${lastLine(stderrTail)}`
          )
        )
      );
    });
    // Only meaningful during startup; a later exit (idle stop) must not be unhandled.
    exited.catch(() => undefined);
    child.once("exit", () => {
      // A replaced child must not delete its successor's socket.
      if (this.child === child) {
        this.child = undefined;
        fs.rmSync(this.opts.socketPath, { force: true });
      }
    });

    try {
      await Promise.race([this.waitForSocket(this.opts.startupTimeoutMs ?? 60_000), exited]);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.stopChild();
      throw err;
    }
  }

  private async waitForSocket(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.ping()) return;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new TranscriberUnavailableError("whisper-server did not become ready in time");
  }

  private ping(): Promise<boolean> {
    if (!fs.existsSync(this.opts.socketPath)) return Promise.resolve(false);
    return new Promise((resolve) => {
      const req = http.request(
        { socketPath: this.opts.socketPath, path: "/", method: "GET", timeout: 1000 },
        (res) => {
          res.resume();
          resolve((res.statusCode ?? 500) < 500);
        }
      );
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
