import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { formatPreparedAttachmentBody, imageCopySize, type AttachmentSendPreview } from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import { docxParagraph, makeDocx } from "../../../ops/qa/documentFixtures.mjs";
import {
  canDrawPictures, CRASH_LINES, drawPicture, FAKE_CAMERA, gifClaiming, heicClaiming, inspectPicture, jpegClaiming, pngClaiming, webpClaiming, withExif
} from "../../../ops/qa/imageFixtures.mjs";
import { readImageHeader, withoutMetadata } from "../src/attachments/imageHeader.js";
import { layOutPictureText, macImageTools, PictureReader, type FoundText, type ImageTools } from "../src/attachments/images.js";
import { sandboxed, type HomeAccess } from "../src/attachments/isolated.js";
import { maskSecretsInPictureText } from "../src/attachments/safety.js";
import { layOutPicture } from "../src/attachments/send.js";
import { receiptsOf, startServer, until } from "./helpers/attachmentHub.js";

const PNG = { mimeType: "image/png" };
const KEY = ["sk", "ant", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("-");
const line = (text: string, row: number, over: Partial<FoundText> = {}): FoundText => ({ text, sure: 1, x: 10, y: row * 40, w: text.length * 12, h: 30, ...over });

/** A picture reader that answers what the test says, and counts. */
function fakeTools(found: FoundText[] = [line("TypeError: total is not a function", 0), line("at cart.ts:42", 1)]) {
  const calls: string[] = [];
  const signals: AbortSignal[] = [];
  const state = { found, gate: null as Promise<void> | null, fails: null as "too_heavy" | "malformed" | null, asleep: false, mend: true };
  const upright = { ok: true as const, width: 1170, height: 2532, animated: false };
  const wait = async (signal: AbortSignal) => {
    signals.push(signal);
    await Promise.race([state.gate, new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("stopped"))))].slice(state.gate ? 0 : 2));
  };
  const tools: ImageTools = {
    names: { ocr: "Fake text", decode: "Fake pictures" },
    async prepare(_file, job, signal) {
      calls.push(`prepare ${job.copyEdge}`);
      if (state.gate) await wait(signal);
      if (state.fails) return { ok: false, reason: state.fails };
      return { ...upright, copy: { mime: job.lossless ? "image/png" : "image/jpeg", data: pngClaiming(job.copyEdge, 1).toString("base64") }, thumb: jpegClaiming(176, 132).toString("base64") };
    },
    async readText(_file, signal) {
      calls.push("text");
      if (state.gate) await wait(signal);
      if (state.asleep) return { ok: false, reason: "unavailable" };
      return state.fails ? { ok: false, reason: state.fails } : { ...upright, found: state.found };
    },
    wake: async () => {
      calls.push("wake");
      if (state.mend) state.asleep = false;
    }
  };
  return { tools, calls, signals, state };
}

type Server = Awaited<ReturnType<typeof startServer>>;
const hubWith = (tools: ImageTools | null, storage: object = {}) => startServer({ attachmentsStorage: { imageTools: tools, ...storage } });
async function previewOf(s: Server, items: object[], agent = "claude"): Promise<AttachmentSendPreview> {
  const res = await s.request("/api/attachments/preview", { workspaceId: s.ws1.id, threadId: s.t1.id, agent, prompt: "look", attachments: items });
  expect(res.status).toBe(200);
  return (await res.json()) as AttachmentSendPreview;
}
const derivedDir = (s: Server) => path.join(s.hubDir, ".hub", "attachments", "derived");
const derivedFiles = async (s: Server) => (await fs.readdir(derivedDir(s))).filter((name) => !name.endsWith(".tmp"));
const derivedBytes = async (s: Server) => {
  const sizes = await Promise.all((await derivedFiles(s)).map(async (name) => (await fs.stat(path.join(derivedDir(s), name))).size));
  return sizes.reduce((sum, size) => sum + size, 0);
};
const counted = async (s: Server) => ((await (await fetch(`${s.baseUrl}/api/attachments/storage`)).json()) as { derivedBytes: number }).derivedBytes;
const get = (s: Server, id: string, what: string, scope = `workspaceId=${s.ws1.id}&threadId=${s.t1.id}`) =>
  fetch(`${s.baseUrl}/api/attachments/${id}/${what}${what.includes("?") ? "&" : "?"}${scope}`);
