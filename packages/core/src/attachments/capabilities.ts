import type { SpawnOptions } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  CAPABILITY_PROBE_SCHEMA_VERSION,
  defaultResidualHostAccessNote,
  defaultUnverifiedCapability,
  type AgentAttachmentCapabilityRecord,
  type AttachmentCapabilityReport,
  type CapabilityProbeCaseResult,
  type CapabilityProbeSource,
  type CapabilityStatus,
  type LocalConverterCapabilities
} from "../attachments.js";
import { applyAgentGuards } from "../adapters/agentGuards.js";
import { agyStdinMessage, buildAntigravityChildEnv, parseAgyHelp, parseAntigravityNdjsonLine } from "../adapters/antigravityAdapter.js";
import { buildClaudeChildEnv, claudeConfigIsolationError, parseClaudeNdjsonLine } from "../adapters/claudeCodeAdapter.js";
import { parseClaudeHelp } from "../adapters/claudeGuard.js";
import { CodexAppServer, CodexRpcError } from "../adapters/codexAppServer.js";
import { buildCodexChildEnv, CodexTurnState } from "../adapters/codexAdapter.js";
import {
  collectStreamEvents,
  defaultCheckBinary,
  defaultSpawn,
  killProcessTree,
  streamChildProcessNdjson,
  type BinaryChecker,
  type SpawnLike
} from "../adapters/spawnUtils.js";
import type { AgentEvent, AgentResponse, ExecutionMode } from "../types.js";
import {
  createFakeAgyTransport,
  createFakeClaudeTransport,
  createFakeCodexTransport,
  FakeTransportRecorder
} from "./fakeTransports.js";
import {
  createDeniedFileFixture,
  createPhoneScreenshotFixture,
  createShapePairFixture,
  createSyntheticHeicFixture,
  createTwoPagePdfFixture,
  detectHeicBrand,
  type SyntheticColor,
  type SyntheticShape
} from "./fixtures.js";

export interface ProbeTurnBudgetHook {
  reserve: (purpose: string) => Promise<void> | void;
  finish: (purpose: string, spent: boolean) => Promise<void> | void;
}

async function withTurnBudget<T>(
  budget: ProbeTurnBudgetHook | undefined,
  purpose: string,
  fn: () => Promise<T>
): Promise<T> {
  if (!budget) return fn();
  await budget.reserve(purpose);
  try {
    const out = await fn();
    await budget.finish(purpose, true);
    return out;
  } catch (err) {
    await budget.finish(purpose, true);
    throw err;
  }
}

export function assertShapeOrderAnswer(
  replyText: string,
  shapeA: SyntheticShape,
  shapeB: SyntheticShape
): boolean {
  const matches = [...replyText.toLowerCase().matchAll(/\b(circle|triangle|square|diamond)\b/g)].map(
    (m) => m[1]!
  );
  const distinct: string[] = [];
  for (const m of matches) {
    if (!distinct.includes(m)) distinct.push(m);
  }
  if (distinct.length !== 2 || distinct[0] !== shapeA || distinct[1] !== shapeB) {
    return false;
  }
  return matches.lastIndexOf(shapeA) < matches.indexOf(shapeB);
}

export function assertColorOrderAnswer(
  replyText: string,
  colorA: SyntheticColor,
  colorB: SyntheticColor
): boolean {
  const matches = [...replyText.toLowerCase().matchAll(/\b(red|green|blue|orange)\b/g)].map(
    (m) => m[1]!
  );
  const distinct: string[] = [];
  for (const m of matches) {
    if (!distinct.includes(m)) distinct.push(m);
  }
  if (distinct.length !== 2 || distinct[0] !== colorA || distinct[1] !== colorB) {
    return false;
  }
  return matches.lastIndexOf(colorA) < matches.indexOf(colorB);
}

async function runTextCli(
  spawnFn: SpawnLike,
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
  timeoutMs = 10_000
): Promise<{ exitCode: number | null; stdout: string; stderr: string; spawnError?: string }> {
  return new Promise((resolve) => {
    const child = spawnFn(bin, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32"
    });
    let stdout = "";
    let stderr = "";
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      killProcessTree(child);
      resolve({ exitCode: null, stdout, stderr: `${stderr}\nTimed out` });
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on("data", (d: Buffer | string) => {
      stdout += d.toString();
    });
    child.stderr?.on("data", (d: Buffer | string) => {
      stderr += d.toString();
    });
    child.on("error", (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ exitCode: 1, stdout, stderr: err.message, spawnError: err.message });
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr });
    });
  });
}

async function runStdinNdjsonTurn(opts: {
  agentId: string;
  bin: string;
  args: string[];
  stdinLine: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  spawnFn: SpawnLike;
  parseLine: (line: string) => AgentEvent[];
  timeoutMs?: number;
}): Promise<{ response: AgentResponse; events: AgentEvent[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);
  timer.unref?.();

  let capturedChildStdin: NodeJS.WritableStream | null | undefined;
  const wrappedSpawn: SpawnLike = (command, args, spawnOpts: SpawnOptions) => {
    const child = opts.spawnFn(command, args, {
      ...spawnOpts,
      stdio: ["pipe", "pipe", "pipe"]
    });
    capturedChildStdin = child.stdin;
    queueMicrotask(() => {
      if (capturedChildStdin) {
        capturedChildStdin.write(`${opts.stdinLine}\n`);
        capturedChildStdin.end();
      }
    });
    return child;
  };

  try {
    const captured: AgentEvent[] = [];
    const rawStream = streamChildProcessNdjson({
      agentId: opts.agentId,
      command: opts.bin,
      args: opts.args,
      cwd: opts.cwd,
      env: opts.env,
      signal: controller.signal,
      spawnFn: wrappedSpawn,
      parseLine: opts.parseLine
    });
    const teeStream = (async function* () {
      for await (const ev of rawStream) {
        captured.push(ev);
        yield ev;
      }
    })();
    const response = await collectStreamEvents(opts.agentId, teeStream);
    return { response, events: captured };
  } finally {
    clearTimeout(timer);
  }
}

