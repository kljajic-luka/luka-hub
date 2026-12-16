import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { MessageFileRequest } from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import { SENT_FILES_HEADER } from "../src/handoff/render.js";
import { receiptsOf, startServer } from "./helpers/attachmentHub.js";

const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

describe("PR 18 final acceptance: opening scenario and flag-off rollback", () => {
  it("runs the full opening scenario across fake Codex, Claude, and Antigravity", async () => {
    const hub = await startServer();
    const repo = await fs.realpath(hub.repo1);
    git(repo, "init", "-q", "-b", "main");
    await fs.appendFile(path.join(repo, ".git", "info", "exclude"), "\n.hub/\n");
    await fs.mkdir(path.join(repo, "docs"), { recursive: true });
    await fs.writeFile(path.join(repo, "docs", "README.md"), "# Fixture\n");
    git(repo, "add", "docs/README.md");
    git(repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "base");

    const worktree = path.join(path.dirname(repo), "pr18-acceptance-wt");
    git(repo, "worktree", "add", "-q", "-b", "fixture/pr18", worktree);
    hub.db.updateThread(hub.t1.id, { worktreePath: worktree, worktreeBranch: "fixture/pr18" });
    hub.claude.session = "claude-pr18";
    hub.codex.session = "codex-pr18";
    hub.antigravity.session = "agy-pr18";

    const specBody = "Architecture spec line 1\nAcceptance marker: SPEC-ALPHA-18\n";
    const privateBody = "Private notes line 1\nSecret-free context: PRIVATE-BETA-18\n";
    const specFile = await hub.upload("spec-notes.txt", specBody);
    const privateFile = await hub.upload("private-context.txt", privateBody);

    // 1. Review before Send on Codex matches prepared payload
    const previewRes = await hub.request("/api/attachments/preview", {
      workspaceId: hub.ws1.id,
      threadId: hub.t1.id,
      agent: "codex",
      prompt: "Review these files and save the spec.",
      attachments: [{ attachmentId: specFile.id }, { attachmentId: privateFile.id }]
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      blocks: Array<{ attachmentId: string; deliveryMode: string; formattedBlock: string }>;
    };
    expect(preview.blocks.map((b) => b.attachmentId)).toEqual([specFile.id, privateFile.id]);
    expect(preview.blocks[0]?.deliveryMode).toBe("inline_text");
    expect(preview.blocks[0]?.formattedBlock).toContain("SPEC-ALPHA-18");
    expect(preview.blocks[1]?.formattedBlock).toContain("PRIVATE-BETA-18");

    // 2. Explicit workspace destination approval for spec-notes.txt only
    const checkRes = await hub.request("/api/attachments/workspace-copy", {
      workspaceId: hub.ws1.id,
      threadId: hub.t1.id,
      relPath: "docs/spec-notes.txt"
    });
    expect(checkRes.status).toBe(200);
    const approval = (await checkRes.json()) as {
      targetName: string;
      relPath: string;
      approvalKey: string;
      collision: boolean;
    };
    expect(approval).toMatchObject({ targetName: "fixture/pr18", relPath: "docs/spec-notes.txt", collision: false });

    const treeBefore = git(worktree, "write-tree");

    // 3. Send to Codex: saves approved spec once, keeps private file agent-only
    const send1 = await hub.stream({
      agent: "codex",
      clientSendId: "pr18-send-1",
      prompt: "Review these files and save the spec.",
      attachments: [
        {
          attachmentId: specFile.id,
          workspaceCopy: { relPath: approval.relPath, approvalKey: approval.approvalKey }
        },
        { attachmentId: privateFile.id }
      ]
    });
    expect(send1.status).toBe(200);

    const savedPath = path.join(worktree, "docs/spec-notes.txt");
    const savedStat = await fs.stat(savedPath);
    expect(digest(await fs.readFile(savedPath))).toBe(digest(specBody));
    await expect(fs.stat(path.join(worktree, "private-context.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(git(worktree, "write-tree")).toBe(treeBefore);
    expect(git(worktree, "status", "--porcelain")).toBe("?? docs/spec-notes.txt\n");

    const turn1Receipts = receiptsOf(hub.userMessages()[0]!);
    expect(turn1Receipts[0]?.workspaceCopy).toEqual({ relPath: "docs/spec-notes.txt", status: "saved" });
    expect(turn1Receipts[1]?.workspaceCopy).toBeUndefined();
    expect(hub.codex.requests[0]?.prompt).toContain("SPEC-ALPHA-18");
    expect(hub.codex.requests[0]?.prompt).toContain("PRIVATE-BETA-18");

    // 4. Switch to Claude: receives earlier-files list (never contents) and requests private-context.txt again
    hub.claude.replies.push(
      `I need to inspect the private notes directly.\n\n\`\`\`hub-files\n${JSON.stringify({ read: [{ id: privateFile.id }] })}\n\`\`\``
    );
    const send2 = await hub.stream({
      agent: "claude",
      clientSendId: "pr18-send-2",
      prompt: "Continue reviewing from Codex's turn."
    });
    expect(send2.status).toBe(200);

    const claudeReq = hub.claude.requests[0]!;
    expect(claudeReq.context).toContain(SENT_FILES_HEADER);
    expect(claudeReq.context).toContain(specFile.id);
    expect(claudeReq.context).toContain("docs/spec-notes.txt");
    expect(claudeReq.context).toContain(privateFile.id);
    expect(claudeReq.context).not.toContain("SPEC-ALPHA-18");
    expect(claudeReq.context).not.toContain("PRIVATE-BETA-18");

    const claudeReply = hub.db.listMessages(hub.t1.id).filter((m) => m.role === "assistant").at(-1)!;
    expect(claudeReply.content).not.toContain("hub-files");
    const fileReq = claudeReply.metadata?.fileRequest as MessageFileRequest | undefined;
    expect(fileReq?.files.map((f) => f.attachmentId)).toEqual([privateFile.id]);

    // 5. Explicitly re-attach private-context.txt and send to Antigravity; workspace copy is untouched
    const send3 = await hub.stream({
      agent: "antigravity",
      clientSendId: "pr18-send-3",
      prompt: "Read the requested private notes.",
      attachments: [{ attachmentId: privateFile.id }]
    });
    expect(send3.status).toBe(200);
    expect(hub.antigravity.requests[0]?.prompt).toContain("PRIVATE-BETA-18");
    expect(hub.antigravity.requests[0]?.prompt).not.toContain("SPEC-ALPHA-18");
    expect((await fs.stat(savedPath)).ino).toBe(savedStat.ino);

    // 6. Warm return to Codex: delta names the re-sent file without replaying contents
    const send4 = await hub.stream({
      agent: "codex",
      clientSendId: "pr18-send-4",
      prompt: "Summarize the final state."
    });
    expect(send4.status).toBe(200);
    const codexReturn = hub.codex.requests.at(-1)!;
    expect(codexReturn.conversationId).toBe("codex-pr18");
    expect(codexReturn.context).toContain(SENT_FILES_HEADER);
    expect(codexReturn.context).toContain("Antigravity got: Text sent");
    expect(codexReturn.context).not.toContain("PRIVATE-BETA-18");
  });

  it("keeps HUB_ATTACHMENTS_TEST_ONLY off by default and leaves stored attachments recoverable across rollback", async () => {
    const first = await startServer({ attachmentsEnabled: true });
    const savedRoot = first.rootDir;
    const sentBody = "Rollback persistence check\nline 2\n";
    const draftBody = "Unsent draft attachment check\n";
    const sentFile = await first.upload("sent.txt", sentBody);
    const draftFile = await first.upload("draft.txt", draftBody);

    const sendRes = await first.stream({
      agent: "claude",
      clientSendId: "rollback-send-1",
      prompt: "Remember this file.",
      attachments: [{ attachmentId: sentFile.id }]
    });
    expect(sendRes.status).toBe(200);

    const draftPut = await fetch(`${first.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: first.ws1.id,
        threadId: first.t1.id,
        baseRevision: 0,
        text: "Kept across rollback",
        deviceId: "dev_mac",
        items: [
          {
            clientItemId: "item-1",
            attachmentId: draftFile.id,
            filename: "draft.txt",
            declaredMime: "text/plain",
            sizeBytes: Buffer.byteLength(draftBody),
            kind: "text",
            state: "ready",
            destination: "agent_only",
            workspaceRelPath: null
          }
        ]
      })
    });
    expect(draftPut.status).toBe(200);
    await first.stop();

    // Roll back: restart with attachments disabled (default)
    const off = await startServer({ rootDir: savedRoot, attachmentsEnabled: false });
    const meOff = (await (await fetch(`${off.baseUrl}/api/me`)).json()) as {
      policy: { attachments: boolean };
    };
    expect(meOff.policy.attachments).toBe(false);
    expect((await fetch(`${off.baseUrl}/api/attachments/${sentFile.id}/content`)).status).toBe(404);
    const plainSend = await off.stream({
      agent: "claude",
      clientSendId: "rollback-plain-1",
      prompt: "Plain text still works while flag is off."
    });
    expect(plainSend.status).toBe(200);
    await off.stop();

    // Re-enable: stored receipts, bytes, and draft remain intact and recoverable
    const restored = await startServer({ rootDir: savedRoot, attachmentsEnabled: true });
    const meOn = (await (await fetch(`${restored.baseUrl}/api/me`)).json()) as {
      policy: { attachments: boolean };
    };
    expect(meOn.policy.attachments).toBe(true);

    const contentRes = await fetch(
      `${restored.baseUrl}/api/attachments/${sentFile.id}/content?workspaceId=${restored.ws1.id}&threadId=${restored.t1.id}`
    );
    expect(contentRes.status).toBe(200);
    expect(await contentRes.text()).toBe(sentBody);

    const msgs = restored.db.listMessages(restored.t1.id);
    const originalUserMsg = msgs.find((m) => m.role === "user" && m.content.includes("Remember this file."));
    expect(receiptsOf(originalUserMsg!)[0]?.attachmentId).toBe(sentFile.id);

    const draftRes = await fetch(
      `${restored.baseUrl}/api/attachments/drafts?workspaceId=${restored.ws1.id}&threadId=${restored.t1.id}`
    );
    expect(draftRes.status).toBe(200);
    const draftJson = (await draftRes.json()) as { draft: { text: string; items: Array<{ attachmentId: string }> } };
    expect(draftJson.draft.text).toBe("Kept across rollback");
    expect(draftJson.draft.items.map((i) => i.attachmentId)).toEqual([draftFile.id]);
  });
});
