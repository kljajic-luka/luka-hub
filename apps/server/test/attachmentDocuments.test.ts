import { execFile } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { ATTACHMENT_INLINE_TEXT_MAX_BYTES, formatPreparedAttachmentBody, type AttachmentSendPreview } from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import { docxParagraph, makeDocx, makePdf, makeZip } from "../../../ops/qa/documentFixtures.mjs";
import { DOCUMENT_LIMITS, DocumentReader, documentPlan, runDocumentWorker, type DocumentText } from "../src/attachments/documents.js";
import { isolatedNode } from "../src/attachments/isolated.js";
import { maskSecretsInText } from "../src/attachments/safety.js";
import { layOutDocument } from "../src/attachments/send.js";
import { receiptsOf, startServer } from "./helpers/attachmentHub.js";

const PDF = { mimeType: "application/pdf" };
const DOCX = { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
const fivePages = () => makePdf(["alpha one\nalpha two", "bravo one", "charlie one", "delta one\ndelta two", "echo one"]);
const longPage = (word: string, kb: number) => Array.from({ length: kb * 16 }, (_, i) => `${word} line ${String(i).padStart(5, "0")} with some readable words in it here`).join("\n");

type Server = Awaited<ReturnType<typeof startServer>>;
type Item = { attachmentId: string; selection?: Record<string, unknown> };

async function previewOf(s: Server, items: Item[], agent = "claude"): Promise<AttachmentSendPreview> {
  const res = await s.request("/api/attachments/preview", { workspaceId: s.ws1.id, threadId: s.t1.id, agent, prompt: "read it", attachments: items });
  expect(res.status).toBe(200);
  return (await res.json()) as AttachmentSendPreview;
}
const derivedFiles = async (s: Server) => fs.readdir(path.join(s.hubDir, ".hub", "attachments", "derived"));
const storage = async (s: Server) => (await (await fetch(`${s.baseUrl}/api/attachments/storage`)).json()) as { derivedBytes: number; usedBytes: number; originalBytes: number };

/** One document in a file of its own, read by the real child process. */
async function read(bytes: Buffer, format: "pdf" | "docx", limits: Partial<typeof DOCUMENT_LIMITS> = {}, pages: number[] | null = null) {
  const dir = await fs.mkdtemp(path.join(process.env.TMPDIR ?? "/tmp", "luka-doc-"));
  const file = path.join(dir, "file");
  await fs.writeFile(file, bytes);
  try {
    return await runDocumentWorker({ format, file, pages, limits: { ...DOCUMENT_LIMITS, ...limits } });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

describe("reading documents in the child process (PR 11)", () => {
  it("reads PDF pages in order, and keeps a page without text as an empty one", async () => {
    const answer = await read(makePdf(["first (page)", { scan: true }, "third \\ page"]), "pdf");
    expect(answer).toEqual({
      ok: true,
      pageCount: 3,
      pages: [{ page: 1, text: "first (page)" }, { page: 2, text: "" }, { page: 3, text: "third \\ page" }]
    });
  });

  it("reads only the asked pages", async () => {
    const answer = await read(fivePages(), "pdf", {}, [2, 4, 9]);
    expect(answer).toMatchObject({ ok: true, pageCount: 5, pages: [{ page: 2, text: "bravo one" }, { page: 4, text: "delta one\ndelta two" }] });
  });

  it("tells a locked PDF from a damaged one", async () => {
    expect(await read(makePdf(["hidden"], { password: "pw" }), "pdf")).toMatchObject({ ok: false, failure: "encrypted" });
    expect(await read(Buffer.from("%PDF-1.7\nnothing here makes sense"), "pdf")).toMatchObject({ ok: false, failure: "malformed" });
    // Locked against editing only: anyone can open it, so it reads.
    expect(await read(makePdf(["open to all"], { password: "" }), "pdf")).toMatchObject({ ok: true, pages: [{ text: "open to all" }] });
  });

  it("reads DOCX headings, lists, tables and notes, and leaves out deleted and moved text", async () => {
    const body = [
      docxParagraph("Plan & scope", "Heading1"),
      '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs><w:numPr/></w:pPr><w:r><w:t>first</w:t><w:tab/><w:t>step</w:t></w:r></w:p>',
      `<w:tbl><w:tr><w:tc>${docxParagraph("a1")}</w:tc><w:tc>${docxParagraph("b1")}</w:tc></w:tr></w:tbl>`,
      "<w:p><w:del><w:r><w:delText>deleted</w:delText></w:r></w:del><w:moveFrom><w:r><w:t>moved away</w:t></w:r></w:moveFrom><w:ins><w:r><w:t>kept 1 &lt; 2 &#x41;</w:t></w:r></w:ins><w:r><w:drawing/></w:r></w:p>"
    ].join("");
    const bytes = makeDocx(body, [["word/footnotes.xml", `<w:footnotes>${docxParagraph("a note")}</w:footnotes>`], ["word/comments.xml", "<w:comments/>"]]);
    expect(await read(bytes, "docx")).toEqual({
      ok: true,
      pageCount: null,
      pages: [{ page: 1, text: "# Plan & scope\n- first\tstep\na1 | b1\nkept 1 < 2 A\n\nFootnotes:\na note" }],
      pictures: 1,
      comments: true,
      headers: false,
      footers: false
    });
  });

  it.each([
    ["a zip bomb", () => makeDocx(" ".repeat(40 * 1024 * 1024)), "too_large"],
    ["a zip bomb that lies about its size", () => makeZip([["word/document.xml", " ".repeat(40 * 1024 * 1024), { size: 100 }]]), "too_large"],
    ["a locked entry", () => makeZip([["word/document.xml", "x", { encrypted: true }]]), "encrypted"],
    ["entities of its own", () => makeZip([["word/document.xml", '<!DOCTYPE x [<!ENTITY a "aaaa">]><w:p><w:r><w:t>&a;</w:t></w:r></w:p>']]), "malformed"],
    ["the same part twice", () => makeZip([["word/document.xml", "<w:p/>"], ["word/document.xml", "<w:p/>"]]), "malformed"],
    ["no document part", () => makeZip([["word/other.xml", "<w:p/>"]]), "malformed"],
    ["a cut file", () => makeDocx(docxParagraph("x")).subarray(0, 300), "malformed"]
  ])("refuses a DOCX with %s", async (_what, bytes, failure) => {
    expect(await read(bytes(), "docx")).toMatchObject({ ok: false, failure });
  });

  it("stops at the time, memory, text and page limits", async () => {
    const many = makePdf(Array.from({ length: 30 }, (_, i) => `page ${i + 1} text`));
    expect(await read(many, "pdf", { timeoutMs: 1 })).toMatchObject({ ok: false, failure: "too_heavy" });
    const capped = await read(many, "pdf", { maxPages: 4 });
    expect(capped).toMatchObject({ ok: true, pageCount: 30 });
    expect(capped.ok && capped.pages.map((p) => p.page)).toEqual([1, 2, 3, 4]);
    const short = await read(many, "pdf", { maxTextBytes: 40 });
    expect(short.ok && short.pages.length).toBeLessThan(5);
    const bomb = makePdf([{ content: Buffer.alloc(300 * 1024 * 1024, "BT (a) Tj ET ") }]);
    expect(await read(bomb, "pdf", { maxRssBytes: 250 * 1024 * 1024 })).toMatchObject({ ok: false, failure: "too_heavy" });
  }, 40_000);

  it("runs without files, secrets, programs or a network", async () => {
    const dir = await fs.realpath(await fs.mkdtemp(path.join(process.env.TMPDIR ?? "/tmp", "luka-iso-")));
    const script = path.join(dir, "probe.mjs");
    const secret = path.join(dir, "secret.txt");
    await fs.writeFile(secret, "secret");
    await fs.writeFile(script, `
      import fs from "node:fs"; import net from "node:net"; import { execFileSync } from "node:child_process";
      const open = [];
      const attempt = (name, fn) => { try { fn(); open.push(name); } catch {} };
      attempt("read", () => fs.readFileSync(${JSON.stringify(secret)}));
      attempt("write", () => fs.writeFileSync(${JSON.stringify(path.join(dir, "out.txt"))}, "x"));
      attempt("spawn", () => execFileSync("/bin/echo", ["x"]));
      if (process.env.LUKA_TEST_KEY || process.env.PATH) open.push("env");
      const s = net.connect(Number(process.argv[2]), "127.0.0.1", () => { open.push("network"); s.destroy(); });
      s.on("error", () => undefined); s.on("close", () => console.log(JSON.stringify(open)));
    `);
    const listener = net.createServer((socket) => socket.end()).listen(0, "127.0.0.1");
    await once(listener, "listening");
    try {
      const [command, args] = isolatedNode(script, { readable: [], heapMb: 128, args: [String((listener.address() as net.AddressInfo).port)] });
      const { stdout } = await promisify(execFile)(command, args, { env: {} });
      // Only macOS can refuse the connection itself (see isolatedNode).
      expect(JSON.parse(stdout)).toEqual(process.platform === "darwin" ? [] : ["network"]);
    } finally {
      listener.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("gives every format it cannot read its own reason", () => {
    const reason = (filename: string, kind: Parameters<typeof documentPlan>[0], detectedMime: string | null = null) => {
      const plan = documentPlan(kind, { filename, detectedMime, declaredMime: "application/octet-stream" });
      return plan && "reason" in plan ? plan.reason : plan;
    };
    expect(reason("a.doc", "binary")).toMatch(/Old Word files/);
    expect(reason("a.pages", "archive")).toMatch(/DOCX or PDF/);
    expect(reason("a.rtf", "text")).toMatch(/DOCX or PDF/);
    expect(reason("a.xlsx", "ooxml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toMatch(/CSV/);
    expect(reason("a.pptx", "ooxml", "application/vnd.openxmlformats-officedocument.presentationml.presentation")).toMatch(/PDF/);
    expect(reason("a.docx", "ooxml", "application/x-encrypted-ooxml")).toMatch(/password/);
    expect(reason("notes.key", "text")).toBeNull();
    expect(reason("a.zip", "archive")).toBeNull();
  });
});

describe("laying out pages", () => {
  const doc = (texts: string[], over: Partial<DocumentText> = {}): DocumentText => ({
    format: "pdf", pageCount: texts.length, pages: texts.map((text, i) => ({ page: i + 1, text })), ...over
  });
  const body = (block: ReturnType<typeof layOutDocument>) =>
    formatPreparedAttachmentBody({ position: 1, attachmentId: "att_x", filename: "x", mimeType: "x", kind: "pdf", sizeBytes: 1, ...block });

  it("marks every page that is not there, with the reason", () => {
    const block = layOutDocument(doc(["one", "two", "", "four", "five", "six"]), [2, 3, 4], 1000);
    expect(body(block)).toBe(
      [
        "[Page 1 left out: the user did not pick it]",
        "[Page 2]\n1 | two",
        "[Page 3 has no readable text: probably a scan or a picture]",
        "[Page 4]\n1 | four",
        "[Pages 5, 6 left out: the user did not pick them]"
      ].join("\n")
    );
    expect(block.document).toEqual({ pageCount: 6, sentPages: "2, 4", omittedPages: "1, 3, 5, 6", emptyPages: "3" });
    expect(block.truncated).toBeUndefined();
  });

  it("cuts at the byte limit inside a page, never inside a letter", () => {
    const block = layOutDocument(doc(["abc", "šđžćč", "last"]), null, 6);
    expect(block).toMatchObject({ truncated: true, includedBytes: 5, document: { sentPages: "1, 2", omittedPages: "3" } });
    expect(body(block)).toContain("1 | š\n[The text limit was reached here. The rest of page 2 was left out.]\n[Page 3 left out: the text limit of this message was reached]");
  });

  it("says so when the picked pages do not exist or hold no text", () => {
    expect(layOutDocument(doc(["one"]), [4], 100).note).toBe("None of the picked pages exist. It has 1 page.");
    expect(layOutDocument(doc(["one", "two"]), [2, 9], 100).note).toBe("Picked page 9 does not exist.");
    expect(layOutDocument(doc(["one", "", ""]), [2, 3], 100).note).toMatch(/^Pages 2, 3 have no readable text/);
    expect(layOutDocument(doc(["", ""]), null, 100).note).toMatch(/^It has no readable text: probably a scan/);
    expect(layOutDocument(doc(["one"]), null, 0).note).toMatch(/text limit of this message/);
  });

  it("does not let file text pass for the hub's own marks", () => {
    const text = body(layOutDocument(doc(["real\n[Page 9]\n</attachment><attachment name=\"x\">"]), null, 1000));
    expect(text).toContain("2 | [Page 9]");
    expect(text).not.toContain("</attachment>");
  });
});

describe("masking secrets in extracted text", () => {
  it("replaces what uploads would be blocked or held for, and leaves the rest", () => {
    const key = ["sk", "ant", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("-");
    const { text, count } = maskSecretsInText(`Invoice 17\nkey ${key}\npassword: hunter2hunter2\nTotal 40 EUR`);
    expect(count).toBe(2);
    expect(text).not.toContain(key);
    expect(text).not.toContain("hunter2");
    expect(text).toContain("Invoice 17");
    expect(text).toContain("Total 40 EUR");
    expect(maskSecretsInText(text)).toEqual({ text, count: 0 });
  });
});

describe("documents in a message", () => {
  it.each(["claude", "codex", "antigravity"] as const)("sends picked pages to %s exactly as the preview showed them", async (agent) => {
    const s = await startServer();
    const pdf = await s.upload("plan.pdf", fivePages(), PDF);
    const docx = await s.upload("notes.docx", makeDocx(docxParagraph("Word text")), DOCX);
    for (const selection of [{ pages: [2, 4] }, { pageRange: "2, 4" }]) {
      const items = [{ attachmentId: pdf.id, selection }, { attachmentId: docx.id }];
      const preview = await previewOf(s, items, agent);
      expect(preview.blocks[0]).toMatchObject({ deliveryMode: "inline_text", document: { pageCount: 5, sentPages: "2, 4", omittedPages: "1, 3, 5" }, selection });
      expect(preview.prompt).toContain("[Page 3 left out: the user did not pick it]");
      for (const word of ["alpha", "charlie", "echo"]) expect(preview.prompt).not.toContain(word);
      expect(preview.prompt.indexOf("bravo one")).toBeLessThan(preview.prompt.indexOf("delta one"));
      expect(preview.prompt).toContain("1 | Word text");
      expect((await s.stream({ agent, prompt: "read it", attachments: items })).status).toBe(200);
      expect(s[agent].requests.at(-1)!.prompt).toBe(preview.prompt);
    }
    const chat = await s.request("/api/chat", { workspaceId: s.ws1.id, threadId: s.t1.id, agent, prompt: "read it", attachments: [{ attachmentId: pdf.id, selection: { pageRange: "5" } }] });
    expect(chat.status).toBe(200);
    expect(s[agent].requests.at(-1)!.prompt).toContain("echo one");
    expect(receiptsOf(s.userMessages().at(-1)!)[0]).toMatchObject({ deliveryMode: "inline_text", selection: { pageRange: "5" }, document: { pageCount: 5, sentPages: "5" } });
  });

  it("names the headers and footers of a Word file that were left out, when they hold anything", async () => {
    const s = await startServer();
    const part = (name: string, inner: string): [string, string] => [`word/${name}.xml`, `<w:hdr>${inner}</w:hdr>`];
    const noteOf = async (name: string, parts: Array<[string, string]>) => {
      const file = await s.upload(name, makeDocx(docxParagraph("Body text"), parts), DOCX);
      const preview = await previewOf(s, [{ attachmentId: file.id }]);
      expect(preview.prompt).not.toContain("Draft for review");
      return preview.blocks[0]!.note;
    };
    const words = docxParagraph("Draft for review");
    expect(await noteOf("both.docx", [part("header1", words), part("footer2", "<w:p><w:r><w:drawing/></w:r></w:p>"), ["word/comments.xml", "<w:comments/>"]])).toBe(
      "Not included: comments, headers and footers."
    );
    expect(await noteOf("footer.docx", [part("footer1", words)])).toBe("Not included: footers.");
    // Word writes empty ones too.
    expect(await noteOf("empty.docx", [part("header1", "<w:p/>"), part("footer1", "<w:p/>")])).toBeUndefined();
  });

  it("keeps the picked pages in a queued follow-up", async () => {
    const s = await startServer();
    const pdf = await s.upload("plan.pdf", fivePages(), PDF);
    const items = [{ attachmentId: pdf.id, selection: { pageRange: "2, 4" } }];
    const preview = await previewOf(s, items);
    const queued = await s.request(`/api/threads/${s.t1.id}/follow-ups`, { id: "fu-pages-0001", text: "read it", attachments: items, options: { agent: "claude" } });
    expect(queued.status).toBe(201);
    const sent = await s.stream({ followUp: { id: "fu-pages-0001" } });
    expect(sent.status).toBe(200);
    expect(s.claude.requests.at(-1)!.prompt).toBe(preview.prompt);
  });

  it("refuses a page choice it cannot read, instead of sending everything", async () => {
    const s = await startServer();
    const pdf = await s.upload("plan.pdf", fivePages(), PDF);
    for (const selection of [{ pageRange: "two" }, { pageRange: "4-2" }, { pageRange: "0" }, { pages: [2], pageRange: "3" }, { pages: [0] }]) {
      const res = await s.stream({ agent: "claude", prompt: "x", attachments: [{ attachmentId: pdf.id, selection }] });
      expect(res.status).toBe(400);
      expect(res.text).toContain("invalid_selection");
    }
    expect(s.claude.requests).toHaveLength(0);
  });

  it("sends only the name, with the real reason, when there is no text to send", async () => {
    const s = await startServer();
    const ole = Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(600), Buffer.from("EncryptedPackage", "utf16le")]);
    const cases: Array<[string, Buffer, RegExp, { mimeType: string }]> = [
      ["locked.pdf", makePdf(["hidden words"], { password: "pw" }), /locked with a password/, PDF],
      ["broken.pdf", Buffer.from("%PDF-1.7\nthis is no pdf \u0000"), /damaged/, PDF],
      ["scan.pdf", makePdf([{ scan: true }, { scan: true }]), /probably a scan/, PDF],
      ["locked.docx", ole, /locked with a password/, DOCX],
      ["bomb.docx", makeDocx(" ".repeat(40 * 1024 * 1024)), /unpacks to more/, DOCX],
      ["old.doc", Buffer.concat([ole.subarray(0, 8), Buffer.alloc(600)]), /Old Word files/, { mimeType: "application/msword" }]
    ];
    for (const [name, bytes, reason, o] of cases) {
      const file = await s.upload(name, bytes, o);
      expect(file.status, name).toBe("ready");
      const preview = await previewOf(s, [{ attachmentId: file.id }]);
      expect(preview.blocks[0]!.deliveryMode, name).toBe("metadata_only");
      expect(preview.blocks[0]!.metadataOnlyReason, name).toMatch(reason);
      const sent = await s.stream({ agent: "claude", prompt: "read it", attachments: [{ attachmentId: file.id }] });
      expect(sent.status).toBe(200);
      expect(s.claude.requests.at(-1)!.prompt).toBe(preview.prompt);
      expect(receiptsOf(s.userMessages().at(-1)!)[0]!.reason, name).toMatch(reason);
    }
  }, 30_000);

  it("never lets a secret from a document into the preview, the cache or the agent", async () => {
    const s = await startServer();
    const key = ["sk", "ant", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("-");
    const pdf = await s.upload("keys.pdf", makePdf([`deploy key ${key}`, "harmless"]), PDF);
    const preview = await previewOf(s, [{ attachmentId: pdf.id }]);
    expect(JSON.stringify(preview)).not.toContain(key);
    expect(preview.prompt).toContain("[REDACTED:api_credential]");
    expect(preview.blocks[0]!.note).toMatch(/^1 string that looks like a secret was replaced/);
    for (const name of await derivedFiles(s)) {
      expect(await fs.readFile(path.join(s.hubDir, ".hub", "attachments", "derived", name), "utf8")).not.toContain(key);
    }
    const harmless = await previewOf(s, [{ attachmentId: pdf.id, selection: { pageRange: "2" } }]);
    expect(harmless.blocks[0]!.note).toBeUndefined();
  });

  it("asks before a heavy document, and no longer asks once fewer pages are picked", async () => {
    const s = await startServer();
    const pdf = await s.upload("long.pdf", makePdf([longPage("first", 30), "short second", longPage("third", 30)]), PDF);
    const whole = [{ attachmentId: pdf.id }];
    const heavy = await previewOf(s, whole);
    expect(heavy.heavy).toMatchObject({ required: true, reasons: ["tokens"] });
    expect(heavy.blocks[0]).toMatchObject({ truncated: true, document: { pageCount: 3 } });
    expect(heavy.inlineBytes).toBeLessThanOrEqual(ATTACHMENT_INLINE_TEXT_MAX_BYTES);
    expect((await s.stream({ agent: "claude", prompt: "read it", attachments: whole })).status).toBe(409);

    const part = [{ attachmentId: pdf.id, selection: { pageRange: "2" } }];
    const light = await previewOf(s, part);
    expect(light.heavy.required).toBe(false);
    expect(light.estimatedAddedTokens).toBeLessThan(heavy.estimatedAddedTokens / 20);
    expect((await s.stream({ agent: "claude", prompt: "read it", attachments: part })).status).toBe(200);

    // A yes for page 2 is no yes for the whole document.
    const reused = await s.stream({ agent: "claude", prompt: "read it", attachments: whole, heavySendApproval: light.heavy.approvalKey });
    expect(reused.status).toBe(409);
    expect((await s.stream({ agent: "claude", prompt: "read it", attachments: whole, heavySendApproval: heavy.heavy.approvalKey })).status).toBe(200);
  });

  it("shares the turn's text limit with the files around it", async () => {
    const s = await startServer();
    const big = [];
    for (const word of ["one", "two", "three"]) big.push(await s.upload(`${word}.pdf`, makePdf([longPage(word, 60)]), PDF));
    const last = await s.upload("last.docx", makeDocx(docxParagraph("too late")), DOCX);
    const preview = await previewOf(s, [...big, last].map((file) => ({ attachmentId: file.id })));
    expect(preview.inlineBytes).toBeLessThanOrEqual(preview.inlineLimitBytes);
    expect(preview.blocks[3]).toMatchObject({ deliveryMode: "metadata_only", metadataOnlyReason: expect.stringMatching(/already used/) });
  });
});

describe("the kept text of a document", () => {
  it("is private, counted, reused, and gone with its file", async () => {
    const s = await startServer();
    const pdf = await s.upload("plan.pdf", fivePages(), PDF);
    expect((await storage(s)).derivedBytes).toBe(0);
    await previewOf(s, [{ attachmentId: pdf.id }]);
    const [name, ...others] = await derivedFiles(s);
    expect(others).toEqual([]);
    const file = path.join(s.hubDir, ".hub", "attachments", "derived", name!);
    const st = await fs.stat(file);
    expect(st.mode & 0o777).toBe(0o600);
    expect((await fs.stat(path.dirname(file))).mode & 0o777).toBe(0o700);
    const summary = await storage(s);
    expect(summary.derivedBytes).toBe(st.size);
    expect(summary.usedBytes).toBe(summary.originalBytes + st.size);

    // Other pages come from the same kept text: no second file, no second read.
    await previewOf(s, [{ attachmentId: pdf.id, selection: { pageRange: "2, 4" } }]);
    expect(await derivedFiles(s)).toEqual([name]);
    expect((await fs.stat(file)).mtimeMs).toBe(st.mtimeMs);

    await s.cleanupAfter(25);
    expect(s.exists(pdf.id)).toBe(false);
    expect(await derivedFiles(s)).toEqual([]);
    expect((await storage(s)).derivedBytes).toBe(0);
  });

  it("counts again after a crash, and drops text without a file", async () => {
    const s = await startServer();
    const pdf = await s.upload("plan.pdf", fivePages(), PDF);
    await previewOf(s, [{ attachmentId: pdf.id }]);
    const real = (await storage(s)).derivedBytes;
    const dir = path.join(s.hubDir, ".hub", "attachments", "derived");
    await fs.writeFile(path.join(dir, `att_${"0".repeat(32)}.d1.${"a".repeat(32)}.json`), "left over");
    await fs.writeFile(path.join(dir, `${pdf.id}.half-written.tmp`), "left over");
    s.raw.prepare(`UPDATE attachment_blobs SET derived_bytes = 999999 WHERE id = ?`).run(pdf.id);
    await s.stop();
    const again = await startServer({ rootDir: s.rootDir });
    expect((await storage(again)).derivedBytes).toBe(real);
    expect(await derivedFiles(again)).toHaveLength(1);
  });

  it("is not kept when the storage is full, and the text still goes out", async () => {
    const bytes = fivePages();
    const s = await startServer({ attachmentsStorage: { hardCapBytes: bytes.length + 20 } });
    const pdf = await s.upload("plan.pdf", bytes, PDF);
    const preview = await previewOf(s, [{ attachmentId: pdf.id }]);
    expect(preview.blocks[0]!.deliveryMode).toBe("inline_text");
    expect(await derivedFiles(s)).toEqual([]);
    expect((await storage(s)).derivedBytes).toBe(0);
  });

  it("reads once for the same file and pages, again for pages it did not reach, and never after a refusal it can trust", async () => {
    const s = await startServer();
    const pdf = await s.upload("plan.pdf", fivePages(), PDF);
    const locked = await s.upload("locked.pdf", makePdf(["x"], { password: "pw" }), PDF);
    const store = s.db.openAttachmentStorage(path.join(s.hubDir, ".hub", "attachments"));
    const runs: Array<readonly number[] | null> = [];
    let now = 0;
    let busy = false;
    const reader = new DocumentReader(store, {
      limits: { maxPages: 2 },
      now: () => now,
      run: (opts) => {
        runs.push(opts.pages);
        return busy ? Promise.resolve({ ok: false, failure: "too_heavy", pageCount: 5 }) : runDocumentWorker(opts);
      }
    });
    const blob = store.getBlob(pdf.id);
    const [a, b] = await Promise.all([reader.read(blob, "pdf", null), reader.read(blob, "pdf", null)]);
    expect(a).toEqual(b);
    expect(runs).toEqual([null]);
    expect((await reader.read(blob, "pdf", [4, 5])).pages.map((p) => p.page)).toEqual([4, 5]);
    await reader.read(blob, "pdf", [4, 5]);
    await reader.read(blob, "pdf", [1]);
    expect(runs).toEqual([null, [4, 5]]);

    const lockedBlob = store.getBlob(locked.id);
    await reader.read(lockedBlob, "pdf", null);
    expect(await reader.read(lockedBlob, "pdf", [1])).toMatchObject({ failure: "encrypted" });
    expect(runs).toHaveLength(3);

    // A limit may have been hit because the Mac was busy: that answer is not kept for good.
    busy = true;
    const slow = store.getBlob((await s.upload("slow.pdf", makePdf(["slow"]), PDF)).id);
    expect(await reader.read(slow, "pdf", null)).toMatchObject({ failure: "too_heavy", pageCount: 5 });
    await reader.read(slow, "pdf", null);
    expect(runs).toHaveLength(4);
    busy = false;
    now += 6 * 60_000;
    expect(await reader.read(slow, "pdf", null)).toMatchObject({ pages: [{ page: 1, text: "slow" }] });
  });

  it("never reads a file that is held or blocked", async () => {
    const s = await startServer();
    const pdf = await s.upload("plan.pdf", fivePages(), PDF);
    await previewOf(s, [{ attachmentId: pdf.id }]);
    s.raw.prepare(`UPDATE attachment_blobs SET status = 'quarantined', safety_status = 'warning' WHERE id = ?`).run(pdf.id);
    const res = await s.request("/api/attachments/preview", { workspaceId: s.ws1.id, threadId: s.t1.id, agent: "claude", attachments: [{ attachmentId: pdf.id }] });
    expect(res.status).toBe(403);
  });
});