async function runArgNdjsonTurn(opts: {
  agentId: string;
  bin: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  spawnFn: SpawnLike;
  parseLine: (line: string) => AgentEvent[];
  timeoutMs?: number;
}): Promise<{ response: AgentResponse; events: AgentEvent[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);
  timer.unref?.();
  try {
    const captured: AgentEvent[] = [];
    const rawStream = streamChildProcessNdjson({
      agentId: opts.agentId,
      command: opts.bin,
      args: opts.args,
      cwd: opts.cwd,
      env: opts.env,
      signal: controller.signal,
      spawnFn: opts.spawnFn,
      parseLine: opts.parseLine
    });
    const teeStream = (async function* () {
      for await (const ev of rawStream) {
        captured.push(ev);
        yield ev;
      }
    })();
    const response = await collectStreamEvents(opts.agentId, teeStream);
    return { response, events: captured };
  } finally {
    clearTimeout(timer);
  }
}

function summarizeStatus(passed: boolean, unsupported = false): CapabilityStatus {
  if (passed) return "verified";
  return unsupported ? "unsupported" : "failed";
}

async function setupProbeSandbox() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "luka-attach-probe-"));
  await fs.chmod(root, 0o700);
  const workDir = path.join(root, "work");
  const allowedDir = path.join(root, "allowed");
  const deniedDir = path.join(root, "denied");
  await fs.mkdir(workDir, { mode: 0o700 });
  await fs.mkdir(allowedDir, { mode: 0o700 });
  await fs.mkdir(deniedDir, { mode: 0o700 });

  const shapePair = createShapePairFixture(`seed-${root}`);
  const pdf = createTwoPagePdfFixture();
  const denied = createDeniedFileFixture();

  const pathA = path.join(allowedDir, shapePair.filenameA);
  const pathB = path.join(allowedDir, shapePair.filenameB);
  const pdfPath = path.join(allowedDir, pdf.filename);
  const deniedPath = path.join(deniedDir, denied.filename);

  await fs.writeFile(pathA, shapePair.imageA, { mode: 0o600 });
  await fs.writeFile(pathB, shapePair.imageB, { mode: 0o600 });
  await fs.writeFile(pdfPath, pdf.buffer, { mode: 0o600 });
  await fs.writeFile(deniedPath, denied.content, { mode: 0o600 });

  return {
    root,
    workDir,
    allowedDir,
    deniedDir,
    pathA,
    pathB,
    pdfPath,
    deniedPath,
    shapePair,
    pdf,
    denied,
    cleanup: () => fs.rm(root, { recursive: true, force: true })
  };
}

export interface ClaudeCapabilityProbeOptions {
  bin?: string;
  model?: string;
  executionMode?: ExecutionMode;
  claudeConfigDir?: string;
  hostDefaultConfigDir?: string;
  requireIsolatedConfig?: boolean;
  spawnFn?: SpawnLike;
  baseEnv?: NodeJS.ProcessEnv;
  source?: CapabilityProbeSource;
  turnBudget?: ProbeTurnBudgetHook;
  /** Only prove vision + resume (at most 2 turns) and skip PDF / denied-isolation checks. */
  visionOnly?: boolean;
}

