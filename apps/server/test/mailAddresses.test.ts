import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/**
 * This repository is public. A planted address proves the check fires, names the line and the fix,
 * and never repeats the address.
 */

const ROOT = path.resolve(import.meta.dirname, "../../..");
type Result = { pass: boolean; summary: string; details?: string[] };
type Mod = { checkMailAddresses: (root: string) => Result };
const load = () => import(pathToFileURL(path.join(ROOT, "ops/qa/preflight.mjs")).href) as Promise<Mod>;

// Built from parts, so this file passes the check it tests.
const address = (name: string, domain: string) => [name, domain].join("@");

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
function folder(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mail-addresses-"));
  temps.push(root);
  for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(root, rel), text);
  return root;
}
function repo(files: Record<string, string>): string {
  const root = folder(files);
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  return root;
}

describe("no real mail address in this public repository", () => {
  it("passes on this repo", async () => {
    const { checkMailAddresses } = await load();
    const out = checkMailAddresses(ROOT);
    expect(out.details ?? []).toEqual([]);
    expect(out.pass).toBe(true);
  });

  it("fails a planted address, even before it is added, and names the line without repeating it", async () => {
    const { checkMailAddresses } = await load();
    const planted = address("someone", "mail-provider.com");
    const root = repo({ "README.md": `first\nPERSONAL_GIT_EMAIL='${planted}'\n` });
    const out = checkMailAddresses(root);
    expect(out).toMatchObject({ pass: false, summary: "1 line(s) hold a real-looking mail address" });
    expect(out.details).toEqual(["README.md:2: use a made up address at example.com; this repository is public"]);
    expect(JSON.stringify(out)).not.toContain(planted);
  });

  it("finds a real address that shares a line with a made up one", async () => {
    const { checkMailAddresses } = await load();
    const root = repo({ "a.ts": `["${address("a", "example.com")}", "${address("b", "uni.ac.rs")}"]\n` });
    expect(checkMailAddresses(root).pass).toBe(false);
  });

  it("finds an address that code builds from a number", async () => {
    const { checkMailAddresses } = await load();
    const root = repo({ "a.ts": `const email = \`${address("name.${slot}", "mail-provider.com")}\`;\n` });
    expect(checkMailAddresses(root).pass).toBe(false);
  });

  it("lets made up addresses and look-alikes through", async () => {
    const { checkMailAddresses } = await load();
    const root = repo({
      "ok.txt": [
        address("you", "example.com"),
        address("worker", "hireai.example.com"),
        address("qa", "example.invalid"),
        address("icon_16x16", "2x.png"),
        `${address("git", "github.com")}:owner/repo.git`,
        `https://${address("name", "host.com")}/path`,
        `https://me:${address("secret", "host.com")}`
      ].join("\n")
    });
    expect(checkMailAddresses(root)).toEqual({ pass: true, id: "mail", summary: "no real mail address in the files" });
  });

  it("fails rather than pass when nothing could be searched", async () => {
    const { checkMailAddresses } = await load();
    expect(checkMailAddresses(folder({})).summary).toBe("could not search for mail addresses");
  });
});
