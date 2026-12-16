import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { receiptsOf, startServer } from "./helpers/attachmentHub.js";

const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const endpoint = "/api/attachments/workspace-copy";
type Check = { targetName: string; approvalKey: string; relPath: string; collision: boolean };

async function setup() {
  const hub = await startServer();
  const repo = await fs.realpath(hub.repo1);
  git(repo, "init");
  await fs.appendFile(path.join(repo, ".git", "info", "exclude"), "\n.hub/\n");
  await fs.writeFile(path.join(repo, "existing.txt"), "original\n");
  git(repo, "add", "existing.txt");
  git(repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "fixture");
  const home = path.dirname(repo);
  const target = path.join(home, "copy-target");
  const other = path.join(home, "other-target");
  git(repo, "worktree", "add", "-b", "fixture/copy", target);
  git(repo, "worktree", "add", "-b", "fixture/other", other);
  const scope = { workspaceId: hub.ws1.id, threadId: hub.t1.id };
  const check = async (relPath: string, more: Record<string, unknown> = {}): Promise<Check> => {
    const res = await hub.request(endpoint, { ...scope, relPath, ...more });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    return body as Check;
  };
  const attach = (id: string, checked: Check, collision?: "skip" | "replace") => ({
    attachmentId: id, workspaceCopy: { relPath: checked.relPath, approvalKey: checked.approvalKey, collision }
  });
  const useWorktrees = () => {
    hub.db.updateThread(hub.t1.id, { worktreePath: target, worktreeBranch: "fixture/copy" });
    hub.db.updateThread(hub.t2.id, { worktreePath: other, worktreeBranch: "fixture/other" });
  };
  return { ...hub, repo, target, other, scope, check, attach, useWorktrees };
}

it("resolves a late worktree, refuses another thread's approval, and writes only the selected original once", async () => {
  const h = await setup();
  expect((await h.check("chosen.txt")).targetName).toBeNull();
  const file = await h.upload("a.txt", "exact original\r\n\n");
  const privateFile = await h.upload("agent.txt", "keep it private\n");
  h.useWorktrees();
  const wrong = await h.check("chosen.txt", { threadId: h.t2.id });
  const approval = await h.check("chosen.txt");
  expect(approval).toMatchObject({ targetName: "fixture/copy", folderName: "copy-target", collision: false });
  await expect(fs.stat(path.join(h.target, "chosen.txt"))).rejects.toMatchObject({ code: "ENOENT" });
  expect((await h.stream({ clientSendId: "send-wrong-target", attachments: [h.attach(file.id, wrong)] })).status).toBe(409);
  const gitBefore = [h.repo, h.target, h.other].map((cwd) => git(cwd, "write-tree"));
  const request = { clientSendId: "send-copy-once", attachments: [h.attach(file.id, approval), { attachmentId: privateFile.id }] };
  expect((await h.stream(request)).status).toBe(200);
  const dest = path.join(h.target, "chosen.txt");
  const inode = (await fs.stat(dest)).ino;
  expect(digest(await fs.readFile(dest))).toBe(digest("exact original\r\n\n"));
  expect((await h.stream(request)).status).toBe(200);
  expect((await fs.stat(dest)).ino).toBe(inode);
  expect(h.claude.requests).toHaveLength(1);
  expect(h.userMessages()).toHaveLength(1);
  expect(receiptsOf(h.userMessages()[0]!).map((r) => r.workspaceCopy)).toEqual([
    { relPath: "chosen.txt", status: "saved" }, undefined
  ]);
  expect([h.repo, h.target, h.other].map((cwd) => git(cwd, "write-tree"))).toEqual(gitBefore);
  expect([h.repo, h.target, h.other].map((cwd) => git(cwd, "status", "--porcelain"))).toEqual(["", "?? chosen.txt\n", ""]);
});

it("refuses traversal, protected paths and symlinks, and applies explicit collision choices", async () => {
  const h = await setup();
  h.useWorktrees();
  await fs.symlink(h.other, path.join(h.target, "redirect"));
  await fs.symlink(path.join(h.other, "existing.txt"), path.join(h.target, "redirect.txt"));
  for (const relPath of ["../bad", "/absolute", "d/../../bad", "nul\0file", ".Git/config", ".env.local", ".hub/a", "redirect/inside.txt", "redirect.txt"]) {
    expect((await h.request(endpoint, { ...h.scope, relPath })).status, relPath).toBe(409);
  }
  const file = await h.upload("sample.txt", "replacement\n");
  const checked = await h.check("existing.txt");
  expect(checked.collision).toBe(true);
  const send = (name: string, checked: Check, choice?: "replace" | "skip") =>
    h.stream({ clientSendId: `send-${name}-collision`, attachments: [h.attach(file.id, checked, choice)] });
  expect((await send("ask", checked)).status).toBe(409);
  expect((await send("skip", checked, "skip")).status).toBe(200);
  expect(receiptsOf(h.userMessages()[0]!)[0]?.workspaceCopy?.status).toBe("skipped");
  expect(await fs.readFile(path.join(h.target, "existing.txt"), "utf8")).toBe("original\n");
  const kept = await h.check("existing.txt", { keepBoth: true });
  expect(kept.relPath).toBe("existing (2).txt");
  expect((await send("both", kept)).status).toBe(200);
  expect((await send("replace", checked, "replace")).status).toBe(200);
  expect(await fs.readFile(path.join(h.target, "existing.txt"), "utf8")).toBe("replacement\n");
  expect(await fs.readFile(path.join(h.target, kept.relPath), "utf8")).toBe("replacement\n");
  expect(await fs.readFile(path.join(h.other, "existing.txt"), "utf8")).toBe("original\n");
  expect(git(h.target, "diff", "--cached", "--name-only")).toBe("");
});