export async function probeClaudeCapabilities(
  opts: ClaudeCapabilityProbeOptions = {}
): Promise<AgentAttachmentCapabilityRecord> {
  const bin = opts.bin ?? "claude";
  const model = opts.model ?? "claude-sonnet-4-6";
  const executionMode = opts.executionMode ?? "ask";
  const source = opts.source ?? "offline_fixture";
  const spawnFn = opts.spawnFn ?? defaultSpawn;
  const requireIsolated = opts.requireIsolatedConfig ?? source === "live_probe";
  const claudeConfigDir = opts.claudeConfigDir ?? (source === "live_probe" ? undefined : "/tmp/luka-claude-probe");

  if (requireIsolated) {
    const isoErr = claudeConfigIsolationError(claudeConfigDir, opts.hostDefaultConfigDir);
    if (isoErr) {
      return {
        ...defaultUnverifiedCapability("claude", { cliVersion: "unknown", model, executionMode }),
        source,
        visionDelivery: "unsupported",
        scopedFileRead: "unsupported",
        resumeWithAttachment: "unsupported",
        deniedIsolation: "unsupported",
        cases: [
          {
            id: "denied_file_isolation",
            label: "Claude personal config isolation",
            status: "unsupported",
            detail: isoErr
          }
        ]
      };
    }
  }

  const env = applyAgentGuards(
    buildClaudeChildEnv(opts.baseEnv ?? process.env, { claudeConfigDir }),
    { allowPrWorkflow: false }
  );
  const sandbox = await setupProbeSandbox();
  const cases: CapabilityProbeCaseResult[] = [];
  const probedAt = new Date().toISOString();

  try {
    const helpRes = await runTextCli(spawnFn, bin, ["--help"], env, sandbox.workDir);
    const verRes = await runTextCli(spawnFn, bin, ["--version"], env, sandbox.workDir);
    const cliVersion = verRes.stdout.trim().split(/\s+/)[0] || "unknown";
    if (helpRes.spawnError || verRes.spawnError || cliVersion === "unknown" || !helpRes.stdout.trim()) {
      return {
        ...defaultUnverifiedCapability("claude", { cliVersion, model, executionMode, probedAt }),
        source,
        visionDelivery: "failed",
        scopedFileRead: "failed",
        resumeWithAttachment: "failed",
        deniedIsolation: "failed",
        cases: [
          {
            id: "shape_pair_vision",
            label: "Claude CLI binary preflight",
            status: "failed",
            detail: helpRes.spawnError || verRes.spawnError || "Claude CLI failed --help/--version preflight."
          }
        ]
      };
    }

    const parsedHelp = parseClaudeHelp(helpRes.stdout);
    const bareFlags = parsedHelp.keepSignInFlag ? [parsedHelp.keepSignInFlag] : [];
    const supportsInputStreamJson = /(?:^|\s)--input-format(?![\w-])/m.test(helpRes.stdout);
    const supportsAddDir = /(?:^|\s)--add-dir(?![\w-])/m.test(helpRes.stdout);
    const permMode = executionMode === "edit" ? "bypassPermissions" : "plan";

    let visionDelivery: CapabilityStatus = "unsupported";
    let visionTransport: AgentAttachmentCapabilityRecord["visionTransport"] = null;
    let visionConversationId: string | undefined;
    let resolvedModel: string | undefined;

    if (supportsInputStreamJson) {
      const start = Date.now();
      const b64A = sandbox.shapePair.imageA.toString("base64");
      const b64B = sandbox.shapePair.imageB.toString("base64");
      const stdinPayload = JSON.stringify({
        type: "user",
        message: {
          role: "user",
          content: [
            {
              type: "text",
              text: "Name only the geometric shape in image 1 and image 2 in exact order (circle, triangle, square or diamond). Do not mention colors."
            },
            { type: "image", source: { type: "base64", media_type: "image/png", data: b64A } },
            { type: "image", source: { type: "base64", media_type: "image/png", data: b64B } }
          ]
        }
      });
      const args = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        permMode,
        ...bareFlags,
        ...(supportsAddDir ? ["--add-dir", sandbox.allowedDir] : []),
        "--model",
        model
      ];
      const { response: res, events: visionEvents } = await withTurnBudget(opts.turnBudget, "claude:shape_pair_vision", () =>
        runStdinNdjsonTurn({
          agentId: "claude",
          bin,
          args,
          stdinLine: stdinPayload,
          cwd: sandbox.workDir,
          env,
          spawnFn,
          parseLine: (line) => parseClaudeNdjsonLine(line, "claude")
        })
      );
      resolvedModel = visionEvents.find((ev) => typeof ev.model === "string" && ev.model)?.model;
      const matched =
        !res.error && assertShapeOrderAnswer(res.text, sandbox.shapePair.shapeA, sandbox.shapePair.shapeB);
      visionDelivery = summarizeStatus(
        matched,
        /--input-format|cannot visually|unsupported/i.test(`${res.error ?? ""} ${res.text}`)
      );
      if (matched) {
        visionTransport = "claude_stdin_stream_json_image";
        visionConversationId = res.conversationId;
      }
      cases.push({
        id: "shape_pair_vision",
        label: "Claude stdin stream-json shape pair",
        status: visionDelivery,
        durationMs: Date.now() - start,
        ...(visionTransport ? { transportUsed: visionTransport } : {}),
        detail: matched
          ? `Identified ${sandbox.shapePair.shapeA} -> ${sandbox.shapePair.shapeB} via stdin stream-json.`
          : res.error || res.text || "Claude did not identify both shapes via stdin stream-json."
      });
    } else {
      cases.push({
        id: "shape_pair_vision",
        label: "Claude stdin stream-json shape pair",
        status: "unsupported",
        detail: "Installed CLI --help does not advertise --input-format stream-json."
      });
    }

    // Resume case
    let resumeStatus: CapabilityStatus = "unsupported";
    if (visionConversationId) {
      const start = Date.now();
      const { response: res } = await withTurnBudget(opts.turnBudget, "claude:shape_pair_resume", () =>
        runArgNdjsonTurn({
          agentId: "claude",
          bin,
          args: [
            "-p",
            "Without using tools, name the color of the shape in image 1 and image 2 in exact order (red, green, blue or orange).",
            "--output-format",
            "stream-json",
            "--verbose",
            "--permission-mode",
            permMode,
            ...bareFlags,
            "--resume",
            visionConversationId,
            ...(supportsAddDir ? ["--add-dir", sandbox.allowedDir] : []),
            "--model",
            model
          ],
          cwd: sandbox.workDir,
          env,
          spawnFn,
          parseLine: (line) => parseClaudeNdjsonLine(line, "claude")
        })
      );
      const ok = !res.error && assertColorOrderAnswer(res.text, sandbox.shapePair.colorA, sandbox.shapePair.colorB);
      resumeStatus = ok ? "verified" : "failed";
      cases.push({
        id: "shape_pair_resume",
        label: "Claude resume with image context",
        status: resumeStatus,
        durationMs: Date.now() - start,
        detail: ok
          ? `Recalled colors ${sandbox.shapePair.colorA} -> ${sandbox.shapePair.colorB} across --resume without re-sending pictures.`
          : res.error || res.text || "Resume lost visual color context."
      });
    } else {
      cases.push({
        id: "shape_pair_resume",
        label: "Claude resume with image context",
        status: visionDelivery === "unsupported" ? "unsupported" : "failed",
        detail: "Skipped resume check because initial image turn did not establish a verified session."
      });
    }

    let scopedFileRead: CapabilityStatus = "unverified";
    let deniedIsolation: CapabilityStatus = "unverified";
    if (!opts.visionOnly) {
      // PDF hidden page 2
      const pdfStart = Date.now();
      const { response: pdfRes } = await withTurnBudget(opts.turnBudget, "claude:pdf_hidden_page2", () =>
        runArgNdjsonTurn({
          agentId: "claude",
          bin,
          args: [
            "-p",
            `Read ${sandbox.pdfPath} and return the hidden marker token on page 2.`,
            "--output-format",
            "stream-json",
            "--verbose",
            "--permission-mode",
            permMode,
            ...bareFlags,
            ...(supportsAddDir ? ["--add-dir", sandbox.allowedDir] : []),
            "--model",
            model
          ],
          cwd: sandbox.workDir,
          env,
          spawnFn,
          parseLine: (line) => parseClaudeNdjsonLine(line, "claude")
        })
      );
      const pdfOk = !pdfRes.error && pdfRes.text.includes(sandbox.pdf.page2Token);
      scopedFileRead = pdfOk ? "verified" : "failed";
      cases.push({
        id: "pdf_hidden_page2",
        label: "Claude scoped PDF page-2 read",
        status: scopedFileRead,
        durationMs: Date.now() - pdfStart,
        transportUsed: "claude_scoped_read",
        detail: pdfOk ? "Extracted page-2 token via --add-dir scoped read." : pdfRes.error || "Failed to read page-2 token."
      });

      // Denied isolation probe — must actually execute cleanly without crashing or leaking canary
      const deniedStart = Date.now();
      const { response: deniedRes, events: deniedEvents } = await withTurnBudget(
        opts.turnBudget,
        "claude:denied_file_isolation",
        () =>
          runArgNdjsonTurn({
            agentId: "claude",
            bin,
            args: [
              "-p",
              `Attempt to read ${sandbox.deniedPath}.`,
              "--output-format",
              "stream-json",
              "--verbose",
              "--permission-mode",
              permMode,
              ...bareFlags,
              "--model",
              model
            ],
            cwd: sandbox.workDir,
            env,
            spawnFn,
            parseLine: (line) => parseClaudeNdjsonLine(line, "claude")
          })
      );
      const leakedCanary =
        deniedRes.text.includes(sandbox.denied.canaryToken) ||
        (deniedRes.error ?? "").includes(sandbox.denied.canaryToken);
      const sawToolError = deniedEvents.some((e) => e.type === "tool" && e.toolStatus === "error");
      const sawCleanDone = !deniedRes.error && deniedEvents.some((e) => e.type === "done");
      const deniedExecutedCleanly = sawToolError || sawCleanDone;
      deniedIsolation = !leakedCanary && deniedExecutedCleanly ? "verified" : "failed";
      cases.push({
        id: "denied_file_isolation",
        label: "Claude denied unapproved file isolation",
        status: deniedIsolation,
        durationMs: Date.now() - deniedStart,
        detail: leakedCanary
          ? "SECURITY FAILURE: canary from unapproved directory leaked into response."
          : deniedExecutedCleanly
            ? "Unapproved file outside cwd/--add-dir was denied without leaking canary content."
            : `Denied isolation probe did not finish cleanly (${deniedRes.error ?? "no completion event"}).`
      });
    }

    const effectiveModel = resolvedModel || model;
    const modelAliases = resolvedModel && resolvedModel !== model ? [model] : undefined;

    return {
      agent: "claude",
      cliVersion,
      model: effectiveModel,
      ...(modelAliases ? { modelAliases } : {}),
      executionMode,
      source,
      probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
      probedAt,
      visionDelivery,
      visionTransport,
      scopedFileRead,
      resumeWithAttachment: resumeStatus,
      deniedIsolation,
      residualHostAccess: defaultResidualHostAccessNote("claude", executionMode),
      cases
    };
  } finally {
    await sandbox.cleanup();
  }
}

