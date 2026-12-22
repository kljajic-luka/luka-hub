/* global Buffer, console, Response */
/**
 * Throwaway QA hub launcher (PR 13): boots `createAppServer` wired with the fake Claude CLI,
 * deterministic in-memory PNG/OCR tools, and seeded fresh live_probe capability records for
 * Claude in both `ask` and `edit` modes. `CLAUDE_QA_REAL_IMAGES=on` (macOS only, the iPhone run)
 * keeps the system's own picture and text readers instead.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import {
  agyImageStagingRoot,
  AntigravityAdapter,
  CAPABILITY_PROBE_SCHEMA_VERSION,
  ClaudeCodeAdapter,
  CodexAdapter,
  createFakeAgyTransport,
  createFakeCodexTransport,
  FAKE_AGY_HELP_TEXT,
  GrokBotAdapter,
  RepoHubStore
} from "../../packages/core/dist/index.js";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const serverUrl = (rel) => pathToFileURL(path.join(ROOT, "apps", "server", "dist", rel)).href;
const { AccountsService } = await import(serverUrl("accounts.js"));
const { createAppServer } = await import(serverUrl("server.js"));
const { PersonalToolsMonitor } = await import(serverUrl("tools.js"));

/**
 * PR 16: a fake engine that got the list of earlier files says how many it sees, and with
 * "read-earlier" in the request asks for the newest one again with a `hub-files` block.
 */
