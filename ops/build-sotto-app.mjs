#!/usr/bin/env node
/* global console */
/**
 * Builds Sotto.app (ADR 0083): the menu bar app with the key, from the Swift package in
 * `apps/sotto`. Signed with the same identity as the hub's Mac app, so macOS keeps its
 * Microphone and Accessibility grants across rebuilds.
 *
 *   node ops/build-sotto-app.mjs [--out /Applications]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { pickSigningIdentity } from "./mac-compile.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageDir = path.join(repoRoot, "apps", "sotto");

export const SOTTO_BUNDLE_ID = "dev.lukakljajic.sotto";

export function sottoInfoPlist(version) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Sotto</string>
  <key>CFBundleExecutable</key>
  <string>Sotto</string>
  <key>CFBundleIdentifier</key>
  <string>${SOTTO_BUNDLE_ID}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Sotto</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.productivity</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>Sotto listens while you hold the key and writes your words on this Mac. Audio never leaves it.</string>
</dict>
</plist>
`;
}

function build(outDir) {
  const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });
  console.log("Building Sotto (release)...");
  run("/usr/bin/swift", ["build", "-c", "release", "--package-path", packageDir]);
  const binDir = execFileSync("/usr/bin/swift", ["build", "-c", "release", "--package-path", packageDir, "--show-bin-path"], { encoding: "utf8" }).trim();

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "sotto-app-"));
  try {
    const staged = path.join(stageDir, "Sotto.app");
    const contents = path.join(staged, "Contents");
    fs.mkdirSync(path.join(contents, "MacOS"), { recursive: true });
    fs.mkdirSync(path.join(contents, "Resources"), { recursive: true });
    fs.copyFileSync(path.join(binDir, "Sotto"), path.join(contents, "MacOS", "Sotto"));
    fs.cpSync(path.join(packageDir, "Resources", "art"), path.join(contents, "Resources", "art"), { recursive: true });
    const version = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")).version || "0.1.0";
    fs.writeFileSync(path.join(contents, "Info.plist"), sottoInfoPlist(version), "utf8");

    const signing = pickSigningIdentity();
    console.log(`Signing (${signing.label})...`);
    run("/usr/bin/codesign", ["--force", "--deep", "--sign", signing.identity, staged]);
    run("/usr/bin/codesign", ["--verify", "--deep", "--strict", staged]);

    fs.mkdirSync(outDir, { recursive: true });
    const app = path.join(outDir, "Sotto.app");
    fs.rmSync(app, { recursive: true, force: true });
    fs.renameSync(staged, app);
    console.log(`Installed ${app} (v${version}, signed: ${signing.label})`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf("--out");
  build(path.resolve(at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : "/Applications"));
}