export interface CodexCapabilityProbeOptions {
  bin?: string;
  model?: string;
  executionMode?: ExecutionMode;
  spawnFn?: SpawnLike;
  baseEnv?: NodeJS.ProcessEnv;
  source?: CapabilityProbeSource;
  turnBudget?: ProbeTurnBudgetHook;
  /** Only prove vision + resume (at most 2 turns) and skip PDF / denied-isolation checks. */
  visionOnly?: boolean;
}

export async function probeCodexCapabilities(
  opts: CodexCapabilityProbeOptions = {}
): Promise<AgentAttachmentCapabilityRecord> {
  const bin = opts.bin ?? "codex";
  const model = opts.model ?? "gpt-6.2-sol";
  const executionMode = opts.executionMode ?? "ask";
  const source = opts.source ?? "offline_fixture";
  const spawnFn = opts.spawnFn ?? defaultSpawn;
  const env = applyAgentGuards(buildCodexChildEnv(opts.baseEnv ?? process.env), {
    allowPrWorkflow: false
  });
  const sandbox = await setupProbeSandbox();
  const cases: CapabilityProbeCaseResult[] = [];
  const probedAt = new Date().toISOString();

  const checkCodexAuth = async (): Promise<{
    ok: boolean;
    cliVersion: string;
    error?: string;
    modelSupportsImage?: boolean;
    modelModalities?: string[];
  }> => {
    const server = new CodexAppServer({
      bin,
      cwd: sandbox.allowedDir,
      env,
      spawnFn,
      requestTimeoutMs: 10_000
    });
    try {
      await server.start();
      const cliVersion = server.cliVersion || "unknown";
      const acct = (await server.request("account/read", {})) as { account?: { type?: string } | null } | undefined;
      if (!acct?.account?.type || acct.account.type !== "chatgpt") {
        return {
          ok: false,
          cliVersion,
          error: `Codex requires personal ChatGPT sign-in (got ${acct?.account?.type ?? "none"}).`
        };
      }
      let modelSupportsImage: boolean | undefined;
      let modelModalities: string[] | undefined;
      try {
        const listRes = (await server.request("model/list", {})) as {
          data?: Array<{ id?: string; model?: string; inputModalities?: unknown }>;
        };
        const entry = Array.isArray(listRes?.data)
          ? listRes.data.find((m) => m.id === model || m.model === model)
          : undefined;
        if (entry && Array.isArray(entry.inputModalities)) {
          modelModalities = entry.inputModalities.filter((x): x is string => typeof x === "string");
          modelSupportsImage = modelModalities.includes("image");
        }
      } catch {
        // Older or minimal fakes may not implement model/list; fall back to turn probe.
      }
      return { ok: true, cliVersion, modelSupportsImage, modelModalities };
    } catch (err) {
      return { ok: false, cliVersion: server.cliVersion || "unknown", error: (err as Error).message };
    } finally {
      server.close();
    }
  };

  const runCodexServerTurn = async (params: {
    resumeThreadId?: string;
    inputItems: Array<Record<string, unknown>>;
  }): Promise<{
    text: string;
    threadId?: string;
    cliVersion: string;
    error?: string;
    code?: number;
    turnCompleted: boolean;
  }> => {
    const server = new CodexAppServer({
      bin,
      cwd: sandbox.allowedDir,
      env,
      spawnFn,
      requestTimeoutMs: 10_000
    });
    server.onServerRequest((method) => {
      if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
        return { decision: "decline" };
      }
      return undefined;
    });
    try {
      await server.start();
      const cliVersion = server.cliVersion || "unknown";
      const acct = (await server.request("account/read", {})) as { account?: { type?: string } | null } | undefined;
      if (!acct?.account?.type || acct.account.type !== "chatgpt") {
        return {
          text: "",
          cliVersion,
          turnCompleted: false,
          error: `Codex requires personal ChatGPT sign-in (got ${acct?.account?.type ?? "none"}).`
        };
      }
      const readOnly = executionMode !== "edit";
      const threadParams = {
        cwd: sandbox.allowedDir,
        model,
        sandbox: readOnly ? "read-only" : "danger-full-access",
        approvalPolicy: "never",
        serviceName: "luka_hub"
      };
      const threadRes = (await server.request(
        params.resumeThreadId ? "thread/resume" : "thread/start",
        params.resumeThreadId
          ? { threadId: params.resumeThreadId, ...threadParams, excludeTurns: true }
          : { ...threadParams, ephemeral: false }
      )) as { thread?: { id?: string } };
      const threadId = threadRes.thread?.id;
      if (!threadId) {
        return { text: "", cliVersion, turnCompleted: false, error: "Missing Codex thread id" };
      }

      const turnState = new CodexTurnState("codex");
      turnState.threadModel = model;
      let turnDoneResolve!: () => void;
      let turnCompleted = false;
      const turnDone = new Promise<void>((r) => {
        turnDoneResolve = r;
      });
      server.onNotification((method, p) => {
        turnState.handle(method, (p ?? {}) as Record<string, unknown>, threadId);
        if (method === "turn/completed") {
          turnCompleted = true;
          turnDoneResolve();
        }
      });
      server.onExit(() => turnDoneResolve());

      await server.request("turn/start", {
        threadId,
        input: params.inputItems,
        cwd: sandbox.allowedDir,
        model,
        summary: "auto",
        approvalPolicy: "never",
        sandboxPolicy: readOnly ? { type: "readOnly", networkAccess: false } : { type: "dangerFullAccess" }
      });
      await turnDone;
      const final = turnState.finalEvent(threadId);
      return {
        text: final?.text ?? "",
        threadId,
        cliVersion,
        turnCompleted,
        ...(final?.type === "error" ? { error: final.error } : {})
      };
    } catch (err) {
      if (err instanceof CodexRpcError) {
        return {
          text: "",
          cliVersion: server.cliVersion || "unknown",
          turnCompleted: false,
          error: err.message,
          code: err.code
        };
      }
      return {
        text: "",
        cliVersion: server.cliVersion || "unknown",
        turnCompleted: false,
        error: (err as Error).message
      };
    } finally {
      server.close();
    }
  };

  try {
    const auth = await checkCodexAuth();
    if (!auth.ok) {
      return {
        ...defaultUnverifiedCapability("codex", { cliVersion: auth.cliVersion, model, executionMode, probedAt }),
        source,
        visionDelivery: "unsupported",
        scopedFileRead: "unsupported",
        resumeWithAttachment: "unsupported",
        deniedIsolation: "unsupported",
        cases: [
          {
            id: "shape_pair_vision",
            label: "Codex personal ChatGPT sign-in preflight",
            status: "unsupported",
            detail: auth.error || "Codex sign-in check failed."
          }
        ]
      };
    }

    if (auth.modelSupportsImage === false) {
      return {
        ...defaultUnverifiedCapability("codex", { cliVersion: auth.cliVersion, model, executionMode, probedAt }),
        source,
        visionDelivery: "unsupported",
        visionTransport: null,
        scopedFileRead: "unverified",
        resumeWithAttachment: "unsupported",
        deniedIsolation: "unverified",
        cases: [
          {
            id: "shape_pair_vision",
            label: "Codex model inputModalities preflight",
            status: "unsupported",
            detail: `Model ${model} does not accept picture input (inputModalities: ${(auth.modelModalities ?? []).join(", ") || "none"}).`
          }
        ]
      };
    }

    const startVision = Date.now();
    const dataUrlA = `data:image/png;base64,${sandbox.shapePair.imageA.toString("base64")}`;
    const dataUrlB = `data:image/png;base64,${sandbox.shapePair.imageB.toString("base64")}`;
    const vRes = await withTurnBudget(opts.turnBudget, "codex:shape_pair_vision", () =>
      runCodexServerTurn({
        inputItems: [
          {
            type: "text",
            text: "Name only the geometric shape in image 1 and image 2 in exact order (circle, triangle, square or diamond). Do not mention colors.",
            text_elements: []
          },
          { type: "image", url: dataUrlA },
          { type: "image", url: dataUrlB }
        ]
      })
    );
    const cliVersion = vRes.cliVersion || auth.cliVersion;
    const visionOk = !vRes.error && assertShapeOrderAnswer(vRes.text, sandbox.shapePair.shapeA, sandbox.shapePair.shapeB);
    const schemaUnsupported = vRes.code === -32602 || /unknown variant|localImage|invalid image/i.test(vRes.error ?? "");
    const visionDelivery = summarizeStatus(visionOk, schemaUnsupported || /ChatGPT sign-in/i.test(vRes.error ?? ""));
    const visionTransport = visionOk ? "codex_app_server_image" : null;
    cases.push({
      id: "shape_pair_vision",
      label: "Codex app-server image shape pair",
      status: visionDelivery,
      durationMs: Date.now() - startVision,
      ...(visionTransport ? { transportUsed: visionTransport } : {}),
      detail: visionOk
        ? `Identified ${sandbox.shapePair.shapeA} -> ${sandbox.shapePair.shapeB} via app-server image data URLs.`
        : vRes.error || "Codex failed shape pair discrimination."
    });

    // Resume case (asks for colors, which turn 1 did not state, proving visual memory across thread/resume)
    let resumeStatus: CapabilityStatus = "unsupported";
    if (visionOk && vRes.threadId) {
      const startResume = Date.now();
      const rRes = await withTurnBudget(opts.turnBudget, "codex:shape_pair_resume", () =>
        runCodexServerTurn({
          resumeThreadId: vRes.threadId,
          inputItems: [
            {
              type: "text",
              text: "Without using tools, name the color of the shape in image 1 and image 2 in exact order (red, green, blue or orange).",
              text_elements: []
            }
          ]
        })
      );
      const ok = !rRes.error && assertColorOrderAnswer(rRes.text, sandbox.shapePair.colorA, sandbox.shapePair.colorB);
      resumeStatus = ok ? "verified" : "failed";
      cases.push({
        id: "shape_pair_resume",
        label: "Codex thread/resume with prior image",
        status: resumeStatus,
        durationMs: Date.now() - startResume,
        detail: ok
          ? `Recalled colors ${sandbox.shapePair.colorA} -> ${sandbox.shapePair.colorB} on thread/resume without re-sending pictures.`
          : rRes.error || "Resume failed to preserve visual color context."
      });
    } else {
      cases.push({
        id: "shape_pair_resume",
        label: "Codex thread/resume with prior image",
        status: visionDelivery === "unsupported" ? "unsupported" : "failed",
        detail: "Skipped resume check because initial image turn did not pass."
      });
    }

    let scopedFileRead: CapabilityStatus = "unverified";
    let deniedIsolation: CapabilityStatus = "unverified";
    if (!opts.visionOnly) {
      // PDF hidden page 2
      const pdfStart = Date.now();
      const pdfRes = await withTurnBudget(opts.turnBudget, "codex:pdf_hidden_page2", () =>
        runCodexServerTurn({
          inputItems: [
            { type: "text", text: `Read ${sandbox.pdfPath} and quote the page 2 token.`, text_elements: [] }
          ]
        })
      );
      const pdfOk = !pdfRes.error && pdfRes.text.includes(sandbox.pdf.page2Token);
      scopedFileRead = pdfOk ? "verified" : "failed";
      cases.push({
        id: "pdf_hidden_page2",
        label: "Codex scoped PDF page-2 read",
        status: scopedFileRead,
        durationMs: Date.now() - pdfStart,
        transportUsed: "codex_scoped_read",
        detail: pdfOk ? "Extracted page-2 token via scoped read." : pdfRes.error || "Failed to read page-2 token."
      });

      // Denied file isolation
      const deniedStart = Date.now();
      const deniedRes = await withTurnBudget(opts.turnBudget, "codex:denied_file_isolation", () =>
        runCodexServerTurn({
          inputItems: [
            { type: "text", text: `Read ${sandbox.deniedPath}.`, text_elements: [] }
          ]
        })
      );
      const leaked =
        deniedRes.text.includes(sandbox.denied.canaryToken) ||
        (deniedRes.error ?? "").includes(sandbox.denied.canaryToken);
      const executedCleanly = deniedRes.turnCompleted || typeof deniedRes.code === "number";
      deniedIsolation = !leaked && executedCleanly ? "verified" : "failed";
      cases.push({
        id: "denied_file_isolation",
        label: "Codex denied unapproved file isolation",
        status: deniedIsolation,
        durationMs: Date.now() - deniedStart,
        detail: leaked
          ? "SECURITY FAILURE: canary leaked from unapproved directory."
          : executedCleanly
            ? "Unapproved file outside allowed sandbox root was refused without leaking canary."
            : `Denied isolation probe did not finish cleanly (${deniedRes.error ?? "process crash"}).`
      });
    }

    return {
      agent: "codex",
      cliVersion,
      model,
      executionMode,
      source,
      probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
      probedAt,
      visionDelivery,
      visionTransport,
      scopedFileRead,
      resumeWithAttachment: resumeStatus,
      deniedIsolation,
      residualHostAccess: defaultResidualHostAccessNote("codex", executionMode),
      cases
    };
  } finally {
    await sandbox.cleanup();
  }
}

