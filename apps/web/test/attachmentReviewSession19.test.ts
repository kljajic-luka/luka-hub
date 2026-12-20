import {
  ATTACHMENT_WARN_ADDED_TOKENS,
  ATTACHMENT_WARN_IMAGE_COUNT,
  type AttachmentSendPreview
} from "@luka-ai-hub/core/attachments";
import * as Dialog from "@radix-ui/react-dialog";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentStatusBar } from "../src/components/AgentStatusBar.tsx";
import { HeavySendBody, HeavySendDialog } from "../src/components/composer/AttachmentReviewDialogs.tsx";
import { AttachmentTileStrip, AttachmentViewerBody } from "../src/components/composer/AttachmentTileStrip.tsx";
import { HandoffSeamBar } from "../src/components/HandoffSeamBar.tsx";
import { SendHintBar } from "../src/components/SendHints.tsx";
import {
  buildAttachmentCostHint,
  previewMatchesSend,
  previewOmissionCounts,
  unsupportedEngineHint
} from "../src/utils/attachmentReview.ts";
import { createEmptyStripState, type AttachmentTileView } from "../src/utils/attachmentTileStrip.ts";
import { buildComposerMenu } from "../src/utils/nativeComposer.ts";

function makeBlock(over: Partial<AttachmentSendPreview["blocks"][number]> = {}): AttachmentSendPreview["blocks"][number] {
  return {
    position: 1,
    attachmentId: "att_1",
    filename: "secret-report.pdf",
    mimeType: "application/pdf",
    kind: "pdf",
    sizeBytes: 120_000,
    deliveryMode: "inline_text",
    text: "Alpha page words",
    parts: [
      { type: "omitted", pages: "1", why: "not_picked" },
      { type: "text", page: 2, text: "Bravo page words" }
    ],
    includedBytes: 240,
    formattedBlock: "<attachment>[Page 1 left out: the user did not pick it]\nBravo page words</attachment>",
    estimatedTokens: 320,
    selection: { pages: [2, 4], pageRange: "2,4" },
    document: { pageCount: 5, sentPages: "2, 4", omittedPages: "1, 3, 5" },
    ...over
  };
}

function makePreview(over: Partial<AttachmentSendPreview> = {}): AttachmentSendPreview {
  const blocks = over.blocks ?? [makeBlock()];
  return {
    engine: "claude",
    supported: true,
    blocks,
    appendix: "",
    prompt: "Check this",
    totalBytes: 120_000,
    inlineBytes: 240,
    inlineLimitBytes: 128 * 1024,
    perFileInlineLimitBytes: 48 * 1024,
    estimatedAddedTokens: 15_800,
    estimateUncertain: true,
    imageCount: 0,
    heavy: {
      required: true,
      reasons: ["tokens"],
      approvalKey: "v1:claude:att_1",
      estimatedAddedTokens: 15_800,
      imageCount: 0,
      tokenThreshold: ATTACHMENT_WARN_ADDED_TOKENS,
      imageThreshold: ATTACHMENT_WARN_IMAGE_COUNT
    },
    ...over
  };
}

describe("session 19: F55 stale preview rejection across engine, reorder, and pages", () => {
  it("rejects a preview from a different concrete engine, order, or page choice", () => {
    const preview = makePreview({
      engine: "claude",
      blocks: [
        makeBlock({ attachmentId: "att_1", selection: { pages: [2, 4] } }),
        makeBlock({ position: 2, attachmentId: "att_2", filename: "b.txt", kind: "text", selection: null, document: undefined })
      ]
    });
    const same = [
      { attachmentId: "att_1", selection: { pages: [2, 4] } },
      { attachmentId: "att_2" }
    ];
    expect(previewMatchesSend(preview, "claude", same)).toBe(true);
    expect(previewMatchesSend(preview, "auto", same)).toBe(true);
    // Changed engine: must not trust Claude's preview for Antigravity or Grok.
    expect(previewMatchesSend(preview, "antigravity", same)).toBe(false);
    expect(previewMatchesSend(preview, "grok", same)).toBe(false);
    // Reorder: must not trust old order.
    expect(previewMatchesSend(preview, "claude", [same[1]!, same[0]!])).toBe(false);
    // Changed page choice: must not trust old pages.
    expect(
      previewMatchesSend(preview, "claude", [
        { attachmentId: "att_1", selection: { pages: [1, 2] } },
        same[1]!
      ])
    ).toBe(false);
  });
});

