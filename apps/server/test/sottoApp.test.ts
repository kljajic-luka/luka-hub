import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error untyped .mjs
import { SOTTO_BUNDLE_ID, sottoInfoPlist } from "../../../ops/build-sotto-app.mjs";

const sources = path.resolve(__dirname, "../../../apps/sotto/Sources");
const swiftFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? swiftFiles(file) : entry.name.endsWith(".swift") ? [file] : [];
  });

/** Ways a Swift file could reach the network. Comments are stripped first, so prose may name them. */
const NETWORK = /\b(URLSession|URLRequest|NWConnection|NWListener|CFStream|CFSocket|WKWebView|import\s+Network)\b|https?:\/\//;
// A "//" after a colon is the middle of an address, not the start of a comment.
const withoutComments = (text: string) => text.replace(/(?<!:)\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const networkUse = (text: string) => NETWORK.exec(withoutComments(text))?.[0];

describe("Sotto: a plain take never leaves the Mac (ADR 0083 decision 4)", () => {
  it("has no network code anywhere in the app's own sources", () => {
    const files = swiftFiles(sources);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      expect(networkUse(fs.readFileSync(file, "utf8")), path.basename(file)).toBeUndefined();
    }
  });

  it("catches a planted engine call on the plain path", () => {
    const app = fs.readFileSync(path.join(sources, "Sotto", "App.swift"), "utf8");
    const planted = app.replace("let focus = Inserter.focus()", 'let (data, _) = try await URLSession.shared.data(from: engine)\n    let focus = Inserter.focus()');
    expect(planted).not.toBe(app);
    expect(networkUse(planted)).toBe("URLSession");
    expect(networkUse('let endpoint = "https://example.com/v1/messages"')).toBe("https://");
    expect(networkUse("// URLSession is never used here")).toBeUndefined();
  });

  it("fetches only the speech model, and only inside the pinned engine", () => {
    const manifest = fs.readFileSync(path.join(sources, "..", "Package.swift"), "utf8");
    expect(manifest).toMatch(/FluidAudio\.git", exact: "\d+\.\d+\.\d+"\)/);
    expect(manifest.match(/\.package\(/g)).toHaveLength(1);
  });

  it("saves the take before the model reads it", () => {
    const app = fs.readFileSync(path.join(sources, "Sotto", "App.swift"), "utf8");
    const write = app.slice(app.indexOf("private func write("));
    expect(write.indexOf("store.save(")).toBeGreaterThan(0);
    expect(write.indexOf("store.save(")).toBeLessThan(write.indexOf("speech.transcribe("));
  });

  it("never sends Return", () => {
    const inserter = withoutComments(fs.readFileSync(path.join(sources, "Sotto", "Inserter.swift"), "utf8"));
    // Key code 36 is Return, 76 is Enter. Only V (9, for paste) and the no-key carrier (0) are posted.
    const posted = [...inserter.matchAll(/post\(key: (\d+)/g)].map((m) => Number(m[1]));
    expect(posted.sort()).toEqual([0, 9]);
    expect(inserter).toContain('replacingOccurrences(of: "\\n", with: " ")');
  });
});

describe("Sotto.app", () => {
  it("is a menu bar app that says why it wants the microphone", () => {
    const plist = sottoInfoPlist("1.2.3") as string;
    expect(plist).toContain(`<string>${SOTTO_BUNDLE_ID}</string>`);
    expect(plist).toMatch(/<key>LSUIElement<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
    expect(plist).toContain("<string>1.2.3</string>");
  });
});