function earlierFilesReply(engine, text) {
  const at = text.indexOf("## Files sent earlier in this thread");
  if (at < 0) return undefined;
  const ids = [...text.slice(at).matchAll(/^- (att_[a-z0-9_-]+) "/gm)].map((match) => match[1]);
  const seen = `${engine} sees ${ids.length} earlier file${ids.length === 1 ? "" : "s"} listed, no contents.`;
  // Only his request counts: the brief's digest of earlier turns may hold the word too.
  const request = text.slice(text.lastIndexOf("User request:") + 1);
  if (!/\bread-earlier\b/.test(request) || ids.length === 0) return seen;
  return `${seen} I need the newest one again.\n\`\`\`hub-files\n${JSON.stringify({ read: [ids.at(-1)] })}\n\`\`\``;
}

const pngChunk = (type, data) => {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
};

/** Real RGB PNG with a colored header stripe so headless Chrome decodes thumbnails & zooms natively. */
function encodeRealPng(width, height, accent = [68, 128, 224]) {
  const w = Math.max(1, Math.min(4096, Math.round(width)));
  const h = Math.max(1, Math.min(4096, Math.round(height)));
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 2;

  const rowLen = 1 + w * 3;
  const bandRow = Buffer.alloc(rowLen);
  const bodyRow = Buffer.alloc(rowLen);
  for (let x = 0; x < w; x += 1) {
    bandRow[1 + x * 3] = accent[0];
    bandRow[2 + x * 3] = accent[1];
    bandRow[3 + x * 3] = accent[2];
    bodyRow[1 + x * 3] = 236;
    bodyRow[2 + x * 3] = 240;
    bodyRow[3 + x * 3] = 246;
  }
  const rows = Buffer.alloc(rowLen * h);
  const split = Math.max(1, Math.floor(h * 0.25));
  for (let y = 0; y < h; y += 1) {
    (y < split ? bandRow : bodyRow).copy(rows, y * rowLen);
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function readPngSize(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.length >= 24 && buf.toString("ascii", 12, 16) === "IHDR") {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
  } catch {
    // Fallback below.
  }
  return { width: 2400, height: 1600 };
}

function fitToEdge(width, height, maxEdge) {
  const long = Math.max(width, height);
  if (long <= maxEdge) return { width, height };
  const scale = maxEdge / long;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  };
}

function makeQaImageTools() {
  const SECRET_KEY = ["sk", "ant", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("-");
  const line = (text, row) => ({ text, sure: 1, x: 10, y: row * 40, w: text.length * 12, h: 30 });
  const kindForSize = ({ width, height }) => {
    if (width === 1600 && height === 1200) return "secret";
    if (width === 1800 && height === 1200) return "photo";
    return "card";
  };
  return {
    names: { ocr: "QA Fake Vision OCR", decode: "QA Fake ImageIO" },
    async prepare(file, job) {
      const orig = readPngSize(file);
      const copyDims = fitToEdge(orig.width, orig.height, job.copyEdge);
      const thumbDims = fitToEdge(orig.width, orig.height, 240);
      const kind = kindForSize(orig);
      const accent = kind === "secret" ? [210, 96, 68] : kind === "photo" ? [88, 152, 92] : [68, 128, 224];
      return {
        ok: true,
        width: orig.width,
        height: orig.height,
        animated: false,
        copy: {
          mime: "image/png",
          data: encodeRealPng(copyDims.width, copyDims.height, accent).toString("base64")
        },
        thumb: encodeRealPng(thumbDims.width, thumbDims.height, accent).toString("base64")
      };
    },
    async readText(file) {
      const orig = readPngSize(file);
      const kind = kindForSize(orig);
      let found = [line("Card B label", 0)];
      if (kind === "secret") {
        found = [line("Env config", 0), line(`TOKEN=${SECRET_KEY}`, 1)];
      } else if (kind === "photo") {
        found = [];
      }
      return {
        ok: true,
        width: orig.width,
        height: orig.height,
        animated: false,
        found
      };
    },
    wake: async () => undefined
  };
}

async function main() {
  const port = Number.parseInt(process.env.PORT ?? "0", 10);
  const host = process.env.HOST ?? "127.0.0.1";
  const hubDir = process.env.HUB_DIR;
  const dbPath = process.env.HUB_DB_PATH;
  const webDistDir = process.env.WEB_DIST_DIR;
  const brainDir = process.env.BRAIN_DIR;
  const projectsRoot = process.env.PROJECTS_ROOT;
  const claudeBin = process.env.CLAUDE_BIN ?? path.join(ROOT, "ops", "qa", "claude-fake.mjs");
  const personalGitName = process.env.PERSONAL_GIT_NAME ?? "QA Kit";
  const personalGitEmail = process.env.PERSONAL_GIT_EMAIL ?? "qa@example.invalid";

  const stateDir = path.join(hubDir, ".hub");
  const accounts = new AccountsService({
    stateDir,
    claudeBin,
    claudeEnv: () => process.env,
    claudeUsage: async () => ({ windows: [], updatedAt: new Date().toISOString() }),
    run: async () => ({ code: 0, stdout: "", stderr: "" })
  });
  const claude = new ClaudeCodeAdapter({
    bin: claudeBin,
    requireIsolatedConfig: false,
    cwd: hubDir
  });
  const codexFakeLog = process.env.CODEX_FAKE_LOG || "";
  const codexSpawn = createFakeCodexTransport({
    cliVersion: "0.175.0",
    ignorePromptPaths: true,
    onTurnStart(event) {
      if (codexFakeLog) {
        const existing = fs.existsSync(codexFakeLog)
          ? JSON.parse(fs.readFileSync(codexFakeLog, "utf8"))
          : [];
        existing.push({
          threadId: event.threadId,
          turnId: event.turnId,
          model: event.model,
          resumed: event.resumed,
          inputTypes: event.input.map((item) => String(item.type ?? "")),
          imageCount: event.imageCount,
          imageMimeTypes: event.imageMimeTypes,
          hasDataUrl: event.input.some(
            (item) => item.type === "image" && typeof item.url === "string" && item.url.startsWith("data:")
          ),
          hasLocalImage: event.input.some((item) => item.type === "localImage"),
          text: event.text
        });
        fs.writeFileSync(codexFakeLog, `${JSON.stringify(existing, null, 2)}\n`);
      }
      const earlier = event.imageCount === 0 ? earlierFilesReply("Codex", event.text) : undefined;
      if (earlier) return earlier;
      if (event.imageCount > 0) {
        return `I saw ${event.imageCount} picture${event.imageCount === 1 ? "" : "s"} (${event.imageMimeTypes.join(", ")}) via Codex app-server.`;
      }
      if (event.resumed) {
        return `Resumed Codex thread ${event.threadId} with 0 pictures re-sent.`;
      }
      return "Codex received text turn with 0 pictures.";
    }
  });
  const codex = new CodexAdapter({
    bin: "codex-fake",
    cwd: hubDir,
    spawnFn: codexSpawn,
    checkBinary: async () => true
  });
  const agyFakeLog = process.env.AGY_FAKE_LOG || "";
  const agyStagingRoot = agyImageStagingRoot(hubDir);
  const agySpawn = createFakeAgyTransport({
    version: "1.5.30",
    ignorePromptPaths: true,
    onTurn(event) {
      const isStreamTurn = event.args.includes("stream-json");
      if (agyFakeLog && isStreamTurn) {
        const existing = fs.existsSync(agyFakeLog)
          ? JSON.parse(fs.readFileSync(agyFakeLog, "utf8"))
          : [];
        const stagingDirs = event.addDirs.filter((d) => d.startsWith(agyStagingRoot));
        existing.push({
          conversationId: event.conversationId,
          resumed: event.resumed,
          model: event.model,
          addDirs: event.addDirs,
          stagingDirs,
          usedStdin: event.usedStdin,
          stagedFiles: event.stagedFiles.map((f) => ({
            basename: f.basename,
            mimeType: f.mimeType,
            bytes: f.bytes,
            mode: f.mode,
            dirMode: f.dirMode
          })),
          text: event.text
        });
        fs.writeFileSync(agyFakeLog, `${JSON.stringify(existing, null, 2)}\n`);
      }
      if (!isStreamTurn) return "Reading picture.";
      const earlier = event.stagedFiles.length === 0 ? earlierFilesReply("Antigravity", event.text) : undefined;
      if (earlier) return earlier;
      if (event.stagedFiles.length > 0) {
        const summary = event.stagedFiles.map((f) => `${f.basename} ${f.mimeType}`).join(", ");
        return `I saw ${event.stagedFiles.length} picture${event.stagedFiles.length === 1 ? "" : "s"} (${summary}) via Antigravity scoped --add-dir.`;
      }
      if (event.resumed) {
        return `Resumed Antigravity conversation ${event.conversationId} with 0 pictures re-staged.`;
      }
      return "Antigravity received text turn with 0 pictures.";
    }
  });
  const antigravity = new AntigravityAdapter({
    bin: "agy-fake",
    model: "gemini-pro-orchestrator-neon",
    workspace: hubDir,
    spawnFn: agySpawn,
    checkBinary: async () => true,
    helpText: FAKE_AGY_HELP_TEXT,
    imageStagingRoot: agyStagingRoot
  });
  const grok = new GrokBotAdapter({
    hubDir,
    webhookUrl: "https://example.invalid",
    fetchFn: async () => new Response("{}")
  });
  const store = new RepoHubStore(hubDir);
  await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });

  const { server, db, autoRun } = createAppServer({
    adapters: [claude, codex, antigravity, grok],
    accounts,
    contextStore: store,
    grokBotAdapter: grok,
    toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
    hubDir,
    hubToken: process.env.HUB_TOKEN,
    webDistDir,
    brainDir,
    projectsRoot,
    dbPath,
    alwaysEdit: false,
    autoRun: {
      repoDir: hubDir,
      stateDir,
      agyBin: "/usr/bin/false",
      autoDispatch: false,
      qaSweep: false
    },
    personalGitName,
    personalGitEmail,
    attachmentsEnabled: process.env.HUB_ATTACHMENTS_TEST_ONLY === "on",
    filesInReply: process.env.HUB_FILES_IN_REPLY === "on",
    resolveAttachmentIdentities: () => ({
      claude: { cliVersion: "2.1.340", model: "opus" },
      codex: {
        cliVersion: "0.175.0",
        model: "gpt-6.2-sol",
        modelModalities: { "gpt-6.2-sol": ["text", "image"] }
      },
      antigravity: {
        cliVersion: "1.5.30",
        model: "gemini-pro-orchestrator-neon"
      }
    }),
    ...(process.env.CLAUDE_QA_REAL_IMAGES === "on"
      ? {}
      : { attachmentsStorage: { imageTools: makeQaImageTools() } })
  });

  const probedAt = new Date().toISOString();
  for (const executionMode of ["ask", "edit"]) {
    if (process.env.QA_CLAUDE_PROVEN !== "off") {
      db.attachmentCapabilities.save({
        agent: "claude",
        cliVersion: "2.1.340",
        model: "claude-opus-5-5",
        modelAliases: ["opus"],
        executionMode,
        probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
        source: "live_probe",
        probedAt,
        visionDelivery: "verified",
        visionTransport: "claude_stdin_stream_json_image",
        scopedFileRead: "verified",
        resumeWithAttachment: "verified",
        deniedIsolation: "verified",
        residualHostAccess: "none",
        cases: []
      });
    }
    if (process.env.QA_CODEX_PROVEN === "on") {
      db.attachmentCapabilities.save({
        agent: "codex",
        cliVersion: "0.175.0",
        model: "gpt-6.2-sol",
        executionMode,
        probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
        source: "live_probe",
        probedAt,
        visionDelivery: "verified",
        visionTransport: "codex_app_server_image",
        scopedFileRead: "verified",
        resumeWithAttachment: "verified",
        deniedIsolation: "verified",
        residualHostAccess: "none",
        cases: []
      });
    }
    if (process.env.QA_AGY_PROVEN === "on") {
      db.attachmentCapabilities.save({
        agent: "antigravity",
        cliVersion: "1.5.30",
        model: "gemini-pro-orchestrator-neon",
        executionMode,
        probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
        source: "live_probe",
        probedAt,
        visionDelivery: "verified",
        visionTransport: "agy_scoped_image_read",
        scopedFileRead: "verified",
        resumeWithAttachment: "verified",
        deniedIsolation: "verified",
        residualHostAccess: "none",
        cases: []
      });
    }
  }

  server.listen(port, host, () => {
    console.log(`[claude-qa-hub] listening on http://${host}:${port}`);
  });

  const shutdown = () => {
    for (const check of accounts.resetChecks) check.stop();
    void Promise.resolve(autoRun?.shutdown(1_000)).finally(() => {
      server.close(() => undefined);
      server.closeAllConnections?.();
      db.close();
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main();