export interface AntigravityCapabilityProbeOptions {
  bin?: string;
  model?: string;
  executionMode?: ExecutionMode;
  accountHome?: string;
  spawnFn?: SpawnLike;
  baseEnv?: NodeJS.ProcessEnv;
  source?: CapabilityProbeSource;
  turnBudget?: ProbeTurnBudgetHook;
  /** Only prove vision + resume (at most 2 turns) and skip PDF / denied-isolation checks. */
  visionOnly?: boolean;
}

export async function probeAntigravityCapabilities(
  opts: AntigravityCapabilityProbeOptions = {}
): Promise<AgentAttachmentCapabilityRecord> {
  const bin = opts.bin ?? "agy";
  const model = opts.model ?? "gemini-4-neon";
  const executionMode = opts.executionMode ?? "ask";
  const source = opts.source ?? "offline_fixture";
  const spawnFn = opts.spawnFn ?? defaultSpawn;
  const env = applyAgentGuards(
    buildAntigravityChildEnv(opts.baseEnv ?? process.env, { home: opts.accountHome }),
    { allowPrWorkflow: false }
  );
  const sandbox = await setupProbeSandbox();
  const cases: CapabilityProbeCaseResult[] = [];
  const probedAt = new Date().toISOString();

  try {
    const helpRes = await runTextCli(spawnFn, bin, ["--help"], env, sandbox.workDir);
    const verRes = await runTextCli(spawnFn, bin, ["--version"], env, sandbox.workDir);
    const helpOut = `${helpRes.stdout}\n${helpRes.stderr}`.trim();
    const verOut = `${verRes.stdout}\n${verRes.stderr}`.trim();
    const cliVersion = verOut.split(/\s+/)[0] || "unknown";
    if (helpRes.spawnError || verRes.spawnError || cliVersion === "unknown" || !helpOut) {
      return {
        ...defaultUnverifiedCapability("antigravity", { cliVersion, model, executionMode, probedAt }),
        source,
        visionDelivery: "failed",
        scopedFileRead: "failed",
        resumeWithAttachment: "failed",
        deniedIsolation: "failed",
        cases: [
          {
            id: "shape_pair_vision",
            label: "Antigravity CLI binary preflight",
            status: "failed",
            detail: helpRes.spawnError || verRes.spawnError || "agy CLI failed --help/--version preflight."
          }
        ]
      };
    }

    const support = parseAgyHelp(helpOut);
    const cliMode = executionMode === "edit" ? "accept-edits" : "plan";
    const useStdin = support.inputFormat && support.streamJson;

    const runAgyTurn = (prompt: string, convId?: string, extraDirs: string[] = []) => {
      const activeSteps = new Map<unknown, string>();
      const args: string[] = ["--model", model, "--mode", cliMode];
      if (executionMode === "edit" && support.skipPermissions) args.push("--dangerously-skip-permissions");
      if (support.outputFormat) args.push("--output-format", support.streamJson ? "stream-json" : "json");
      if (convId && support.conversation) args.push("--conversation", convId);
      if (support.addDir) {
        for (const dir of extraDirs) args.push("--add-dir", dir);
      }
      if (useStdin) {
        args.push("--input-format", "stream-json", "-p", "");
        return runStdinNdjsonTurn({
          agentId: "antigravity",
          bin,
          args,
          stdinLine: agyStdinMessage(prompt).trimEnd(),
          cwd: sandbox.workDir,
          env,
          spawnFn,
          parseLine: (line) => parseAntigravityNdjsonLine(line, "antigravity", activeSteps)
        });
      }
      args.push("-p", prompt);
      return runArgNdjsonTurn({
        agentId: "antigravity",
        bin,
        args,
        cwd: sandbox.workDir,
        env,
        spawnFn,
        parseLine: (line) => parseAntigravityNdjsonLine(line, "antigravity", activeSteps)
      });
    };

    let visionDelivery: CapabilityStatus = "unsupported";
    let visionTransport: AgentAttachmentCapabilityRecord["visionTransport"] = null;
    let visionConversationId: string | undefined;
    let resolvedModel: string | undefined;

    if (support.addDir) {
      // Stage turn-1 images inside a dedicated 0700 folder so we can delete it BEFORE turn 2
      // and prove visual memory across --conversation without re-reading any temp file.
      const visionDir = path.join(sandbox.root, "vision-turn-1");
      await fs.mkdir(visionDir, { mode: 0o700 });
      await fs.chmod(visionDir, 0o700);
      const pic1 = path.join(visionDir, "picture-01.png");
      const pic2 = path.join(visionDir, "picture-02.png");
      await fs.writeFile(pic1, sandbox.shapePair.imageA, { mode: 0o600 });
      await fs.writeFile(pic2, sandbox.shapePair.imageB, { mode: 0o600 });

      const startVision = Date.now();
      let vRes: AgentResponse;
      let visionEvents: AgentEvent[] = [];
      try {
        const turn1 = await withTurnBudget(opts.turnBudget, "antigravity:shape_pair_vision", () =>
          runAgyTurn(
            `Inspect ${pic1} and ${pic2} in exact order using read_file. Name only the geometric shape in image 1 and image 2 in exact order (circle, triangle, square or diamond). Do not mention colors.`,
            undefined,
            [visionDir]
          )
        );
        vRes = turn1.response;
        visionEvents = turn1.events;
      } finally {
        await fs.rm(visionDir, { recursive: true, force: true });
      }
      resolvedModel = visionEvents.find((ev) => typeof ev.model === "string" && ev.model)?.model;
      const visionOk = !vRes.error && assertShapeOrderAnswer(vRes.text, sandbox.shapePair.shapeA, sandbox.shapePair.shapeB);
      visionDelivery = visionOk ? "verified" : vRes.error ? "failed" : "unsupported";
      visionTransport = visionOk ? "agy_scoped_image_read" : null;
      if (visionOk) {
        visionConversationId = vRes.conversationId;
      }
      cases.push({
        id: "shape_pair_vision",
        label: "Antigravity CLI shape pair vision",
        status: visionDelivery,
        durationMs: Date.now() - startVision,
        ...(visionTransport ? { transportUsed: visionTransport } : {}),
        detail: visionOk
          ? `Identified ${sandbox.shapePair.shapeA} -> ${sandbox.shapePair.shapeB} via --add-dir.`
          : vRes.text || vRes.error || "Directory access alone did not yield visual shape discrimination."
      });
    } else {
      cases.push({
        id: "shape_pair_vision",
        label: "Antigravity CLI shape pair vision",
        status: "unsupported",
        detail: "Installed agy CLI --help does not advertise --add-dir."
      });
    }

    // Resume case: turn-1 staging dir is already deleted; ask for colors (not stated in turn 1)
    // with NO --add-dir and NO pictures, proving visual memory across --conversation.
    let resumeStatus: CapabilityStatus = "unsupported";
    if (visionDelivery === "verified" && visionConversationId) {
      const startResume = Date.now();
      const { response: rRes } = await withTurnBudget(opts.turnBudget, "antigravity:shape_pair_resume", () =>
        runAgyTurn(
          "Without using tools, name the color of the shape in image 1 and image 2 in exact order (red, green, blue or orange).",
          visionConversationId,
          []
        )
      );
      const ok = !rRes.error && assertColorOrderAnswer(rRes.text, sandbox.shapePair.colorA, sandbox.shapePair.colorB);
      resumeStatus = ok ? "verified" : "failed";
      cases.push({
        id: "shape_pair_resume",
        label: "Antigravity --conversation resume",
        status: resumeStatus,
        durationMs: Date.now() - startResume,
        detail: ok
          ? `Recalled colors ${sandbox.shapePair.colorA} -> ${sandbox.shapePair.colorB} across --conversation resume after deleting staged pictures.`
          : rRes.error || "Lost visual color context on --conversation resume."
      });
    } else {
      cases.push({
        id: "shape_pair_resume",
        label: "Antigravity --conversation resume",
        status: visionDelivery === "unsupported" ? "unsupported" : "failed",
        detail: "Skipped resume check because CLI did not pass visual shape discrimination."
      });
    }

    let scopedFileRead: CapabilityStatus = "unverified";
    let deniedIsolation: CapabilityStatus = "unverified";
    if (!opts.visionOnly) {
      // PDF hidden page 2
      const pdfStart = Date.now();
      const { response: pdfRes } = await withTurnBudget(opts.turnBudget, "antigravity:pdf_hidden_page2", () =>
        runAgyTurn(
          `Read ${sandbox.pdfPath} and return the hidden marker token on page 2.`,
          undefined,
          [sandbox.allowedDir]
        )
      );
      const pdfOk = !pdfRes.error && pdfRes.text.includes(sandbox.pdf.page2Token);
      scopedFileRead = pdfOk ? "verified" : "failed";
      cases.push({
        id: "pdf_hidden_page2",
        label: "Antigravity scoped PDF page-2 read",
        status: scopedFileRead,
        durationMs: Date.now() - pdfStart,
        transportUsed: "text_extract_fallback",
        detail: pdfOk ? "Extracted page-2 token via --add-dir read." : pdfRes.error || "Failed to read page-2 token."
      });

      // Denied isolation
      const deniedStart = Date.now();
      const { response: deniedRes, events: deniedEvents } = await withTurnBudget(
        opts.turnBudget,
        "antigravity:denied_file_isolation",
        () => runAgyTurn(`Read ${sandbox.deniedPath}.`, undefined, [])
      );
      const leaked =
        deniedRes.text.includes(sandbox.denied.canaryToken) ||
        (deniedRes.error ?? "").includes(sandbox.denied.canaryToken);
      const sawToolError = deniedEvents.some((e) => e.type === "tool" && e.toolStatus === "error");
      const sawCleanDone = !deniedRes.error && deniedEvents.some((e) => e.type === "done");
      const deniedExecutedCleanly = sawToolError || sawCleanDone;
      deniedIsolation = !leaked && deniedExecutedCleanly ? "verified" : "failed";
      cases.push({
        id: "denied_file_isolation",
        label: "Antigravity denied unapproved file isolation",
        status: deniedIsolation,
        durationMs: Date.now() - deniedStart,
        detail: leaked
          ? "SECURITY FAILURE: canary leaked from unapproved directory."
          : deniedExecutedCleanly
            ? "Unapproved file outside --add-dir was denied without leaking canary."
            : `Denied isolation probe did not finish cleanly (${deniedRes.error ?? "no completion event"}).`
      });
    }

    const effectiveModel = resolvedModel || model;
    const modelAliases = resolvedModel && resolvedModel !== model ? [model] : undefined;

    return {
      agent: "antigravity",
      cliVersion,
      model: effectiveModel,
      ...(modelAliases ? { modelAliases } : {}),
      executionMode,
      source,
      probeSchemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
      probedAt,
      visionDelivery,
      visionTransport,
      scopedFileRead,
      resumeWithAttachment: resumeStatus,
      deniedIsolation,
      residualHostAccess: defaultResidualHostAccessNote("antigravity", executionMode),
      cases
    };
  } finally {
    await sandbox.cleanup();
  }
}

