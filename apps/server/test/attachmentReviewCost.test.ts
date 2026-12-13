import {
  ATTACHMENT_INLINE_TEXT_MAX_BYTES,
  ATTACHMENT_INLINE_TOTAL_MAX_BYTES,
  ATTACHMENT_WARN_ADDED_TOKENS,
  ATTACHMENT_WARN_IMAGE_COUNT,
  type AttachmentSendPreview
} from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import { sseEvents, startServer } from "./helpers/attachmentHub.js";

const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082",
  "hex"
);

describe("review and cost (PR 10)", () => {
  it("refuses /api/attachments/preview with 404 when the feature flag is off", async () => {
    const s = await startServer({ attachmentsEnabled: false });
    const res = await s.request("/api/attachments/preview", {
      workspaceId: s.ws1.id,
      threadId: s.t1.id,
      agent: "claude",
      attachments: []
    });
    expect(res.status).toBe(404);
  });

  it.each(["claude", "codex", "antigravity"] as const)(
    "preview prompt matches the exact adapter prompt byte for byte on %s",
    async (agent) => {
      const s = await startServer();
      const f1 = await s.upload("alpha.ts", "export const a = 1;\nexport const b = 2;\n");
      const f2 = await s.upload("pic.png", TINY_PNG, { mimeType: "image/png" });
      const items = [{ attachmentId: f1.id }, { attachmentId: f2.id }];

      for (const promptText of ["Check both files", ""]) {
        const previewRes = await s.request("/api/attachments/preview", {
          workspaceId: s.ws1.id,
          threadId: s.t1.id,
          agent,
          prompt: promptText,
          attachments: items
        });
        expect(previewRes.status).toBe(200);
        const preview = (await previewRes.json()) as AttachmentSendPreview;
        expect(preview.supported).toBe(true);
        expect(preview.blocks[0]!.deliveryMode).toBe("inline_text");
        expect(preview.blocks[1]!.deliveryMode).toBe("metadata_only");
        expect(preview.blocks[1]!.metadataOnlyReason).toBeTruthy();

        const sent = await s.stream({ agent, prompt: promptText, attachments: items });
        expect(sent.status).toBe(200);
        const req = s[agent].requests.at(-1)!;
        expect(req.prompt).toBe(preview.prompt);
      }
    }
  );

  it("supports pre-thread draft previews without binding files", async () => {
    const s = await startServer();
    const unassigned = await s.upload("draft.txt", "hello pre-thread\n", { threadId: null });
    const res = await s.request("/api/attachments/preview", {
      workspaceId: s.ws1.id,
      agent: "claude",
      prompt: "start",
      attachments: [{ attachmentId: unassigned.id }]
    });
    expect(res.status).toBe(200);
    const preview = (await res.json()) as AttachmentSendPreview;
    expect(preview.blocks).toHaveLength(1);
    expect(preview.blocks[0]!.deliveryMode).toBe("inline_text");
    expect(s.refs(unassigned.id)).toEqual([]);
  });

  it("reorders shared 128 KB inline budget accurately in both preview and send", async () => {
    const s = await startServer();
    const makeLines = (tag: string, bytes: number) => {
      const line = `${tag}-sample-line-with-readable-words\n`;
      return line.repeat(Math.ceil(bytes / line.length)).slice(0, bytes);
    };
    const f1 = await s.upload("first.txt", makeLines("alpha", 46 * 1024));
    const f2 = await s.upload("second.txt", makeLines("beta", 46 * 1024));
    const f3 = await s.upload("third.txt", makeLines("gamma", 46 * 1024));
    const f4 = await s.upload("fourth.txt", "small tail note\n");

    const previewOrder = async (ids: string[]) => {
      const res = await s.request("/api/attachments/preview", {
        workspaceId: s.ws1.id,
        threadId: s.t1.id,
        agent: "claude",
        prompt: "read",
        attachments: ids.map((attachmentId) => ({ attachmentId }))
      });
      expect(res.status).toBe(200);
      return (await res.json()) as AttachmentSendPreview;
    };

    const p1 = await previewOrder([f1.id, f2.id, f3.id, f4.id]);
    expect(p1.inlineBytes).toBe(ATTACHMENT_INLINE_TOTAL_MAX_BYTES);
    expect(p1.blocks.map((b) => [b.filename, b.deliveryMode, Boolean(b.truncated)])).toEqual([
      ["first.txt", "inline_text", false],
      ["second.txt", "inline_text", false],
      ["third.txt", "inline_text", true],
      ["fourth.txt", "metadata_only", false]
    ]);
    expect(p1.blocks[3]!.metadataOnlyReason).toContain("text limit");

    // Moving fourth.txt first gives it inline text, pushing the budget cut onto third.txt.
    const p2 = await previewOrder([f4.id, f1.id, f2.id, f3.id]);
    expect(p2.blocks.map((b) => [b.filename, b.deliveryMode, Boolean(b.truncated)])).toEqual([
      ["fourth.txt", "inline_text", false],
      ["first.txt", "inline_text", false],
      ["second.txt", "inline_text", false],
      ["third.txt", "inline_text", true]
    ]);
    expect(p2.blocks[3]!.includedBytes).toBeLessThan(ATTACHMENT_INLINE_TEXT_MAX_BYTES);
    expect(p2.heavy.approvalKey).not.toBe(p1.heavy.approvalKey);

    // Real send matches preview byte for byte.
    const sent = await s.stream({
      agent: "claude",
      prompt: "read",
      attachments: [f4.id, f1.id, f2.id, f3.id].map((attachmentId) => ({ attachmentId })),
      heavySendApproval: p2.heavy.approvalKey
    });
    expect(sent.status).toBe(200);
    expect(s.claude.requests.at(-1)!.prompt).toBe(p2.prompt);
  });

  it("enforces the 10,000-token threshold across stream, chat, and queue endpoints", async () => {
    const s = await startServer();
    // ~9,000 tokens (under 10,000) passes without approval.
    const under = await s.upload("under.txt", `${"x".repeat(34_000)}\n`);
    const underRes = await s.stream({
      agent: "claude",
      prompt: "ok",
      attachments: [{ attachmentId: under.id }]
    });
    expect(underRes.status).toBe(200);
    expect(s.claude.requests).toHaveLength(1);

    // >10,000 added tokens (44 KB inline text + line numbers -> >11k tokens) triggers 409.
    const over = await s.upload("over.txt", Array.from({ length: 1200 }, (_, i) => `line-${i}-${"k".repeat(30)}`).join("\n"));
    const previewRes = await s.request("/api/attachments/preview", {
      workspaceId: s.ws1.id,
      threadId: s.t1.id,
      agent: "claude",
      attachments: [{ attachmentId: over.id }]
    });
    const preview = (await previewRes.json()) as AttachmentSendPreview;
    expect(preview.estimatedAddedTokens).toBeGreaterThan(ATTACHMENT_WARN_ADDED_TOKENS);
    expect(preview.heavy.required).toBe(true);
    expect(preview.heavy.reasons).toEqual(["tokens"]);

    // Set up a draft to confirm refused sends do not claim it.
    const { draft } = (await (
      await s.request("/api/attachments/drafts", {
        workspaceId: s.ws1.id,
        threadId: s.t1.id,
        baseRevision: 0,
        text: "heavy",
        items: [{ clientItemId: "itm_over", attachmentId: over.id, filename: "over.txt", sizeBytes: over.sizeBytes, state: "ready" }]
      }, "PUT")
    ).json()) as { draft: { revision: number } };

    const msgCountBefore = s.userMessages().length;
    const reqCountBefore = s.claude.requests.length;

    const refusedStream = await s.stream({
      agent: "claude",
      prompt: "heavy",
      attachments: [{ attachmentId: over.id }],
      draftRevision: draft.revision
    });
    expect(refusedStream.status).toBe(409);
    const bodyStream = JSON.parse(refusedStream.text) as { code: string; heavy: { approvalKey: string; reasons: string[] } };
    expect(bodyStream.code).toBe("heavy_send_confirmation_required");
    expect(bodyStream.heavy.reasons).toEqual(["tokens"]);
    expect(bodyStream.heavy.approvalKey).toBe(preview.heavy.approvalKey);

    const refusedChat = await s.request("/api/chat", {
      workspaceId: s.ws1.id,
      threadId: s.t1.id,
      agent: "claude",
      prompt: "heavy",
      attachments: [{ attachmentId: over.id }]
    });
    expect(refusedChat.status).toBe(409);

    const refusedQueue = await s.request(`/api/threads/${s.t1.id}/follow-ups`, {
      id: "q-over-1",
      text: "heavy",
      attachments: [{ attachmentId: over.id }],
      options: { agent: "claude", mode: "ask" }
    });
    expect(refusedQueue.status).toBe(409);

    // Nothing was stored, sent, or claimed.
    expect(s.userMessages()).toHaveLength(msgCountBefore);
    expect(s.claude.requests).toHaveLength(reqCountBefore);

    // With matching approval, Send succeeds and claims the draft revision.
    const okStream = await s.stream({
      agent: "claude",
      prompt: "heavy",
      attachments: [{ attachmentId: over.id }],
      draftRevision: draft.revision,
      heavySendApproval: preview.heavy.approvalKey
    });
    expect(okStream.status).toBe(200);
    expect(sseEvents(okStream.text).at(-1)).toMatchObject({ event: "end", data: { status: "done" } });
    expect(s.claude.requests).toHaveLength(reqCountBefore + 1);
  });

  it("enforces the 10-image threshold (>10 images requires approval)", async () => {
    const s = await startServer();
    const pics = await Promise.all(
      Array.from({ length: ATTACHMENT_WARN_IMAGE_COUNT + 1 }, (_, i) =>
        s.upload(`img-${i}.png`, TINY_PNG, { mimeType: "image/png" })
      )
    );
    const tenItems = pics.slice(0, ATTACHMENT_WARN_IMAGE_COUNT).map((p) => ({ attachmentId: p.id }));
    const elevenItems = pics.map((p) => ({ attachmentId: p.id }));

    const okTen = await s.stream({ agent: "claude", prompt: "ten", attachments: tenItems });
    expect(okTen.status).toBe(200);

    const refusedEleven = await s.stream({ agent: "claude", prompt: "eleven", attachments: elevenItems });
    expect(refusedEleven.status).toBe(409);
    const body = JSON.parse(refusedEleven.text) as { code: string; heavy: { approvalKey: string; reasons: string[]; imageCount: number } };
    expect(body.code).toBe("heavy_send_confirmation_required");
    expect(body.heavy.reasons).toEqual(["images"]);
    expect(body.heavy.imageCount).toBe(11);

    const okEleven = await s.stream({
      agent: "claude",
      prompt: "eleven",
      attachments: elevenItems,
      heavySendApproval: body.heavy.approvalKey
    });
    expect(okEleven.status).toBe(200);
  });

  it("invalidates a previous yes when file, order, selection, or engine changes", async () => {
    const s = await startServer();
    const bigText = Array.from({ length: 1200 }, (_, i) => `line-${i} sample-text-payload`).join("\n");
    const big1 = await s.upload("big1.txt", bigText);
    const big2 = await s.upload("big2.txt", "second file content\n");
    const extra = await s.upload("extra.txt", "third file content\n");

    const preview = (await (
      await s.request("/api/attachments/preview", {
        workspaceId: s.ws1.id,
        threadId: s.t1.id,
        agent: "claude",
        attachments: [{ attachmentId: big1.id }, { attachmentId: big2.id }]
      })
    ).json()) as AttachmentSendPreview;
    const claudeKey = preview.heavy.approvalKey;

    // 1. Different engine
    const wrongEngine = await s.stream({
      agent: "codex",
      prompt: "go",
      attachments: [{ attachmentId: big1.id }, { attachmentId: big2.id }],
      heavySendApproval: claudeKey
    });
    expect(wrongEngine.status).toBe(409);

    // 2. Different order
    const wrongOrder = await s.stream({
      agent: "claude",
      prompt: "go",
      attachments: [{ attachmentId: big2.id }, { attachmentId: big1.id }],
      heavySendApproval: claudeKey
    });
    expect(wrongOrder.status).toBe(409);

    // 3. Different file
    const wrongFile = await s.stream({
      agent: "claude",
      prompt: "go",
      attachments: [{ attachmentId: big1.id }, { attachmentId: extra.id }],
      heavySendApproval: claudeKey
    });
    expect(wrongFile.status).toBe(409);

    // 4. Different selection
    const wrongSelection = await s.stream({
      agent: "claude",
      prompt: "go",
      attachments: [{ attachmentId: big1.id, selection: { pageRange: "1-2" } }, { attachmentId: big2.id }],
      heavySendApproval: claudeKey
    });
    expect(wrongSelection.status).toBe(409);
  });

  it("reports Grok as unsupported in preview and refuses files on Grok queue/send", async () => {
    const s = await startServer();
    const file = await s.upload("note.txt", "hello\n");

    const previewRes = await s.request("/api/attachments/preview", {
      workspaceId: s.ws1.id,
      threadId: s.t1.id,
      agent: "grok",
      attachments: [{ attachmentId: file.id }]
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as AttachmentSendPreview;
    expect(preview.supported).toBe(false);
    expect(preview.unsupportedReason).toContain("Grok cannot receive files");
    expect(preview.estimatedAddedTokens).toBe(0);
    expect(preview.heavy.required).toBe(false);

    const queueRes = await s.request(`/api/threads/${s.t1.id}/follow-ups`, {
      id: "q-grok-1",
      text: "check",
      attachments: [{ attachmentId: file.id }],
      options: { agent: "grok", mode: "ask" }
    });
    expect(queueRes.status).toBe(400);
  });

  it("keeps the heavy approval on a queued follow-up until it dispatches", async () => {
    const s = await startServer();
    const heavy = await s.upload("queued-heavy.txt", "q".repeat(45_000));
    const preview = (await (
      await s.request("/api/attachments/preview", {
        workspaceId: s.ws1.id,
        threadId: s.t1.id,
        agent: "claude",
        attachments: [{ attachmentId: heavy.id, selection: { mode: "extract" } }]
      })
    ).json()) as AttachmentSendPreview;

    // Hold a live turn open on t1.
    let releaseTurn!: () => void;
    s.claude.gate = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    const firstTurn = s.stream({ agent: "claude", prompt: "turn 1" });
    await new Promise((r) => setTimeout(r, 30));

    const queuedRes = await s.request(`/api/threads/${s.t1.id}/follow-ups`, {
      id: "q-heavy-ok",
      text: "queued heavy",
      attachments: [{ attachmentId: heavy.id, selection: { mode: "extract" } }],
      options: { agent: "claude", mode: "ask", heavySendApproval: preview.heavy.approvalKey }
    });
    expect(queuedRes.status).toBe(201);

    // Finish turn 1, then dispatch the queued follow-up without re-sending approval in the dispatch request.
    releaseTurn();
    await firstTurn;

    const dispatch = await s.stream({
      threadId: s.t1.id,
      followUp: { id: "q-heavy-ok", auto: true }
    });
    expect(dispatch.status).toBe(200);
    expect(sseEvents(dispatch.text).at(-1)).toMatchObject({ event: "end", data: { status: "done" } });
    expect(s.claude.requests.at(-1)!.prompt).toContain("queued heavy");
  });

  it("asks again on retry or Continue on another engine only when the new send is heavy", async () => {
    const s = await startServer();
    const heavy = await s.upload("retry-heavy.txt", "r".repeat(45_000));
    const light = await s.upload("retry-light.txt", "small\n");

    // 1. Light failure -> retry & Continue on codex run without heavy approval.
    s.claude.fails = "Simulated failure";
    await s.stream({ agent: "claude", prompt: "light fail", attachments: [{ attachmentId: light.id }] });
    const lightContinue = await s.stream({
      agent: "codex",
      prompt: "light fail",
      attachments: [{ attachmentId: light.id }],
      switchAgent: true
    });
    expect(lightContinue.status).toBe(200);

    // 2. Heavy failure on claude -> Continue on codex without codex approval asks again (409), then succeeds with codex approval.
    const claudePreview = (await (
      await s.request("/api/attachments/preview", {
        workspaceId: s.ws1.id,
        threadId: s.t1.id,
        agent: "claude",
        attachments: [{ attachmentId: heavy.id }]
      })
    ).json()) as AttachmentSendPreview;

    s.claude.fails = "Simulated claude error";
    await s.stream({
      agent: "claude",
      prompt: "heavy fail",
      attachments: [{ attachmentId: heavy.id }],
      heavySendApproval: claudePreview.heavy.approvalKey
    });

    const codexWithoutKey = await s.stream({
      agent: "codex",
      prompt: "heavy fail",
      attachments: [{ attachmentId: heavy.id }],
      switchAgent: true
    });
    expect(codexWithoutKey.status).toBe(409);
    const codexPrompt = JSON.parse(codexWithoutKey.text) as { code: string; engine: string; heavy: { approvalKey: string } };
    expect(codexPrompt.code).toBe("heavy_send_confirmation_required");
    expect(codexPrompt.engine).toBe("codex");
    expect(codexPrompt.heavy.approvalKey).not.toBe(claudePreview.heavy.approvalKey);

    const codexWithKey = await s.stream({
      agent: "codex",
      prompt: "heavy fail",
      attachments: [{ attachmentId: heavy.id }],
      switchAgent: true,
      heavySendApproval: codexPrompt.heavy.approvalKey
    });
    expect(codexWithKey.status).toBe(200);
    expect(s.codex.requests.at(-1)!.prompt).toContain("heavy fail");
  });
});
