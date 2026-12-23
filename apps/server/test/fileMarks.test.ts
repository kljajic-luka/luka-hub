import fs from "node:fs/promises";
import path from "node:path";
import { type AgentRequest, CAPABILITY_PROBE_SCHEMA_VERSION, type FileMark } from "@luka-ai-hub/core";
import { describe, expect, it, type TestContext } from "vitest";
import { getRunOutputsDir } from "../src/outputs.js";
import type { StillTools } from "../src/runFiles/stillTools.js";
import { filesHub, png } from "./helpers/filesRun.js";

/**
 * "Go with Lagoon" and a numbered pin on their way to an engine (ADR 0082 slice 08): which file,
 * which version, which spot, and a crop that is cut from the version he saw.
 */
type Hub = Awaited<ReturnType<typeof filesHub>>;
const CROP = png(9, 64, 48);
const none = () => Promise.resolve({ ok: false as const, reason: "unavailable" as const });

/** Notes what it cuts, and answers with a small PNG. */
function fakeCrops(fail = 0) {
  const cut: Array<{ from: Buffer; x: number; y: number }> = [];
  let left = fail;
  const tools: StillTools = {
    picture: none, poster: none,
    crop: async (file, { x, y }) => {
      cut.push({ from: await fs.readFile(file), x, y });
      if (left-- > 0) return { ok: false, reason: "too_heavy" };
      return { ok: true, width: 64, height: 48, data: CROP.toString("base64") };
    }
  };
  return { tools, cut };
}

async function setup(t: TestContext, opts: Parameters<typeof filesHub>[0] = {}) {
  const h = await filesHub(opts);
  t.onTestFinished(h.close);
  const made = await h.start((dir) => fs.writeFile(path.join(dir, "lagoon.png"), png(1)));
  const [lagoon] = (await made.end()).message.metadata!.outputs!;
  return { h, lagoon: lagoon! };
}
const pin = (id: string, over: Partial<Extract<FileMark, { kind: "pin" }>> = {}): FileMark =>
  ({ kind: "pin", n: 1, id, version: 1, title: "Lagoon", x: 25, y: 60.5, note: "Make this warmer", ...over });
const pick = (id: string, version = 1): FileMark => ({ kind: "pick", id, version, title: "Lagoon" });

/** Sends one message and says what the engine got, and what the thread kept. */
async function send(h: Hub, message: Record<string, unknown>) {
  let request: AgentRequest | undefined;
  const run = await h.start((_dir, step) => { request = step.request; return Promise.resolve(); }, message);
  await run.end();
  const asked = h.db.listMessages(h.thread.id).filter((m) => m.role === "user").at(-1)!;
  return { request: request!, asked };
}
const refusal = async (h: Hub, body: Record<string, unknown>) =>
  (await h.req("/api/chat/stream", { method: "POST", body: JSON.stringify({ workspaceId: "global", threadId: h.thread.id, agent: "claude", prompt: "x", ...body }) })).status;
const pathIn = (text: string, about: string) => new RegExp(`${about}.*?: (/[^\\n]+?)(?: \\(saved|$)`, "m").exec(text)![1]!;

