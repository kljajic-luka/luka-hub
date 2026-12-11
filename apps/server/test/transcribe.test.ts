import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultWhisperModel } from "../src/config.js";
import { createAppServer } from "../src/server.js";
import {
  WhisperServerTranscriber,
  cleanTranscript,
  isWav,
  resolveSocketPath,
  type Transcriber
} from "../src/transcribe.js";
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
  });

  it("keeps socket paths under the macOS limit", () => {
    expect(resolveSocketPath("/short")).toBe("/short/whisper.sock");
    const long = resolveSocketPath(`/${"x".repeat(120)}`);
    expect(long.startsWith(os.tmpdir())).toBe(true);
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

describe("WhisperServerTranscriber", () => {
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

describe("default whisper model", () => {
  it("prefers large-v3-turbo when downloaded and falls back to medium.en", () => {
    expect(defaultWhisperModel("/m", (f) => f === "/m/ggml-large-v3-turbo.bin")).toBe("/m/ggml-large-v3-turbo.bin");
    expect(defaultWhisperModel("/m", () => false)).toBe("/m/ggml-medium.en.bin");
  });
});
