import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AttachmentBlobSummary, AttachmentFileKind } from "@luka-ai-hub/core";
import { maskSecretsInText } from "./safety.js";
import type { AttachmentScope, AttachmentStorage } from "./storage.js";

/**
 * Local text of PDF and DOCX files (ADR 0064 decision 10). Reading happens in a child process
 * without network, files or secrets (`documentWorker.ts`); this file starts it, watches its
 * limits, masks secrets in what comes back and keeps the result in the private storage.
 */

/** Part of every cache key and file name: raise it when the text of the same file can change. */
export const DOCUMENT_CONVERTER_VERSION = "d1";

export interface DocumentLimits {
  /** Wall clock for one document. */
  timeoutMs: number;
  /** Memory of the child process. The parent measures it and stops the child above this. */
  maxRssBytes: number;
  heapMb: number;
  /** Pages read in one go. */
  maxPages: number;
  /** Text of one document, all its pages together. */
  maxTextBytes: number;
  /** One unpacked part of a DOCX. */
  maxEntryBytes: number;
}

export const DOCUMENT_LIMITS: DocumentLimits = {
  timeoutMs: 20_000,
  maxRssBytes: 1024 * 1024 * 1024,
  heapMb: 512,
  maxPages: 500,
  maxTextBytes: 8 * 1024 * 1024,
  maxEntryBytes: 32 * 1024 * 1024
};

export type DocumentFormat = "pdf" | "docx";
/** `too_heavy`: it ran into the time or memory limit. `unavailable`: the reader did not start. */
export type DocumentFailure = "encrypted" | "malformed" | "too_large" | "too_heavy" | "unavailable";

export interface DocumentText {
  format: DocumentFormat;
  failure?: DocumentFailure;
  /** Null: the format has no fixed pages, or the file could not be opened that far. */
  pageCount: number | null;
  /** Pages that were read, in order. Empty text: the page holds nothing readable. */
  pages: Array<{ page: number; text: string }>;
  /** Strings that looked like secrets and were replaced, per page. */
  masked?: Record<number, number>;
  /** What the document holds besides its text. */
  leftOut?: string[];
}

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const UNREADABLE_FORMATS: Array<[RegExp, string]> = [
  [/\.(?:doc|dot)$/, "Old Word files cannot be read here. Save it as DOCX or PDF to send its text."],
  [/\.(?:pages|odt|rtf|wpd)$/, "This document format cannot be read here. Save it as DOCX or PDF to send its text."],
  [/\.(?:xls|xlsx|xlsm|numbers|ods)$/, "Spreadsheets cannot be read here. Save the sheet as CSV to send its text."],
  [/\.(?:ppt|pptx|key|odp)$/, "Slides cannot be read here. Save them as PDF to send their text."],
  [/\.(?:epub|mobi)$/, "E-books cannot be read here. Save it as PDF to send its text."]
];

const PASSWORD_REASON = "It is locked with a password, so its text cannot be read. Attach a copy without the password.";

/** How to read a file, or why its contents stay out. Null: nothing here knows this format. */
export function documentPlan(
  kind: AttachmentFileKind,
  blob: Pick<AttachmentBlobSummary, "filename" | "detectedMime" | "declaredMime">
): { format: DocumentFormat } | { reason: string } | null {
  if (kind === "pdf") return { format: "pdf" };
  const mime = blob.detectedMime ?? blob.declaredMime;
  const name = blob.filename.toLowerCase();
  if (kind === "ooxml") {
    if (mime === DOCX_MIME || (!blob.detectedMime && name.endsWith(".docx"))) return { format: "docx" };
    if (mime === "application/x-encrypted-ooxml") return { reason: PASSWORD_REASON };
  }
  if (kind === "image" || kind === "code") return null;
  const known = UNREADABLE_FORMATS.find(([pattern]) => pattern.test(name));
  // A plain text file may be called anything. Only RTF is text that nobody can read.
  if (!known || (kind === "text" && !name.endsWith(".rtf"))) return null;
  return { reason: known[1] };
}

export function documentFailureReason(failure: DocumentFailure, format: DocumentFormat): string {
  const what = format === "pdf" ? "This PDF" : "This document";
  switch (failure) {
    case "encrypted":
      return PASSWORD_REASON;
    case "malformed":
      return `${what} is damaged and could not be opened.`;
    case "too_large":
      return `${what} unpacks to more than the hub reads. Attach a smaller copy.`;
    case "too_heavy":
      return `${what} took too long or too much memory to read. ${format === "pdf" ? "Pick fewer pages, or attach" : "Attach"} a smaller copy.`;
    case "unavailable":
      return "The hub could not start its document reader. Try again in a moment.";
  }
}

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
/** macOS: whatever runs in the child, it cannot connect, write a file or start a program. */
const SANDBOX_PROFILE = "(version 1)(allow default)(deny network*)(deny file-write*)(deny process-fork)";

