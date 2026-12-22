import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ATTACHMENT_IMAGE_MAX_PIXELS,
  formatPageRange,
  imageCopySize,
  type AttachmentBlobSummary,
  type AttachmentImageSize
} from "@luka-ai-hub/core";
import { DerivedCache, derivativeKey } from "./derived.js";
import { readImageHeader, withoutMetadata, type ImageFormat, type ImageHeader } from "./imageHeader.js";
import { IMAGE_SCRIPT } from "./imageScript.js";
import { createSlots, runIsolated, sandboxed } from "./isolated.js";
import { maskSecretsInPictureText } from "./safety.js";
import { AttachmentStorageError, type AttachmentScope, type AttachmentStorage, type DerivativeType } from "./storage.js";

/**
 * Pictures (ADR 0064 decision 11): a bounded, upright copy without metadata for a model, a small
 * one for the tile, and the text in the picture, all made on this Mac. The header is read first
 * and decides whether the picture is opened at all. The original is never changed.
 */

/** Raise these when the same picture can give another copy, or another text. */
export const IMAGE_COPY_VERSION = "i1";
export const IMAGE_TEXT_VERSION = "o1";

/**
 * `unsupported`: a format nobody here prepares. `too_heavy`: time, memory or size limit.
 * `unavailable`: the reader did not start. `not_here`: this system has no picture reader.
 */
export type ImageFailure = "malformed" | "unsupported" | "too_many_pixels" | "too_heavy" | "unavailable" | "not_here";

