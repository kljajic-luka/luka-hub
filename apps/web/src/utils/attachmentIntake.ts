import {
  ATTACHMENT_MAX_FILE_BYTES,
  ATTACHMENT_MAX_FILES_PER_MESSAGE,
  ATTACHMENT_MAX_MESSAGE_BYTES,
  isVideoMimeOrFilename,
  safeAttachmentResponseMimeType,
  sanitizeAttachmentFilename,
  type AttachmentDraftItem
} from "@luka-ai-hub/core/attachments";

export type AttachmentIntakeSource =
  | "paste"
  | "drop"
  | "photos"
  | "camera"
  | "files"
  | "finder"
  | "reselect"
  | "native";

export interface ClipboardItemLike {
  kind?: string;
  type?: string;
  getAsFile?: () => File | null;
}

export interface ClipboardDataLike {
  items?: ArrayLike<ClipboardItemLike> | Iterable<ClipboardItemLike> | null;
  files?: ArrayLike<File> | Iterable<File> | null;
  types?: ArrayLike<string> | Iterable<string> | null;
  getData?: (format: string) => string;
}

export type ClipboardMissingBytesReason =
  | "null_file_item"
  | "files_type_only"
  | "html_file_ref"
  | "uri_list_file_ref";

export type ClipboardPasteClassification =
  | { kind: "text_only" }
  | {
      kind: "files";
      files: File[];
      accompanyingText: string | null;
      hadDuplicateText: boolean;
      unreadableCount: number;
    }
  | {
      kind: "missing_bytes";
      preservedText: string;
      reason: ClipboardMissingBytesReason;
    };

export interface NormalizedIntakeFile {
  file: File;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface AcceptedIntakeFile extends NormalizedIntakeFile {
  source: AttachmentIntakeSource;
}

export interface RejectedIntakeFile {
  filename: string;
  sizeBytes: number;
  mimeType: string;
  code: "video_rejected" | "empty_file" | "file_too_large" | "too_many_files" | "message_too_large";
  reason: string;
}

export interface IntakeValidationResult {
  accepted: AcceptedIntakeFile[];
  rejected: RejectedIntakeFile[];
  summaryMessage: string | null;
}

const EXTENSION_MIME_MAP: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  yaml: "text/yaml",
  yml: "text/yaml",
  toml: "text/plain",
  ts: "text/typescript",
  tsx: "text/typescript",
  js: "text/javascript",
  jsx: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  py: "text/x-python",
  go: "text/plain",
  rs: "text/plain",
  swift: "text/plain",
  java: "text/plain",
  c: "text/plain",
  cpp: "text/plain",
  h: "text/plain",
  sh: "text/x-shellscript",
  css: "text/css",
  html: "text/html",
  htm: "text/html",
  zip: "application/zip",
  gz: "application/gzip",
  tgz: "application/gzip",
  tar: "application/x-tar"
};

const MIME_DEFAULT_EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
  "text/plain": "txt"
};

const HTML_LOCAL_IMAGE_RE = /<img\b[^>]*\bsrc\s*=\s*["']?\s*(?:file:|webkit-fake-url:|blob:|cid:)/i;

function safeGetClipboardData(data: ClipboardDataLike | null | undefined, format: string): string {
  if (!data || typeof data.getData !== "function") return "";
  try {
    const val = data.getData(format);
    return typeof val === "string" ? val : "";
  } catch {
    return "";
  }
}

function toArray<T>(list: ArrayLike<T> | Iterable<T> | null | undefined): T[] {
  if (!list) return [];
  try {
    return Array.from(list);
  } catch {
    return [];
  }
}

function fileBasename(rawPath: string): string {
  let clean = rawPath.trim();
  if (/^file:\/\//i.test(clean)) {
    clean = clean.replace(/^file:\/\//i, "");
    try {
      clean = decodeURIComponent(clean);
    } catch {
      // Leave undecodable URI sequences untouched.
    }
  }
  const normalized = clean.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1).trim() : normalized.trim();
}

function isDuplicateClipboardLine(line: string, files: File[]): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  const lineBase = fileBasename(trimmed).toLowerCase();
  const isFileUri = /^file:\/\//i.test(trimmed);
  const looksLikeLocalPath = isFileUri || /^\/[^\n]+$/.test(trimmed) || /^[a-z]:\\[^\n]+$/i.test(trimmed);

  for (const file of files) {
    const rawName = (file.name || "").trim().toLowerCase();
    const sanitized = sanitizeAttachmentFilename(file.name || "attachment").toLowerCase();
    if (
      (rawName && (trimmed.toLowerCase() === rawName || lineBase === rawName)) ||
      (sanitized && (trimmed.toLowerCase() === sanitized || lineBase === sanitized))
    ) {
      return true;
    }
  }
  if (isFileUri && files.length > 0) {
    return true;
  }
  if (looksLikeLocalPath && files.some((f) => sanitizeAttachmentFilename(f.name || "").toLowerCase() === lineBase)) {
    return true;
  }
  return false;
}

/**
 * Classifies a clipboard paste event without inventing files from plain text paths.
 * Prefers real File bytes and suppresses redundant clipboard filenames/paths when Files are present.
 */