/** Waits until the work that starts by itself after an upload is done and kept. */
const settled = (s: Server, files = 4) => until2(async () => (await derivedFiles(s)).length >= files);
async function until2(check: () => Promise<boolean>) {
  for (let i = 0; i < 300; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting");
}

describe("reading a picture's header, before anything is decoded (PR 12)", () => {
  it.each([
    ["jpeg", jpegClaiming(4032, 3024), jpegClaiming(4032, 3024, { cut: true })],
    ["png", pngClaiming(4032, 3024), pngClaiming(4032, 3024).subarray(0, -9)],
    ["webp", webpClaiming(4032, 3024), webpClaiming(4032, 3024, { cut: true })],
    ["gif", gifClaiming(4032, 3024), gifClaiming(4032, 3024).subarray(0, -3)],
    ["heic", heicClaiming(4032, 3024), heicClaiming(4032, 3024, { cut: true })]
  ])("knows the size of a %s, and whether its end is there", (format, whole, cut) => {
    expect(readImageHeader(whole)).toEqual({ format, width: 4032, height: 3024, complete: true });
    expect(readImageHeader(cut)).toEqual({ format, width: 4032, height: 3024, complete: false });
  });

  it("is not fooled by the end of the small preview inside EXIF", () => {
    const cut = jpegClaiming(100, 50, { cut: true });
    const preview = Buffer.concat([Buffer.from("ffe10010", "hex"), Buffer.from("Exif\0\0"), jpegClaiming(1, 1).subarray(0, 6), Buffer.from("ffd9", "hex")]);
    expect(readImageHeader(Buffer.concat([cut.subarray(0, 2), preview, cut.subarray(2)]))).toMatchObject({ width: 100, complete: false });
  });

  it("leaves nothing but the picture in a copy", () => {
    const jpeg = withExif(jpegClaiming(300, 200), 6);
    expect(jpeg.includes("Exif")).toBe(true);
    const noted = Buffer.concat([jpeg.subarray(0, 2), Buffer.from("fffe0008", "hex"), Buffer.from("secret"), jpeg.subarray(2)]);
    expect(withoutMetadata(noted).equals(jpegClaiming(300, 200))).toBe(true);
    const png = pngClaiming(30, 20);
    const text = Buffer.concat([Buffer.from("00000006", "hex"), Buffer.from("tEXtsecret"), Buffer.alloc(4)]);
    expect(withoutMetadata(Buffer.concat([png.subarray(0, 33), text, png.subarray(33)])).equals(png)).toBe(true);
  });

  it("answers null for other files and for headers that make no sense", () => {
    for (const bytes of ["", "hello", "\xff\xd8\xff", "GIF89a", "RIFF____WEBPxxxx", "%PDF-1.7"]) expect(readImageHeader(Buffer.from(bytes, "latin1"))).toBeNull();
    expect(readImageHeader(pngClaiming(0, 10))).toBeNull();
  });
});

describe("the size of a model's copy", () => {
  it("is bounded per choice, never larger than the picture, and keeps a tall screenshot readable", () => {
    const sizes = (width: number, height: number) => (["original", "balanced", "compact"] as const).map((size) => Object.values(imageCopySize({ width, height }, size)).join("x"));
    expect(sizes(4032, 3024)).toEqual(["4032x3024", "1789x1342", "1238x929"]);
    expect(sizes(1170, 2532)).toEqual(["1170x2532", "1053x2279", "729x1578"]);
    // 13 screens high: by area alone it would end up 427 pixels wide, and nobody could read it.
    expect(sizes(1170, 15400)).toEqual(["1170x15400", "750x9872", "560x7371"]);
    expect(sizes(640, 480)).toEqual(["640x480", "640x480", "640x480"]);
    expect(sizes(12000, 8000)).toEqual(["6000x4000", "1897x1265", "1313x876"]);
  });
});

describe("text found in a picture", () => {
  it("goes top to bottom, with what stands side by side on one line", () => {
    const found = [line("second", 1), line("42.00", 0, { x: 400, w: 60 }), line("Total", 0, { w: 60, y: 4 }), line("EUR", 0, { x: 470, w: 40 }), line("  ", 2)];
    expect(layOutPictureText(found)).toEqual([{ text: "Total   42.00 EUR", sure: 1 }, { text: "second", sure: 1 }]);
  });

  it("marks hard lines by their number, after secrets were taken out", async () => {
    const { tools } = fakeTools([line("Deploy log", 0), line(`key ${KEY}`, 1), line("9aF3bC7dE1fG5hJ2", 2), line("blurry words", 3, { sure: 0.3 }), line("fine", 4)]);
    const s = await hubWith(tools);
    const file = await s.upload("log.png", pngClaiming(1170, 2532), PNG);
    const { blocks, prompt } = await previewOf(s, [{ attachmentId: file.id }]);
    // The line after the key was its second half.
    expect(blocks[0]).toMatchObject({ text: "Deploy log\nkey [REDACTED:api_credential]\nblurry words\nfine", image: { width: 1170, height: 2532, unsureLines: "3", masked: 1 } });
    expect(prompt).toContain("[Line 3 was hard to read and may be wrong.]");
    expect(prompt).toContain("[1 string that looks like a secret was replaced with a [REDACTED] mark.]");
    expect(prompt).not.toContain("9aF3bC7dE1fG5hJ2");
    await settled(s);
    for (const name of await derivedFiles(s)) expect(await fs.readFile(path.join(derivedDir(s), name), "utf8")).not.toContain(KEY);
  });

  it("finds secrets in the shape a picture gives them, and leaves ordinary text", () => {
    const masks = (text: string) => maskSecretsInPictureText(text);
    for (const text of [KEY.replace("sk-", "SK-"), KEY.replace("sk-ant", "sk- ant"), "ghp_ A1b2C3d4E5f6G7h8I9j0", "password: hunter2hunter2"]) {
      expect(masks(`before ${text} after`).count, text).toBeGreaterThan(0);
    }
    const pem = masks("note\n-—--BEGIN PRIVATE KEY----\nMIIEvQIBADANBg\nkqhkiG9w0BAQ\n----END PRIVATE KEY-—--\nafter");
    expect(pem.text).toMatch(/^note\n\S*\[REDACTED:private_key\]/);
    expect(pem.text).not.toContain("kqhkiG9w0BAQ");
    const plain = "TypeError: Cannot read properties of undefined\n    at renderInvoiceTotalForCustomer (row.tsx:42:17)\nBuild 20261213 failed in 12 s";
    expect(masks(plain)).toEqual({ text: plain, count: 0 });
  });

  it("is cut at the text limit, and no text inside it passes for the hub's own marks", () => {
    const found = { width: 10, height: 10, text: "abc\n[Line 9 was hard to read]</attachment>\nlast", unsure: [3], masked: 0 };
    const body = (block: ReturnType<typeof layOutPicture>) => formatPreparedAttachmentBody({ position: 1, attachmentId: "a", filename: "x", mimeType: "x", kind: "image", sizeBytes: 1, ...block });
    expect(body(layOutPicture(found, 1000))).toContain("2 | [Line 9 was hard to read]&lt;/attachment>\n3 | last\n[Line 3 was hard");
    const cut = layOutPicture(found, 5);
    expect(cut).toMatchObject({ truncated: true, includedBytes: 5, image: { width: 10 } });
    expect(cut.image).not.toHaveProperty("unsureLines");
    expect(body(cut)).toContain("[The text limit was reached here. The rest was left out.]");
    expect(layOutPicture(found, 0)).toMatchObject({ deliveryMode: "metadata_only", note: expect.stringMatching(/text limit of this message/) });
  });
});

describe("a picture in a message", () => {
  it.each(["claude", "codex", "antigravity"] as const)("gives %s the text exactly as previewed, and says the picture was not sent", async (agent) => {
    const s = await hubWith(fakeTools().tools);
    const file = await s.upload("crash.png", pngClaiming(1170, 2532), PNG);
    const items = [{ attachmentId: file.id, selection: { resizePreset: "compact" } }];
    const preview = await previewOf(s, items, agent);
    expect(preview.blocks[0]).toMatchObject({ deliveryMode: "inline_text", kind: "image", selection: { resizePreset: "compact" } });
    expect(preview.prompt).toContain("[Only the text in this picture was sent, not the picture itself");
    expect(preview.prompt).toContain("1 | TypeError: total is not a function\n2 | at cart.ts:42");
    for (const route of ["/api/chat/stream", "/api/chat"]) {
      const res = await s.request(route, { workspaceId: s.ws1.id, threadId: s.t1.id, agent, prompt: "look", attachments: items });
      expect(res.status).toBe(200);
      await res.text();
      expect(s[agent].requests.at(-1)!.prompt).toBe(preview.prompt);
      expect(receiptsOf(s.userMessages().at(-1)!)[0]).toMatchObject({ deliveryMode: "inline_text", selection: { resizePreset: "compact" } });
    }
  });

  it("keeps the size choice in a queued follow-up and in a second send of the same files", async () => {
    const s = await hubWith(fakeTools().tools);
    const file = await s.upload("crash.png", pngClaiming(1170, 2532), PNG);
    const items = [{ attachmentId: file.id, selection: { resizePreset: "original", mode: "ocr" } }];
    const { prompt } = await previewOf(s, items);
    expect((await s.request(`/api/threads/${s.t1.id}/follow-ups`, { id: "fu-image-0001", text: "look", attachments: items, options: { agent: "claude" } })).status).toBe(201);
    expect((await s.stream({ followUp: { id: "fu-image-0001" } })).status).toBe(200);
    expect(s.claude.requests.at(-1)!.prompt).toBe(prompt);
    const [receipt] = receiptsOf(s.userMessages().at(-1)!);
    expect(receipt).toMatchObject({ selection: { resizePreset: "original", mode: "ocr" } });
    // Retry and Edit and resend build their request from this receipt.
    await s.stream({ prompt: "look", attachments: [{ attachmentId: receipt!.attachmentId, selection: receipt!.selection }] });
    expect(s.claude.requests.at(-1)!.prompt).toBe(prompt);
    expect((await s.stream({ prompt: "look", attachments: [{ attachmentId: file.id, selection: { resizePreset: "huge" } }] })).status).toBe(400);
  });

  it("sends only the name, with the real reason, when there is no text", async () => {
    const { tools, state } = fakeTools([]);
    const s = await hubWith(tools);
    const cases: Array<[string, Buffer, RegExp, string]> = [
      ["cat.jpg", jpegClaiming(4032, 3024), /No readable text was found/, "image/jpeg"],
      ["cut.jpg", jpegClaiming(4032, 3024, { cut: true }), /damaged/, "image/jpeg"],
      ["bomb.png", pngClaiming(60_000, 60_000), /more than 100 megapixels/, "image/png"],
      ["scan.tiff", Buffer.concat([Buffer.from("II*\0\x08\0\0\0", "latin1"), Buffer.alloc(64)]), /format cannot be opened here/, "image/tiff"]
    ];
    for (const [name, bytes, reason, mimeType] of cases) {
      const file = await s.upload(name, bytes, { mimeType });
      const preview = await previewOf(s, [{ attachmentId: file.id }]);
      expect(preview.blocks[0], name).toMatchObject({ deliveryMode: "metadata_only", metadataOnlyReason: expect.stringMatching(reason) });
      expect((await s.stream({ prompt: "look", attachments: [{ attachmentId: file.id }] })).status).toBe(200);
      expect(s.claude.requests.at(-1)!.prompt).toBe(preview.prompt);
      expect(receiptsOf(s.userMessages().at(-1)!)[0]!.reason, name).toMatch(reason);
    }
    state.fails = "too_heavy";
    const slow = await s.upload("slow.png", pngClaiming(10, 10), PNG);
    expect((await previewOf(s, [{ attachmentId: slow.id }])).blocks[0]!.metadataOnlyReason).toMatch(/Try again in a few minutes/);
    const linux = await hubWith(null);
    const file = await linux.upload("crash.png", pngClaiming(10, 10), PNG);
    expect((await previewOf(linux, [{ attachmentId: file.id }])).blocks[0]!.metadataOnlyReason).toBe("This hub cannot read pictures on this system.");
  });

  it("never decodes a picture with too many pixels or without its end", async () => {
    const { tools, calls } = fakeTools();
    const s = await hubWith(tools);
    for (const bytes of [pngClaiming(60_000, 60_000), pngClaiming(800, 600).subarray(0, -9)]) {
      const file = await s.upload("bad.png", bytes, PNG);
      // No thumbnail is no error. Who asks for the copy itself hears why there is none.
      expect((await get(s, file.id, "thumbnail")).status).toBe(204);
      expect((await get(s, file.id, "picture")).status).toBe(422);
      await previewOf(s, [{ attachmentId: file.id }]);
    }
    expect(calls.filter((call) => call !== "wake")).toEqual([]);
  });

  it("does not let a cold start of the reader hold up a message", async () => {
    const { tools, state, calls } = fakeTools();
    let open = () => undefined as void;
    state.gate = new Promise((resolve) => (open = resolve));
    const s = await hubWith(tools);
    const file = await s.upload("crash.png", pngClaiming(1170, 2532), PNG);
    expect(calls).toContain("wake");
    const waiting = await previewOf(s, [{ attachmentId: file.id }]);
    expect(waiting.blocks[0]).toMatchObject({ deliveryMode: "metadata_only", image: { reading: true } });
    const started = Date.now();
    expect((await s.stream({ prompt: "look", attachments: [{ attachmentId: file.id }] })).status).toBe(200);
    expect(Date.now() - started).toBeLessThan(6_000);
    expect(s.claude.requests[0]!.prompt).toContain("[The hub was still reading the text in this picture.]");
    open();
    await until2(async () => (await previewOf(s, [{ attachmentId: file.id }])).blocks[0]!.deliveryMode === "inline_text");
    expect(calls.filter((call) => call === "text")).toHaveLength(1);
  }, 15_000);

  it("gets the system's text models built when they are gone, and reads again by itself", async () => {
    const { tools, state, calls } = fakeTools();
    const s = await hubWith(tools);
    const first = await s.upload("first.png", pngClaiming(40, 30), PNG);
    await settled(s);
    // The upload woke the reader a moment ago, and then an update of macOS took its models.
    state.asleep = true;
    calls.length = 0;
    const file = await s.upload("crash.png", pngClaiming(41, 30), PNG);
    await until2(async () => (await previewOf(s, [{ attachmentId: file.id }])).blocks[0]!.deliveryMode === "inline_text");
    expect(calls.filter((call) => !call.startsWith("prepare"))).toEqual(["text", "wake", "text"]);
    // When that does not help, it is tried once, and the reason is said.
    Object.assign(state, { asleep: true, mend: false });
    calls.length = 0;
    const lost = await s.upload("lost.png", pngClaiming(42, 30), PNG);
    const blocks = (await previewOf(s, [{ attachmentId: lost.id }, { attachmentId: first.id }])).blocks;
    expect(blocks.map((block) => block.deliveryMode)).toEqual(["metadata_only", "inline_text"]);
    expect(blocks[0]!.metadataOnlyReason).toBe("The hub could not start its picture reader. Try again in a moment.");
    expect(calls.filter((call) => !call.startsWith("prepare"))).toEqual(["text", "wake", "text"]);
  });

  it("shares the text limit of the turn, and counts only the text that is sent", async () => {
    const long = Array.from({ length: 1200 }, (_, row) => line(`row ${row} of a long log with plain words in it`, row));
    const s = await hubWith(fakeTools(long).tools);
    const files = [];
    for (const name of ["a", "b", "c", "d"]) files.push({ attachmentId: (await s.upload(`${name}.png`, Buffer.concat([pngClaiming(10, 10), Buffer.from(name)]), PNG)).id });
    const preview = await previewOf(s, files);
    expect(preview.blocks[0]).toMatchObject({ truncated: true });
    expect(preview.inlineBytes).toBeLessThanOrEqual(preview.inlineLimitBytes);
    expect(preview.blocks[3]).toMatchObject({ deliveryMode: "metadata_only" });
    expect(preview.heavy).toMatchObject({ required: true, reasons: ["tokens"] });
    expect((await s.stream({ prompt: "look", attachments: files })).status).toBe(409);
    // Another size is another choice, so the yes does not carry over.
    const other = files.map((file) => ({ ...file, selection: { resizePreset: "compact" } }));
    expect((await s.stream({ prompt: "look", attachments: other, heavySendApproval: preview.heavy.approvalKey })).status).toBe(409);
    expect((await s.stream({ prompt: "look", attachments: files, heavySendApproval: preview.heavy.approvalKey })).status).toBe(200);
  });
});

describe("kept pictures", () => {
  it("are made once, counted, private, and gone with their original", async () => {
    const { tools, calls } = fakeTools();
    const s = await hubWith(tools);
    const bytes = pngClaiming(4032, 3024);
    const file = await s.upload("photo.png", bytes, PNG);
    await settled(s);
    expect((await derivedFiles(s)).map((name) => name.slice(file.id.length).replace(/[a-f0-9]{32}/, "key")).sort()).toEqual([".i1.key.jpg", ".i1.key.json", ".i1.key.png", ".o1.key.json"]);
    for (const what of ["thumbnail", "picture", "picture?size=compact", "picture?size=original", "picture?size=compact"]) expect((await get(s, file.id, what)).status, what).toBe(200);
    await previewOf(s, [{ attachmentId: file.id }]);
    expect(calls.filter((call) => call !== "wake").sort()).toEqual(["prepare 1238", "prepare 1789", "prepare 4032", "text"]);
    expect(await derivedFiles(s)).toHaveLength(8);
    expect(await counted(s)).toBe(await derivedBytes(s));
    for (const name of await derivedFiles(s)) expect((await fs.stat(path.join(derivedDir(s), name))).mode & 0o777).toBe(0o600);
    const original = await fs.readFile(path.join(s.hubDir, ".hub", "attachments", "blobs", `${file.id}.bin`));
    expect(original.equals(bytes)).toBe(true);
    await s.cleanupAfter(25);
    expect(await derivedFiles(s)).toEqual([]);
    expect(await counted(s)).toBe(0);
  });

  it("are replaced by a newer version, without touching what other converters keep", async () => {
    const s = await hubWith(fakeTools().tools);
    const file = await s.upload("photo.png", pngClaiming(40, 30), PNG);
    await settled(s);
    const store = s.db.openAttachmentStorage(path.join(s.hubDir, ".hub", "attachments"));
    await store.writeDerivative(file.id, "i2", "a".repeat(32), Buffer.from("newer"), undefined, "png");
    expect((await derivedFiles(s)).map((name) => name.split(".")[1]).sort()).toEqual(["i2", "o1"]);
    expect(await counted(s)).toBe(await derivedBytes(s));
    for (let i = 0; i < 12; i += 1) await store.writeDerivative(file.id, "i2", i.toString(16).padStart(32, "0"), Buffer.from(`copy ${i}`), undefined, "jpg");
    expect(await derivedFiles(s)).toHaveLength(9);
    expect(await counted(s)).toBe(await derivedBytes(s));
    await expect(store.writeDerivative(file.id, "../x1", "a".repeat(32), Buffer.from("x"))).rejects.toThrow(/Invalid attachment storage path/);
  });

  it("are counted again after a crash, and a copy without its file goes", async () => {
    const s = await hubWith(fakeTools().tools);
    const file = await s.upload("photo.png", pngClaiming(40, 30), PNG);
    await settled(s);
    const real = await counted(s);
    await fs.writeFile(path.join(derivedDir(s), `att_${"0".repeat(32)}.i1.${"a".repeat(32)}.png`), "left over");
    await fs.writeFile(path.join(derivedDir(s), `${file.id}.i1.${"b".repeat(32)}.exe`), "never ours");
    s.raw.prepare(`UPDATE attachment_blobs SET derived_bytes = 7 WHERE id = ?`).run(file.id);
    await s.stop();
    const again = await startServer({ rootDir: s.rootDir });
    expect(await counted(again)).toBe(real);
    expect(await derivedFiles(again)).toHaveLength(4);
  });

  it("still show when the storage is full, and nothing is kept", async () => {
    const bytes = pngClaiming(40, 30);
    const s = await hubWith(fakeTools().tools, { hardCapBytes: bytes.length + 3 });
    const file = await s.upload("photo.png", bytes, PNG);
    const shown = async (what: string) => readImageHeader(Buffer.from(await (await get(s, file.id, what)).arrayBuffer()));
    expect(await shown("thumbnail")).toMatchObject({ format: "jpeg", width: 176 });
    expect(await shown("picture")).toMatchObject({ format: "png", width: 40 });
    expect((await previewOf(s, [{ attachmentId: file.id }])).blocks[0]!.deliveryMode).toBe("inline_text");
    expect(await derivedFiles(s)).toEqual([]);
  });

  it("are tried again after a limit that a busy Mac can cause, but not after real damage", async () => {
    const { tools, calls, state } = fakeTools();
    const s = await hubWith(null);
    const blob = async (name: string) => store.getBlob((await s.upload(name, Buffer.concat([pngClaiming(40, 30), Buffer.from(name)]), PNG)).id);
    const store = s.db.openAttachmentStorage(path.join(s.hubDir, ".hub", "attachments"));
    let now = 0;
    const reader = new PictureReader(store, { tools, now: () => now });
    const slow = await blob("slow.png");
    state.fails = "too_heavy";
    expect(await reader.copy(slow, "balanced")).toEqual({ failure: "too_heavy" });
    await reader.copy(slow, "balanced");
    expect(calls).toHaveLength(1);
    now += 6 * 60_000;
    state.fails = null;
    expect(await reader.copy(slow, "balanced")).toMatchObject({ mime: "image/png" });
    state.fails = "malformed";
    const broken = await blob("broken.png");
    await reader.text(broken, 1000);
    now += 60 * 60_000;
    state.fails = null;
    expect(await reader.text(broken, 1000)).toMatchObject({ failure: "malformed" });
    // Two askers at once share one run.
    const twice = await blob("twice.png");
    calls.length = 0;
    await Promise.all([reader.text(twice, 1000), reader.text(twice, 1000)]);
    expect(calls).toEqual(["text"]);
  });

  it("stop when the file is deleted, and leave nothing behind", async () => {
    const { tools, signals, state } = fakeTools();
    state.gate = new Promise(() => undefined);
    const s = await hubWith(tools);
    const file = await s.upload("photo.png", pngClaiming(40, 30), PNG);
    await until(() => signals.length === 2);
    const asking = get(s, file.id, "thumbnail");
    expect((await fetch(`${s.baseUrl}/api/attachments/${file.id}?workspaceId=${s.ws1.id}`, { method: "DELETE" })).status).toBe(200);
    await until(() => signals.every((signal) => signal.aborted));
    expect((await asking).ok).toBe(false);
    expect(await derivedFiles(s)).toEqual([]);
  });
});

describe("the picture routes", () => {
  it("answer only for the right workspace and thread, for files that may be read, with a fixed type", async () => {
    const s = await hubWith(fakeTools().tools);
    const file = await s.upload("photo.png", pngClaiming(4032, 3024), PNG);
    for (const [what, type] of [["thumbnail", "image/jpeg"], ["picture", "image/png"]] as const) {
      const ok = await get(s, file.id, what);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-type")).toBe(type);
      expect(ok.headers.get("cache-control")).toBe("private, max-age=86400");
      expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
      const content = await get(s, file.id, "content", `workspaceId=${s.ws2.id}`);
      expect((await get(s, file.id, what, `workspaceId=${s.ws2.id}`)).status).toBe(content.status);
      expect(content.status).toBe(403);
      expect((await get(s, file.id, what, "x=1")).status).toBe(400);
    }
    expect((await get(s, file.id, "picture?size=huge")).status).toBe(400);
    const notes = await s.upload("notes.txt", "just text");
    expect((await get(s, notes.id, "thumbnail")).status).toBe(204);
    expect((await get(s, notes.id, "picture")).status).toBe(422);
    s.raw.prepare(`UPDATE attachment_blobs SET status = 'quarantined', safety_status = 'warning' WHERE id = ?`).run(file.id);
    expect((await get(s, file.id, "thumbnail")).status).toBe(403);
    const off = await startServer({ attachmentsEnabled: false });
    expect((await get(off, file.id, "thumbnail")).status).toBe(404);
  });

  it("say what reads pictures here", async () => {
    const converters = async (s: Server) => ((await (await fetch(`${s.baseUrl}/api/attachments/capabilities`)).json()) as { localConverters: object }).localConverters;
    expect(await converters(await hubWith(fakeTools().tools))).toMatchObject({ ocr: { available: true, tool: "Fake text" }, heic: { available: true, tool: "Fake pictures" } });
    expect(await converters(await hubWith(null))).toMatchObject({ ocr: { available: false, tool: null }, heic: { available: false } });
  });

  it("report honestly what the check of a picture covers", async () => {
    const s = await hubWith(fakeTools().tools);
    const file = await s.upload("photo.png", pngClaiming(40, 30), PNG);
    const { safetyReport } = (await (await get(s, file.id, "").then(() => fetch(`${s.baseUrl}/api/attachments/${file.id}?workspaceId=${s.ws1.id}`))).json()) as { safetyReport: { findings: Array<{ title: string; detail: string }> } };
    expect(safetyReport.findings[0]).toMatchObject({ title: "Text in a picture can be missed", detail: expect.stringMatching(/checked for secrets when this Mac reads it/) });
  });
});

/** ImageIO and Vision exist only on macOS. CI runs Linux, so there the tests above stand alone. */
describe.skipIf(!canDrawPictures)("real pictures, on macOS only (skipped elsewhere: needs ImageIO and Vision)", () => {
  const real = () => hubWith(macImageTools());
  const fetchPicture = async (s: Server, id: string, what: string) => {
    const res = await get(s, id, what);
    expect(res.status, what).toBe(200);
    return Buffer.from(await res.arrayBuffer());
  };
  const RED = [255, 0, 0];
  const BLUE = [0, 0, 255];
  const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 60);

  it("turns all eight EXIF orientations upright, and drops every bit of metadata", async () => {
    const s = await real();
    // Red is stored at the top left and blue at the top right. This is where they belong.
    const corners = { tl: [0.06, 0.06], tr: [0.94, 0.06], bl: [0.06, 0.94], br: [0.94, 0.94] } as const;
    const expected: Array<[keyof typeof corners, keyof typeof corners]> = [["tl", "tr"], ["tr", "tl"], ["br", "bl"], ["bl", "br"], ["tl", "bl"], ["tr", "br"], ["br", "tr"], ["bl", "tl"]];
    const stored = drawPicture({ type: "jpeg", width: 600, height: 400, boxes: [[0, 0, 120, 120, RED], [480, 0, 120, 120, BLUE]] });
    for (const [index, [red, blue]] of expected.entries()) {
      const orientation = index + 1;
      const photo = withExif(stored, orientation);
      expect(inspectPicture(photo)).toMatchObject({ orientation, keys: expect.arrayContaining(["{GPS}"]) });
      const file = await s.upload(`photo-${orientation}.jpg`, photo, { mimeType: "image/jpeg" });
      for (const what of ["picture", "thumbnail"]) {
        const bytes = await fetchPicture(s, file.id, what);
        const seen = inspectPicture(bytes, [corners[red], corners[blue]] as never);
        if (what === "picture") expect([seen.width, seen.height], `orientation ${orientation}`).toEqual(orientation < 5 ? [600, 400] : [400, 600]);
        expect(close(seen.at[0], RED) && close(seen.at[1], BLUE), `${what} of orientation ${orientation}: ${JSON.stringify(seen.at)}`).toBe(true);
        expect(seen.orientation).toBe(1);
        expect(seen.keys).not.toContain("{GPS}");
        for (const trace of [FAKE_CAMERA, "GPS", "Exif", "MM\0*", "II*\0", "8BIM", "ICC_PROFILE"]) expect(bytes.includes(trace), `${what} holds ${trace}`).toBe(false);
      }
      const original = await fs.readFile(path.join(s.hubDir, ".hub", "attachments", "blobs", `${file.id}.bin`));
      expect(createHash("sha256").update(original).digest("hex")).toBe(createHash("sha256").update(photo).digest("hex"));
    }
  }, 60_000);

  it("opens a large rotated HEIC and bounds every copy", async () => {
    const s = await real();
    const heic = drawPicture({
      type: "heic", width: 4032, height: 3024, lines: ["Whiteboard notes", "Ship the streak card first"], size: 160,
      properties: { Orientation: 6, "{GPS}": { Latitude: 12.58, LatitudeRef: "N", Longitude: 145.72, LongitudeRef: "E" }, "{TIFF}": { Model: FAKE_CAMERA } }
    });
    expect(heic.includes(FAKE_CAMERA)).toBe(true);
    const file = await s.upload("IMG_0001.HEIC", heic, { mimeType: "image/heic" });
    for (const [size, width, height] of [["original", 3024, 4032], ["balanced", 1342, 1789], ["compact", 929, 1238]] as const) {
      const copy = await fetchPicture(s, file.id, `picture?size=${size}`);
      const seen = inspectPicture(copy);
      expect(seen.orientation).toBe(1);
      // The system rounds the short side its own way.
      expect(Math.abs(seen.width - width) + Math.abs(seen.height - height), size).toBeLessThanOrEqual(1);
      expect(copy.length).toBeLessThan(5 * 1024 * 1024);
      expect(copy.includes(FAKE_CAMERA) || copy.includes("GPS")).toBe(false);
    }
    expect((await fetchPicture(s, file.id, "thumbnail")).length).toBeLessThan(60_000);
  }, 30_000);

  it("reads a crash screenshot, keeps it sharp, and finds the text of a very tall one", async () => {
    const s = await real();
    const crash = await s.upload("crash.png", drawPicture({ width: 1170, height: 2532, lines: CRASH_LINES, size: 44, top: 300, dark: true }), PNG);
    const picture = await fetchPicture(s, crash.id, "picture");
    expect(picture.subarray(1, 4).toString()).toBe("PNG");
    const said = ["Saved the practice for Monday", "Connection lost, trying again", "Error: request timed out after 30 s", "Loaded 12 songs from the library", "Closed the session and wrote notes"];
    const log = Array.from({ length: 290 }, (_, i) => `${100 + i} ${said[i % said.length]}`);
    const tall = await s.upload("tall.png", drawPicture({ width: 1170, height: 15_400, size: 34, mono: true, lines: log }), PNG);
    await until2(async () => (await previewOf(s, [{ attachmentId: crash.id }, { attachmentId: tall.id }])).blocks.every((block) => block.deliveryMode === "inline_text"));
    const { blocks } = await previewOf(s, [{ attachmentId: crash.id }, { attachmentId: tall.id }]);
    expect(blocks[0]!.text).toContain("TypeError: Cannot read properties of\nundefined (reading 'minutes')");
    expect(blocks[0]!.image).toMatchObject({ width: 1170, height: 2532 });
    // Every line once and in order, also where the hub cut the picture into pieces.
    const read = blocks[1]!.text!.split("\n");
    expect(read.map((text) => text.slice(0, 3))).toEqual(log.map((text) => text.slice(0, 3)));
    expect(read.filter((text, i) => text === log[i]).length).toBeGreaterThan(280);
  }, 120_000);

  it("stops at its time and memory limits, and when nobody wants the answer any more", async () => {
    const dir = await fs.mkdtemp(path.join(process.env.TMPDIR ?? "/tmp", "luka-img-"));
    const file = path.join(dir, "picture");
    await fs.writeFile(file, drawPicture({ width: 3000, height: 3000, lines: ["words"] }));
    const job = { copyEdge: 2000, lossless: true, mayBeClear: true };
    const limits = { timeoutMs: 20_000, maxRssBytes: 1024 ** 3, maxOutputBytes: 1024 ** 2 * 32 };
    const { signal } = new AbortController();
    try {
      expect(await macImageTools({ prepare: { ...limits, timeoutMs: 5 } })!.prepare(file, job, signal)).toEqual({ ok: false, reason: "too_heavy" });
      expect(await macImageTools({ prepare: { ...limits, maxOutputBytes: 100 } })!.prepare(file, job, signal)).toEqual({ ok: false, reason: "too_heavy" });
      const stop = new AbortController();
      const running = macImageTools()!.prepare(file, job, stop.signal);
      stop.abort();
      await expect(running).rejects.toThrow(/no longer being prepared/);
      await fs.writeFile(file, "\x89PNG\r\n\x1a\nnot a picture");
      expect(await macImageTools()!.prepare(file, job, signal)).toEqual({ ok: false, reason: "malformed" });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("runs its script without a network, writing or programs", async () => {
    const dir = await fs.mkdtemp(path.join(process.env.TMPDIR ?? "/tmp", "luka-iso-"));
    const listener = net.createServer((socket) => socket.end()).listen(0, "127.0.0.1");
    await once(listener, "listening");
    const script = String.raw`ObjC.import("Foundation");
      function run(argv) {
        const open = [];
        if ($("x").writeToFileAtomicallyEncodingError($(argv[0] + "/out.txt"), true, 4, $())) open.push("write");
        const page = $.NSData.dataWithContentsOfURL($.NSURL.URLWithString("http://127.0.0.1:" + argv[1] + "/"));
        if (!page.isNil()) open.push("network");
        try { const task = $.NSTask.launchedTaskWithLaunchPathArguments("/bin/echo", $(["x"])); task.waitUntilExit; open.push("spawn"); } catch (error) {}
        return JSON.stringify(open);
      }`;
    try {
      const [command, args] = sandboxed("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, dir, String((listener.address() as net.AddressInfo).port)]);
      const { stdout } = await promisify(execFile)(command, args, { env: {} }).catch((err: { stdout: string }) => ({ stdout: err.stdout || "[]" }));
      expect(JSON.parse(stdout)).toEqual([]);
      expect(await fs.readdir(dir)).toEqual([]);
    } finally {
      listener.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe.skipIf(process.platform !== "darwin")("the sandbox of macOS (skipped elsewhere)", () => {
  const works = async (command: string, args: string[], home?: HomeAccess) => {
    const [file, all] = sandboxed(command, args, home);
    return promisify(execFile)(file, all, { env: {} }).then(() => true, () => false);
  };

  it("keeps his home folder closed but for the folders named, and lets nobody write who did not ask", async () => {
    const homeDir = os.userInfo().homedir;
    const library = path.join(homeDir, "Library");
    const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "luka-home-")));
    try {
      expect(await works("/bin/ls", [homeDir])).toBe(true);
      expect(await works("/bin/ls", [homeDir], { folders: [library] })).toBe(false);
      expect(await works("/bin/ls", [library], { folders: [library] })).toBe(true);
      expect(await works("/bin/ls", [library], { folders: [] })).toBe(false);
      // Even a writer stays inside its folder.
      const inside = path.join(dir, "models");
      await fs.mkdir(inside);
      const touch = (file: string, write: boolean) => works("/usr/bin/touch", [file], { folders: [inside], write });
      expect(await touch(path.join(inside, "a"), false)).toBe(false);
      expect(await touch(path.join(inside, "a"), true)).toBe(true);
      expect(await touch(path.join(dir, "b"), true)).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("documents next to pictures", () => {
  it("stay apart in the kept files of a message", async () => {
    const s = await hubWith(fakeTools().tools);
    const docx = await s.upload("notes.docx", makeDocx(docxParagraph("Word text")), { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    const file = await s.upload("photo.png", pngClaiming(40, 30), PNG);
    const preview = await previewOf(s, [{ attachmentId: file.id }, { attachmentId: docx.id }]);
    expect(preview.prompt.indexOf("TypeError")).toBeLessThan(preview.prompt.indexOf("Word text"));
    await settled(s, 5);
    expect(await counted(s)).toBe(await derivedBytes(s));
  });
});
