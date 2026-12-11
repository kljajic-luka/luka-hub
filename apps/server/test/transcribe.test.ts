import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAppServer } from "../src/server.js";
import {
  WhisperServerTranscriber,
  cleanTranscript,
  isWav,
  resolveSocketPath,
  type Transcriber
} from "../src/transcribe.js";
import { missedSpeechSeconds } from "../src/speechCoverage.js";
import { VoiceRecordingStore, extensionForVoiceMime } from "../src/voiceStore.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

/** A 16 kHz mono 16-bit WAV with `samples` silent samples. */
function makeWav(samples = 1600): Buffer {
  const data = samples * 2;
  const buf = Buffer.alloc(44 + data);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + data, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(data, 40);
  return buf;
}

/** A WAV that is "speech" (a 200 Hz tone) in the given [from, to] seconds and silent elsewhere. */
function makeSpeechWav(seconds: number, speech: Array<[number, number]>): Buffer {
  const wav = makeWav(seconds * 16000);
  for (const [from, to] of speech) {
    for (let i = from * 16000; i < to * 16000; i += 1) {
      wav.writeInt16LE(Math.round(6000 * Math.sin((2 * Math.PI * 200 * i) / 16000)), 44 + i * 2);
    }
  }
  return wav;
}

async function tmpDir(): Promise<string> {
  // Short path: unix socket paths are limited to ~104 bytes on macOS.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lh-"));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function startServer(transcriber?: Transcriber, opts?: { voiceRetentionMs?: number }) {
  const root = await tmpDir();
  const { server, db } = createAppServer({
    adapters: [],
    hubDir: root,
    brainDir: path.join(root, "brain"),
    projectsRoot: path.join(root, "projects"),
    transcriber,
    voiceRetentionMs: opts?.voiceRetentionMs
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Unexpected address");
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });
  return { base: `http://127.0.0.1:${addr.port}`, root };
}

class FakeTranscriber implements Transcriber {
  received?: Buffer;
  warmed = false;
  status() {
    return { available: true, running: this.warmed, model: "fake.bin", language: "en" };
  }
  async warm() {
    this.warmed = true;
  }
  async transcribe(wav: Buffer) {
    this.received = wav;
    return { text: "hello hub", ms: 5 };
  }
  close() {}
}

describe("transcription helpers", () => {
  it("recognises WAV and strips whisper noise tags", () => {
    expect(isWav(makeWav())).toBe(true);
    expect(isWav(Buffer.from("not audio at all, definitely not a wav file header"))).toBe(false);
    expect(cleanTranscript(" [BLANK_AUDIO]  Run the   tests.\n")).toBe("Run the tests.");
    expect(cleanTranscript("(silence)")).toBe("");
    expect(cleanTranscript(" we should take it\n, improve it.\n")).toBe("we should take it, improve it.");
  });

  it("keeps socket paths under the macOS limit", () => {
    expect(resolveSocketPath("/short")).toBe("/short/whisper.sock");
    const long = resolveSocketPath(`/${"x".repeat(120)}`);
    expect(long.startsWith(os.tmpdir())).toBe(true);
  });
});

describe("missedSpeechSeconds", () => {
  const sentence = "there is a terminal command to run in the thread itself and it shows the output";

  it("is zero when the words cover the speech, and ignores pauses", () => {
    const wav = makeSpeechWav(30, [[0, 8], [20, 28]]);
    const segments = [
      { start: 0, end: 8, text: sentence },
      { start: 20, end: 28, text: sentence }
    ];
    expect(missedSpeechSeconds(wav, segments)).toBe(0);
    expect(missedSpeechSeconds(makeSpeechWav(10, []), [])).toBe(0);
  });

  it("finds speech after the last segment and segments with almost no words", () => {
    const wav = makeSpeechWav(60, [[0, 25], [30, 55]]);
    expect(missedSpeechSeconds(wav, [{ start: 0, end: 25, text: `${sentence} ${sentence}` }])).toBeGreaterThan(23);
    // The 2026-12-11 note: "ideas" was all that came back for the first 30 s.
    expect(
      missedSpeechSeconds(wav, [
        { start: 0, end: 30, text: "ideas" },
        { start: 30, end: 55, text: `${sentence} ${sentence}` }
      ])
    ).toBeGreaterThan(23);
  });
});

