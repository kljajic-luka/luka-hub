import fs from "node:fs/promises";
import { Buffer, isUtf8 } from "node:buffer";
import path from "node:path";
import {
  type AttachmentBlobStatus,
  type AttachmentFileKind,
  type AttachmentSafetyFinding,
  type AttachmentSafetyFindingKind,
  type AttachmentSafetyFindingSeverity,
  type AttachmentSafetyReport,
  type AttachmentSafetyStatus
} from "@luka-ai-hub/core";

export interface SafetyScanInput {
  filename: string;
  declaredMime: string;
  now?: () => number;
}

export interface SafetyScanOutcome {
  rejected: boolean;
  rejectStatus?: 415;
  rejectCode?: "dangerous_file_rejected" | "video_not_supported";
  rejectMessage?: string;
  blobStatus: AttachmentBlobStatus;
  report: AttachmentSafetyReport;
}

const IMAGE_FTYP_BRANDS = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "mif1",
  "msf1",
  "avif",
  "avis"
]);

const VIDEO_FTYP_BRANDS = new Set([
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "mp41",
  "mp42",
  "avc1",
  "m4v ",
  "m4vh",
  "m4vp",
  "qt  ",
  "3gp4",
  "3gp5",
  "3gp6",
  "3g2a",
  "f4v ",
  "dash"
]);

const DANGEROUS_EXTENSIONS = new Set([
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".msi",
  ".pkg",
  ".dmg",
  ".deb",
  ".rpm",
  ".apk",
  ".ipa",
  ".jar",
  ".war",
  ".ear",
  ".appimage",
  ".scr",
  ".com",
  ".pif",
  ".cpl",
  ".sys",
  ".elf"
]);

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".sh",
  ".bash",
  ".zsh",
  ".rb",
  ".go",
  ".rs",
  ".java",
  ".swift",
  ".kt",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cs",
  ".php",
  ".sql",
  ".css",
  ".scss",
  ".html",
  ".htm",
  ".xml",
  ".svg",
  ".yaml",
  ".yml",
  ".json",
  ".toml",
  ".ini",
  ".env"
]);

const TEXT_EXTENSIONS = new Set([".txt", ".md", ".markdown", ".csv", ".tsv", ".log", ".rst", ".tex"]);

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".tif",
  ".tiff",
  ".heic",
  ".heif",
  ".avif"
]);

const ARCHIVE_EXTENSIONS = new Set([".zip", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar"]);

const OOXML_EXTENSIONS = new Set([".docx", ".xlsx", ".pptx"]);

function extOf(filename: string): string {
  return path.extname(filename).toLowerCase();
}

function startsWithBytes(buf: Buffer, bytes: readonly number[]): boolean {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buf[i] !== bytes[i]) return false;
  }
  return true;
}

function asciiSlice(buf: Buffer, start: number, end: number): string {
  if (buf.length < end || start < 0) return "";
  return buf.subarray(start, end).toString("ascii");
}

function looksLikeUtf8Text(buf: Buffer): boolean {
  if (buf.length === 0) return true;
  if (!isUtf8(buf)) return false;
  let badControl = 0;
  for (let i = 0; i < buf.length; i += 1) {
    const b = buf[i]!;
    if (b === 0) return false;
    if (b < 0x20 && b !== 9 && b !== 10 && b !== 13 && b !== 12) {
      badControl += 1;
    }
  }
  return badControl <= Math.max(1, Math.floor(buf.length * 0.005));
}

function hasPeHeader(buf: Buffer, isText: boolean): boolean {
  if (buf.length < 64 || buf[0] !== 0x4d || buf[1] !== 0x5a) return false;
  const peOffset = buf.readUInt32LE(0x3c);
  if (peOffset >= 64 && peOffset + 4 <= buf.length) {
    if (
      buf[peOffset] === 0x50 &&
      buf[peOffset + 1] === 0x45 &&
      buf[peOffset + 2] === 0x00 &&
      buf[peOffset + 3] === 0x00
    ) {
      return true;
    }
  }
  return !isText;
}

interface ZipInspection {
  isZip: boolean;
  entryNames: string[];
  hasEncryptedEntry: boolean;
  truncatedOrIncomplete: boolean;
}