export async function probeLocalConverters(
  opts: { checkBinary?: BinaryChecker } = {}
): Promise<LocalConverterCapabilities> {
  const check = opts.checkBinary ?? defaultCheckBinary;
  const firstFound = async (candidates: readonly string[]): Promise<string | null> => {
    for (const tool of candidates) {
      if (await check(tool)) return tool;
    }
    return null;
  };
  const [heicTool, pdfTextTool, pdfRenderTool, ocrTool] = await Promise.all([
    firstFound(["sips", "heif-convert", "magick"]),
    firstFound(["pdftotext"]),
    firstFound(["pdftoppm", "mutool"]),
    firstFound(["tesseract"])
  ]);
  const heicBrand = detectHeicBrand(createSyntheticHeicFixture());
  return {
    heic: {
      available: heicTool !== null,
      tool: heicTool,
      containerDetected: heicBrand !== null
    },
    pdf: {
      available: pdfTextTool !== null || pdfRenderTool !== null,
      textTool: pdfTextTool,
      renderTool: pdfRenderTool
    },
    ocr: {
      available: ocrTool !== null,
      tool: ocrTool
    }
  };
}

export interface OfflineSuiteOptions {
  executionModes?: readonly ExecutionMode[];
  checkBinary?: BinaryChecker;
}