describe("/api/transcribe", () => {
  it("reports voice as unavailable when no transcriber is configured", async () => {
    const { base } = await startServer();
    const status = await fetch(`${base}/api/transcribe/status`);
    expect(await status.json()).toMatchObject({ available: false });
    const res = await fetch(`${base}/api/transcribe`, { method: "POST", body: makeWav() });
    expect(res.status).toBe(503);
  });

  it("transcribes a WAV upload and rejects other bodies", async () => {
    const fake = new FakeTranscriber();
    const { base } = await startServer(fake);

    const bad = await fetch(`${base}/api/transcribe`, {
      method: "POST",
      headers: { "content-type": "audio/wav" },
      body: Buffer.from("x".repeat(100))
    });
    expect(bad.status).toBe(400);

    const wav = makeWav();
    const ok = await fetch(`${base}/api/transcribe`, {
      method: "POST",
      headers: { "content-type": "audio/wav" },
      body: wav
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ text: "hello hub", ms: 5 });
    expect(fake.received?.equals(wav)).toBe(true);

    const warm = await fetch(`${base}/api/transcribe/warm`, { method: "POST" });
    expect(warm.status).toBe(200);
    expect(fake.warmed).toBe(true);
  });

  it("refuses recordings over the size limit", async () => {
    const { base } = await startServer(new FakeTranscriber());
    const res = await fetch(`${base}/api/transcribe`, {
      method: "POST",
      headers: { "content-type": "audio/wav" },
      body: makeWav(7 * 1024 * 1024)
    });
    expect(res.status).toBe(413);
  });

  it("requires auth for remote (proxied) callers like every other API", async () => {
    const { base } = await startServer(new FakeTranscriber());
    const res = await fetch(`${base}/api/transcribe/status`, {
      headers: { "x-forwarded-for": "100.64.0.9" }
    });
    expect(res.status).toBe(401);
  });
});