export function classifyClipboardPaste(
  data: ClipboardDataLike | null | undefined
): ClipboardPasteClassification {
  if (!data) return { kind: "text_only" };

  const plainText = safeGetClipboardData(data, "text/plain") || safeGetClipboardData(data, "text");
  const htmlText = safeGetClipboardData(data, "text/html");
  const uriList = safeGetClipboardData(data, "text/uri-list");
  const types = toArray(data.types);

  const rawFiles: File[] = [];
  let unreadableCount = 0;
  let sawFileKindItem = false;

  for (const item of toArray(data.items)) {
    if (item?.kind === "file") {
      sawFileKindItem = true;
      const f = typeof item.getAsFile === "function" ? item.getAsFile() : null;
      if (f && typeof f.size === "number" && typeof f.name === "string") {
        rawFiles.push(f);
      } else {
        unreadableCount += 1;
      }
    }
  }

  if (rawFiles.length === 0) {
    for (const f of toArray(data.files)) {
      if (f && typeof f.size === "number" && typeof f.name === "string") {
        rawFiles.push(f);
      }
    }
  }

  // Deduplicate exact duplicate entries that some browsers mirror across items/files.
  const files: File[] = [];
  const seenKeys = new Set<string>();
  for (const f of rawFiles) {
    const key = `${f.name}\0${f.size}\0${f.type}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    files.push(f);
  }

  if (files.length > 0) {
    const trimmedPlain = plainText.trim();
    if (!trimmedPlain) {
      return {
        kind: "files",
        files,
        accompanyingText: null,
        hadDuplicateText: false,
        unreadableCount
      };
    }
    const nonEmptyLines = plainText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const allDuplicate =
      nonEmptyLines.length > 0 && nonEmptyLines.every((line) => isDuplicateClipboardLine(line, files));

    return {
      kind: "files",
      files,
      accompanyingText: allDuplicate ? null : plainText,
      hadDuplicateText: allDuplicate,
      unreadableCount
    };
  }

  if (unreadableCount > 0 || sawFileKindItem) {
    return {
      kind: "missing_bytes",
      preservedText: plainText,
      reason: "null_file_item"
    };
  }

  if (types.includes("Files")) {
    return {
      kind: "missing_bytes",
      preservedText: plainText,
      reason: "files_type_only"
    };
  }

  if (htmlText && HTML_LOCAL_IMAGE_RE.test(htmlText)) {
    return {
      kind: "missing_bytes",
      preservedText: plainText,
      reason: "html_file_ref"
    };
  }

  if (uriList) {
    const hasFileUri = uriList
      .split(/\r?\n/)
      .map((l) => l.trim())
      .some((l) => l.length > 0 && !l.startsWith("#") && /^file:\/\//i.test(l));
    if (hasFileUri) {
      return {
        kind: "missing_bytes",
        preservedText: plainText,
        reason: "uri_list_file_ref"
      };
    }
  }

  return { kind: "text_only" };
}

export function insertTextAtSelection(
  currentText: string,
  insertedText: string,
  selectionStart: number | null | undefined,
  selectionEnd: number | null | undefined
): { text: string; caret: number } {
  const len = currentText.length;
  const rawStart = typeof selectionStart === "number" && Number.isFinite(selectionStart) ? selectionStart : len;
  const rawEnd = typeof selectionEnd === "number" && Number.isFinite(selectionEnd) ? selectionEnd : rawStart;
  const clampedStart = Math.max(0, Math.min(len, rawStart));
  const clampedEnd = Math.max(0, Math.min(len, rawEnd));
  const lo = Math.min(clampedStart, clampedEnd);
  const hi = Math.max(clampedStart, clampedEnd);
  const next = currentText.slice(0, lo) + insertedText + currentText.slice(hi);
  return {
    text: next,
    caret: lo + insertedText.length
  };
}

export function inferMimeTypeForFilename(filename: string, rawType?: string): string {
  const cleanedRaw = safeAttachmentResponseMimeType(rawType);
  if (cleanedRaw !== "application/octet-stream") {
    return cleanedRaw;
  }
  const dot = filename.lastIndexOf(".");
  if (dot >= 0) {
    const ext = filename.slice(dot + 1).toLowerCase();
    const mapped = EXTENSION_MIME_MAP[ext];
    if (mapped) return mapped;
  }
  return cleanedRaw;
}

export function normalizeIntakeFile(file: File): NormalizedIntakeFile {
  const rawMime = safeAttachmentResponseMimeType(file.type);
  const trimmedName = (file.name || "").trim();
  const fallbackName =
    rawMime.startsWith("image/")
      ? `pasted-image.${MIME_DEFAULT_EXTENSION[rawMime] ?? "png"}`
      : "pasted-file";
  const filename = sanitizeAttachmentFilename(trimmedName || fallbackName);
  const mimeType = inferMimeTypeForFilename(filename, rawMime);
  const sizeBytes =
    typeof file.size === "number" && Number.isFinite(file.size) && file.size >= 0
      ? Math.floor(file.size)
      : 0;
  return {
    file,
    filename,
    mimeType,
    sizeBytes
  };
}

export function validateIntakeBatch(
  files: readonly File[],
  existingItems: readonly Pick<AttachmentDraftItem, "sizeBytes">[],
  opts: {
    source?: AttachmentIntakeSource;
    maxFiles?: number;
    maxFileBytes?: number;
    maxMessageBytes?: number;
  } = {}
): IntakeValidationResult {
  const source = opts.source ?? "files";
  const maxFiles = opts.maxFiles ?? ATTACHMENT_MAX_FILES_PER_MESSAGE;
  const maxFileBytes = opts.maxFileBytes ?? ATTACHMENT_MAX_FILE_BYTES;
  const maxMessageBytes = opts.maxMessageBytes ?? ATTACHMENT_MAX_MESSAGE_BYTES;

  const accepted: AcceptedIntakeFile[] = [];
  const rejected: RejectedIntakeFile[] = [];

  let runningCount = existingItems.length;
  let runningBytes = existingItems.reduce(
    (sum, item) => sum + (Number.isFinite(item.sizeBytes) && item.sizeBytes > 0 ? item.sizeBytes : 0),
    0
  );

  for (const rawFile of files) {
    const norm = normalizeIntakeFile(rawFile);

    if (isVideoMimeOrFilename(norm.mimeType, norm.filename)) {
      rejected.push({
        filename: norm.filename,
        sizeBytes: norm.sizeBytes,
        mimeType: norm.mimeType,
        code: "video_rejected",
        reason: "Video attachments are not supported"
      });
      continue;
    }

    if (norm.sizeBytes <= 0) {
      rejected.push({
        filename: norm.filename,
        sizeBytes: norm.sizeBytes,
        mimeType: norm.mimeType,
        code: "empty_file",
        reason: "File is empty (0 B)"
      });
      continue;
    }

    if (norm.sizeBytes > maxFileBytes) {
      rejected.push({
        filename: norm.filename,
        sizeBytes: norm.sizeBytes,
        mimeType: norm.mimeType,
        code: "file_too_large",
        reason: "Exceeds 50 MB per-file limit"
      });
      continue;
    }

    if (runningCount >= maxFiles) {
      rejected.push({
        filename: norm.filename,
        sizeBytes: norm.sizeBytes,
        mimeType: norm.mimeType,
        code: "too_many_files",
        reason: `Limit of ${maxFiles} files per message reached`
      });
      continue;
    }

    if (runningBytes + norm.sizeBytes > maxMessageBytes) {
      rejected.push({
        filename: norm.filename,
        sizeBytes: norm.sizeBytes,
        mimeType: norm.mimeType,
        code: "message_too_large",
        reason: "Exceeds 150 MB per-message total limit"
      });
      continue;
    }

    runningCount += 1;
    runningBytes += norm.sizeBytes;
    accepted.push({
      ...norm,
      source
    });
  }

  let summaryMessage: string | null = null;
  if (rejected.length === 1) {
    const only = rejected[0]!;
    summaryMessage = `${only.filename}: ${only.reason}.`;
  } else if (rejected.length > 1) {
    const first = rejected[0]!;
    summaryMessage = `${rejected.length} files skipped (${first.filename}: ${first.reason}).`;
  }

  return { accepted, rejected, summaryMessage };
}

export function decodeBase64ToFile(input: {
  filename: string;
  mimeType?: string | null;
  dataBase64: string;
}): File | null {
  try {
    const raw = input.dataBase64.trim();
    if (!raw) return null;
    const base64Body = raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw;
    if (!base64Body) return null;
    const binary = globalThis.atob(base64Body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const cleanName = sanitizeAttachmentFilename(input.filename || "attachment");
    const mimeType = inferMimeTypeForFilename(cleanName, input.mimeType ?? undefined);
    return new File([bytes], cleanName, { type: mimeType });
  } catch {
    return null;
  }
}

export function isPickerCancelError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "AbortError";
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "NotAllowedError" || name === "PermissionDeniedError";
}

export function unavailableSourceMessage(
  source: "photos" | "camera" | "files" | "paste" | "drop",
  reason: "cancelled" | "denied" | "missing_bytes" | "unavailable",
  detail?: string | null
): string | null {
  if (reason === "cancelled") return null;
  if (detail && detail.trim()) return detail.trim();
  if (reason === "denied") {
    if (source === "camera") {
      return "Camera permission is off. Allow Camera access in Settings or choose from Photos or Files.";
    }
    if (source === "photos") {
      return "Photos permission is off. Allow Photos access in Settings or choose from Files.";
    }
    return "File access was denied. Try choosing the file again.";
  }
  if (reason === "missing_bytes") {
    if (source === "drop") {
      return "Your browser did not expose dropped file bytes. Try choosing from Files or Photos.";
    }
    return "Your browser did not expose file bytes from the clipboard. Choose the file from Files or Photos.";
  }
  if (source === "camera") {
    return "Camera isn't available on this device. Choose from Photos or Files.";
  }
  return "That file could not be read. Try choosing it again from Files or Photos.";
}
