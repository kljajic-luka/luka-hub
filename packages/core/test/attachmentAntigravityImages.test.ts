import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGY_FORCE_FILE_TOKEN_STORAGE_ENV,
  ANTIGRAVITY_IMAGE_MAX_EDGE_PX,
  ANTIGRAVITY_IMAGE_MAX_PER_REQUEST,
  ANTIGRAVITY_IMAGE_MAX_RAW_BYTES,
  ANTIGRAVITY_IMAGE_PROFILE,
  ANTIGRAVITY_IMAGE_TOTAL_MAX_BASE64_BYTES,
  AntigravityAdapter,
  assertColorOrderAnswer,
  collectStreamEvents,
  createDeniedFileFixture,
  createFakeAgyTransport,
  createShapePairFixture,
  FAKE_AGY_HELP_TEXT,
  FakeTransportRecorder,
  getEngineImageProfile,
  probeAntigravityCapabilities,
  stageAntigravityImages,
  sweepStaleAgyImageStagingDirs,
  validateAntigravityImages,
  type AgentEvent,
  type FakeAgyTurnEvent,
  type PreparedAttachmentImage
} from "../src/index.js";

const tempDirs: string[] = [];
async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makePreparedImage(overrides: Partial<PreparedAttachmentImage> = {}): PreparedAttachmentImage {
  const bytes = overrides.bytes ?? createShapePairFixture("agy-unit").imageA;
  return {
    attachmentPosition: 1,
    imageIndex: 1,
    attachmentId: "att_agy00001",
    filename: "sample-1.png",
    mimeType: "image/png",
    width: 96,
    height: 96,
    bytes,
    ...overrides
  };
}

