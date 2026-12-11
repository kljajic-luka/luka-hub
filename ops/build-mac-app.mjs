#!/usr/bin/env node
/* global console */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function parseArgs(argv) {
  let outDir = "/Applications";
  let skipWeb = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out" && argv[i + 1]) {
      outDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === "--skip-web") {
      skipWeb = true;
    }
  }
  return { outDir, skipWeb };
}

function run(cmd, args, opts = {}) {
  execFileSync(cmd, args, { stdio: "inherit", ...opts });
}

function renderIconIcns(outIcnsPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-icon-"));
  try {
    const iconsetDir = path.join(tmpDir, "AppIcon.iconset");
    fs.mkdirSync(iconsetDir, { recursive: true });
    const iconScript = path.join(tmpDir, "gen-icon.swift");
    fs.writeFileSync(
      iconScript,
      `import Cocoa

let args = CommandLine.arguments
let outDir = args[1]

func drawIcon(px: Int, outPath: String) {
  let s = CGFloat(px)
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: px,
    pixelsHigh: px,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  )!
  let ctx = NSGraphicsContext(bitmapImageRep: rep)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = ctx
  let cg = ctx.cgContext

  // Rounded dark tile matching apps/web/public/icon.svg (#0b0b0d, #ededef ring, #8b8cff dot)
  let pad = s * 0.04
  let tileRect = CGRect(x: pad, y: pad, width: s - pad * 2, height: s - pad * 2)
  let radius = s * 0.21
  let tilePath = CGPath(roundedRect: tileRect, cornerWidth: radius, cornerHeight: radius, transform: nil)
  cg.addPath(tilePath)
  cg.setFillColor(CGColor(srgbRed: 11.0 / 255.0, green: 11.0 / 255.0, blue: 13.0 / 255.0, alpha: 1.0))
  cg.fillPath()

  cg.addPath(tilePath)
  cg.setStrokeColor(CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.12))
  cg.setLineWidth(max(1.0, s * 0.015))
  cg.strokePath()

  let center = CGPoint(x: s / 2.0, y: s / 2.0)
  let ringR = s * (118.0 / 512.0)
  let ringW = max(1.5, s * (34.0 / 512.0))
  cg.setStrokeColor(CGColor(srgbRed: 237.0 / 255.0, green: 237.0 / 255.0, blue: 239.0 / 255.0, alpha: 1.0))
  cg.setLineWidth(ringW)
  cg.addArc(center: center, radius: ringR, startAngle: 0, endAngle: .pi * 2, clockwise: false)
  cg.strokePath()

  let dotR = max(1.5, s * (40.0 / 512.0))
  cg.setFillColor(CGColor(srgbRed: 139.0 / 255.0, green: 140.0 / 255.0, blue: 255.0 / 255.0, alpha: 1.0))
  cg.addArc(center: center, radius: dotR, startAngle: 0, endAngle: .pi * 2, clockwise: false)
  cg.fillPath()

  NSGraphicsContext.restoreGraphicsState()
  let png = rep.representation(using: .png, properties: [:])!
  try! png.write(to: URL(fileURLWithPath: outPath))
}

let specs: [(String, Int)] = [
  ("icon_16x16.png", 16),
  ("icon_16x16@2x.png", 32),
  ("icon_32x32.png", 32),
  ("icon_32x32@2x.png", 64),
  ("icon_128x128.png", 128),
  ("icon_128x128@2x.png", 256),
  ("icon_256x256.png", 256),
  ("icon_256x256@2x.png", 512),
  ("icon_512x512.png", 512),
  ("icon_512x512@2x.png", 1024)
]

for (name, px) in specs {
  drawIcon(px: px, outPath: outDir + "/" + name)
}
`
    );
    run("/usr/bin/swift", [iconScript, iconsetDir]);
    run("/usr/bin/iconutil", ["-c", "icns", iconsetDir, "-o", outIcnsPath]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function pickSigningIdentity() {
  try {
    const out = execFileSync("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"], {
      encoding: "utf8"
    });
    const localCert = out.match(/"(Luka Hub Local Signing)"/)?.[1];
    if (localCert) return { identity: localCert, label: localCert };
    const appleDev = out.match(/"(Apple Development: [^"]+)"/)?.[1];
    if (appleDev) return { identity: appleDev, label: appleDev };
  } catch {
    // Fall back to ad-hoc signing when Keychain is locked or unavailable.
  }
  return { identity: "-", label: "ad-hoc (-)" };
}

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
    return typeof pkg.version === "string" && pkg.version ? pkg.version : "0.1.0";
  } catch {
    return "0.1.0";
  }
}