function inspectZipHeaders(buf: Buffer): ZipInspection {
  if (!startsWithBytes(buf, [0x50, 0x4b, 0x03, 0x04]) && !startsWithBytes(buf, [0x50, 0x4b, 0x05, 0x06])) {
    return { isZip: false, entryNames: [], hasEncryptedEntry: false, truncatedOrIncomplete: false };
  }
  const entryNames: string[] = [];
  let hasEncryptedEntry = false;
  let truncatedOrIncomplete = false;

  // Locate EOCD signature near tail (65535 max comment + 22 header)
  let eocdOffset = -1;
  const searchFloor = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= searchFloor; i -= 1) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  let parsedCd = false;
  if (eocdOffset >= 0 && eocdOffset + 22 <= buf.length) {
    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);
    if (totalEntries !== 0xffff && cdOffset !== 0xffffffff && cdOffset < buf.length) {
      parsedCd = true;
      let cursor = cdOffset;
      const maxEntries = Math.min(totalEntries, 100_000);
      if (totalEntries > maxEntries) truncatedOrIncomplete = true;
      for (let idx = 0; idx < maxEntries && cursor + 46 <= buf.length; idx += 1) {
        if (
          buf[cursor] !== 0x50 ||
          buf[cursor + 1] !== 0x4b ||
          buf[cursor + 2] !== 0x01 ||
          buf[cursor + 3] !== 0x02
        ) {
          truncatedOrIncomplete = true;
          break;
        }
        const flags = buf.readUInt16LE(cursor + 8);
        if ((flags & 0x0001) !== 0) hasEncryptedEntry = true;
        const nameLen = buf.readUInt16LE(cursor + 28);
        const extraLen = buf.readUInt16LE(cursor + 30);
        const commentLen = buf.readUInt16LE(cursor + 32);
        if (cursor + 46 + nameLen <= buf.length) {
          entryNames.push(buf.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8"));
        }
        const step = 46 + nameLen + extraLen + commentLen;
        if (step <= 0) {
          truncatedOrIncomplete = true;
          break;
        }
        cursor += step;
      }
      if (entryNames.length < Math.min(totalEntries, maxEntries)) {
        truncatedOrIncomplete = true;
      }
    } else {
      truncatedOrIncomplete = true;
    }
  }

  // Fallback: scan for Central Directory headers directly (handles Zip64 & streaming zips cleanly)
  if (!parsedCd || truncatedOrIncomplete) {
    const seen = new Set(entryNames);
    const cdSig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
    let pos = 0;
    let cdCount = 0;
    while (pos < buf.length && cdCount < 100_000) {
      const idx = buf.indexOf(cdSig, pos);
      if (idx < 0 || idx + 46 > buf.length) break;
      const flags = buf.readUInt16LE(idx + 8);
      const method = buf.readUInt16LE(idx + 10);
      const nameLen = buf.readUInt16LE(idx + 28);
      const extraLen = buf.readUInt16LE(idx + 30);
      const commentLen = buf.readUInt16LE(idx + 32);
      if (
        method <= 99 &&
        nameLen > 0 &&
        nameLen <= 4096 &&
        idx + 46 + nameLen <= buf.length
      ) {
        if ((flags & 0x0001) !== 0) hasEncryptedEntry = true;
        const name = buf.subarray(idx + 46, idx + 46 + nameLen).toString("utf8");
        if (!seen.has(name)) {
          seen.add(name);
          entryNames.push(name);
        }
        pos = idx + 46 + nameLen + extraLen + commentLen;
      } else {
        pos = idx + 4;
      }
      cdCount += 1;
    }
  }

  // Local file header walk if still no CD entries found
  if (entryNames.length === 0) {
    let cursor = 0;
    let count = 0;
    while (cursor + 30 <= buf.length && count < 1024) {
      if (
        buf[cursor] !== 0x50 ||
        buf[cursor + 1] !== 0x4b ||
        buf[cursor + 2] !== 0x03 ||
        buf[cursor + 3] !== 0x04
      ) {
        break;
      }
      const flags = buf.readUInt16LE(cursor + 6);
      if ((flags & 0x0001) !== 0) hasEncryptedEntry = true;
      const compSize = buf.readUInt32LE(cursor + 18);
      const nameLen = buf.readUInt16LE(cursor + 26);
      const extraLen = buf.readUInt16LE(cursor + 28);
      if (cursor + 30 + nameLen <= buf.length) {
        entryNames.push(buf.subarray(cursor + 30, cursor + 30 + nameLen).toString("utf8"));
      }
      if ((flags & 0x0008) !== 0 && compSize === 0) {
        truncatedOrIncomplete = true;
        break;
      }
      const next = cursor + 30 + nameLen + extraLen + compSize;
      if (next <= cursor) break;
      cursor = next;
      count += 1;
    }
  }

  return { isZip: true, entryNames, hasEncryptedEntry, truncatedOrIncomplete };
}