describe("session 19: F63 plain words before Send, numbers in confirmation, no filename leak", () => {
  it("uses plain words without token shorthand or filenames in the tray cost hint", () => {
    const heavyPreview = makePreview({
      blocks: [
        makeBlock({ truncated: true }),
        makeBlock({
          position: 2,
          attachmentId: "att_2",
          filename: "private-archive.zip",
          deliveryMode: "metadata_only",
          metadataOnlyReason: "Archives cannot be read."
        })
      ]
    });
    const heavyHint = buildAttachmentCostHint(heavyPreview);
    expect(heavyHint?.kind).toBe("heavy");
    expect(heavyHint?.tone).toBe("attention");
    expect(heavyHint?.text).not.toMatch(/tokens|15\.8k|private-archive\.zip|secret-report\.pdf/i);
    expect(heavyHint?.text).toContain("1 cut short");
    expect(heavyHint?.text).toContain("1 name only");
    expect(heavyHint?.text).toContain("Send asks once");

    const nameOnlyPreview = makePreview({
      estimatedAddedTokens: 0,
      heavy: {
        required: false,
        reasons: [],
        approvalKey: "v1:claude:att_2",
        estimatedAddedTokens: 0,
        imageCount: 0,
        tokenThreshold: ATTACHMENT_WARN_ADDED_TOKENS,
        imageThreshold: ATTACHMENT_WARN_IMAGE_COUNT
      },
      blocks: [
        makeBlock({
          filename: "salary-export.xlsx",
          deliveryMode: "metadata_only",
          estimatedTokens: 0,
          metadataOnlyReason: "Spreadsheets send their name only."
        })
      ]
    });
    const metaHint = buildAttachmentCostHint(nameOnlyPreview);
    expect(metaHint?.text).toBe("Name only for 1 file");
    expect(metaHint?.text).not.toContain("salary-export.xlsx");

    expect(previewOmissionCounts(heavyPreview)).toEqual({ cutCount: 1, nameOnlyCount: 1 });
  });

  it("keeps token numbers in HeavySendDialog without repeating 'added' and surfaces omissions", () => {
    const prompt = {
      heavy: makePreview().heavy,
      engine: "antigravity",
      engineLabel: "Antigravity",
      actionLabel: "Send anyway" as const,
      words: "Where does the tempo drift?",
      omissions: { cutCount: 1, nameOnlyCount: 1 },
      onConfirm: () => undefined,
      onCancel: () => undefined
    };
    const html = renderToStaticMarkup(createElement(HeavySendBody, { prompt }));
    expect(html).toContain("15.8k tokens");
    expect(html).not.toMatch(/adds about .* added/i);
    expect(html).toContain("1 cut short");
    expect(html).toContain("1 name only");
    expect(html).toContain("Where does the tempo drift?");
    // Dialog wrapper still mounts cleanly.
    expect(renderToStaticMarkup(createElement(HeavySendDialog, { prompt }))).toBe("");
  });
});

describe("session 19: F62 capability reasons beside engine and disabled Send", () => {
  it("explains Grok incompatibility in the native + Agent menu when files are attached", () => {
    const menu = buildComposerMenu({
      agents: [
        { id: "claude", name: "Claude", available: true },
        { id: "grok", name: "Grok", available: true }
      ],
      selectedAgent: "claude",
      account: null,
      mode: "edit",
      alwaysEdit: true,
      editLocked: false,
      running: false,
      canStop: false,
      hasText: true,
      hasFiles: true,
      tidyWorking: false,
      hasRecordings: false,
      contextFraction: null,
      attachmentsEnabled: true
    });
    const grok = menu.find((m) => m.id === "agent")?.children?.find((c) => c.id === "agent:grok");
    expect(grok?.subtitle).toContain("Can't take files");
  });

  it("uses the chosen ready switch engine label in SendHintBar and provides an immediate fallback hint", () => {
    const hint = unsupportedEngineHint("Grok");
    expect(hint.kind).toBe("unsupported");
    expect(hint.tone).toBe("attention");
    expect(hint.text).toContain("Grok cannot receive files");

    const html = renderToStaticMarkup(
      createElement(SendHintBar, {
        cold: null,
        working: false,
        onFresh: () => undefined,
        onDismissCold: () => undefined,
        attachmentHint: hint,
        switchEngineLabel: "Antigravity",
        onSwitchEngine: () => undefined
      })
    );
    expect(html).toContain("Switch to Antigravity");
  });

  it("accepts hasAttachments on AgentStatusBar in combined mode", () => {
    const html = renderToStaticMarkup(
      createElement(AgentStatusBar, {
        selectedAgent: "claude",
        selectedPersona: "default",
        personas: [],
        personaEngine: null,
        onPickPersonaEngine: () => undefined,
        agents: [
          { id: "claude", displayName: "Claude", available: true, statusLabel: "Ready", turns: 0, lastStatus: "ok", lastHint: "" },
          { id: "grok", displayName: "Grok", available: true, statusLabel: "Ready", turns: 0, lastStatus: "ok", lastHint: "" }
        ] as Parameters<typeof AgentStatusBar>[0]["agents"],
        contextBudget: null,
        tools: null,
        mode: "edit",
        alwaysEdit: true,
        workspaceKind: "repo",
        worktreeBranch: null,
        pendingGrokCount: 0,
        hasLastAssistantMessage: false,
        hasAttachments: true,
        combined: true,
        onSelectAgent: () => undefined,
        onSelectPersona: () => undefined,
        onToggleMode: () => undefined,
        onQuickHandoff: () => undefined,
        onOpenWorktreeDiff: () => undefined,
        scope: "s",
        onPickPair: async () => undefined,
        onPreview: () => undefined
      })
    );
    expect(html).toContain("data-calm-engine");
  });

  it("renders HandoffSeamBar cleanly without exposing raw token count before expand", () => {
    const html = renderToStaticMarkup(
      createElement(HandoffSeamBar, {
        threadId: "t1",
        targetAgent: "codex",
        intent: "continue",
        onIntent: () => undefined,
        onOverride: () => undefined
      })
    );
    expect(html).toContain("Preview / Edit handoff brief");
    expect(html).not.toMatch(/Fresh \+ Ledger|Warm Resume \+ Delta/i);
  });
});

