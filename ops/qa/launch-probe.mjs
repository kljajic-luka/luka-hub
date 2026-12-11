#!/usr/bin/env node
/* global console, URL, setTimeout, clearTimeout */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { bootHub, ensureBuild, ROOT } from "./hub.mjs";

process.removeAllListeners("warning");

/**
 * Launch without a flash, measured (ADR 0048 A4, report slice 4).
 *
 *   node ops/qa/launch-probe.mjs [--runs 10]
 *
 * Compiles the Mac app's Swift source to a bare binary (no bundle, so it shares no settings
 * with the installed Luka Hub.app), boots the QA kit's throwaway hub on a free port, and
 * cold-launches the app N times with LUKA_HUB_PORT pointing at it. In probe mode the app
 * snapshots its web view every frame for 2.5 s after the window appears, samples nine points
 * per frame (transparent pixels count as the window background) and quits. A frame with five
 * or more samples lighter than 50 % luminance in the dark theme is a flash. It never touches
 * the live hub on port 3001. Each launch shows a window for about three seconds.
 */

const args = process.argv.slice(2);
const runs = Number(args[args.indexOf("--runs") + 1]) || 10;
if (process.platform !== "darwin") {
  console.log("launch-probe: macOS only");
  process.exit(0);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-launch-"));
let hub;
try {
  console.log(`launch-probe: build ${ensureBuild(scratch)}`);
  const bin = path.join(scratch, "LukaHub");
  execFileSync("/usr/bin/swiftc", ["-O", "-framework", "Cocoa", "-framework", "WebKit", "-framework", "IOKit", "-framework", "UserNotifications", path.join(ROOT, "apps/mac/Sources/main.swift"), "-o", bin], { stdio: "inherit" });
  hub = await bootHub(scratch, {});
  const port = new URL(hub.base).port;
  const results = [];
  for (let i = 1; i <= runs; i += 1) {
    const out = path.join(scratch, `probe-${i}.json`);
    await new Promise((resolve) => {
      const child = spawn(bin, [], {
        env: { ...process.env, LUKA_HUB_PORT: port, LUKA_HUB_LAUNCH_PROBE: out, LUKA_HUB_ROOT: ROOT },
        stdio: "ignore"
      });
      const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);
      child.on("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (!fs.existsSync(out)) {
      results.push({ run: i, error: "no probe output" });
      console.log(`  run ${String(i).padStart(2)}: no output`);
      continue;
    }
    const p = JSON.parse(fs.readFileSync(out, "utf8"));
    const flashes = p.theme === "dark" ? p.frames.filter((f) => f.light >= 5) : [];
    const hubFrames = p.frames.filter((f) => f.page === "hub").length;
    results.push({ run: i, revealMs: p.revealMs, revealedBy: p.revealedBy, frames: p.frames.length, hubFrames, flashes: flashes.length, theme: p.theme });
    console.log(`  run ${String(i).padStart(2)}: reveal ${p.revealMs} ms (${p.revealedBy}), ${p.frames.length} frames (${hubFrames} of the hub), ${flashes.length} flash frame(s), ${p.theme}`);
  }
  const ok = results.filter((r) => !r.error);
  const flashes = ok.reduce((a, r) => a + r.flashes, 0);
  const reveal = ok.map((r) => r.revealMs).sort((a, b) => a - b);
  const median = reveal[Math.floor(reveal.length / 2)];
  console.log(`launch-probe: ${ok.length}/${runs} launches measured, ${flashes} flash frame(s), median reveal ${median} ms`);
  fs.writeFileSync(path.join(ROOT, "qa-gallery", "launch-probe.json"), `${JSON.stringify({ at: new Date().toISOString(), results }, null, 2)}\n`, { flag: "w" });
  process.exitCode = ok.length === runs && flashes === 0 ? 0 : 1;
} catch (err) {
  console.error(`launch-probe failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  hub?.child.kill("SIGTERM");
  fs.rmSync(scratch, { recursive: true, force: true });
}