function pdfHasEncryptMarker(buf: Buffer): boolean {
  const targets = [Buffer.from("/Encrypt"), Buffer.from("/#45ncrypt"), Buffer.from("/#65ncrypt")];
  for (const marker of targets) {
    let pos = 0;
    while (pos < buf.length) {
      const idx = buf.indexOf(marker, pos);
      if (idx < 0) break;
      const tailSlice = buf.subarray(idx + marker.length, Math.min(buf.length, idx + marker.length + 48)).toString("latin1");
      if (/^(?:\s+\d+\s+\d+\s+R|\s*<<|\s*\[)/.test(tailSlice)) {
        return true;
      }
      pos = idx + marker.length;
    }
  }
  return false;
}

function hasPdfStructuralTokens(buf: Buffer): boolean {
  return buf.includes(Buffer.from("obj")) || buf.includes(Buffer.from("%%EOF")) || buf.includes(Buffer.from("/Root"));
}

interface SniffedFormat {
  kind: AttachmentFileKind;
  detectedMime: string | null;
  encrypted: boolean;
  rejectReason?: string;
}

function sniffFormat(buf: Buffer, filename: string, isText: boolean): SniffedFormat {
  const ext = extOf(filename);

  // 1. ISO Base Media ftyp (check video brands FIRST so spoofed major brand cannot mask video)
  if (buf.length >= 12 && asciiSlice(buf, 4, 8) === "ftyp") {
    const major = asciiSlice(buf, 8, 12).toLowerCase();
    const rawBoxLen = buf.readUInt32BE(0);
    const boxLen = Math.min(buf.length, Math.max(12, Math.min(rawBoxLen || 64, 128)));
    const brands: string[] = [major];
    for (let off = 16; off + 4 <= boxLen; off += 4) {
      brands.push(asciiSlice(buf, off, off + 4).toLowerCase());
    }
    if (brands.some((b) => VIDEO_FTYP_BRANDS.has(b))) {
      return {
        kind: "video",
        detectedMime: major === "qt  " ? "video/quicktime" : "video/mp4",
        encrypted: false,
        rejectReason: "Disguised video container detected (ISO BMFF video)"
      };
    }
    if (IMAGE_FTYP_BRANDS.has(major)) {
      const mime = major.startsWith("avif") ? "image/avif" : "image/heic";
      return { kind: "image", detectedMime: mime, encrypted: false };
    }
  }

  // 2. Other video containers
  if (startsWithBytes(buf, [0x1a, 0x45, 0xdf, 0xa3])) {
    return {
      kind: "video",
      detectedMime: "video/webm",
      encrypted: false,
      rejectReason: "Disguised WebM/Matroska video detected"
    };
  }
  if (buf.length >= 12 && asciiSlice(buf, 0, 4) === "RIFF" && asciiSlice(buf, 8, 12) === "AVI ") {
    return {
      kind: "video",
      detectedMime: "video/x-msvideo",
      encrypted: false,
      rejectReason: "Disguised AVI video detected"
    };
  }
  if (startsWithBytes(buf, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11])) {
    return {
      kind: "video",
      detectedMime: "video/x-ms-wmv",
      encrypted: false,
      rejectReason: "Disguised ASF/WMV video detected"
    };
  }
  if (startsWithBytes(buf, [0x46, 0x4c, 0x56, 0x01])) {
    return {
      kind: "video",
      detectedMime: "video/x-flv",
      encrypted: false,
      rejectReason: "Disguised FLV video detected"
    };
  }
  if (startsWithBytes(buf, [0x00, 0x00, 0x01, 0xba]) || startsWithBytes(buf, [0x00, 0x00, 0x01, 0xb3])) {
    return {
      kind: "video",
      detectedMime: "video/mpeg",
      encrypted: false,
      rejectReason: "Disguised MPEG video detected"
    };
  }

  // 3. Binary executables & installers
  if (startsWithBytes(buf, [0x7f, 0x45, 0x4c, 0x46])) {
    return {
      kind: "executable",
      detectedMime: "application/x-elf",
      encrypted: false,
      rejectReason: "ELF executable binary rejected"
    };
  }
  if (
    startsWithBytes(buf, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWithBytes(buf, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWithBytes(buf, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(buf, [0xcf, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(buf, [0xca, 0xfe, 0xba, 0xbe]) ||
    startsWithBytes(buf, [0xbe, 0xba, 0xfe, 0xca])
  ) {
    return {
      kind: "executable",
      detectedMime: "application/x-mach-binary",
      encrypted: false,
      rejectReason: "Mach-O or bytecode executable rejected"
    };
  }
  if (hasPeHeader(buf, isText)) {
    return {
      kind: "executable",
      detectedMime: "application/vnd.microsoft.portable-executable",
      encrypted: false,
      rejectReason: "Windows PE/MZ executable rejected"
    };
  }
  if (startsWithBytes(buf, [0x4d, 0x53, 0x43, 0x46]) && !isText) {
    return {
      kind: "executable",
      detectedMime: "application/vnd.ms-cab-compressed",
      encrypted: false,
      rejectReason: "Microsoft CAB installer package rejected"
    };
  }
  if (startsWithBytes(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) && ext === ".msi") {
    return {
      kind: "executable",
      detectedMime: "application/x-msi",
      encrypted: false,
      rejectReason: "Windows MSI installer rejected"
    };
  }
  if (startsWithBytes(buf, [0x78, 0x61, 0x72, 0x21]) && !isText) {
    return {
      kind: "executable",
      detectedMime: "application/x-xar",
      encrypted: false,
      rejectReason: "XAR/macOS package installer rejected"
    };
  }
  if (startsWithBytes(buf, [0xed, 0xab, 0xee, 0xdb])) {
    return {
      kind: "executable",
      detectedMime: "application/x-rpm",
      encrypted: false,
      rejectReason: "RPM installer package rejected"
    };
  }
  if (buf.length >= 20 && asciiSlice(buf, 0, 8) === "!<arch>\n" && !isText) {
    return {
      kind: "executable",
      detectedMime: "application/vnd.debian.binary-package",
      encrypted: false,
      rejectReason: "Debian binary archive package rejected"
    };
  }
  if (
    !isText &&
    (startsWithBytes(buf, [0x65, 0x6e, 0x63, 0x72, 0x63, 0x64, 0x73, 0x61]) ||
      (buf.length >= 512 && asciiSlice(buf, buf.length - 512, buf.length - 508) === "koly"))
  ) {
    return {
      kind: "executable",
      detectedMime: "application/x-apple-diskimage",
      encrypted: false,
      rejectReason: "macOS DMG disk image installer rejected"
    };
  }

  // Word, Excel and PowerPoint put a password-protected file into an OLE container.
  if (
    OOXML_EXTENSIONS.has(ext) &&
    startsWithBytes(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) &&
    buf.includes(Buffer.from("EncryptedPackage", "utf16le"))
  ) {
    return { kind: "ooxml", detectedMime: "application/x-encrypted-ooxml", encrypted: true };
  }

  // Reject dangerous executable/installer extensions even when payload mimics ZIP or benign bytes
  if (DANGEROUS_EXTENSIONS.has(ext)) {
    return {
      kind: "executable",
      detectedMime: "application/octet-stream",
      encrypted: false,
      rejectReason: `Dangerous executable or installer extension (${ext}) rejected`
    };
  }

  // 4. ZIP-based containers (APK/JAR/IPA vs OOXML vs encrypted/plain ZIP)
  const zip = inspectZipHeaders(buf);
  if (zip.isZip) {
    const lowerEntries = zip.entryNames.map((n) => n.toLowerCase());
    if (lowerEntries.includes("androidmanifest.xml") || lowerEntries.includes("classes.dex")) {
      return {
        kind: "executable",
        detectedMime: "application/vnd.android.package-archive",
        encrypted: zip.hasEncryptedEntry,
        rejectReason: "Android APK installer package rejected"
      };
    }
    if (
      lowerEntries.some((n) => n.endsWith(".class")) ||
      lowerEntries.some((n) => n.startsWith("payload/") && n.includes(".app/"))
    ) {
      return {
        kind: "executable",
        detectedMime: "application/java-archive",
        encrypted: zip.hasEncryptedEntry,
        rejectReason: "Executable bundle/JAR/IPA package rejected"
      };
    }
    if (lowerEntries.includes("[content_types].xml")) {
      if (lowerEntries.some((n) => n.startsWith("word/"))) {
        return {
          kind: "ooxml",
          detectedMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          encrypted: zip.hasEncryptedEntry
        };
      }
      if (lowerEntries.some((n) => n.startsWith("xl/"))) {
        return {
          kind: "ooxml",
          detectedMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          encrypted: zip.hasEncryptedEntry
        };
      }
      if (lowerEntries.some((n) => n.startsWith("ppt/"))) {
        return {
          kind: "ooxml",
          detectedMime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          encrypted: zip.hasEncryptedEntry
        };
      }
    }
    if (lowerEntries.includes("encryptedpackage")) {
      return { kind: "ooxml", detectedMime: "application/x-encrypted-ooxml", encrypted: true };
    }
    return { kind: "archive", detectedMime: "application/zip", encrypted: zip.hasEncryptedEntry };
  }

  // 5. Standard raster images
  if (startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: "image", detectedMime: "image/png", encrypted: false };
  }
  if (startsWithBytes(buf, [0xff, 0xd8, 0xff])) {
    return { kind: "image", detectedMime: "image/jpeg", encrypted: false };
  }
  if (!isText && (asciiSlice(buf, 0, 6) === "GIF87a" || asciiSlice(buf, 0, 6) === "GIF89a")) {
    return { kind: "image", detectedMime: "image/gif", encrypted: false };
  }
  if (buf.length >= 12 && asciiSlice(buf, 0, 4) === "RIFF" && asciiSlice(buf, 8, 12) === "WEBP") {
    return { kind: "image", detectedMime: "image/webp", encrypted: false };
  }
  if (
    startsWithBytes(buf, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(buf, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return { kind: "image", detectedMime: "image/tiff", encrypted: false };
  }
  if (startsWithBytes(buf, [0x42, 0x4d]) && !isText) {
    return { kind: "image", detectedMime: "image/bmp", encrypted: false };
  }

  // 6. PDF: must begin with %PDF- header (trimmed leading whitespace) AND not masquerade over code/text files
  const pdfLead = buf.subarray(0, Math.min(128, buf.length)).toString("latin1").trimStart();
  if (
    pdfLead.startsWith("%PDF-") &&
    (ext === ".pdf" || !isText || (!CODE_EXTENSIONS.has(ext) && !TEXT_EXTENSIONS.has(ext) && hasPdfStructuralTokens(buf)))
  ) {
    return { kind: "pdf", detectedMime: "application/pdf", encrypted: pdfHasEncryptMarker(buf) };
  }

  // 7. Other archives
  if (startsWithBytes(buf, [0x1f, 0x8b, 0x08])) {
    return { kind: "archive", detectedMime: "application/gzip", encrypted: false };
  }
  if (startsWithBytes(buf, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return { kind: "archive", detectedMime: "application/x-7z-compressed", encrypted: false };
  }
  if (startsWithBytes(buf, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) {
    return { kind: "archive", detectedMime: "application/vnd.rar", encrypted: false };
  }
  if (startsWithBytes(buf, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) {
    return { kind: "archive", detectedMime: "application/x-xz", encrypted: false };
  }
  if (startsWithBytes(buf, [0x42, 0x5a, 0x68]) && !isText) {
    return { kind: "archive", detectedMime: "application/x-bzip2", encrypted: false };
  }
  if (!isText && buf.length >= 265 && asciiSlice(buf, 257, 262) === "ustar") {
    return { kind: "archive", detectedMime: "application/x-tar", encrypted: false };
  }

  // 8. UTF-8 text or code
  if (isText) {
    const trimmed = buf.subarray(0, Math.min(256, buf.length)).toString("utf8").trimStart();
    if (CODE_EXTENSIONS.has(ext) || trimmed.startsWith("#!")) {
      return { kind: "code", detectedMime: "text/plain", encrypted: false };
    }
    return { kind: "text", detectedMime: "text/plain", encrypted: false };
  }

  return { kind: "binary", detectedMime: "application/octet-stream", encrypted: false };
}

interface TextSecretRule {
  kind: AttachmentSafetyFindingKind;
  severity: Exclude<AttachmentSafetyFindingSeverity, "info">;
  title: string;
  detail: string;
  re: RegExp;
}

const SECRET_NAME_PART =
  "(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|signing[_-]?key|db_pass|auth[_-]?header)";

// All regexes use bounded/non-overlapping quantifiers or deterministic anchors to stay linear on <= 50 MiB payloads.
const TEXT_SECRET_RULES: TextSecretRule[] = [
  {
    kind: "private_key",
    severity: "block",
    title: "Private key block detected",
    detail: "Contains a PEM private key header/block. Redact before sharing.",
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g
  },
  {
    kind: "api_credential",
    severity: "block",
    title: "API credential detected",
    detail: "Matches a known cloud or LLM API key prefix.",
    re: /\bsk-ant-[\w-]{20,}|\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9_-]{30,}|\bgithub_pat_\w{40,}|\bAIza[\w-]{30,}|\bxai-[A-Za-z0-9_-]{20,}|(?<![A-Z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])|\bxox[abeoprs]-[A-Za-z0-9-]{10,}|\b(?:sk|rk)_live_[A-Za-z0-9_-]{20,}/g
  },
  {
    kind: "auth_token",
    severity: "block",
    title: "Authorization credential detected",
    detail: "Contains a Bearer/Basic token or URL with embedded credentials.",
    re: /\b(?:Bearer|Basic)[ \t]+([A-Za-z0-9._~+/=-]{10,})|\b[a-z][a-z0-9+.-]*:\/\/([^\s/:@]+:[^\s/@]{3,})@/gi
  },
  {
    kind: "generic_secret_assignment",
    severity: "block",
    title: "Secret assignment detected",
    detail: "Assigns a non-placeholder value to a secret, password, or key variable.",
    re: new RegExp(
      String.raw`(?:^|[^A-Za-z0-9_.-])[A-Za-z0-9_.-]{0,64}${SECRET_NAME_PART}[A-Za-z0-9_.-]{0,64}[ \t]{0,16}[:=][ \t]{0,16}(?:"([^"\r\n]{6,512})"|'([^'\r\n]{6,512})'|([^\s"',;\r\n]{6,512}))`,
      "gi"
    )
  },
  {
    kind: "generic_secret_assignment",
    severity: "block",
    title: "Secret assignment detected",
    detail: "Assigns a non-placeholder value to a secret, password, or key field in structured JSON.",
    re: new RegExp(
      String.raw`"[A-Za-z0-9_.-]{0,64}${SECRET_NAME_PART}[A-Za-z0-9_.-]{0,64}"[ \t]{0,16}:[ \t]{0,16}"([^"\r\n]{6,512})"`,
      "gi"
    )
  },
  {
    kind: "jwt_token",
    severity: "warn",
    title: "Possible JWT token",
    detail: "Matches a three-part base64url JWT shape; approve if non-sensitive or redact.",
    re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g
  },
  {
    kind: "uncertain_high_entropy",
    severity: "warn",
    title: "Uncertain high-entropy string",
    detail: "Long random-looking hex or alphanumeric token; review before approving.",
    re: /(?:^|[^A-Za-z0-9+/_-])([A-Fa-f0-9]{32,}|[A-Za-z0-9+/_-]{40,}={0,2})(?![A-Za-z0-9+/_-])/g
  }
];

interface SecretSpan {
  start: number;
  end: number;
  kind: AttachmentSafetyFindingKind;
  severity: Exclude<AttachmentSafetyFindingSeverity, "info">;
  title: string;
  detail: string;
  line: number;
}

const REDACTION_MARKER_ONLY_RE = /^\[REDACTED:[a-z0-9_]+\]$/i;
const DUMMY_PLACEHOLDER_ONLY_RE = /^(?:changeme|placeholder|dummy|<[^>]{1,64}>|[x*._-]{4,}|example|your[_-]?api[_-]?key)$/i;

function isPlaceholderSecret(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return true;
  if (REDACTION_MARKER_ONLY_RE.test(trimmed)) return true;
  if (DUMMY_PLACEHOLDER_ONLY_RE.test(trimmed)) return true;
  return false;
}

function hasMixedHighEntropyClasses(token: string): boolean {
  if (/^[A-Fa-f0-9]{32,}$/.test(token)) return true;
  let hasLower = false;
  let hasUpper = false;
  let hasDigit = false;
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    if (code >= 97 && code <= 122) hasLower = true;
    else if (code >= 65 && code <= 90) hasUpper = true;
    else if (code >= 48 && code <= 57) hasDigit = true;
    if (hasLower && hasUpper && hasDigit) return true;
  }
  return false;
}

/**
 * Text read from a picture has wrong letters: "SK-ant" for "sk-ant", a space after a dash, one
 * dash for two. These rules know the same keys in that shape.
 */
const PICTURE_SECRET_RULES: TextSecretRule[] = [
  ...TEXT_SECRET_RULES.map((rule) => (rule.re.flags.includes("i") ? rule : { ...rule, re: new RegExp(rule.re.source, `${rule.re.flags}i`) })),
  {
    ...TEXT_SECRET_RULES[0]!,
    re: /\bBEGIN[ ]?[A-Z0-9 ]{0,24}PRIVATE[ ]?KEY[\s\S]*?(?:\bEND[ ]?[A-Z0-9 ]{0,24}PRIVATE[ ]?KEY|$)/gi
  },
  {
    ...TEXT_SECRET_RULES[1]!,
    re: /\bsk[ ]?[-\u2010-\u2015_][ ]?(?:ant|proj|live|test|svcacct)[ ]?[-\u2010-\u2015_][ ]?[\w\u2010-\u2015-]{8,}|\bgh[pousr][ ]?_[ ]?\w{16,}|\bgithub[ ]?_[ ]?pat[ ]?_[ ]?\w{16,}/gi
  }
];

function findTextSecretSpans(text: string, rules: readonly TextSecretRule[] = TEXT_SECRET_RULES): SecretSpan[] {
  const rawSpans: Array<Omit<SecretSpan, "line">> = [];

  for (const rule of rules) {
    const re = new RegExp(rule.re.source, rule.re.flags);
    for (const match of text.matchAll(re)) {
      const full = match[0];
      if (!full) continue;
      let target = full;
      let start = match.index ?? 0;

      if (rule.kind === "generic_secret_assignment") {
        const val = match[1] ?? match[2] ?? match[3];
        if (!val || isPlaceholderSecret(val)) continue;
        const innerOffset = full.lastIndexOf(val);
        if (innerOffset < 0) continue;
        start += innerOffset;
        target = val;
      } else if (rule.kind === "auth_token") {
        const bearerVal = match[1];
        const urlCred = match[2];
        const val = bearerVal ?? urlCred;
        if (!val || isPlaceholderSecret(val)) continue;
        const innerOffset = full.lastIndexOf(val);
        if (innerOffset < 0) continue;
        start += innerOffset;
        target = val;
      } else if (rule.kind === "uncertain_high_entropy") {
        const token = match[1];
        if (!token || !hasMixedHighEntropyClasses(token) || REDACTION_MARKER_ONLY_RE.test(token)) {
          continue;
        }
        const innerOffset = full.lastIndexOf(token);
        if (innerOffset < 0) continue;
        start += innerOffset;
        target = token;
      }

      const end = start + target.length;
      if (end > start) {
        rawSpans.push({
          start,
          end,
          kind: rule.kind,
          severity: rule.severity,
          title: rule.title,
          detail: rule.detail
        });
      }
    }
  }

  if (rawSpans.length === 0) return [];

  // O(M log M) interval merge preserving widest span and highest severity (never drops outer matches)
  rawSpans.sort((a, b) => (a.start !== b.start ? a.start - b.start : b.end - a.end));
  const merged: Array<Omit<SecretSpan, "line">> = [rawSpans[0]!];
  for (let i = 1; i < rawSpans.length; i += 1) {
    const cur = rawSpans[i]!;
    const prev = merged[merged.length - 1]!;
    if (cur.start < prev.end) {
      if (cur.end > prev.end) {
        prev.end = cur.end;
      }
      if (cur.severity === "block" && prev.severity !== "block") {
        prev.severity = "block";
        prev.kind = cur.kind;
        prev.title = cur.title;
        prev.detail = cur.detail;
      } else if (prev.kind === "api_credential" && cur.kind === "auth_token") {
        prev.kind = cur.kind;
        prev.title = cur.title;
        prev.detail = cur.detail;
      }
    } else {
      merged.push({ ...cur });
    }
  }

  // O(N) single-pass line numbering with O(1) memory (no huge lineStarts array)
  let currentLine = 1;
  let lastOffset = 0;
  return merged.map((span) => {
    for (let j = lastOffset; j < span.start; j += 1) {
      if (text.charCodeAt(j) === 10) currentLine += 1;
    }
    lastOffset = span.start;
    return { ...span, line: currentLine };
  });
}

function replaceSpans(text: string, spans: readonly SecretSpan[]): string {
  let out = "";
  let cursor = 0;
  for (const span of spans) {
    out += `${text.slice(cursor, span.start)}[REDACTED:${span.kind}]`;
    cursor = span.end;
  }
  return out + text.slice(cursor);
}

/**
 * Replaces everything in extracted document text that looks like a secret, with the rules
 * uploads are checked by. Text that still looks like one after three passes is dropped whole.
 */
export function maskSecretsInText(text: string): { text: string; count: number } {
  return maskWith(text, TEXT_SECRET_RULES);
}

function maskWith(text: string, rules: readonly TextSecretRule[]): { text: string; count: number } {
  let out = text;
  let count = 0;
  for (let pass = 0; pass < 3; pass += 1) {
    const spans = findTextSecretSpans(out, rules);
    if (spans.length === 0) return { text: out, count };
    count += spans.length;
    out = replaceSpans(out, spans);
  }
  return findTextSecretSpans(out, rules).length === 0 ? { text: out, count } : { text: "[REDACTED:page]", count };
}

/**
 * The same for text read from a picture. A long key is often broken over two lines of a
 * screen, so a line that is one unbroken string right after a key goes with it.
 */
export function maskSecretsInPictureText(text: string): { text: string; count: number } {
  const { text: masked, count } = maskWith(text, PICTURE_SECRET_RULES);
  return { text: masked.replace(/(\[REDACTED:[a-z_]+\])(?:[ ]*\n[ ]*(?=\S*\d)[A-Za-z0-9+/_=-]{8,}(?=[ ]*(?:\n|$)))+/g, "$1"), count };
}

function groupSpansToFindings(spans: SecretSpan[]): AttachmentSafetyFinding[] {
  const grouped = new Map<
    string,
    {
      kind: AttachmentSafetyFindingKind;
      severity: AttachmentSafetyFindingSeverity;
      title: string;
      detail: string;
      count: number;
      lineNumbers: Set<number>;
    }
  >();

  for (const s of spans) {
    const key = `${s.kind}:${s.severity}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        kind: s.kind,
        severity: s.severity,
        title: s.title,
        detail: s.detail,
        count: 0,
        lineNumbers: new Set()
      };
      grouped.set(key, entry);
    }
    entry.count += 1;
    if (entry.lineNumbers.size < 8) {
      entry.lineNumbers.add(s.line);
    }
  }

  return Array.from(grouped.values()).map((entry) => ({
    kind: entry.kind,
    severity: entry.severity,
    title: entry.title,
    detail: entry.detail,
    count: entry.count,
    lineNumbers: Array.from(entry.lineNumbers).sort((a, b) => a - b)
  }));
}

function checkExtensionMismatch(filename: string, sniffed: SniffedFormat): AttachmentSafetyFinding | null {
  const ext = extOf(filename);
  if (!ext) return null;

  if (IMAGE_EXTENSIONS.has(ext) && sniffed.kind !== "image") {
    return {
      kind: "extension_mismatch",
      severity: "warn",
      title: "File extension disagrees with detected content",
      detail: `Filename ends with ${ext} (image) but content sniffed as ${sniffed.detectedMime ?? sniffed.kind}.`
    };
  }
  if (ext === ".pdf" && sniffed.kind !== "pdf") {
    return {
      kind: "extension_mismatch",
      severity: "warn",
      title: "File extension disagrees with detected content",
      detail: `Filename ends with .pdf but content sniffed as ${sniffed.detectedMime ?? sniffed.kind}.`
    };
  }
  if (OOXML_EXTENSIONS.has(ext) && sniffed.kind !== "ooxml" && sniffed.kind !== "archive") {
    return {
      kind: "extension_mismatch",
      severity: "warn",
      title: "File extension disagrees with detected content",
      detail: `Filename ends with ${ext} but content sniffed as ${sniffed.detectedMime ?? sniffed.kind}.`
    };
  }
  if (ARCHIVE_EXTENSIONS.has(ext) && sniffed.kind !== "archive" && sniffed.kind !== "ooxml") {
    return {
      kind: "extension_mismatch",
      severity: "warn",
      title: "File extension disagrees with detected content",
      detail: `Filename ends with ${ext} but content sniffed as ${sniffed.detectedMime ?? sniffed.kind}.`
    };
  }
  if ((CODE_EXTENSIONS.has(ext) || TEXT_EXTENSIONS.has(ext)) && sniffed.kind !== "code" && sniffed.kind !== "text") {
    return {
      kind: "extension_mismatch",
      severity: "warn",
      title: "Text/code extension disagrees with binary content",
      detail: `Filename ends with ${ext} (text/code) but content sniffed as ${sniffed.detectedMime ?? sniffed.kind}.`
    };
  }
  return null;
}

export function scanAttachmentBuffer(buf: Buffer, input: SafetyScanInput): SafetyScanOutcome {
  const nowIso = new Date((input.now ?? (() => Date.now()))()).toISOString();
  const isText = looksLikeUtf8Text(buf);
  const sniffed = sniffFormat(buf, input.filename, isText);
  const findings: AttachmentSafetyFinding[] = [];
  const blindSpots: string[] = [];

  if (sniffed.kind === "video") {
    findings.push({
      kind: "disguised_video",
      severity: "block",
      title: "Unsupported video file detected",
      detail: sniffed.rejectReason ?? "Video content is not supported."
    });
    return {
      rejected: true,
      rejectStatus: 415,
      rejectCode: "video_not_supported",
      rejectMessage: sniffed.rejectReason ?? "Video attachments are not supported",
      blobStatus: "deleted",
      report: {
        scannedAt: nowIso,
        detectedMime: sniffed.detectedMime,
        detectedKind: "video",
        declaredMime: input.declaredMime,
        extensionMismatch: true,
        status: "blocked",
        findings,
        blindSpots,
        canRedact: false,
        canApproveWarning: false,
        redactedAttachmentId: null,
        reviewerDecision: null,
        reviewedAt: null
      }
    };
  }

  if (sniffed.kind === "executable") {
    findings.push({
      kind: "dangerous_file",
      severity: "block",
      title: "Executable or installer rejected",
      detail: sniffed.rejectReason ?? "Executable binaries and installers cannot be attached."
    });
    return {
      rejected: true,
      rejectStatus: 415,
      rejectCode: "dangerous_file_rejected",
      rejectMessage: sniffed.rejectReason ?? "Dangerous executable or installer file rejected",
      blobStatus: "deleted",
      report: {
        scannedAt: nowIso,
        detectedMime: sniffed.detectedMime,
        detectedKind: "executable",
        declaredMime: input.declaredMime,
        extensionMismatch: true,
        status: "blocked",
        findings,
        blindSpots,
        canRedact: false,
        canApproveWarning: false,
        redactedAttachmentId: null,
        reviewerDecision: null,
        reviewedAt: null
      }
    };
  }

  const mismatchFinding = checkExtensionMismatch(input.filename, sniffed);
  if (mismatchFinding) {
    findings.push(mismatchFinding);
  }

  if (sniffed.encrypted) {
    const msg =
      "File appears encrypted or password-protected; secret scanning and text extraction cannot inspect encrypted contents.";
    blindSpots.push(msg);
    findings.push({
      kind: "encrypted_blind_spot",
      severity: "info",
      title: "Encrypted content blind spot",
      detail: msg
    });
  }

  if (sniffed.kind === "image") {
    const msg =
      "The text in a picture is checked for secrets when this Mac reads it for a message. Small or unclear text can be missed, and the picture itself is not changed.";
    blindSpots.push(msg);
    findings.push({
      kind: "image_blind_spot",
      severity: "info",
      title: "Text in a picture can be missed",
      detail: msg
    });
  } else if (sniffed.kind === "archive") {
    const msg = "Archive entries are kept opaque and not extracted or secret-scanned.";
    blindSpots.push(msg);
    findings.push({
      kind: "archive_blind_spot",
      severity: "info",
      title: "Opaque archive blind spot",
      detail: msg
    });
  } else if (sniffed.kind === "pdf") {
    const msg = "The text of a PDF is checked for secrets when it is read for a message. Pictures and scans in it are not.";
    blindSpots.push(msg);
    findings.push({
      kind: "pdf_blind_spot",
      severity: "info",
      title: "PDF pictures and scans blind spot",
      detail: msg
    });
  } else if (sniffed.kind === "ooxml") {
    const msg = "The text of a Word document is checked for secrets when it is read for a message. Its pictures and other Office files are not.";
    blindSpots.push(msg);
    findings.push({
      kind: "ooxml_blind_spot",
      severity: "info",
      title: "Office pictures and sheets blind spot",
      detail: msg
    });
  } else if (sniffed.kind === "binary") {
    const msg = "Opaque binary format cannot be text-decoded or secret-scanned reliably.";
    blindSpots.push(msg);
    findings.push({
      kind: "binary_blind_spot",
      severity: "info",
      title: "Opaque binary blind spot",
      detail: msg
    });
  } else if (sniffed.kind === "text" || sniffed.kind === "code") {
    const text = buf.toString("utf8");
    const spans = findTextSecretSpans(text);
    findings.push(...groupSpansToFindings(spans));
  }

  const hasBlock = findings.some((f) => f.severity === "block");
  const hasWarn = findings.some((f) => f.severity === "warn");

  let status: AttachmentSafetyStatus = "clean";
  let blobStatus: AttachmentBlobStatus = "ready";
  if (hasBlock) {
    status = "blocked";
    blobStatus = "blocked";
  } else if (hasWarn) {
    status = "warning";
    blobStatus = "quarantined";
  }

  const hasTextSecrets = findings.some(
    (f) =>
      f.kind === "private_key" ||
      f.kind === "api_credential" ||
      f.kind === "auth_token" ||
      f.kind === "generic_secret_assignment" ||
      f.kind === "jwt_token" ||
      f.kind === "uncertain_high_entropy"
  );

  return {
    rejected: false,
    blobStatus,
    report: {
      scannedAt: nowIso,
      detectedMime: sniffed.detectedMime,
      detectedKind: sniffed.kind,
      declaredMime: input.declaredMime,
      extensionMismatch: Boolean(mismatchFinding),
      status,
      findings,
      blindSpots,
      canRedact: (sniffed.kind === "text" || sniffed.kind === "code") && hasTextSecrets,
      canApproveWarning: blobStatus === "quarantined" && hasWarn && !hasBlock,
      redactedAttachmentId: null,
      reviewerDecision: null,
      reviewedAt: null
    }
  };
}

export async function scanAttachmentFile(
  filePath: string,
  input: SafetyScanInput
): Promise<SafetyScanOutcome> {
  const buf = await fs.readFile(filePath);
  return scanAttachmentBuffer(buf, input);
}

export function redactAttachmentBuffer(
  buf: Buffer,
  input: SafetyScanInput
): { redactedBuffer: Buffer; report: AttachmentSafetyReport } {
  const isText = looksLikeUtf8Text(buf);
  const sniffed = sniffFormat(buf, input.filename, isText);
  if (sniffed.kind !== "text" && sniffed.kind !== "code") {
    throw new Error("Only UTF-8 text or code attachments support automated secret redaction");
  }
  const text = buf.toString("utf8");
  const spans = findTextSecretSpans(text);
  if (spans.length === 0) {
    throw new Error("No redactable secret patterns found in attachment");
  }

  const redactedBuffer = Buffer.from(replaceSpans(text, spans), "utf8");
  const verification = scanAttachmentBuffer(redactedBuffer, input);
  const remainingSecrets = verification.report.findings.some(
    (f) =>
      f.severity === "block" ||
      f.kind === "jwt_token" ||
      f.kind === "uncertain_high_entropy"
  );
  if (remainingSecrets) {
    throw new Error("Redacted attachment failed secondary secret verification scan");
  }

  const finalReport: AttachmentSafetyReport = {
    ...verification.report,
    status: "redacted",
    canRedact: false,
    canApproveWarning: false
  };

  return { redactedBuffer, report: finalReport };
}
