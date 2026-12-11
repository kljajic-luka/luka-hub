#!/usr/bin/env node
/* global console, URL, setInterval */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { bootHub, ROOT } from "./hub.mjs";

process.removeAllListeners("warning");

/**
 * A second Mac app to look at, beside the installed one (ADR 0048 F2).
 *
 *   node ops/qa/mac-app.mjs [--native-sidebar]
 *
 * Builds this checkout's app as "Luka Hub QA.app" with its own bundle id (so it shares no
 * settings with Luka Hub.app) into a temp folder, opens it against the QA kit's throwaway hub
 * and keeps both running until Ctrl-C. It never touches the live hub.
 */

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-qa-app-"));
execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "ignore" });
execFileSync(process.execPath, [path.join(ROOT, "ops", "build-mac-app.mjs"), "--out", scratch, "--skip-web"], { stdio: "inherit" });
const app = path.join(scratch, "Luka Hub QA.app");
fs.renameSync(path.join(scratch, "Luka Hub.app"), app);
const plist = path.join(app, "Contents", "Info.plist");
const set = (key, value) => execFileSync("/usr/bin/plutil", ["-replace", key, "-string", value, plist]);
set("CFBundleIdentifier", "dev.lukakljajic.lukahub.qa");
set("CFBundleName", "Luka Hub QA");
set("CFBundleDisplayName", "Luka Hub QA");
// Two apps must not both claim lukahub:// links.
execFileSync("/usr/bin/plutil", ["-remove", "CFBundleURLTypes", plist]);
execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "ignore" });

const hub = await bootHub(scratch, {});
const port = new URL(hub.base).port;
execFileSync("/usr/bin/open", ["-n", "--env", `LUKA_HUB_PORT=${port}`, "--env", `LUKA_HUB_ROOT=${ROOT}`, "--env", `LUKA_HUB_NATIVE_SIDEBAR=${process.argv.includes("--native-sidebar") ? 1 : 0}`, app]);
console.log(`Luka Hub QA is open on ${hub.base}. Ctrl-C stops it.`);

const stop = () => {
  try {
    execFileSync("/usr/bin/pkill", ["-f", path.join(app, "Contents", "MacOS", "LukaHub")]);
  } catch {
    // Already quit.
  }
  hub.child.kill("SIGTERM");
  fs.rmSync(scratch, { recursive: true, force: true });
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => undefined, 60_000);