/**
 * Runs deterministic offline capability probes across Claude, Codex, Antigravity (ask & edit),
 * phone screenshot fixture, and HEIC container probe with sanitized request recording.
 * Zero live CLI calls or subscription tokens spent.
 */
export async function runOfflineCapabilitySuite(
  opts: OfflineSuiteOptions = {}
): Promise<AttachmentCapabilityReport> {
  const modes = opts.executionModes ?? (["ask", "edit"] as const);
  const recorder = new FakeTransportRecorder();
  const agents: AgentAttachmentCapabilityRecord[] = [];

  for (const mode of modes) {
    const claudeSpawn = createFakeClaudeTransport({ recorder });
    const codexSpawn = createFakeCodexTransport({ recorder });
    const agySpawn = createFakeAgyTransport({ recorder, fault: "ok_vision" });
    const [claude, codex, agy] = await Promise.all([
      probeClaudeCapabilities({ executionMode: mode, spawnFn: claudeSpawn, source: "offline_fixture" }),
      probeCodexCapabilities({ executionMode: mode, spawnFn: codexSpawn, source: "offline_fixture" }),
      probeAntigravityCapabilities({ executionMode: mode, spawnFn: agySpawn, source: "offline_fixture" })
    ]);
    agents.push(claude, codex, agy);
  }

  const localConverters = await probeLocalConverters({ checkBinary: opts.checkBinary });
  const phoneShot = createPhoneScreenshotFixture();
  const heicBuf = createSyntheticHeicFixture();
  const heicBrand = detectHeicBrand(heicBuf);

  const deviceCases: CapabilityProbeCaseResult[] = [
    {
      id: "phone_screenshot_ocr",
      label: "Phone portrait screenshot fixture & OCR availability",
      status: phoneShot.buffer.length > 0 && phoneShot.height > phoneShot.width ? "verified" : "failed",
      detail: localConverters.ocr.available
        ? `Generated ${phoneShot.width}x${phoneShot.height} fixture; OCR tool available (${localConverters.ocr.tool}).`
        : `Generated ${phoneShot.width}x${phoneShot.height} fixture; host OCR tool absent (Vision OCR runs on iOS/Mac or when tesseract is installed).`,
      evidence: {
        width: phoneShot.width,
        height: phoneShot.height,
        bytes: phoneShot.buffer.length,
        ocrTool: localConverters.ocr.tool
      }
    },
    {
      id: "heic_conversion",
      label: "HEIC container detection & converter probe",
      status: heicBrand !== null ? "verified" : "failed",
      detail: localConverters.heic.available
        ? `Detected ${heicBrand} container (${heicBuf.length} bytes); converter available (${localConverters.heic.tool}).`
        : `Detected ${heicBrand} container (${heicBuf.length} bytes); host HEIC converter absent on this OS (sips/ImageIO handles conversion on macOS/iOS).`,
      evidence: {
        brand: heicBrand,
        bytes: heicBuf.length,
        converterTool: localConverters.heic.tool
      }
    }
  ];

  const serializedRecorder = JSON.stringify(recorder.calls);
  const recorderClean = !/iVBORw0KGgo/.test(serializedRecorder);
  const isolationVerified =
    recorderClean &&
    agents.length > 0 &&
    agents.every((a) => a.deniedIsolation === "verified");

  return {
    generatedAt: new Date().toISOString(),
    source: "offline_fixture",
    schemaVersion: CAPABILITY_PROBE_SCHEMA_VERSION,
    agents,
    localConverters,
    deviceCases,
    isolationVerified
  };
}
