import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changedFiles, checkFiles } from "../src/modules/proof/checkFiles.js";

/** What a check is made of (ADR 0081): what is missed here can be weakened without a word. */
let root: string;
const put = async (files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
};
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "check-files-"))); });
afterEach(() => fs.rm(root, { recursive: true, force: true }));

describe("the files a check is made of", () => {
  it.each([
    "scripts/in.sh", "bash scripts/in.sh", "if ! scripts/in.sh; then exit 1; fi", "if scripts/in.sh; then :; fi", "CI=1 scripts/in.sh",
    "A=1 B='x y' scripts/in.sh", "! scripts/in.sh", "time scripts/in.sh", "timeout 5 scripts/in.sh", "nice -n 5 scripts/in.sh", "env X=1 scripts/in.sh",
    '"$DIR"/scripts/in.sh', '"$DIR/scripts/in.sh"', '${DIR}/scripts/in.sh', '"$(git rev-parse --show-toplevel)/scripts/in.sh"',
    "true && scripts/in.sh", "(scripts/in.sh)", ". scripts/in.sh", "source scripts/in.sh", "bash \\\n  scripts/in.sh"
  ])("finds the script in: %s", async (line) => {
    await put({ "verify.sh": `${line}\n`, "scripts/in.sh": "exit 0\n" });
    expect(Object.keys(await checkFiles(root, "bash verify.sh"))).toEqual(expect.arrayContaining(["verify.sh", "scripts/in.sh"]));
  });

  it("does not take a file that is only mentioned", async () => {
    await put({ "verify.sh": "echo see scripts/in.sh\n", "scripts/in.sh": "exit 0\n" });
    expect(Object.keys(await checkFiles(root, "bash verify.sh"))).toEqual(["verify.sh"]);
  });

  it("lists the settings however many scripts there are, and refuses more than it can watch", async () => {
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`s/${i}.sh`, "exit 0\n"]));
    const run = (n: number) => Array.from({ length: n }, (_, i) => `bash s/${i}.sh`).join("\n");
    await put({ ...many(1_001), "verify.sh": run(300), "eslint.config.mjs": 'import "./rules.mjs";\n', "rules.mjs": "export {};\n" });
    const before = await checkFiles(root, "bash verify.sh");
    expect(Object.keys(before)).toHaveLength(303);
    await put({ "eslint.config.mjs": "export default [];\n" });
    expect(changedFiles(before, await checkFiles(root, "bash verify.sh"))).toContain("eslint.config.mjs");
    await put({ "verify.sh": run(1_001) });
    await expect(checkFiles(root, "bash verify.sh")).rejects.toThrow(/more than 1000 files/);
  });

  it("never opens a protected file, also behind a link, and still sees that it changed", async () => {
    await put({
      "verify.sh": "bash scripts/secret-scan.sh\nsource scripts/load.sh\nnpm test\n", "scripts/secret-scan.sh": "bash scripts/named-inside.sh\n",
      ".env": "source scripts/named-inside.sh\n", "scripts/named-inside.sh": "exit 0\n", "package.json": "{}", "apps/private/package.json": '{"scripts":{"test":"exit 0"}}'
    });
    await fs.symlink("../.env", path.join(root, "scripts/load.sh"));
    const before = await checkFiles(root, "bash verify.sh");
    expect(Object.keys(before).sort()).toEqual(["scripts/load.sh", "scripts/secret-scan.sh", "verify.sh"]);
    await put({ "scripts/secret-scan.sh": "exit 0\n" });
    expect(changedFiles(before, await checkFiles(root, "bash verify.sh"))).toEqual(["scripts/secret-scan.sh"]);
  });

  it("reads hostile text without holding up the hub", async () => {
    const hostile = ["\n".repeat(60_000) + "# end", " ".repeat(100_000) + "#", "($".repeat(40_000), "a=;".repeat(40_000), "npm" + " --a".repeat(20_000) + " (",
      "sh" + " -a".repeat(20_000) + " (", "import" + " ".repeat(100_000) + "x", "A='".repeat(30_000)];
    for (const [i, text] of hostile.entries()) await put({ [`h${i}.sh`]: text, [`h${i}.mjs`]: text });
    const began = performance.now();
    await checkFiles(root, hostile.map((_, i) => `bash h${i}.sh; node h${i}.mjs`).join("\n"));
    expect(performance.now() - began).toBeLessThan(2_000);
  });
});