/** A piece of text and its place in the picture, in pixels from the top left. */
export interface FoundText {
  text: string;
  /** 0 to 1. Vision only knows 0.3, 0.5 and 1. */
  sure: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How a copy is made. Nothing is ever made larger, so `copyEdge` is a limit. */
export interface CopyJob {
  copyEdge: number;
  /** Keep it sharp, as a PNG. */
  lossless: boolean;
  /** The format knows transparency. */
  mayBeClear: boolean;
}

interface UprightPicture {
  ok: true;
  width: number;
  height: number;
  /** It has more frames than the one that was used. */
  animated: boolean;
}
export type ImageRefusal = { ok: false; reason: ImageFailure };
export type CopyAnswer = UprightPicture & { copy: { mime: "image/png" | "image/jpeg"; data: string }; thumb: string };
export type TextAnswer = UprightPicture & { found: FoundText[] };

/** What only the system can do. Tests bring their own, and other systems have none. */
export interface ImageTools {
  names: { ocr: string; decode: string };
  prepare(file: string, job: CopyJob, signal: AbortSignal): Promise<CopyAnswer | ImageRefusal>;
  readText(file: string, signal: AbortSignal): Promise<TextAnswer | ImageRefusal>;
  /** Makes the system build its text models, if they are not there. That takes half a minute. */
  wake(): Promise<void>;
}

const MiB = 1024 * 1024;
const JOB_LIMITS = {
  prepare: { timeoutMs: 20_000, maxRssBytes: 1024 * MiB, maxOutputBytes: 32 * MiB },
  text: { timeoutMs: 90_000, maxRssBytes: 1536 * MiB, maxOutputBytes: 8 * MiB },
  // Building the text models alone took 20 to 40 seconds.
  wake: { timeoutMs: 180_000, maxRssBytes: 1536 * MiB, maxOutputBytes: MiB }
};
/** Above this a PNG becomes a JPEG: 5 MB is what one picture may weigh in a request, encoded. */
const COPY_BYTES = 3.75 * MiB;
/** The tile is 44 points wide. A tall picture keeps that width, so its middle stays sharp. */
const THUMB = { thumbShort: 176, thumbEdge: 2400 };
const TEXT_PIXELS = 24_000_000;

export const OSASCRIPT = "/usr/bin/osascript";
/** What runs scripts for the system's own frameworks: only there on a Mac. */
export const hasSystemScripts = () => process.platform === "darwin" && fs.existsSync(OSASCRIPT);
/**
 * Where macOS keeps the text models it built for `osascript`. Without them it reads no text, and
 * it builds them again for each version of macOS. Nothing else in his home folder is open to the
 * reader, and only `wake`, which opens none of his files, may write here.
 */
const MODEL_FOLDERS = ["com.apple.osascript", "osascript"].map((name) => path.join(os.userInfo().homedir, "Library", "Caches", name));
/** What `wake` draws and reads. Any letters will do: the models are the same for every script. */
const WAKE_WORDS = ["Luka Hub reads 42 words"];

/** Runs a script of the system's own readers on one file, and says why when there is no answer. */
export async function runSystemScript<T>(opts: {
  command: [string, string[]];
  file: string;
  limits: { timeoutMs: number; maxRssBytes: number; maxOutputBytes: number };
  signal?: AbortSignal;
}): Promise<T | ImageRefusal> {
  const result = await runIsolated<T | ImageRefusal>({ ...opts, onLine: (line) => line as T | ImageRefusal });
  if ("answer" in result) return result.answer;
  const { stopped } = result;
  if (stopped.why === "cancelled") throw cancelled();
  // A picture that breaks the system's own decoder ends the child with a signal.
  const crashed = stopped.why === "ended" && stopped.signal !== null;
  return { ok: false, reason: crashed || stopped.why === "too_heavy" || stopped.why === "too_large" ? "too_heavy" : "unavailable" };
}

/** ImageIO and Vision of this Mac, through `osascript` in the sandbox. Null on other systems. */
export function macImageTools(limits: Partial<typeof JOB_LIMITS> = {}): ImageTools | null {
  if (!hasSystemScripts()) return null;
  const run = <T>(job: keyof typeof JOB_LIMITS, options: object, file: string, signal?: AbortSignal) => {
    const all = { job, ...options, maxPixels: ATTACHMENT_IMAGE_MAX_PIXELS, textPixels: TEXT_PIXELS, copyBytes: COPY_BYTES, ...THUMB };
    return runSystemScript<T>({
      command: sandboxed(OSASCRIPT, ["-l", "JavaScript", "-e", IMAGE_SCRIPT, JSON.stringify(all)], { folders: MODEL_FOLDERS, write: job === "wake" }),
      file,
      limits: { ...JOB_LIMITS, ...limits }[job],
      signal
    });
  };
  return {
    names: { ocr: "Apple Vision", decode: "ImageIO" },
    prepare: (file, job, signal) => run<CopyAnswer>("prepare", job, file, signal),
    readText: (file, signal) => run<TextAnswer>("text", {}, file, signal),
    wake: async () => void (await run("wake", { words: WAKE_WORDS }, "/dev/null"))
  };
}

const cancelled = () => new AttachmentStorageError(409, "preparation_cancelled", "This picture is no longer being prepared");

/** Lines in reading order: what stands next to each other on the screen goes on one line. */
export function layOutPictureText(found: readonly FoundText[]): Array<{ text: string; sure: number }> {
  const rows: FoundText[][] = [];
  for (const piece of [...found].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))) {
    const row = rows.at(-1);
    const first = row?.[0];
    const middle = piece.y + piece.h / 2;
    const beside = first && middle > first.y && middle < first.y + first.h && Math.max(piece.h, first.h) < 2 * Math.min(piece.h, first.h);
    if (beside) row!.push(piece);
    else rows.push([piece]);
  }
  return rows.flatMap((row) => {
    let text = "";
    let end = 0;
    for (const piece of row.sort((a, b) => a.x - b.x)) {
      const words = piece.text.replace(/\s+/g, " ").trim();
      if (!words) continue;
      // A wide gap is a column, and stays visible as one.
      if (text) text += piece.x - end > piece.h * 2 ? "   " : " ";
      text += words;
      end = piece.x + piece.w;
    }
    return text ? [{ text, sure: Math.min(...row.map((piece) => piece.sure)) }] : [];
  });
}

const SURE_ENOUGH = 0.6;

export interface PictureText {
  failure?: ImageFailure;
  /** Upright. Not set when the picture could not be opened. */
  width?: number;
  height?: number;
  animated?: boolean;
  /** Secrets are already replaced in it. Empty: the picture holds no readable text. */
  text: string;
  /** Line numbers that were hard to read. */
  unsure: number[];
  /** Strings that looked like secrets and were replaced. */
  masked: number;
}