/**
 * The command that runs a script which may read itself and `readable`, and nothing else. Node
 * refuses other files, writing and child processes everywhere. macOS also refuses connections;
 * on other systems the script only finds no ready-made way to open one.
 */
export function isolatedNode(script: string, opts: { readable: string[]; heapMb: number; args?: string[] }): [string, string[]] {
  const node = [
    "--permission",
    ...[script, ...opts.readable].map((file) => `--allow-fs-read=${file}`),
    `--max-old-space-size=${opts.heapMb}`,
    script,
    ...(opts.args ?? [])
  ];
  return process.platform === "darwin"
    ? [SANDBOX_EXEC, ["-p", SANDBOX_PROFILE, process.execPath, ...node]]
    : [process.execPath, node];
}

/** The built file in a running hub; the source, which Node runs as it is, in the tests. */
function workerPath(): string {
  const built = fileURLToPath(new URL("./documentWorker.js", import.meta.url));
  return fs.existsSync(built) ? built : fileURLToPath(new URL("./documentWorker.ts", import.meta.url));
}

function pdfLibraryDir(): string {
  return path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
}

/** The memory the child uses now, in bytes. The heap limit alone does not cover buffers. */
function childMemory(pid: number): Promise<number> {
  return new Promise((resolve) => {
    const ps = spawn("/bin/ps", ["-o", "rss=", "-p", String(pid)], { stdio: ["ignore", "pipe", "ignore"], env: {} });
    let out = "";
    ps.stdout.on("data", (chunk: Buffer) => (out += chunk.toString("latin1")));
    ps.on("error", () => resolve(0));
    ps.on("close", () => resolve((Number.parseInt(out, 10) || 0) * 1024));
  });
}

type WorkerAnswer =
  | { ok: true; pageCount: number | null; pages: Array<{ page: number; text: string }>; pictures?: number; comments?: boolean }
  | { ok: false; failure: DocumentFailure; pageCount: number | null };

export async function runDocumentWorker(opts: {
  format: DocumentFormat;
  /** The stored file. It is piped in: the child never learns where it is. */
  file: string;
  pages: readonly number[] | null;
  limits?: DocumentLimits;
}): Promise<WorkerAnswer> {
  const limits = opts.limits ?? DOCUMENT_LIMITS;
  const worker = fs.realpathSync(workerPath());
  const libDir = `${fs.realpathSync(pdfLibraryDir())}${path.sep}`;
  const input = await fs.promises.open(opts.file, "r");
  try {
    return await new Promise((resolve) => {
      const [command, args] = isolatedNode(worker, {
        readable: [libDir],
        heapMb: limits.heapMb,
        args: [
          JSON.stringify({
            format: opts.format,
            pages: opts.pages,
            pdfLibUrl: pathToFileURL(libDir).href,
            maxPages: limits.maxPages,
            maxTextBytes: limits.maxTextBytes,
            maxEntryBytes: limits.maxEntryBytes
          })
        ]
      });
      // No environment: the hub's own holds keys the child has no use for.
      const child = spawn(command, args, { stdio: [input.fd, "pipe", "ignore"], env: {}, cwd: os.tmpdir() });

      let settled = false;
      let pageCount: number | null = null;
      let received = 0;
      let buffered: Buffer[] = [];
      const finish = (answer: WorkerAnswer) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        clearInterval(memory);
        child.kill("SIGKILL");
        resolve(answer);
      };
      const fail = (failure: DocumentFailure) => finish({ ok: false, failure, pageCount });
      const deadline = setTimeout(() => fail("too_heavy"), limits.timeoutMs);
      const memory = setInterval(() => {
        if (child.pid) void childMemory(child.pid).then((rss) => rss > limits.maxRssBytes && fail("too_heavy"));
      }, 250);
      const read = (line: string) => {
        const answer = JSON.parse(line) as { ok?: boolean; reason?: DocumentFailure; pageCount?: number | null };
        if (typeof answer.pageCount === "number") pageCount = answer.pageCount;
        if (answer.ok === true) finish(answer as WorkerAnswer);
        else if (answer.ok === false) fail(answer.reason ?? "malformed");
      };
      child.stdout!.on("data", (chunk: Buffer) => {
        // Escaped text can be longer than the text itself, never six times as long.
        received += chunk.length;
        if (received > limits.maxTextBytes * 6 + 1024 * 1024) return fail("too_large");
        buffered.push(chunk);
        if (!chunk.includes(10)) return;
        const lines = Buffer.concat(buffered).toString("utf8").split("\n");
        buffered = [Buffer.from(lines.pop()!)];
        try {
          for (const line of lines) if (line) read(line);
        } catch {
          fail("malformed");
        }
      });
      child.on("error", () => fail("unavailable"));
      // It ended without an answer: after the page count the document broke it, before that it
      // either ran out of memory or never started.
      child.on("close", (code, signal) => fail(pageCount !== null || signal !== null ? "too_heavy" : code === 0 ? "malformed" : "unavailable"));
    });
  } finally {
    await input.close().catch(() => undefined);
  }
}