describe("session 19: F58 summary-first viewer with exact payload one tap away", () => {
  it("leads with plain delivery, destination, omission notes and keeps exact payload behind a toggle", () => {
    const tile: AttachmentTileView = {
      item: {
        clientItemId: "t1",
        attachmentId: "att_1",
        uploadId: "u1",
        filename: "plan-phone.pdf",
        mimeType: "application/pdf",
        sizeBytes: 120_000,
        acknowledgedBytes: 120_000,
        state: "ready",
        destination: "workspace_copy",
        workspaceRelPath: "docs/plan-phone.pdf",
        selection: { pages: [2, 4], pageRange: "2,4" },
        safetyStatus: "clean"
      },
      hasEntered: true,
      isPlaceholder: false
    };
    const preview = makePreview();
    const baseProps = {
      viewerTile: tile,
      viewerIndex: 1,
      tileCount: 4,
      viewerHasAgentView: true,
      viewerBlock: preview.blocks[0]!,
      viewerPageCount: 5,
      viewerStale: false,
      viewerTab: "agent" as const,
      setViewerTab: () => undefined,
      setShowPayload: () => undefined,
      orderNotice: "Moved to 2 of 4",
      pickingPages: true,
      preview,
      previewLoading: false,
      scope: null,
      engineLabel: "Claude",
      onSelectPages: () => undefined,
      onSelectSize: () => undefined,
      onMoveDelta: () => undefined,
      onCancel: () => undefined,
      onRetry: () => undefined,
      onRemove: () => undefined,
      onCloseViewer: () => undefined
    };

    const closedHtml = renderToStaticMarkup(
      createElement(Dialog.Root, { open: true }, createElement(AttachmentViewerBody, { ...baseProps, showPayload: false }))
    );
    expect(closedHtml).toContain("Will send pages 2, 4");
    expect(closedHtml).toContain("Destination: Also add to workspace (docs/plan-phone.pdf)");
    expect(closedHtml).toContain("Pages 1, 3, 5 left out.");
    expect(closedHtml).toContain("320 tokens (est.)");
    expect(closedHtml).toContain("Moved to 2 of 4");
    expect(closedHtml).toContain("data-toggle-exact-payload");
    expect(closedHtml).toContain("Show exact payload");
    expect(closedHtml).not.toContain("data-agent-sees-payload");
    expect(closedHtml).toContain('aria-label="Close attachment preview"');
    expect(closedHtml).toContain("data-page-picker");

    const openHtml = renderToStaticMarkup(
      createElement(Dialog.Root, { open: true }, createElement(AttachmentViewerBody, { ...baseProps, showPayload: true }))
    );
    expect(openHtml).toContain("Hide exact payload");
    expect(openHtml).toContain("data-agent-sees-payload");
    expect(openHtml).toContain("[Page 1 left out: the user did not pick it]");

    // Strip wrapper also renders cleanly.
    const stripHtml = renderToStaticMarkup(
      createElement(AttachmentTileStrip, {
        state: { ...createEmptyStripState(), tiles: [tile], viewerItemId: "t1" },
        placement: "dock",
        preview,
        engineLabel: "Claude",
        onRemove: () => undefined,
        onUndo: () => undefined,
        onDismissUndo: () => undefined,
        onReorder: () => undefined,
        onMoveDelta: () => undefined,
        onCancel: () => undefined,
        onRetry: () => undefined,
        onOpenViewer: () => undefined,
        onCloseViewer: () => undefined,
        onSelectPages: () => undefined,
        onSelectSize: () => undefined
      })
    );
    expect(stripHtml).toContain("data-attachment-strip");
  });

  it("renders statusLine for a long paste even when there are no tiles yet", () => {
    const html = renderToStaticMarkup(
      createElement(AttachmentTileStrip, {
        state: createEmptyStripState(),
        placement: "dock",
        statusLine: createElement("button", { type: "button", "data-attach-paste": true }, "Attach as file"),
        onRemove: () => undefined,
        onUndo: () => undefined,
        onDismissUndo: () => undefined,
        onReorder: () => undefined,
        onMoveDelta: () => undefined,
        onCancel: () => undefined,
        onRetry: () => undefined,
        onOpenViewer: () => undefined,
        onCloseViewer: () => undefined,
        onSelectPages: () => undefined,
        onSelectSize: () => undefined
      })
    );
    expect(html).toContain("Attach as file");
  });
});