function pictureText(answer: TextAnswer): PictureText {
  const lines = layOutPictureText(answer.found);
  const { text, count } = maskSecretsInPictureText(lines.map((line) => line.text).join("\n"));
  // A masked key can take lines with it, so lines are found again by what they say.
  const hard = new Set(lines.filter((line) => line.sure < SURE_ENOUGH).map((line) => line.text));
  return {
    width: answer.width,
    height: answer.height,
    ...(answer.animated ? { animated: true } : {}),
    text,
    unsure: text.split("\n").flatMap((line, index) => (hard.has(line) ? [index + 1] : [])),
    masked: count
  };
}

export function imageFailureReason(failure: ImageFailure): string {
  switch (failure) {
    case "malformed":
      return "This picture is damaged and could not be opened.";
    case "unsupported":
      return "This picture format cannot be opened here. Save it as PNG or JPEG.";
    case "too_many_pixels":
      return `This picture has more than ${ATTACHMENT_IMAGE_MAX_PIXELS / 1_000_000} megapixels, which is more than the hub opens. Attach a smaller copy.`;
    case "too_heavy":
      return "This picture took too long or too much memory to read. Try again in a few minutes, or attach a smaller copy.";
    case "unavailable":
      return "The hub could not start its picture reader. Try again in a moment.";
    case "not_here":
      return "This hub cannot read pictures on this system.";
  }
}

const PASSING_FAILURES: ReadonlySet<ImageFailure> = new Set(["too_heavy", "unavailable", "not_here"]);
/** It can go better the next time: this says nothing about the picture itself. */
export const isPassingImageFailure = (failure: ImageFailure): boolean => PASSING_FAILURES.has(failure);
const passes = (value: { failure?: ImageFailure }) => value.failure !== undefined && isPassingImageFailure(value.failure);
const KNOWN_FORMATS = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]);

type CopyFacts = { failure: ImageFailure } | { failure?: undefined; type: "png" | "jpg" };
export interface PictureFile {
  bytes: Buffer;
  mime: "image/png" | "image/jpeg";
  width?: number;
  height?: number;
}
const MIME: Record<"png" | "jpg", PictureFile["mime"]> = { png: "image/png", jpg: "image/jpeg" };
/** Screenshots: their text and flat colors would blur in a JPEG. */
const LOSSLESS: ReadonlySet<ImageFormat> = new Set(["png", "gif"]);
const MAY_BE_CLEAR: ReadonlySet<ImageFormat> = new Set(["png", "gif", "webp"]);

const WAKE_AFTER_MS = 10 * 60_000;

export class PictureReader {
  readonly tools: ImageTools | null;
  private readonly now: () => number;
  private readonly copies: DerivedCache<CopyFacts>;
  private readonly texts: DerivedCache<PictureText>;
  private readonly decodeSlot = createSlots(2);
  private readonly textSlot = createSlots(2);
  private readonly working = new Map<string, Set<AbortController>>();
  private awakeUntil = 0;
  private waking: Promise<void> | null = null;

  constructor(
    private readonly storage: AttachmentStorage,
    opts: { tools?: ImageTools | null; now?: () => number } = {}
  ) {
    this.tools = opts.tools === undefined ? macImageTools() : opts.tools;
    this.now = opts.now ?? Date.now;
    this.copies = new DerivedCache<CopyFacts>(storage, { version: IMAGE_COPY_VERSION, now: this.now, passes });
    this.texts = new DerivedCache<PictureText>(storage, { version: IMAGE_TEXT_VERSION, now: this.now, passes });
  }

  /** Starts both jobs as soon as a picture is stored, so they are done when he looks or sends. */
  prepareAhead(blob: AttachmentBlobSummary, scope?: AttachmentScope): void {
    void this.copy(blob, "balanced", scope).catch(() => undefined);
    void this.readText(blob, scope).catch(() => undefined);
  }

  /** A picture is on its way, or may come. The system's reader gets ready meanwhile. */
  wake(): void {
    if (this.now() < this.awakeUntil) return;
    this.awakeUntil = this.now() + WAKE_AFTER_MS;
    void this.wakeNow();
  }