function buildApp() {
  const { outDir, skipWeb } = parseArgs(process.argv.slice(2));
  if (!skipWeb) {
    console.log("Building @luka-ai-hub/core, server, and web...");
    run("npm", ["run", "build"], { cwd: repoRoot });
  }

  fs.mkdirSync(outDir, { recursive: true });
  const appBundle = path.join(outDir, "Luka Hub.app");
  const stageDir = fs.mkdtempSync(path.join(outDir, ".luka-hub-stage-"));
  const stagedBundle = path.join(stageDir, "Luka Hub.app");

  try {
    const contentsDir = path.join(stagedBundle, "Contents");
    const macOsDir = path.join(contentsDir, "MacOS");
    const resourcesDir = path.join(contentsDir, "Resources");

    fs.mkdirSync(macOsDir, { recursive: true });
    fs.mkdirSync(resourcesDir, { recursive: true });

    const binaryOut = path.join(macOsDir, "LukaHub");
    const swiftSrc = path.join(repoRoot, "apps/mac/Sources/main.swift");
    console.log("Compiling native Swift wrapper...");
    run("/usr/bin/swiftc", [
      "-O",
      "-framework",
      "Cocoa",
      "-framework",
      "WebKit",
      "-framework",
      "IOKit",
      "-framework",
      "UserNotifications",
      swiftSrc,
      "-o",
      binaryOut
    ]);

    console.log("Generating AppIcon.icns...");
    renderIconIcns(path.join(resourcesDir, "AppIcon.icns"));

    const version = readPackageVersion();
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Luka Hub</string>
  <key>CFBundleExecutable</key>
  <string>LukaHub</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>dev.lukakljajic.lukahub</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Luka Hub</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${escapeXml(version)}</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>dev.lukakljajic.lukahub.url</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>lukahub</string>
      </array>
    </dict>
  </array>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.developer-tools</string>
  <key>LSMinimumSystemVersion</key>
  <string>26.2</string>
  <key>LukaHubNodeBin</key>
  <string>${escapeXml(process.execPath)}</string>
  <key>LukaHubRepoRoot</key>
  <string>${escapeXml(repoRoot)}</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>Luka Hub uses the microphone for local voice dictation into chat prompts.</string>
</dict>
</plist>
`;
    fs.writeFileSync(path.join(contentsDir, "Info.plist"), plist, "utf8");

    const signing = pickSigningIdentity();
    console.log(`Signing app bundle (${signing.label})...`);
    run("/usr/bin/codesign", ["--force", "--deep", "--sign", signing.identity, stagedBundle]);
    run("/usr/bin/codesign", ["--verify", "--deep", "--strict", stagedBundle]);

    const backupBundle = path.join(stageDir, "Luka Hub.previous.app");
    if (fs.existsSync(appBundle)) {
      fs.renameSync(appBundle, backupBundle);
    }
    fs.renameSync(stagedBundle, appBundle);

    const stat = fs.statSync(path.join(appBundle, "Contents", "MacOS", "LukaHub"));
    console.log(`Installed ${appBundle} (v${version}, binary ${(stat.size / 1024).toFixed(0)} KB, signed: ${signing.label})`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

buildApp();
