import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/**
 * ADR 0072: every lesson that became a check has a planted bug here that proves the check fires,
 * and the message it gives names the fix.
 */

const ROOT = path.resolve(import.meta.dirname, "../../..");
const importMjs = <T,>(rel: string) => import(pathToFileURL(path.join(ROOT, rel)).href) as Promise<T>;

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `lesson-checks-${prefix}`));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});


describe("The iPhone app keeps App Transport Security on (lesson of 2026-12-11)", () => {
  type Mod = { checkIosTransport: (root: string) => { pass: boolean; details?: string[] } };

  it("fails the planted key and points at the scratch build", async () => {
    const { checkIosTransport } = await importMjs<Mod>("ops/qa/preflight.mjs");
    const root = makeTmp("ats-");
    fs.mkdirSync(path.join(root, "apps/ios/LukaHub"), { recursive: true });
    const plist = path.join(root, "apps/ios/LukaHub/Info.plist");
    fs.writeFileSync(plist, "<dict><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict></dict>");
    const out = checkIosTransport(root);
    expect(out.pass).toBe(false);
    expect(out.details?.[0]).toMatch(/apps\/ios\/LukaHub\/Info\.plist: NSAllowsLocalNetworking .*ops\/qa\/iphone-sim\.mjs/);
    fs.writeFileSync(plist, "<dict></dict>");
    expect(checkIosTransport(root).pass).toBe(true);
  });

  it("passes on the repository, and the simulator script still adds the key to its scratch build", async () => {
    const { checkIosTransport } = await importMjs<Mod>("ops/qa/preflight.mjs");
    expect(checkIosTransport(ROOT)).toMatchObject({ pass: true });
    expect(fs.readFileSync(path.join(ROOT, "ops/qa/iphone-sim.mjs"), "utf8")).toContain("NSAllowsLocalNetworking bool true");
  });
});
