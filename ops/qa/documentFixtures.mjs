/* global Buffer */
/**
 * Small real documents for tests and browser checks (PR 11 / ADR 0064): PDFs with numbered
 * pages, scans, a password, and DOCX files. Everything is built here, nothing is copied from
 * a real file.
 */
import { createHash, randomBytes } from "node:crypto";
import { crc32, deflateRawSync, deflateSync } from "node:zlib";

const PASSWORD_PAD = Buffer.from(
  "28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a",
  "hex"
);

function rc4(key, data) {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i += 1) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n += 1) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

const md5 = (...parts) => createHash("md5").update(Buffer.concat(parts)).digest();
const padded = (password) => Buffer.concat([Buffer.from(password, "latin1"), PASSWORD_PAD]).subarray(0, 32);

/** The standard 40-bit PDF password scheme: old, and every reader knows it. */
function encryption(password, id) {
  const owner = rc4(md5(padded(password)).subarray(0, 5), padded(password));
  const permissions = Buffer.alloc(4);
  permissions.writeInt32LE(-44);
  const key = md5(padded(password), owner, permissions, id).subarray(0, 5);
  const user = rc4(key, PASSWORD_PAD);
  return {
    dict: `<< /Filter /Standard /V 1 /R 2 /O <${owner.toString("hex")}> /U <${user.toString("hex")}> /P -44 >>`,
    seal: (number, data) =>
      rc4(md5(key, Buffer.from([number & 255, (number >> 8) & 255, (number >> 16) & 255, 0, 0])).subarray(0, 10), data)
  };
}

/** Text that always fits on the page: readers leave out what is drawn outside it. */
function textStream(text) {
  const lines = text.split("\n");
  const leading = Math.min(14, 740 / lines.length);
  const size = Math.min(11, leading * 0.8);
  return `BT /F1 ${size.toFixed(3)} Tf ${leading.toFixed(3)} TL 56 790 Td ${lines.map((line) => `${literal(line)} Tj T*`).join("\n")} ET`;
}

const literal = (line) => `(${line.replace(/([\\()])/g, "\\$1")})`;

/**
 * A PDF with one entry per page: a string (its lines become text), `{ scan: true }` for a page
 * that is only a picture, or `{ content: Buffer }` for a raw content stream.
 */
export function makePdf(pages, { password = null } = {}) {
  const id = randomBytes(16);
  const lock = password === null ? null : encryption(password, id);
  const objects = [];
  const add = (body) => objects.push(body);
  const stream = (number, dict, data) => {
    const packed = deflateSync(data);
    const bytes = lock ? lock.seal(number, packed) : packed;
    return Buffer.concat([
      Buffer.from(`<< ${dict} /Filter /FlateDecode /Length ${bytes.length} >>\nstream\n`),
      bytes,
      Buffer.from("\nendstream")
    ]);
  };
  const kids = pages.map((_, i) => `${4 + i * 3} 0 R`).join(" ");
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  pages.forEach((page, i) => {
    const number = 4 + i * 3;
    const scan = typeof page === "object" && page.scan;
    const content =
      typeof page === "string"
        ? Buffer.from(textStream(page), "latin1")
        : scan
          ? Buffer.from("q 500 0 0 700 50 70 cm /Im1 Do Q")
          : page.content;
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${number + 1} 0 R /Resources << /Font << /F1 3 0 R >>${
        scan ? ` /XObject << /Im1 ${number + 2} 0 R >>` : ""
      } >> >>`
    );
    add(stream(number + 1, "", content));
    add(
      scan
        ? stream(number + 2, "/Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 8", Buffer.alloc(4096, 200))
        : "null"
    );
  });
  if (lock) add(lock.dict);

  const chunks = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets = [];
  let length = chunks[0].length;
  const push = (part) => {
    const buf = Buffer.isBuffer(part) ? part : Buffer.from(part, "latin1");
    chunks.push(buf);
    length += buf.length;
  };
  objects.forEach((body, i) => {
    offsets.push(length);
    push(`${i + 1} 0 obj\n`);
    push(body);
    push("\nendobj\n");
  });
  const xref = length;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets) push(`${String(offset).padStart(10, "0")} 00000 n \n`);
  push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /ID [<${id.toString("hex")}> <${id.toString("hex")}>]${
      lock ? ` /Encrypt ${objects.length} 0 R` : ""
    } >>\nstartxref\n${xref}\n%%EOF\n`
  );
  return Buffer.concat(chunks);
}

/** A ZIP file. `entries` is `[name, data, { size }]`; `size` lies about the unpacked size. */
export function makeZip(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, raw, opts = {}] of entries) {
    const data = Buffer.from(raw);
    const packed = deflateRawSync(data, { level: 9 });
    const title = Buffer.from(name);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(opts.encrypted ? 1 : 0, 2);
    common.writeUInt16LE(8, 4);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(opts.size ?? data.length, 18);
    common.writeUInt16LE(title.length, 22);
    const head = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), common, title, packed]);
    const entry = Buffer.alloc(46);
    entry.write("PK\x01\x02", "latin1");
    entry.writeUInt16LE(20, 4);
    common.copy(entry, 6, 0, 24);
    entry.writeUInt32LE(offset, 42);
    local.push(head);
    central.push(entry, title);
    offset += head.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';

export const docxParagraph = (text, style) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")}</w:t></w:r></w:p>`;

/** A DOCX from the XML inside `<w:body>`. */
export function makeDocx(body, extraEntries = []) {
  return makeZip([
    ["[Content_Types].xml", CONTENT_TYPES],
    [
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:body>${body}</w:body></w:document>`
    ],
    ...extraEntries
  ]);
}
