import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The QA kit's Chrome launcher against a stand-in binary. Agent turns have no keychain
 * (ADR 0013), so a launch without a mock one puts a dialog on Luka's screen.
 */

type Child = { pid?: number; exitCode: number | null; signalCode: string | null; kill(sig: string): boolean };
type Launch = (
  bin: string,
  profileDir: string,
  opts?: { onSpawn?: (child: Child) => void; startTimeoutMs?: number }
) => Promise<{ child: Child; wsUrl: string }>;

const CDP = pathToFileURL(path.resolve(import.meta.dirname, "../../../ops/qa/cdp.mjs")).href;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function fakeChrome(body: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qa-chrome-"));
  dirs.push(dir);
  const bin = path.join(dir, "chrome");
  fs.writeFileSync(bin, `#!/usr/bin/env node\n${body}\n`, { mode: 0o755 });
  return { dir, bin };
}

const load = async () => ((await import(CDP)) as { launchChrome: Launch }).launchChrome;

describe("launchChrome", () => {
  it("never lets Chrome reach the macOS Keychain", async () => {
    const t = fakeChrome(`
      const fs = require("node:fs");
      fs.writeFileSync(__dirname + "/args.json", JSON.stringify(process.argv.slice(2)));
      process.stderr.write("DevTools listening on ws://127.0.0.1:1/devtools/browser/x\\n");
      setInterval(() => {}, 1000);`);
    const launchChrome = await load();
    const { child, wsUrl } = await launchChrome(t.bin, path.join(t.dir, "profile"));
    child.kill("SIGKILL");
    expect(wsUrl).toBe("ws://127.0.0.1:1/devtools/browser/x");
    const args = JSON.parse(fs.readFileSync(path.join(t.dir, "args.json"), "utf8")) as string[];
    expect(args).toEqual(expect.arrayContaining(["--use-mock-keychain", "--password-store=basic", "--headless=new"]));
  });

  it("kills a Chrome that never becomes ready", async () => {
    const t = fakeChrome("setInterval(() => {}, 1000);");
    const launchChrome = await load();
    let spawned: Child | undefined;
    await expect(
      launchChrome(t.bin, path.join(t.dir, "profile"), { onSpawn: (c) => (spawned = c), startTimeoutMs: 300 })
    ).rejects.toThrow(/did not start/);
    await expect.poll(() => spawned?.signalCode).toBe("SIGKILL");
  });
});