/** Runs at most this many readers at once, so a batch of PDFs does not take over the Mac. */
const MAX_READERS = 2;
let running = 0;
const waiting: Array<() => void> = [];
async function withReaderSlot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_READERS) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/** A limit can be hit because the Mac was busy, so such an answer is only kept this long. */
const RETRY_AFTER_MS = 5 * 60_000;
const PASSING_FAILURES: ReadonlySet<DocumentFailure> = new Set(["too_heavy", "unavailable"]);

export class DocumentReader {
  private readonly limits: DocumentLimits;
  private readonly now: () => number;
  private readonly run: typeof runDocumentWorker;
  private readonly recent = new Map<string, { until: number; doc: DocumentText }>();
  private readonly inFlight = new Map<string, Promise<DocumentText>>();

  constructor(
    private readonly storage: AttachmentStorage,
    opts: { limits?: Partial<DocumentLimits>; now?: () => number; run?: typeof runDocumentWorker } = {}
  ) {
    this.limits = { ...DOCUMENT_LIMITS, ...opts.limits };
    this.now = opts.now ?? Date.now;
    this.run = opts.run ?? runDocumentWorker;
  }

  /**
   * The text of a document. The whole of it (up to the page limit) is read once and kept, so
   * picking other pages is instant. Pages that reading did not reach are read on their own.
   */
  async read(
    blob: AttachmentBlobSummary,
    format: DocumentFormat,
    pages: readonly number[] | null,
    scope?: AttachmentScope
  ): Promise<DocumentText> {
    const whole = await this.load(blob, format, null, scope);
    if (!pages || format !== "pdf") return whole;
    if (whole.failure && whole.failure !== "too_heavy" && whole.failure !== "too_large") return whole;
    const have = new Set(whole.pages.map((entry) => entry.page));
    const missing = pages.filter((page) => !have.has(page) && (whole.pageCount === null || page <= whole.pageCount));
    return missing.length === 0 ? whole : this.load(blob, format, pages, scope);
  }

  private async load(
    blob: AttachmentBlobSummary,
    format: DocumentFormat,
    pages: readonly number[] | null,
    scope?: AttachmentScope
  ): Promise<DocumentText> {
    const key = createHash("sha256")
      .update(JSON.stringify([blob.sha256, DOCUMENT_CONVERTER_VERSION, format, pages]))
      .digest("hex")
      .slice(0, 32);
    const id = `${blob.id}:${key}`;
    const recent = this.recent.get(id);
    if (recent && recent.until > this.now()) return recent.doc;
    const ongoing = this.inFlight.get(id);
    if (ongoing) return ongoing;
    const work = this.loadOrRead(blob, format, pages, key, id, scope).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, work);
    return work;
  }

  private async loadOrRead(
    blob: AttachmentBlobSummary,
    format: DocumentFormat,
    pages: readonly number[] | null,
    key: string,
    id: string,
    scope?: AttachmentScope
  ): Promise<DocumentText> {
    const kept = await this.storage.readDerivative(blob.id, DOCUMENT_CONVERTER_VERSION, key, scope);
    if (kept) {
      try {
        return JSON.parse(kept.toString("utf8")) as DocumentText;
      } catch {
        // A damaged copy is read again and replaced.
      }
    }
    const answer = await withReaderSlot(async () =>
      this.run({ format, pages, limits: this.limits, file: await this.storage.deliverableBlobPath(blob.id, scope) })
    );
    const doc = answer.ok ? masked(format, answer) : { format, failure: answer.failure, pageCount: answer.pageCount, pages: [] };
    if (doc.failure && PASSING_FAILURES.has(doc.failure)) {
      if (this.recent.size > 100) this.recent.clear();
      this.recent.set(id, { until: this.now() + RETRY_AFTER_MS, doc });
    } else {
      await this.storage.writeDerivative(blob.id, DOCUMENT_CONVERTER_VERSION, key, Buffer.from(JSON.stringify(doc)), scope);
    }
    return doc;
  }
}

/** Secrets never reach the cache, the preview or an agent: what looks like one is replaced here. */
function masked(format: DocumentFormat, answer: Extract<WorkerAnswer, { ok: true }>): DocumentText {
  const counts: Record<number, number> = {};
  const pages = answer.pages.map(({ page, text }) => {
    const safe = maskSecretsInText(text);
    if (safe.count > 0) counts[page] = safe.count;
    return { page, text: safe.text };
  });
  const leftOut = [
    ...(answer.pictures ? [answer.pictures === 1 ? "1 picture" : `${answer.pictures} pictures`] : []),
    ...(answer.comments ? ["comments"] : [])
  ];
  return {
    format,
    pageCount: answer.pageCount,
    pages,
    ...(Object.keys(counts).length > 0 ? { masked: counts } : {}),
    ...(leftOut.length > 0 ? { leftOut } : {})
  };
}