  /** Those who wait at the same time wait for the same start. */
  private wakeNow(): Promise<void> {
    if (!this.tools) return Promise.resolve();
    this.waking ??= this.tools
      .wake()
      .catch(() => undefined)
      .finally(() => (this.waking = null));
    return this.waking;
  }

  /** The model's copy in this size (optionally bounded to an engine's max edge). */
  async copy(
    blob: AttachmentBlobSummary,
    size: AttachmentImageSize,
    scope?: AttachmentScope,
    opts?: { maxEdge?: number }
  ): Promise<PictureFile | { failure: ImageFailure }> {
    const baseKey = derivativeKey(blob.sha256, IMAGE_COPY_VERSION, "copy", size);
    let key = baseKey;
    const maxEdge = opts?.maxEdge;
    if (maxEdge && maxEdge > 0) {
      const header = await this.inspect(blob, scope);
      if ("failure" in header) return header;
      const wanted = imageCopySize(header, size);
      if (Math.max(wanted.width, wanted.height) > maxEdge) {
        key = derivativeKey(blob.sha256, IMAGE_COPY_VERSION, "copy", size, `max${maxEdge}`);
      }
    }
    const facts = await this.copies.get(blob, key, scope, async () => {
      const made = await this.make(blob, size, scope, maxEdge);
      if ("failure" in made) return made;
      const type = made.copy.mime === "image/png" ? "png" : "jpg";
      await this.storage.writeDerivative(blob.id, IMAGE_COPY_VERSION, key, made.copy.bytes, scope, type);
      await this.storage.writeDerivative(blob.id, IMAGE_COPY_VERSION, this.thumbKey(blob), made.thumb.bytes, scope, "jpg");
      return { type };
    });
    if (facts.failure !== undefined) return facts;
    return this.kept(blob, key, facts.type, scope, async () => {
      const made = await this.make(blob, size, scope, maxEdge);
      return "failure" in made ? made : made.copy;
    });
  }

  /** The small picture on the tile. */
  async thumbnail(blob: AttachmentBlobSummary, scope?: AttachmentScope): Promise<PictureFile | { failure: ImageFailure }> {
    const key = this.thumbKey(blob);
    const ready = await this.storage.readDerivative(blob.id, IMAGE_COPY_VERSION, key, scope, "jpg");
    if (ready) return { bytes: ready, mime: "image/jpeg" };
    const copy = await this.copy(blob, "balanced", scope);
    if ("failure" in copy) return copy;
    return this.kept(blob, key, "jpg", scope, async () => {
      const made = await this.make(blob, "balanced", scope);
      return "failure" in made ? made : made.thumb;
    });
  }