describe("VoiceRecordingStore and /api/voice/recordings", () => {
  it("saves audio and transcript in .hub/voice, supports range playback and deletion", async () => {
    const { base, root } = await startServer();
    const payload = Buffer.from("0123456789abcdef");

    const createRes = await fetch(
      `${base}/api/voice/recordings?mimeType=${encodeURIComponent("audio/webm;codecs=opus")}&workspaceId=ws-1&threadId=t-1`,
      {
        method: "POST",
        headers: { "content-type": "audio/webm;codecs=opus" },
        body: payload
      }
    );
    expect(createRes.status).toBe(201);
    const { recording } = (await createRes.json()) as { recording: { id: string; audioFile: string; status: string } };
    expect(recording.status).toBe("uploaded");
    expect(recording.audioFile.endsWith(".webm")).toBe(true);

    const voiceDir = path.join(root, ".hub", "voice");
    expect(existsSync(path.join(voiceDir, recording.audioFile))).toBe(true);
    expect(existsSync(path.join(voiceDir, `${recording.id}.json`))).toBe(true);

    const patchRes = await fetch(`${base}/api/voice/recordings/${recording.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        status: "transcribed",
        seconds: 12.5,
        transcript: "Build the recent recordings list",
        lastError: null
      })
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { recording: { transcript?: string; status: string; seconds?: number } };
    expect(patched.recording.status).toBe("transcribed");
    expect(patched.recording.transcript).toBe("Build the recent recordings list");
    expect(patched.recording.seconds).toBe(12.5);

    const listRes = await fetch(`${base}/api/voice/recordings`);
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { recordings: Array<{ id: string }>; retentionDays: number };
    expect(listed.retentionDays).toBe(7);
    expect(listed.recordings.map((r) => r.id)).toEqual([recording.id]);

    const audioRes = await fetch(`${base}/api/voice/recordings/${recording.id}/audio`);
    expect(audioRes.status).toBe(200);
    expect(Buffer.from(await audioRes.arrayBuffer()).equals(payload)).toBe(true);

    const rangeRes = await fetch(`${base}/api/voice/recordings/${recording.id}/audio`, {
      headers: { range: "bytes=4-9" }
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("content-range")).toBe(`bytes 4-9/${payload.length}`);
    expect(Buffer.from(await rangeRes.arrayBuffer()).toString()).toBe("456789");

    const delRes = await fetch(`${base}/api/voice/recordings/${recording.id}`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    expect(existsSync(path.join(voiceDir, recording.audioFile))).toBe(false);
    expect(existsSync(path.join(voiceDir, `${recording.id}.json`))).toBe(false);
  });

  it("automatically prunes recordings older than 7 days", async () => {
    const dir = await tmpDir();
    let nowMs = Date.UTC(2026, 11, 9, 12, 0, 0);
    const store = new VoiceRecordingStore(dir, {
      retentionMs: 7 * 24 * 60 * 60 * 1000,
      now: () => nowMs
    });

    const oldRec = await store.create({
      audio: Buffer.from("old-audio"),
      mimeType: "audio/mp4",
      createdAt: new Date(nowMs - 8 * 24 * 60 * 60 * 1000).toISOString()
    });
    const freshRec = await store.create({
      audio: Buffer.from("new-audio"),
      mimeType: "audio/webm",
      createdAt: new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString()
    });

    nowMs += 10 * 60_000;
    const list = await store.list();
    expect(list.map((r) => r.id)).toEqual([freshRec.id]);
    expect(existsSync(path.join(dir, oldRec.audioFile))).toBe(false);
    expect(existsSync(path.join(dir, `${oldRec.id}.json`))).toBe(false);
    expect(existsSync(path.join(dir, freshRec.audioFile))).toBe(true);
    expect(extensionForVoiceMime("audio/mp4")).toBe(".m4a");
  });

  it("rejects remote callers and invalid ids", async () => {
    const { base } = await startServer();
    const unauth = await fetch(`${base}/api/voice/recordings`, {
      headers: { "x-forwarded-for": "100.64.0.9" }
    });
    expect(unauth.status).toBe(401);

    const badPatch = await fetch(`${base}/api/voice/recordings/bad!id`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "error" })
    });
    expect(badPatch.status).toBe(400);
  });
});

/** Stands in for whisper.cpp's server: listens on the --host unix socket. */
const FAKE_WHISPER = `
const http = require("node:http");
const args = process.argv.slice(2);
const sock = args[args.indexOf("--host") + 1];
http.createServer((req, res) => {
  if (req.url === "/inference") {
    let n = 0;
    req.on("data", (c) => (n += c.length));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ text: n > 0 ? " [BLANK_AUDIO] hello world\\n" : "" }));
    });
    return;
  }
  res.end("ok");
}).listen(sock);
`;

/** Skips most of the note on the first pass; the second (vad=false) pass returns `SECOND`. */
const FAKE_SKIPPING_WHISPER = `
const http = require("node:http");
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.writeFileSync(__dirname + "/args.json", JSON.stringify(args));
http.createServer((req, res) => {
  if (req.url !== "/inference") return res.end("ok");
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const second = /name="vad"\\r\\n\\r\\nfalse/.test(Buffer.concat(chunks).toString("latin1"));
    const text = second ? fs.readFileSync(__dirname + "/second.txt", "utf8") : "ideas";
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ text, segments: [{ start: 0, end: 20, text }] }));
  });
}).listen(args[args.indexOf("--host") + 1]);
`;

async function skippingTranscriber(secondPass: string) {
  const dir = await tmpDir();
  const file = (name: string) => path.join(dir, name);
  await fs.writeFile(file("fake.cjs"), FAKE_SKIPPING_WHISPER);
  await fs.writeFile(file("second.txt"), secondPass);
  await fs.writeFile(file("model.bin"), "fake");
  await fs.writeFile(file("vad.bin"), "fake");
  const t = new WhisperServerTranscriber({
    bin: "whisper-server",
    modelPath: file("model.bin"),
    vadModelPath: file("vad.bin"),
    prompt: "Hey, it's Luka.",
    socketPath: file("w.sock"),
    idleMs: 0,
    startupTimeoutMs: 10_000,
    spawnFn: ((_bin: string, args: string[], opts: object) =>
      spawn(process.execPath, [file("fake.cjs"), ...args], opts)) as unknown as typeof spawn
  });
  cleanups.push(() => t.close());
  return { t, args: async () => JSON.parse(await fs.readFile(file("args.json"), "utf8")) as string[] };
}

describe("WhisperServerTranscriber", () => {
  it("keeps timestamps on, filters silence and carries the hint", async () => {
    const { t, args } = await skippingTranscriber("unused");
    await t.warm();
    const used = await args();
    expect(used).not.toContain("-nt");
    expect(used).not.toContain("--no-timestamps");
    expect(used).toEqual(expect.arrayContaining(["--vad", "-vm", "--prompt", "--carry-initial-prompt"]));
  });

  it("runs a second pass when speech is missing from the text", async () => {
    const full = "ideas when there is a terminal command to run I would love a run button in the thread";
    const { t } = await skippingTranscriber(full);
    const result = await t.transcribe(makeSpeechWav(20, [[0, 20]]));
    expect(result.text).toBe(full);
    expect(result.missedSeconds).toBeUndefined();
  });

  it("says how much is missing when the second pass doesn't recover it", async () => {
    const { t } = await skippingTranscriber("Thank you.");
    const result = await t.transcribe(makeSpeechWav(20, [[0, 20]]));
    expect(result.text).toBe("ideas");
    expect(result.missedSeconds).toBeGreaterThan(15);
  });

  it("starts the engine on a unix socket, transcribes and cleans up", async () => {
    const dir = await tmpDir();
    const script = path.join(dir, "fake-whisper.cjs");
    const model = path.join(dir, "model.bin");
    await fs.writeFile(script, FAKE_WHISPER);
    await fs.writeFile(model, "fake");
    const socketPath = path.join(dir, "w.sock");

    const t = new WhisperServerTranscriber({
      bin: "whisper-server",
      modelPath: model,
      socketPath,
      idleMs: 0,
      startupTimeoutMs: 10_000,
      spawnFn: ((_bin: string, args: string[], opts: object) =>
        spawn(process.execPath, [script, ...args], opts)) as unknown as typeof spawn
    });
    cleanups.push(() => t.close());

    expect(t.status()).toMatchObject({ available: true, running: false, model: "model.bin" });
    const result = await t.transcribe(makeWav());
    expect(result.text).toBe("hello world");
    expect(t.status().running).toBe(true);
    expect(existsSync(socketPath)).toBe(true);

    t.close();
    expect(existsSync(socketPath)).toBe(false);
  });

  it("reports a missing model instead of starting", async () => {
    const dir = await tmpDir();
    const t = new WhisperServerTranscriber({
      bin: "whisper-server",
      modelPath: path.join(dir, "missing.bin"),
      socketPath: path.join(dir, "w.sock")
    });
    expect(t.status()).toMatchObject({ available: false });
    await expect(t.transcribe(makeWav())).rejects.toThrow(/model not found/i);
  });
});
