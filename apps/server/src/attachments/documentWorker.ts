/**
 * Reads the text of one PDF or DOCX in a child process of its own (ADR 0064 decision 10).
 *
 * The parent starts this file with no environment, no file access beyond the PDF library, no
 * child processes, no network and a memory and time limit, then pipes the document in. It
 * answers on stdout with two JSON lines: the page count as soon as it is known, then the
 * result. It must stay self-contained: Node also runs it straight from the TypeScript source,
 * so it imports no other file of the hub and uses only types that can be stripped.
 */
import { inflateRawSync } from "node:zlib";

interface WorkerOptions {
  format: "pdf" | "docx";
  /** Where the PDF library is, as a directory URL ending in a slash. */
  pdfLibUrl: string;
  /** The pages to read. Null reads from the first page on. */
  pages: number[] | null;
  maxPages: number;
  maxTextBytes: number;
  maxEntryBytes: number;
}

type FailureReason = "encrypted" | "malformed" | "too_large";

class Refused extends Error {
  readonly reason: FailureReason;
  constructor(reason: FailureReason) {
    super(reason);
    this.reason = reason;
  }
}

const opts = JSON.parse(process.argv[2] ?? "{}") as WorkerOptions;
const say = (line: unknown) =>
  new Promise<void>((resolve) => process.stdout.write(`${JSON.stringify(line)}\n`, () => resolve()));
// The PDF library reports odd files on the console. Nothing about a document may reach a log.
for (const level of ["log", "info", "warn", "error", "debug"] as const) console[level] = () => undefined;
// On a Mac the sandbox refuses every connection. Elsewhere this at least leaves no ready-made way out.
for (const name of ["fetch", "WebSocket", "EventSource", "XMLHttpRequest"]) Reflect.deleteProperty(globalThis, name);

/** Plain text without control characters, trailing blanks or tall gaps. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Fonts without a letter table give private or broken characters: that is not readable text. */
function isReadable(text: string): boolean {
  let seen = 0;
  let broken = 0;
  for (const char of text) {
    if (/\s/.test(char)) continue;
    seen += 1;
    const code = char.codePointAt(0)!;
    if (code === 0xfffd || (code >= 0xe000 && code <= 0xf8ff)) broken += 1;
  }
  return seen > 0 && broken <= seen * 0.3;
}

class TextBudget {
  used = 0;
  take(text: string): boolean {
    this.used += Buffer.byteLength(text);
    return this.used <= opts.maxTextBytes;
  }
}

async function readPdf(bytes: Buffer) {
  const pdfjs = await import(`${opts.pdfLibUrl}legacy/build/pdf.mjs`);
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(bytes),
      verbosity: 0,
      useWorkerFetch: false,
      disableFontFace: true,
      useSystemFonts: false,
      enableXfa: false,
      cMapUrl: `${opts.pdfLibUrl}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${opts.pdfLibUrl}standard_fonts/`
    }).promise;
  } catch (err) {
    throw new Refused((err as Error)?.name === "PasswordException" ? "encrypted" : "malformed");
  }
  const pageCount = doc.numPages as number;
  if (!(pageCount > 0)) throw new Refused("malformed");
  await say({ pageCount });
  const wanted = (opts.pages ?? Array.from({ length: pageCount }, (_, i) => i + 1))
    .filter((page) => page <= pageCount)
    .slice(0, opts.maxPages);
  const budget = new TextBudget();
  const pages: Array<{ page: number; text: string }> = [];
  let broken = 0;
  for (const number of wanted) {
    let text = "";
    try {
      const page = await doc.getPage(number);
      const content = (await page.getTextContent()) as { items: Array<{ str?: string; hasEOL?: boolean }> };
      text = tidy(content.items.map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : "")).join(""));
      page.cleanup();
    } catch {
      // One damaged page does not cost the others.
      broken += 1;
    }
    if (!isReadable(text)) text = "";
    if (!budget.take(text)) break;
    pages.push({ page: number, text });
  }
  if (wanted.length > 0 && broken === wanted.length) throw new Refused("malformed");
  return { pageCount, pages };
}

interface ZipEntry {
  flags: number;
  method: number;
  packed: number;
  size: number;
  offset: number;
}

/** The file list of a ZIP, from its directory at the end. Nothing is unpacked here. */
function listZip(buf: Buffer): Map<string, ZipEntry> {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Refused("malformed");
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const entries = new Map<string, ZipEntry>();
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw new Refused("malformed");
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
    // The same name twice would let two readers see two documents.
    if (entries.has(name)) throw new Refused("malformed");
    entries.set(name, {
      flags: buf.readUInt16LE(at + 8),
      method: buf.readUInt16LE(at + 10),
      packed: buf.readUInt32LE(at + 20),
      size: buf.readUInt32LE(at + 24),
      offset: buf.readUInt32LE(at + 42)
    });
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return entries;
}