describe("a marked file, for the engine", () => {
  it("comes with the version he saw and a crop of it, also when the file was written again since", async (t) => {
    const crops = fakeCrops();
    const { h, lagoon } = await setup(t, { stillTools: crops.tools });
    // Written again by its own run's folder, so the file on disk is not what he saw.
    await fs.writeFile(path.join(getRunOutputsDir(h.hubDir, lagoon.runId), "lagoon.png"), png(2));
    const { request, asked } = await send(h, { prompt: "Like this", fileMarks: [pick(lagoon.id), pin(lagoon.id)] });

    expect(request.prompt).toMatch(/^Like this\n\n<marked_files>\n/);
    expect(request.prompt).toContain('I picked "Lagoon" (lagoon.png, version 1). Go with this one.');
    expect(request.prompt).toContain('Point 1 is on "Lagoon" (lagoon.png, version 1), 25% from its left edge and 60.5% from its top edge: Make this warmer');
    expect(crops.cut).toEqual([{ from: png(1), x: 25, y: 60.5 }]);
    const [copy, crop] = [pathIn(request.prompt, "- lagoon.png, version 1"), pathIn(request.prompt, "A crop around point 1")];
    expect([path.extname(copy), await fs.readFile(copy)]).toEqual([".png", png(1)]);
    expect(await fs.readFile(crop)).toEqual(CROP);
    expect(request.addDirs).toContain(path.dirname(copy));
    expect(path.dirname(crop)).toBe(path.dirname(copy));
    expect(request.images).toBeUndefined();
    // The thread keeps his words alone, and the marks beside them.
    expect(asked.content).toBe("Like this");
    expect(asked.metadata?.fileMarks).toMatchObject({ marks: [pick(lagoon.id), pin(lagoon.id)] });
    expect((asked.metadata!.fileMarks as { text: string }).text).toContain(crop);
  });

  it("can be the whole message, and the same crop is not cut twice", async (t) => {
    const crops = fakeCrops();
    const { h, lagoon } = await setup(t, { stillTools: crops.tools });
    const { request, asked } = await send(h, { prompt: "", fileMarks: [pin(lagoon.id)] });
    expect(request.prompt.startsWith("<marked_files>")).toBe(true);
    expect(asked.content).toBe("");
    const copy = pathIn(request.prompt, "- lagoon.png, version 1");
    // What an agent did to its copy is not what the next one gets.
    await fs.writeFile(copy, "scribble");
    await send(h, { prompt: "Again", fileMarks: [pin(lagoon.id)] });
    expect(await fs.readFile(copy)).toEqual(png(1));
    expect(crops.cut).toHaveLength(1);
    expect(await refusal(h, { prompt: "", fileMarks: [] })).toBe(400);
  });

  it("is a picture for an engine that proved it can see one", async (t) => {
    const { h, lagoon } = await setup(t, { stillTools: fakeCrops().tools, claude: { cliVersion: "2.1.340", model: "opus" } });
    h.db.attachmentCapabilities.save({
      agent: "claude", cliVersion: "2.1.340", model: "claude-opus-5-5", modelAliases: ["opus"], executionMode: "ask",
      probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION, source: "live_probe", probedAt: new Date().toISOString(),
      visionDelivery: "verified", visionTransport: "stdin_ndjson_base64_image", scopedFileRead: "verified",
      resumeWithAttachment: "verified", deniedIsolation: "verified", residualHostAccess: "none", cases: []
    });
    const { request, asked } = await send(h, { prompt: "Here", fileMarks: [pin(lagoon.id), pin(lagoon.id, { n: 2, x: 90, note: "" })] });
    expect(request.promptOverStdin).toBe(true);
    expect(request.images).toMatchObject([1, 2].map((imageIndex) => ({ imageIndex, mimeType: "image/png", width: 64, height: 48, filename: "lagoon.png" })));
    expect(Buffer.from(request.images![0]!.bytes)).toEqual(CROP);
    expect(request.prompt).toContain("Picture 2 of this message is a crop around point 2.");
    // Sent again later there is no picture with it, so the kept lines name the file.
    expect((asked.metadata!.fileMarks as { text: string }).text).toContain("A crop around point 2, open it");
  });

  it("goes without a crop when none can be made, and is tried again once on a busy Mac", async (t) => {
    const busy = fakeCrops(1);
    const { h, lagoon } = await setup(t, { stillTools: busy.tools });
    expect((await send(h, { fileMarks: [pin(lagoon.id)] })).request.prompt).toContain("A crop around point 1");
    expect(busy.cut).toHaveLength(2);
    const plain = await setup(t);
    const { request } = await send(plain.h, { fileMarks: [pin(plain.lagoon.id)] });
    expect(request.prompt).toContain("There is no crop of point 1.");
    expect(request.prompt).toContain("25% from its left edge");
  });

  it("says so when the hub no longer has the version, and still sends", async (t) => {
    const { h, lagoon } = await setup(t, { stillTools: fakeCrops().tools });
    const old = await send(h, { fileMarks: [pick(lagoon.id, 7)] });
    expect(old.request.prompt).toContain("The hub no longer has this version.");
    expect((old.request.addDirs ?? []).filter((dir) => dir.includes("versions"))).toEqual([]);
    const gone = await send(h, { fileMarks: [pick("never-there")] });
    expect(gone.request.prompt).toContain("The hub no longer has this version.");
  });

  it("is refused when it cannot be read or belongs to another thread, and nothing is saved", async (t) => {
    const { h, lagoon } = await setup(t);
    const other = h.db.createThread({ workspaceId: "global", title: "Other", activeAgent: "claude", mode: "ask" });
    const before = h.db.listMessages(h.thread.id).length;
    expect(await refusal(h, { fileMarks: [{ kind: "pin", id: lagoon.id }] })).toBe(400);
    expect(await refusal(h, { fileMarks: [pick("../../etc")] })).toBe(400);
    expect(await refusal(h, { threadId: other.id, fileMarks: [pick(lagoon.id)] })).toBe(400);
    expect([h.db.listMessages(h.thread.id).length, h.db.listMessages(other.id).length]).toEqual([before, 0]);
    // A refused send does not hold the thread.
    expect((await send(h, { prompt: "Fine" })).asked.content).toBe("Fine");
  });

  it("makes another message of the same words", async (t) => {
    const { h, lagoon } = await setup(t);
    const body = { prompt: "This one", clientSendId: "send-marks-1", fileMarks: [pin(lagoon.id)] };
    await send(h, body);
    const count = h.db.listMessages(h.thread.id).length;
    expect(await refusal(h, body)).toBe(200);
    expect(h.db.listMessages(h.thread.id)).toHaveLength(count);
    expect(await refusal(h, { ...body, fileMarks: [pin(lagoon.id, { x: 26 })] })).toBe(409);
  });

  it("leaves with its version: nothing an agent opened stays behind", async (t) => {
    const { h, lagoon } = await setup(t, { stillTools: fakeCrops().tools });
    const { request } = await send(h, { fileMarks: [pin(lagoon.id)] });
    const dir = path.dirname(pathIn(request.prompt, "- lagoon.png, version 1"));
    expect((await fs.readdir(dir)).sort()).toEqual(["1", "1-lagoon.png", "1-point-25-60.5.png"]);
    expect((await h.req(`/api/outputs/${lagoon.id}`, { method: "DELETE" })).status).toBe(200);
    await expect(fs.readdir(dir)).rejects.toThrow("ENOENT");
  });
});
