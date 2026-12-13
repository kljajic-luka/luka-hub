import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AttachmentBlobSummary, AttachmentFileKind } from "@luka-ai-hub/core";
import { DerivedCache, derivativeKey } from "./derived.js";
import { createSlots, isolatedNode, runIsolated } from "./isolated.js";
import { maskSecretsInText } from "./safety.js";
import type { AttachmentScope, AttachmentStorage } from "./storage.js";

/**
 * Local text of PDF and DOCX files (ADR 0064 decision 10). Reading happens in a child process
 * without network, files or secrets (`documentWorker.ts`); this file starts it, watches its
 * limits, masks secrets in what comes back and keeps the result in the private storage.
 */

/** Part of every cache key and file name: raise it when the text of the same file can change. */
export const DOCUMENT_CONVERTER_VERSION = "d2";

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

/** The built file in a running hub; the source, which Node runs as it is, in the tests. */
function workerPath(): string {
  const built = fileURLToPath(new URL("./documentWorker.js", import.meta.url));
  return fs.existsSync(built) ? built : fileURLToPath(new URL("./documentWorker.ts", import.meta.url));
}

function pdfLibraryDir(): string {
  return path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
}

type WorkerAnswer =
  | { ok: true; pageCount: number | null; pages: Array<{ page: number; text: string }>; pictures?: number; comments?: boolean; headers?: boolean; footers?: boolean }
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
  let pageCount: number | null = null;
  const result = await runIsolated<WorkerAnswer>({
    file: opts.file,
    command: isolatedNode(worker, {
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
    }),
    // Escaped text can be longer than the text itself, never six times as long.
    limits: { timeoutMs: limits.timeoutMs, maxRssBytes: limits.maxRssBytes, maxOutputBytes: limits.maxTextBytes * 6 + 1024 * 1024 },
    onLine: (line) => {
      const answer = line as { ok?: boolean; reason?: DocumentFailure; pageCount?: number | null };
      if (typeof answer.pageCount === "number") pageCount = answer.pageCount;
      if (answer.ok === true) return answer as WorkerAnswer;
      return answer.ok === false ? { ok: false, failure: answer.reason ?? "malformed", pageCount } : undefined;
    }
  });
  if ("answer" in result) return result.answer;
  const { stopped } = result;
  const fail = (failure: DocumentFailure): WorkerAnswer => ({ ok: false, failure, pageCount });
  switch (stopped.why) {
    case "too_heavy":
    case "too_large":
      return fail(stopped.why);
    case "garbled":
      return fail("malformed");
    case "ended":
      // After the page count the document broke it. Before that it either ran out of memory or never started.
      return fail(pageCount !== null || stopped.signal !== null ? "too_heavy" : stopped.code === 0 ? "malformed" : "unavailable");
    default:
      return fail("unavailable");
  }
}

/** Documents read at the same time. */
const withReaderSlot = createSlots(2);

/** Failures that a busy Mac can cause. */
const PASSING_FAILURES: ReadonlySet<DocumentFailure> = new Set(["too_heavy", "unavailable"]);

export class DocumentReader {
  private readonly limits: DocumentLimits;
  private readonly run: typeof runDocumentWorker;
  private readonly texts: DerivedCache<DocumentText>;

  constructor(
    private readonly storage: AttachmentStorage,
    opts: { limits?: Partial<DocumentLimits>; now?: () => number; run?: typeof runDocumentWorker } = {}
  ) {
    this.limits = { ...DOCUMENT_LIMITS, ...opts.limits };
    this.run = opts.run ?? runDocumentWorker;
    this.texts = new DerivedCache(storage, {
      version: DOCUMENT_CONVERTER_VERSION,
      now: opts.now ?? Date.now,
      passes: (doc) => doc.failure !== undefined && PASSING_FAILURES.has(doc.failure)
    });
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

  private load(
    blob: AttachmentBlobSummary,
    format: DocumentFormat,
    pages: readonly number[] | null,
    scope?: AttachmentScope
  ): Promise<DocumentText> {
    const key = derivativeKey(blob.sha256, DOCUMENT_CONVERTER_VERSION, format, pages);
    return this.texts.get(blob, key, scope, async () => {
      const answer = await withReaderSlot(async () =>
        this.run({ format, pages, limits: this.limits, file: await this.storage.deliverableBlobPath(blob.id, scope) })
      );
      return answer.ok ? masked(format, answer) : { format, failure: answer.failure, pageCount: answer.pageCount, pages: [] };
    });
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
    ...(answer.comments ? ["comments"] : []),
    ...(answer.headers ? ["headers"] : []),
    ...(answer.footers ? ["footers"] : [])
  ];
  return {
    format,
    pageCount: answer.pageCount,
    pages,
    ...(Object.keys(counts).length > 0 ? { masked: counts } : {}),
    ...(leftOut.length > 0 ? { leftOut } : {})
  };
}