  /**
   * The text in a picture. Null: it is not read yet after `waitMs`, and reading goes on. A cold
   * start of the system's reader must not hold up a message.
   */
  async text(blob: AttachmentBlobSummary, waitMs: number, scope?: AttachmentScope): Promise<PictureText | null> {
    const work = this.readText(blob, scope);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), waitMs);
    });
    try {
      return await Promise.race([work, late]);
    } finally {
      clearTimeout(timer);
      work.catch(() => undefined);
    }
  }

  /** Stops what runs for a file that is gone. */
  cancel(attachmentId: string): void {
    for (const controller of this.working.get(attachmentId) ?? []) controller.abort();
  }

  close(): void {
    for (const id of this.working.keys()) this.cancel(id);
  }

  private thumbKey(blob: AttachmentBlobSummary): string {
    return derivativeKey(blob.sha256, IMAGE_COPY_VERSION, "thumbnail");
  }

  /** What storage has. With no room there, the picture is made again and only handed out. */
  private async kept(
    blob: AttachmentBlobSummary,
    key: string,
    type: "png" | "jpg",
    scope: AttachmentScope | undefined,
    again: () => Promise<PictureFile | { failure: ImageFailure }>
  ): Promise<PictureFile | { failure: ImageFailure }> {
    const bytes = await this.storage.readDerivative(blob.id, IMAGE_COPY_VERSION, key, scope, type satisfies DerivativeType);
    if (!bytes) return again();
    const header = readImageHeader(bytes);
    return {
      bytes,
      mime: MIME[type],
      ...(header ? { width: header.width, height: header.height } : {})
    };
  }

  private readText(blob: AttachmentBlobSummary, scope?: AttachmentScope): Promise<PictureText> {
    const key = derivativeKey(blob.sha256, IMAGE_TEXT_VERSION, "text");
    return this.texts.get(blob, key, scope, () =>
      this.textSlot(async () => {
        const none = (failure: ImageFailure): PictureText => ({ failure, text: "", unsure: [], masked: 0 });
        const header = await this.inspect(blob, scope);
        if ("failure" in header) return none(header.failure);
        const read = () => this.run(blob, scope, (tools, file, signal) => tools.readText(file, signal));
        let answer = await read();
        // After an update of macOS its text models are gone, and a reader that may not write cannot build them.
        if (!answer.ok && answer.reason === "unavailable") {
          await this.wakeNow();
          answer = await read();
        }
        return answer.ok ? pictureText(answer) : none(answer.reason);
      })
    );
  }

  private make(blob: AttachmentBlobSummary, size: AttachmentImageSize, scope?: AttachmentScope, maxEdge?: number) {
    return this.decodeSlot(async (): Promise<{ copy: PictureFile; thumb: PictureFile } | { failure: ImageFailure }> => {
      const header = await this.inspect(blob, scope);
      if ("failure" in header) return header;
      const wanted = imageCopySize(header, size);
      const wantedEdge = Math.max(wanted.width, wanted.height);
      const job: CopyJob = {
        copyEdge: maxEdge && maxEdge > 0 ? Math.min(wantedEdge, maxEdge) : wantedEdge,
        lossless: LOSSLESS.has(header.format),
        mayBeClear: MAY_BE_CLEAR.has(header.format)
      };
      const answer = await this.run(blob, scope, (tools, file, signal) => tools.prepare(file, job, signal));
      if (!answer.ok) return { failure: answer.reason };
      const copyBytes = withoutMetadata(Buffer.from(answer.copy.data, "base64"));
      const copyHeader = readImageHeader(copyBytes);
      return {
        copy: {
          bytes: copyBytes,
          mime: answer.copy.mime,
          ...(copyHeader ? { width: copyHeader.width, height: copyHeader.height } : {})
        },
        thumb: { bytes: withoutMetadata(Buffer.from(answer.thumb, "base64")), mime: "image/jpeg" }
      };
    });
  }

  /** The header decides before anything is decoded. */
  private async inspect(blob: AttachmentBlobSummary, scope?: AttachmentScope): Promise<ImageHeader | { failure: ImageFailure }> {
    const { content } = await this.storage.readDeliverableBlobFile(blob.id, scope);
    const header = readImageHeader(content);
    if (!header) {
      const mime = blob.detectedMime ?? blob.declaredMime;
      return { failure: KNOWN_FORMATS.has(mime) ? "malformed" : "unsupported" };
    }
    if (header.width * header.height > ATTACHMENT_IMAGE_MAX_PIXELS) return { failure: "too_many_pixels" };
    // ImageIO fills a missing end with gray and calls it complete. Half a screenshot is no screenshot.
    if (!header.complete) return { failure: "malformed" };
    return this.tools ? header : { failure: "not_here" };
  }

  private async run<T>(
    blob: AttachmentBlobSummary,
    scope: AttachmentScope | undefined,
    work: (tools: ImageTools, file: string, signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    const controller = new AbortController();
    const mine = this.working.get(blob.id) ?? new Set();
    this.working.set(blob.id, mine.add(controller));
    try {
      const file = await this.storage.deliverableBlobPath(blob.id, scope);
      return await work(this.tools!, file, controller.signal);
    } finally {
      mine.delete(controller);
      if (mine.size === 0) this.working.delete(blob.id);
    }
  }
}

/** Line numbers as the agent and the viewer see them, for the lines that are really there. */
export const unsureRange = (text: PictureText, lines: number): string => formatPageRange(text.unsure.filter((line) => line <= lines));