it("only copies a separately chosen redacted version, and refuses quarantined originals", async () => {
  const h = await setup();
  h.useWorktrees();
  const secret = ["AKIA", "0123456789ABCDEF"].join("");
  const blocked = await h.upload("blocked.txt", `api_key = "${secret}"\npublic = true\n`);
  const held = await h.upload("held.png", "not a picture", { mimeType: "image/png" });
  expect(blocked.status).toBe("blocked");
  expect(held.status).toBe("quarantined");
  const checked = await h.check("safe.txt");
  for (const file of [blocked, held]) {
    expect((await h.stream({ clientSendId: `blocked-${file.id}`, attachments: [h.attach(file.id, checked)] })).status).toBe(403);
  }
  const query = new URLSearchParams(h.scope);
  const redacted = await h.request(`/api/attachments/${blocked.id}/safety/redact?${query}`, {});
  expect(redacted.ok).toBe(true);
  const { attachment } = await redacted.json() as { attachment: { id: string } };
  await expect(fs.stat(path.join(h.target, "safe.txt"))).rejects.toMatchObject({ code: "ENOENT" });
  expect((await h.stream({ clientSendId: "send-redacted-copy", attachments: [h.attach(attachment.id, checked)] })).status).toBe(200);
  const saved = await fs.readFile(path.join(h.target, "safe.txt"), "utf8");
  expect(saved).toContain("[REDACTED:");
  expect(saved).not.toContain(secret);
});

it("preserves the draft and records failure if the original changes after approval", async () => {
  const h = await setup();
  h.useWorktrees();
  const file = await h.upload("read.txt", "approved content");
  const draft = await h.request("/api/attachments/drafts", {
    ...h.scope, baseRevision: 0, text: "Keep these words", items: []
  }, "PUT");
  const { draft: { revision } } = await draft.json() as { draft: { revision: number } };
  const checked = await h.check("saved.txt");
  const blob = path.join(h.hubDir, ".hub", "attachments", "blobs", `${file.id}.bin`);
  await fs.writeFile(blob, "changed on disk");
  const body = { clientSendId: "send-copy-failure", draftRevision: revision, prompt: "Keep these words", attachments: [h.attach(file.id, checked)] };
  expect((await h.stream(body)).status).toBe(409);
  const state = await fetch(`${h.baseUrl}/api/attachments/drafts?${new URLSearchParams(h.scope)}`);
  expect(await state.json()).toMatchObject({ draft: { text: "Keep these words" } });
  expect(receiptsOf(h.userMessages()[0]!)[0]?.workspaceCopy).toMatchObject({ status: "failed", relPath: "saved.txt" });
  await fs.writeFile(blob, "approved content");
  expect((await h.stream(body)).status).toBe(409);
  expect(h.userMessages()).toHaveLength(1);
  expect(h.claude.requests).toHaveLength(0);
  expect(await fs.readdir(h.target)).toEqual([".git", "existing.txt"]);
});

it("recovers its journaled temporary file on startup and preserves adjacent names", async () => {
  const h = await setup();
  h.useWorktrees();
  const id = randomUUID();
  const original = path.join(h.target, ".hub-attachment-copy-other.tmp");
  const temp = `.hub-attachment-copy-${id}.tmp`;
  const journalRoot = path.join(h.hubDir, ".hub", "attachments", "workspace-copies");
  await fs.mkdir(journalRoot, { recursive: true });
  await fs.writeFile(original, "keep");
  const content = "whole bytes in temp just before publish";
  const journal = path.join(journalRoot, `${id}.json`);
  const { dev, ino } = await fs.stat(h.target, { bigint: true });
  const entry = {
    parent: h.target, parentId: [String(dev), String(ino)], name: "never-published.txt",
    existing: null, temp, sha256: digest(content)
  };
  await fs.writeFile(journal, JSON.stringify(entry));
  // Terminate the actual worker at the no-replace rename. Finally blocks do not run on a crash.
  const failAtRename = [
    "import ctypes, os, runpy, sys, types",
    "fail = lambda *args: os._exit(86)",
    "ctypes.CDLL = lambda *args, **kwargs: types.SimpleNamespace(renameatx_np=fail, renameat2=fail)",
    "sys.argv = sys.argv[1:]",
    'runpy.run_path(sys.argv[0], run_name="__main__")'
  ].join("\n");
  const worker = new URL("../attachments/workspace_copy.py", import.meta.url);
  expect(() => execFileSync("python3", ["-I", "-c", failAtRename, fileURLToPath(worker), JSON.stringify({
    ...entry, action: "write", journal
  })], { input: content })).toThrow(expect.objectContaining({ status: 86 }));
  expect(await fs.readFile(path.join(h.target, temp), "utf8")).toBe(content);
  await expect(fs.stat(path.join(h.target, entry.name))).rejects.toMatchObject({ code: "ENOENT" });
  await h.stop();
  const restarted = await startServer({ rootDir: h.rootDir });
  // Upload initialization waits for startup reconciliation.
  await restarted.upload("after.txt", "ready");
  expect(await fs.readdir(h.target)).toEqual([".git", path.basename(original), "existing.txt"]);
  expect(await fs.readFile(original, "utf8")).toBe("keep");
});

it("keeps the workspace route and sends gated", async () => {
  const h = await startServer({ attachmentsEnabled: false });
  expect((await h.request(endpoint, { workspaceId: h.ws1.id })).status).toBe(404);
  expect((await h.stream({ prompt: "old behavior" })).status).toBe(200);
});
