import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isProtectedPath, PROTECTED_PATTERN } from "../src/protectedPaths.js";

const freeze = fileURLToPath(new URL("../changes/freeze.py", import.meta.url));

const NAMES = [
  ".env", ".env.local", ".ENV.production", "app/.env", ".environment", ".git/config", ".hub/token", "private/note.md",
  "a/Private/x", ".ssh/known_hosts", ".aws/config", ".npmrc", ".netrc", "keys/id_rsa", "id_ed25519", "credentials.json",
  "secret.ts", "secrets/token.txt", "secrets/", "server.pem", "tls/SERVER.KEY", "cert.p12", "cert.pfx",
  "ſecrets/x", "prİvate/x", "prıvate/x", "x.Key",
  "README.md", "env.ts", "a.env", "privately/x", "my-private", "id_rsa.pub", "monkey", "key", "pem.txt", "src/index.ts"
];

describe("the protected rule", () => {
  it("is the pattern freeze.py compiles", async () => {
    const source = await fs.readFile(freeze, "utf8");
    const match = /^PROTECTED = re\.compile\(r"(.*)", re\.I\)$/m.exec(source);
    expect(match?.[1]).toBe(PROTECTED_PATTERN);
  });

  it("decides every name the way Python does", () => {
    const script = "import json,re,sys\np=re.compile(sys.argv[1], re.I)\nprint(json.dumps([bool(p.search(n)) for n in json.load(sys.stdin)]))";
    const python = JSON.parse(execFileSync("python3", ["-I", "-c", script, PROTECTED_PATTERN], {
      input: JSON.stringify(NAMES), encoding: "utf8"
    })) as boolean[];
    expect(NAMES.map(isProtectedPath)).toEqual(python);
    expect(python.filter(Boolean).length).toBeGreaterThan(20);
    expect(python.filter((hit) => !hit).length).toBeGreaterThan(5);
  });
});