/** Unpacks one entry. The limit holds for the real bytes, whatever size the file claims. */
function readEntry(buf: Buffer, entry: ZipEntry): string {
  if (entry.flags & 1) throw new Refused("encrypted");
  if (entry.size > opts.maxEntryBytes) throw new Refused("too_large");
  if (entry.offset + 30 > buf.length || buf.readUInt32LE(entry.offset) !== 0x04034b50) throw new Refused("malformed");
  const start = entry.offset + 30 + buf.readUInt16LE(entry.offset + 26) + buf.readUInt16LE(entry.offset + 28);
  if (start + entry.packed > buf.length) throw new Refused("malformed");
  const packed = buf.subarray(start, start + entry.packed);
  if (entry.method === 0) {
    if (packed.length > opts.maxEntryBytes) throw new Refused("too_large");
    return packed.toString("utf8");
  }
  if (entry.method !== 8) throw new Refused("malformed");
  try {
    return inflateRawSync(packed, { maxOutputLength: opts.maxEntryBytes }).toString("utf8");
  } catch (err) {
    throw new Refused((err as NodeJS.ErrnoException)?.code === "ERR_BUFFER_TOO_LARGE" ? "too_large" : "malformed");
  }
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, name) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? all;
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** Where a tag ends, with `>` inside a quoted attribute skipped. */
function tagEnd(xml: string, from: number): number {
  let quote = "";
  for (let i = from; i < xml.length; i += 1) {
    const char = xml[i]!;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return i;
    }
  }
  throw new Refused("malformed");
}

/** Old text that a tracked move left behind, and the second copy Word keeps for old readers. */
const SKIPPED = new Set(["moveFrom", "Fallback", "pPrChange"]);

/** Words of a WordprocessingML part, one paragraph per line, table cells split with bars. */
function wordText(xml: string): { text: string; pictures: number } {
  // A document type could define entities that grow without end. Word never writes one.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(xml)) throw new Refused("malformed");
  const out: string[] = [];
  let skip = 0;
  let inText = false;
  let cells = 0;
  let pictures = 0;
  let at = 0;
  while (at < xml.length) {
    const open = xml.indexOf("<", at);
    if (open < 0) break;
    if (inText && skip === 0 && open > at) out.push(decodeEntities(xml.slice(at, open)));
    if (xml.startsWith("<!--", open)) {
      const close = xml.indexOf("-->", open);
      if (close < 0) throw new Refused("malformed");
      at = close + 3;
      continue;
    }
    const close = tagEnd(xml, open + 1);
    const tag = xml.slice(open + 1, close);
    at = close + 1;
    const closing = tag[0] === "/";
    const alone = tag.endsWith("/");
    const name = /^\/?(?:[\w.-]+:)?([\w.-]+)/.exec(tag)?.[1] ?? "";
    if (SKIPPED.has(name)) {
      if (!alone) skip += closing ? -1 : 1;
      continue;
    }
    if (skip > 0) continue;
    if (name === "t") inText = !closing && !alone;
    // One with a position only defines where a tab stops.
    else if (name === "tab" && !closing) out.push(/\bpos=/.test(tag) ? "" : "\t");
    else if ((name === "br" || name === "cr") && !closing) out.push("\n");
    else if (name === "noBreakHyphen") out.push("-");
    else if (name === "drawing" && !closing) pictures += 1;
    else if (name === "pict" && !closing) pictures += 1;
    else if (name === "pStyle") {
      const level = /\bval=["']Heading([1-6])["']/.exec(tag)?.[1];
      if (level) out.push(`${"#".repeat(Number(level))} `);
    } else if (name === "numPr" && !closing) out.push("- ");
    else if (name === "p" && (closing || alone)) out.push(cells > 0 ? " " : "\n");
    else if (name === "tc" && !alone) {
      cells += closing ? -1 : 1;
      if (closing) out.push("| ");
    } else if (name === "tr" && closing) out.push("\n");
  }
  return { text: tidy(out.join("").replace(/[ ]*\|[ ]*$/gm, "").replace(/ {2,}/g, " ")), pictures };
}

async function readDocx(bytes: Buffer) {
  const entries = listZip(bytes);
  const main = entries.get("word/document.xml");
  if (!main) throw new Refused("malformed");
  const body = wordText(readEntry(bytes, main));
  const notes: string[] = [];
  for (const [part, title] of [["word/footnotes.xml", "Footnotes"], ["word/endnotes.xml", "Endnotes"]] as const) {
    const entry = entries.get(part);
    const text = entry ? wordText(readEntry(bytes, entry)).text : "";
    if (text) notes.push(`${title}:\n${text}`);
  }
  const text = [body.text, ...notes].filter(Boolean).join("\n\n");
  if (!new TextBudget().take(text)) throw new Refused("too_large");
  /** Word writes empty header and footer parts too. Only one with words or a picture is worth a mention. */
  const holds = (part: RegExp) =>
    [...entries].some(([name, entry]) => {
      if (!part.test(name)) return false;
      const found = wordText(readEntry(bytes, entry));
      return Boolean(found.text) || found.pictures > 0;
    });
  return {
    pageCount: null,
    pages: [{ page: 1, text: isReadable(text) ? text : "" }],
    pictures: body.pictures,
    comments: entries.has("word/comments.xml"),
    headers: holds(/^word\/header\d*\.xml$/),
    footers: holds(/^word\/footer\d*\.xml$/)
  };
}

async function main() {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const bytes = Buffer.concat(chunks);
  chunks.length = 0;
  try {
    const result = opts.format === "pdf" ? await readPdf(bytes) : await readDocx(bytes);
    await say({ ok: true, ...result });
  } catch (err) {
    await say({ ok: false, reason: err instanceof Refused ? err.reason : "malformed" });
  }
  process.exit(0);
}

void main();