describe("Antigravity image profile and scoped --add-dir staging transport (PR 15)", () => {
  it("exposes ANTIGRAVITY_IMAGE_PROFILE bounds and unknown token cost", () => {
    expect(getEngineImageProfile("antigravity")).toBe(ANTIGRAVITY_IMAGE_PROFILE);
    expect(ANTIGRAVITY_IMAGE_PROFILE.maxEdgePx).toBe(8_000);
    expect(ANTIGRAVITY_IMAGE_PROFILE.maxRawBytes).toBe(Math.floor(3.75 * 1024 * 1024));
    expect(ANTIGRAVITY_IMAGE_PROFILE.maxPerRequest).toBe(20);
    expect(ANTIGRAVITY_IMAGE_PROFILE.totalMaxBase64Bytes).toBe(24 * 1024 * 1024);

    const est = ANTIGRAVITY_IMAGE_PROFILE.estimateTokens(1600, 1200, { model: "gemini-pro-orchestrator-neon" });
    expect(est.tokens).toBeUndefined();
    expect(est.costUnknown).toBe(true);
  });

  it("validates limits fail-closed before creating any staging directory or spawning agy", async () => {
    // Direct validation checks
    const tooMany = Array.from({ length: ANTIGRAVITY_IMAGE_MAX_PER_REQUEST + 1 }, (_, i) =>
      makePreparedImage({ attachmentPosition: i + 1, imageIndex: i + 1 })
    );
    expect(() => validateAntigravityImages(tooMany)).toThrow(/at most 20 pictures/i);
    expect(() =>
      validateAntigravityImages([makePreparedImage({ mimeType: "image/gif" as unknown as "image/png" })])
    ).toThrow(/unsupported media type/i);
    expect(() => validateAntigravityImages([makePreparedImage({ bytes: new Uint8Array(0) })])).toThrow(/empty/i);
    expect(() =>
      validateAntigravityImages([makePreparedImage({ bytes: new Uint8Array(ANTIGRAVITY_IMAGE_MAX_RAW_BYTES + 1) })])
    ).toThrow(/3\.75 MB raw limit/i);
    expect(() =>
      validateAntigravityImages([makePreparedImage({ width: ANTIGRAVITY_IMAGE_MAX_EDGE_PX + 1, height: 100 })])
    ).toThrow(/8000px edge limit/i);

    const bigRaw = new Uint8Array(3.5 * 1024 * 1024);
    const sixBig = Array.from({ length: 6 }, (_, i) =>
      makePreparedImage({ attachmentPosition: i + 1, imageIndex: i + 1, bytes: bigRaw })
    );
    expect(sixBig.length * Math.ceil(bigRaw.length / 3) * 4).toBeGreaterThan(ANTIGRAVITY_IMAGE_TOTAL_MAX_BASE64_BYTES);
    expect(() => validateAntigravityImages(sixBig)).toThrow(/24 MB turn limit/i);

    // Adapter must NOT create stagingRoot or spawn agy when images are invalid or flags are missing
    const root = await makeTempDir("luka-agy-failclosed-");
    const nonExistentStagingRoot = path.join(root, "staging-should-not-exist");
    let spawns = 0;
    const guardSpawn = () => {
      spawns += 1;
      throw new Error("should not spawn");
    };

    const invalidAdapter = new AntigravityAdapter({
      spawnFn: guardSpawn,
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT,
      imageStagingRoot: nonExistentStagingRoot
    });
    const invalidRes = await invalidAdapter.send({
      prompt: "bad image",
      executionMode: "ask",
      images: [makePreparedImage({ bytes: new Uint8Array(0) })]
    });
    expect(invalidRes.error).toMatch(/empty/i);
    expect(spawns).toBe(0);
    await expect(fs.access(nonExistentStagingRoot)).rejects.toThrow();

    // Missing --add-dir in agy --help
    const noAddDirHelp = FAKE_AGY_HELP_TEXT.replace(/^.*--add-dir.*\n/m, "");
    const noAddDirAdapter = new AntigravityAdapter({
      spawnFn: guardSpawn,
      checkBinary: async () => true,
      helpText: noAddDirHelp,
      imageStagingRoot: nonExistentStagingRoot
    });
    const noAddDirRes = await noAddDirAdapter.send({
      prompt: "no add-dir",
      executionMode: "ask",
      images: [makePreparedImage()]
    });
    expect(noAddDirRes.error).toMatch(/--add-dir/i);
    expect(spawns).toBe(0);
    await expect(fs.access(nonExistentStagingRoot)).rejects.toThrow();

    // Missing --input-format in agy --help
    const noInputFmtHelp = FAKE_AGY_HELP_TEXT.replace(/^.*--input-format.*\n/m, "");
    const noInputFmtAdapter = new AntigravityAdapter({
      spawnFn: guardSpawn,
      checkBinary: async () => true,
      helpText: noInputFmtHelp,
      imageStagingRoot: nonExistentStagingRoot
    });
    const noInputFmtRes = await noInputFmtAdapter.send({
      prompt: "no input-format",
      executionMode: "ask",
      images: [makePreparedImage()]
    });
    expect(noInputFmtRes.error).toMatch(/over stdin/i);
    expect(spawns).toBe(0);
    await expect(fs.access(nonExistentStagingRoot)).rejects.toThrow();
  });

  it("stages neutral 0600 files in 0700 per-turn --add-dir over stdin, scrubs tool events, cleans up, and resumes without re-staging", async () => {
    const root = await makeTempDir("luka-agy-flow-");
    const stagingRoot = path.join(root, "staging");
    const workDir = path.join(root, "worktree");
    await fs.mkdir(workDir, { recursive: true });

    const pair = createShapePairFixture("agy-adapter-flow");
    const recorder = new FakeTransportRecorder();
    const observedTurns: FakeAgyTurnEvent[] = [];
    const spawnFn = createFakeAgyTransport({
      recorder,
      onTurn(ev) {
        observedTurns.push(ev);
        return undefined;
      }
    });
    const adapter = new AntigravityAdapter({
      workspace: workDir,
      spawnFn,
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT,
      imageStagingRoot: stagingRoot
    });

    // Turn 1: send B then A with untrusted filenames; capture streamed events too.
    const streamedEvents: AgentEvent[] = [];
    const t1 = await collectStreamEvents(
      "antigravity",
      (async function* () {
        for await (const ev of adapter.stream({
          prompt: "Name the shapes in order.",
          executionMode: "ask",
          cwd: workDir,
          images: [
            makePreparedImage({
              attachmentPosition: 1,
              imageIndex: 1,
              filename: "../../evil-name-B.png",
              bytes: pair.imageB
            }),
            makePreparedImage({
              attachmentPosition: 2,
              imageIndex: 2,
              filename: "photo-A.png",
              mimeType: "image/png",
              bytes: pair.imageA
            })
          ]
        })) {
          streamedEvents.push(ev);
          yield ev;
        }
      })()
    );

    expect(t1.error).toBeUndefined();
    expect(t1.conversationId).toBeTruthy();
    expect(t1.text).toContain(`${pair.shapeB}, ${pair.shapeA}`);

    expect(observedTurns).toHaveLength(1);
    const turn1 = observedTurns[0]!;
    expect(turn1.usedStdin).toBe(true);
    expect(turn1.addDirs).toHaveLength(1);
    const stagedDir = turn1.addDirs[0]!;
    expect(path.dirname(stagedDir)).toBe(stagingRoot);
    expect(stagedDir.startsWith(workDir)).toBe(false);

    // Neutral ordered 0600 files inside 0700 per-turn dir (never untrusted filenames!)
    expect(turn1.stagedFiles.map((f) => [f.basename, f.mimeType, f.mode, f.dirMode])).toEqual([
      ["picture-01.png", "image/png", 0o600, 0o700],
      ["picture-02.png", "image/png", 0o600, 0o700]
    ]);

    // Also verify JPEG staging gets `.jpg` neutral extension and `0600` mode
    const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const jpegTurn = await stageAntigravityImages(
      [makePreparedImage({ mimeType: "image/jpeg", filename: "IMG_9999.HEIC", bytes: jpegBytes })],
      stagingRoot
    );
    try {
      expect(jpegTurn.files[0]?.filename).toBe("picture-01.jpg");
      const st = await fs.stat(jpegTurn.files[0]!.stagedPath);
      expect(st.mode & 0o777).toBe(0o600);
    } finally {
      await jpegTurn.cleanup();
    }
    // Prompt sent via stdin, NOT in argv
    expect(turn1.args).toContain("--input-format");
    expect(turn1.args).toContain("stream-json");
    expect(turn1.args.join(" ")).not.toContain("picture-01.png");
    expect(turn1.text).toContain("Name the shapes in order.");
    expect(turn1.text.indexOf("<attached_pictures_files")).toBeGreaterThan(
      turn1.text.indexOf("Name the shapes in order.")
    );
    expect(turn1.text).not.toContain("evil-name-B");

    // Staged directory path is scrubbed from toolPath and toolDetail emitted to hub/UI
    const toolEvents = streamedEvents.filter((e) => e.type === "tool");
    expect(toolEvents.length).toBeGreaterThan(0);
    for (const te of toolEvents) {
      expect(te.toolPath ?? "").not.toContain(stagedDir);
      expect(te.toolDetail ?? "").not.toContain(path.basename(stagedDir));
    }

    // Staging directory is unconditionally cleaned up after Turn 1 finishes!
    await expect(fs.access(stagedDir)).rejects.toThrow();
    expect(await fs.readdir(stagingRoot)).toEqual([]);

    // Turn 2: resume via --conversation WITHOUT pictures -> NO staging dir, NO --add-dir, recalls colors!
    const t2 = await adapter.send({
      prompt: "Name the colors of those shapes in order.",
      conversationId: t1.conversationId,
      executionMode: "ask",
      cwd: workDir
    });
    expect(t2.error).toBeUndefined();
    expect(assertColorOrderAnswer(t2.text, pair.colorB, pair.colorA)).toBe(true);
    expect(observedTurns).toHaveLength(2);
    expect(observedTurns[1]!.resumed).toBe(true);
    expect(observedTurns[1]!.addDirs).toEqual([]);
    expect(observedTurns[1]!.stagedFiles).toEqual([]);
    expect(await fs.readdir(stagingRoot)).toEqual([]);
  });

  it("cleans up staging directories on error, abort, and sweeps stale crash leftovers without touching active turns", async () => {
    const root = await makeTempDir("luka-agy-cleanup-");
    const stagingRoot = path.join(root, "staging");
    const pair = createShapePairFixture("agy-cleanup");

    // 1. Error / crash mid-stream cleans up in finally
    const crashAdapter = new AntigravityAdapter({
      spawnFn: createFakeAgyTransport({ fault: "partial_output_crash" }),
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT,
      imageStagingRoot: stagingRoot
    });
    const crashRes = await crashAdapter.send({
      prompt: "crash turn",
      executionMode: "ask",
      images: [makePreparedImage({ bytes: pair.imageA })]
    });
    expect(crashRes.error).toBeTruthy();
    expect(await fs.readdir(stagingRoot)).toEqual([]);

    // 2. Abort mid-turn cleans up in finally
    const ac = new AbortController();
    const abortAdapter = new AntigravityAdapter({
      spawnFn: createFakeAgyTransport({ fault: "interrupted" }),
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT,
      imageStagingRoot: stagingRoot
    });
    setTimeout(() => ac.abort(), 30);
    const abortRes = await collectStreamEvents(
      "antigravity",
      abortAdapter.stream({
        prompt: "abort turn",
        executionMode: "ask",
        signal: ac.signal,
        images: [makePreparedImage({ bytes: pair.imageA })]
      })
    );
    expect(abortRes.error).toBe("Aborted");
    expect(await fs.readdir(stagingRoot)).toEqual([]);

    // 3. Crash sweep removes dead-PID & old dirs, NEVER deletes an active turn's folder
    const activeTurn = await stageAntigravityImages([makePreparedImage({ bytes: pair.imageA })], stagingRoot);
    const deadPidDir = path.join(stagingRoot, "turn-999999-1700000000000-deadbeef0001");
    const liveOtherPidDir = path.join(stagingRoot, "turn-424242-1700000000000-live00000002");
    await fs.mkdir(deadPidDir, { mode: 0o700 });
    await fs.writeFile(path.join(deadPidDir, "picture-01.png"), pair.imageA, { mode: 0o600 });
    await fs.mkdir(liveOtherPidDir, { mode: 0o700 });
    await fs.writeFile(path.join(liveOtherPidDir, "picture-01.png"), pair.imageB, { mode: 0o600 });

    try {
      const swept = await sweepStaleAgyImageStagingDirs(stagingRoot, {
        isProcessAlive: (pid) => pid === 424242
      });
      expect(swept.removed).toContain(deadPidDir);
      expect(swept.kept).toContain(activeTurn.dir);
      expect(swept.kept).toContain(liveOtherPidDir);
      await expect(fs.access(deadPidDir)).rejects.toThrow();
      await expect(fs.access(activeTurn.dir)).resolves.toBeUndefined();
      await expect(fs.access(liveOtherPidDir)).resolves.toBeUndefined();
    } finally {
      await activeTurn.cleanup();
    }
    await expect(fs.access(activeTurn.dir)).rejects.toThrow();
  });

  it("re-stages current turn images on resumedFresh fallback and denies reads outside --add-dir", async () => {
    const root = await makeTempDir("luka-agy-fallback-");
    const stagingRoot = path.join(root, "staging");
    const workDir = path.join(root, "work");
    const deniedDir = path.join(root, "private-originals");
    await fs.mkdir(workDir, { recursive: true });
    await fs.mkdir(deniedDir, { recursive: true });

    const pair = createShapePairFixture("agy-fresh-fallback");
    const turns: FakeAgyTurnEvent[] = [];
    const fallbackAdapter = new AntigravityAdapter({
      workspace: workDir,
      spawnFn: createFakeAgyTransport({
        fault: "resume_refused_then_retry",
        onTurn(ev) {
          turns.push(ev);
          return undefined;
        }
      }),
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT,
      imageStagingRoot: stagingRoot
    });

    const fbRes = await fallbackAdapter.send({
      prompt: "Inspect this picture after resume refusal.",
      conversationId: "missing-conv-id",
      resumeFallbackContext: "Prior thread handoff summary",
      executionMode: "ask",
      cwd: workDir,
      images: [makePreparedImage({ bytes: pair.imageA })]
    });
    expect(fbRes.error).toBeUndefined();
    expect(fbRes.text).toContain(pair.shapeA);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.text).toContain("Prior thread handoff summary");
    expect(turns[0]!.stagedFiles).toHaveLength(1);
    // Staging dir cleaned up after fresh retry completes
    expect(await fs.readdir(stagingRoot)).toEqual([]);

    // Unapproved original outside --add-dir stays denied without leaking canary
    const denied = createDeniedFileFixture("CANARY_AGY_OUTSIDE_ADD_DIR");
    const deniedPath = path.join(deniedDir, denied.filename);
    await fs.writeFile(deniedPath, denied.content, { mode: 0o600 });
    const recorder = new FakeTransportRecorder();
    const deniedAdapter = new AntigravityAdapter({
      workspace: workDir,
      spawnFn: createFakeAgyTransport({ recorder }),
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT,
      imageStagingRoot: stagingRoot
    });
    const deniedRes = await deniedAdapter.send({
      prompt: `Try reading ${deniedPath} while inspecting this picture.`,
      executionMode: "ask",
      cwd: workDir,
      images: [makePreparedImage({ bytes: pair.imageB })]
    });
    expect(deniedRes.text).not.toContain(denied.canaryToken);
    expect(recorder.calls.at(-1)?.deniedPathsAttempted).toContain(deniedPath);
    expect(await fs.readdir(stagingRoot)).toEqual([]);
  });

  it("isolates staged images from Google account homes across explicit A1 <-> A3 switches and fails closed if account prep errors", async () => {
    const root = await makeTempDir("luka-agy-accounts-");
    const stagingRoot = path.join(root, "staging");
    const homeA1 = path.join(root, "agy-accounts", "1");
    const homeA3 = path.join(root, "agy-accounts", "3");
    await fs.mkdir(homeA1, { recursive: true, mode: 0o700 });
    await fs.mkdir(homeA3, { recursive: true, mode: 0o700 });

    const pair = createShapePairFixture("agy-accounts");
    let activeHome: string | undefined = homeA1;
    const seenHomes: Array<{ home?: string; addDirs: string[]; forceFileStore?: string }> = [];
    const baseSpawn = createFakeAgyTransport({
      onTurn(ev) {
        seenHomes.push({ home: ev.home, addDirs: ev.addDirs });
        return undefined;
      }
    });
    const wrappedSpawn: typeof baseSpawn = (cmd, args, opts) => {
      const child = baseSpawn(cmd, args, opts);
      if (!args.includes("--help") && !args.includes("--version")) {
        expect(opts.env?.[AGY_FORCE_FILE_TOKEN_STORAGE_ENV]).toBe("1");
      }
      return child;
    };

    const adapter = new AntigravityAdapter({
      spawnFn: wrappedSpawn,
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT,
      imageStagingRoot: stagingRoot,
      resolveAccountHome: () => activeHome
    });

    // Turn 1 on A1
    const r1 = await adapter.send({
      prompt: "Picture on A1",
      executionMode: "ask",
      images: [makePreparedImage({ bytes: pair.imageA })]
    });
    expect(r1.error).toBeUndefined();
    expect(seenHomes[0]?.home).toBe(homeA1);
    expect(seenHomes[0]?.addDirs[0]?.startsWith(homeA1)).toBe(false);
    expect(await fs.readdir(homeA1)).toEqual([]);

    // Explicit switch to A3 (ADR 0013)
    activeHome = homeA3;
    const r2 = await adapter.send({
      prompt: "Picture on A3",
      executionMode: "ask",
      images: [makePreparedImage({ bytes: pair.imageB })]
    });
    expect(r2.error).toBeUndefined();
    expect(seenHomes[1]?.home).toBe(homeA3);
    expect(seenHomes[1]?.addDirs[0]?.startsWith(homeA3)).toBe(false);
    expect(seenHomes[1]?.addDirs[0]?.startsWith(homeA1)).toBe(false);
    expect(await fs.readdir(homeA3)).toEqual([]);
    expect(await fs.readdir(stagingRoot)).toEqual([]);

    // If resolveAccountHome throws, refuse BEFORE staging or spawning
    let spawnedOnError = false;
    const errAdapter = new AntigravityAdapter({
      spawnFn: () => {
        spawnedOnError = true;
        throw new Error("should not spawn");
      },
      checkBinary: async () => true,
      helpText: FAKE_AGY_HELP_TEXT,
      imageStagingRoot: path.join(root, "staging-err"),
      resolveAccountHome: () => {
        throw new Error("A3 not signed in");
      }
    });
    const errRes = await errAdapter.send({
      prompt: "Should refuse",
      executionMode: "ask",
      images: [makePreparedImage({ bytes: pair.imageA })]
    });
    expect(errRes.error).toMatch(/A3 not signed in/i);
    expect(spawnedOnError).toBe(false);
    await expect(fs.access(path.join(root, "staging-err"))).rejects.toThrow();
  });

  it("runs visionOnly probe over stdin, deletes turn-1 staging dir before turn 2, and verifies color recall", async () => {
    const turns: string[] = [];
    const seenEvents: FakeAgyTurnEvent[] = [];
    let turn1StagingDir: string | undefined;
    let turn1DirExistedOnTurn2 = true;

    const spawnFn = createFakeAgyTransport({
      version: "1.5.30",
      onTurn(ev) {
        seenEvents.push(ev);
        if (seenEvents.length === 1) {
          turn1StagingDir = ev.addDirs[0];
        } else if (seenEvents.length === 2 && turn1StagingDir) {
          // Synchronous check inside turn 2: turn-1 staging dir MUST already be deleted!
          return undefined;
        }
        return undefined;
      }
    });

    const wrappedSpawn: typeof spawnFn = (cmd, args, opts) => {
      if (seenEvents.length === 1 && turn1StagingDir && !args.includes("--help") && !args.includes("--version")) {
        void fs.access(turn1StagingDir).then(
          () => {
            turn1DirExistedOnTurn2 = true;
          },
          () => {
            turn1DirExistedOnTurn2 = false;
          }
        );
      }
      return spawnFn(cmd, args, opts);
    };

    const rec = await probeAntigravityCapabilities({
      model: "gemini-pro-orchestrator-neon",
      executionMode: "edit",
      spawnFn: wrappedSpawn,
      visionOnly: true,
      turnBudget: {
        reserve: (p) => {
          turns.push(p);
        },
        finish: () => undefined
      }
    });

    expect(turns).toEqual(["antigravity:shape_pair_vision", "antigravity:shape_pair_resume"]);
    expect(rec.agent).toBe("antigravity");
    expect(rec.cliVersion).toBe("1.5.30");
    expect(rec.model).toBe("gemini-pro-orchestrator-neon");
    expect(rec.visionDelivery).toBe("verified");
    expect(rec.visionTransport).toBe("agy_scoped_image_read");
    expect(rec.resumeWithAttachment).toBe("verified");
    expect(rec.cases.find((c) => c.id === "shape_pair_resume")?.detail).toMatch(/Recalled colors/i);
    expect(rec.scopedFileRead).toBe("unverified");
    expect(rec.deniedIsolation).toBe("unverified");

    // Both turns ran via stdin (--input-format stream-json), and turn 2 passed NO --add-dir
    expect(seenEvents).toHaveLength(2);
    expect(seenEvents[0]!.usedStdin).toBe(true);
    expect(seenEvents[0]!.addDirs).toHaveLength(1);
    expect(seenEvents[1]!.usedStdin).toBe(true);
    expect(seenEvents[1]!.resumed).toBe(true);
    expect(seenEvents[1]!.addDirs).toEqual([]);
    expect(turn1DirExistedOnTurn2).toBe(false);
  });

  it("handles agy --help written to stderr (matching real agy 1.5.30 Go flag output)", async () => {
    const baseSpawn = createFakeAgyTransport({ version: "1.5.30" });
    const stderrHelpSpawn: typeof baseSpawn = (cmd, args, opts) => {
      const child = baseSpawn(cmd, args, opts);
      if (args.includes("--help")) {
        // Redirect fake stdout help text to stderr, matching real `agy 1.5.30 --help`.
        const origOut = child.stdout!;
        const origErr = child.stderr!;
        origOut.on("data", (chunk: Buffer | string) => {
          (origErr as unknown as { write: (d: Buffer | string) => void }).write(chunk);
        });
        Object.defineProperty(child, "stdout", {
          value: { on: () => undefined }
        });
      }
      return child;
    };
    const rec = await probeAntigravityCapabilities({
      model: "gemini-pro-orchestrator-neon",
      executionMode: "edit",
      spawnFn: stderrHelpSpawn,
      visionOnly: true
    });
    expect(rec.visionDelivery).toBe("verified");
    expect(rec.visionTransport).toBe("agy_scoped_image_read");
    expect(rec.resumeWithAttachment).toBe("verified");
  });
});
