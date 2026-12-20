import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GrokBotAdapter } from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { createAppServer } from "../src/server.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

async function createGitTestApp() {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-git-file-"));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "luka-brain");
  const projectsRoot = path.join(rootDir, "projects");
  const repoDir = path.join(projectsRoot, "sample-repo");

  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(path.join(repoDir, "docs"), { recursive: true });
  await fs.writeFile(path.join(repoDir, "README.md"), "# Sample\n\nHello markdown.\n", "utf8");
  await fs.writeFile(path.join(repoDir, "docs", "prompt.md"), "# Prompt\n\nCopy me.\n", "utf8");
  await fs.writeFile(path.join(repoDir, ".env"), "SECRET=123\n", "utf8");
  await fs.writeFile(path.join(repoDir, "secrets.md"), "# Top secret\n", "utf8");
  await fs.mkdir(path.join(repoDir, "private"), { recursive: true });
  await fs.writeFile(path.join(repoDir, "private", "notes.md"), "# Private\n", "utf8");
  await fs.symlink(path.join(repoDir, "private", "notes.md"), path.join(repoDir, "docs", "alias.md"));
  await fs.mkdir(path.join(repoDir, "src"), { recursive: true });
  await fs.writeFile(path.join(repoDir, "src", "app.ts"), "export const x = 1;\n", "utf8");
  await fs.writeFile(path.join(rootDir, "outside.md"), "# Secret outside\n", "utf8");

  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "add",
      "README.md",
      "docs/prompt.md",
      "src/app.ts"
    ],
    { cwd: repoDir }
  );
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-q",
      "-m",
      "init"
    ],
    { cwd: repoDir }
  );

  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { app, db } = createAppServer({
    adapters: [grok],
    grokBotAdapter: grok,
    hubDir,
    brainDir,
    projectsRoot,
    extraAllowedRoots: [hubDir],
    getRemoteAddress: () => "127.0.0.1"
  });

  db.upsertWorkspace({
    id: "sample-repo",
    name: "Sample Repo",
    path: repoDir,
    kind: "repo"
  });

  cleanups.push(async () => {
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  const req = async (pathname: string) =>
    app.fetch(
      new Request(`http://127.0.0.1:3001${pathname}`, {
        headers: { host: "127.0.0.1:3001" }
      })
    );

  return { req, repoDir };
}

describe("GET /api/git/file", () => {
  it("reads root and nested Markdown files from the workspace", async () => {
    const { req } = await createGitTestApp();

    const res1 = await req("/api/git/file?workspaceId=sample-repo&filePath=README.md");
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as { path: string; content: string };
    expect(body1.path).toBe("README.md");
    expect(body1.content).toBe("# Sample\n\nHello markdown.\n");

    const res2 = await req("/api/git/file?workspaceId=sample-repo&filePath=docs%2Fprompt.md");
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as { path: string; content: string };
    expect(body2.content).toBe("# Prompt\n\nCopy me.\n");
  });

  it("rejects non-Markdown files, path traversal, and missing files", async () => {
    const { req } = await createGitTestApp();

    const envRes = await req("/api/git/file?workspaceId=sample-repo&filePath=.env");
    expect(envRes.status).toBe(400);

    const tsRes = await req("/api/git/file?workspaceId=sample-repo&filePath=src%2Fapp.ts");
    expect(tsRes.status).toBe(400);

    const traversalRes = await req(
      "/api/git/file?workspaceId=sample-repo&filePath=..%2F..%2Foutside.md"
    );
    expect(traversalRes.status).toBe(400);

    const missingRes = await req(
      "/api/git/file?workspaceId=sample-repo&filePath=docs%2Fmissing.md"
    );
    expect(missingRes.status).toBe(404);
  });

  it("refuses protected Markdown files and symlinks pointing at protected files", async () => {
    const { req } = await createGitTestApp();

    const secretRes = await req("/api/git/file?workspaceId=sample-repo&filePath=secrets.md");
    expect(secretRes.status).toBe(403);

    const privateRes = await req("/api/git/file?workspaceId=sample-repo&filePath=private%2Fnotes.md");
    expect(privateRes.status).toBe(403);

    const aliasRes = await req("/api/git/file?workspaceId=sample-repo&filePath=docs%2Falias.md");
    expect(aliasRes.status).toBe(403);
  });
});
