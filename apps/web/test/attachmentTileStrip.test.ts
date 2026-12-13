import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AttachmentDraftItem } from "@luka-ai-hub/core/attachments";
import { AttachmentTileStrip } from "../src/components/composer/AttachmentTileStrip.tsx";
import {
  addPlaceholderTiles,
  applyProgressBatch,
  cancelTileUpload,
  clearStrip,
  closeTileViewer,
  createAttachmentStripFixtures,
  createEmptyStripState,
  createProgressBatcher,
  dismissUndo,
  moveTileByDelta,
  openTileViewer,
  removeTile,
  reorderTile,
  retryTile,
  revokePreviewUrls,
  syncStripWithServerDraft,
  tileAriaLabel,
  tilePreparationLabel,
  tileProgressFraction,
  tileStatusLabel,
  undoRemoveTile,
  updateTileInPlace,
  type AttachmentTileView
} from "../src/utils/attachmentTileStrip.ts";
import { finishTidy, startTidy, undoTidy } from "../src/utils/promptTidy.ts";

function makeItem(overrides: Partial<AttachmentDraftItem> = {}): AttachmentDraftItem {
  return {
    clientItemId: overrides.clientItemId ?? "itm_1",
    attachmentId: overrides.attachmentId ?? null,
    uploadId: overrides.uploadId ?? null,
    filename: overrides.filename ?? "report.pdf",
    mimeType: overrides.mimeType ?? "application/pdf",
    sizeBytes: overrides.sizeBytes ?? 1000,
    acknowledgedBytes: overrides.acknowledgedBytes ?? 0,
    state: overrides.state ?? "pending_local",
    destination: overrides.destination ?? "agent_only",
    workspaceRelPath: overrides.workspaceRelPath ?? null,
    selection: overrides.selection ?? null,
    statusNote: overrides.statusNote ?? null,
    safetyStatus: overrides.safetyStatus ?? null,
    sha256: overrides.sha256 ?? null
  };
}

describe("attachment tile strip state, batching, undo, and leak bounds (PR 5)", () => {
  it("reserves placeholder tile immediately and replaces in place without re-fading", () => {
    const empty = createEmptyStripState();
    const added = addPlaceholderTiles(empty, [
      {
        item: makeItem({ clientItemId: "c_1", filename: "shot.png", mimeType: "image/png", sizeBytes: 4000 }),
        previewUrl: "blob:https://hub.local/p1",
        isPlaceholder: true
      }
    ]);
    expect(added.state.tiles).toHaveLength(1);
    expect(added.state.tiles[0]?.isPlaceholder).toBe(true);
    expect(added.state.tiles[0]?.hasEntered).toBe(false);
    expect(added.state.announcement).toBe("Attached shot.png");

    // In-place update preserves index and marks hasEntered = true; revokes replaced blob URL
    const replaced = updateTileInPlace(added.state, "c_1", {
      previewUrl: "blob:https://hub.local/p2",
      preparingStage: "ready",
      item: {
        attachmentId: "att_1",
        acknowledgedBytes: 4000,
        state: "ready",
        destination: "workspace_copy",
        workspaceRelPath: "docs/shot.png",
        selection: { resizePreset: "balanced" }
      }
    });
    expect(replaced.revokedUrls).toEqual(["blob:https://hub.local/p1"]);
    expect(replaced.state.tiles[0]?.isPlaceholder).toBe(false);
    expect(replaced.state.tiles[0]?.hasEntered).toBe(true);
    expect(replaced.state.tiles[0]?.item.destination).toBe("workspace_copy");
    expect(replaced.state.tiles[0]?.item.workspaceRelPath).toBe("docs/shot.png");
    expect(replaced.state.tiles[0]?.item.selection).toEqual({ resizePreset: "balanced" });
  });

  it("keeps acknowledged byte ring separate from preparation stage and coalesces progress per frame", () => {
    let state = addPlaceholderTiles(createEmptyStripState(), [
      {
        item: makeItem({
          clientItemId: "pdf_1",
          filename: "spec.pdf",
          sizeBytes: 1000,
          acknowledgedBytes: 0,
          state: "uploading"
        }),
        preparingStage: "idle"
      }
    ]).state;

    const flushes: number[] = [];
    let scheduledCb: (() => void) | null = null;
    const batcher = createProgressBatcher(
      (updates) => {
        flushes.push(updates.length);
        state = applyProgressBatch(state, updates).state;
      },
      {
        request: (cb) => {
          scheduledCb = cb;
          return 1;
        },
        cancel: () => {
          scheduledCb = null;
        }
      }
    );

    // 50 rapid progress ticks in one frame coalesce into 1 state flush
    for (let i = 1; i <= 50; i += 1) {
      batcher.push({
        clientItemId: "pdf_1",
        acknowledgedBytes: i * 10,
        preparingStage: "extracting",
        preparingLabel: "Extracting pages…"
      });
    }
    expect(flushes).toHaveLength(0);
    expect(scheduledCb).not.toBeNull();
    scheduledCb!();
    expect(flushes).toEqual([1]);

    const tile = state.tiles[0]!;
    expect(tileProgressFraction(tile.item)).toBe(0.5);
    expect(tileStatusLabel(tile)).toBe("Uploading 50%");
    expect(tilePreparationLabel(tile)).toBe("Extracting pages…");
    expect(tileAriaLabel(tile, 0, 1)).toContain("Extracting pages…");

    batcher.dispose();
  });

  it("supports reorder, keyboard delta moves, cancel, retry, and undo without mutating draft text", () => {
    let strip = addPlaceholderTiles(createEmptyStripState(), [
      {
        item: makeItem({
          clientItemId: "t_1",
          filename: "one.png",
          sizeBytes: 500,
          acknowledgedBytes: 250,
          state: "uploading",
          uploadId: "upl_1"
        })
      },
      {
        item: makeItem({
          clientItemId: "t_2",
          filename: "two.pdf",
          destination: "workspace_copy",
          workspaceRelPath: "docs/two.pdf",
          selection: { pages: [2, 4] },
          state: "ready"
        })
      },
      {
        item: makeItem({
          clientItemId: "t_3",
          filename: "three.txt",
          state: "error"
        })
      }
    ]).state;

    // Reorder 0 -> 2
    strip = reorderTile(strip, 0, 2).state;
    expect(strip.tiles.map((t) => t.item.clientItemId)).toEqual(["t_2", "t_3", "t_1"]);
    expect(strip.announcement).toBe("Moved one.png to position 3 of 3");

    // Keyboard move delta -1 on t_1 -> index 1
    strip = moveTileByDelta(strip, "t_1", -1).state;
    expect(strip.tiles.map((t) => t.item.clientItemId)).toEqual(["t_2", "t_1", "t_3"]);

    // Cancel active upload -> paused; Retry paused -> uploading; Retry error -> pending_local
    strip = cancelTileUpload(strip, "t_1").state;
    expect(strip.tiles[1]?.item.state).toBe("paused");
    strip = retryTile(strip, "t_1").state;
    expect(strip.tiles[1]?.item.state).toBe("uploading");
    strip = retryTile(strip, "t_3").state;
    expect(strip.tiles[2]?.item.state).toBe("pending_local");

    // Remove t_2 and Undo -> restores exact index 0, destination, workspaceRelPath, selection
    strip = removeTile(strip, "t_2", { now: 1234 }).state;
    expect(strip.tiles.map((t) => t.item.clientItemId)).toEqual(["t_1", "t_3"]);
    expect(strip.undo?.tile.item.clientItemId).toBe("t_2");

    strip = undoRemoveTile(strip).state;
    expect(strip.tiles.map((t) => t.item.clientItemId)).toEqual(["t_2", "t_1", "t_3"]);
    expect(strip.tiles[0]?.item.destination).toBe("workspace_copy");
    expect(strip.tiles[0]?.item.workspaceRelPath).toBe("docs/two.pdf");
    expect(strip.tiles[0]?.item.selection).toEqual({ pages: [2, 4] });
    expect(strip.undo).toBeNull();

    // Tidy up & Undo edit text only; strip order and paths remain intact
    const snapshot = strip.tiles.map((t) => ({ ...t.item }));
    const streaming = startTidy("draft_1", "fix bug in two.pdf", Date.now());
    const tidied = finishTidy(streaming, "fix bug in two.pdf", {
      done: { status: "done", text: "Fix the bug in `two.pdf`.", totalMs: 120 }
    });
    expect(tidied.prompt).toBe("Fix the bug in `two.pdf`.");
    const undone = undoTidy(tidied.state);
    expect(undone.prompt).toBe("fix bug in two.pdf");
    expect(strip.tiles.map((t) => t.item)).toEqual(snapshot);
  });

  it("revokes 100% of preview blob URLs across 200 add/remove cycles with zero retained leaks", () => {
    const revoked: string[] = [];
    let state = createEmptyStripState();
    let seq = 0;

    for (let cycle = 0; cycle < 200; cycle += 1) {
      const batch: AttachmentTileView[] = [];
      for (let i = 0; i < 5; i += 1) {
        seq += 1;
        batch.push({
          item: makeItem({
            clientItemId: `cyc_${cycle}_${i}`,
            filename: `img_${seq}.png`,
            mimeType: "image/png"
          }),
          previewUrl: `blob:https://hub.local/obj_${seq}`
        });
      }
      const addRes = addPlaceholderTiles(state, batch);
      revokePreviewUrls(addRes.revokedUrls, (u) => revoked.push(u));
      state = addRes.state;

      for (let i = 0; i < 5; i += 1) {
        const remRes = removeTile(state, `cyc_${cycle}_${i}`);
        revokePreviewUrls(remRes.revokedUrls, (u) => revoked.push(u));
        state = remRes.state;
      }
    }

    const dismissRes = dismissUndo(state);
    revokePreviewUrls(dismissRes.revokedUrls, (u) => revoked.push(u));
    state = dismissRes.state;

    expect(state.tiles).toHaveLength(0);
    expect(state.undo).toBeNull();
    expect(revoked).toHaveLength(1000);
    expect(new Set(revoked).size).toBe(1000);

    // clearStrip revokes both active tiles and pending undo
    let s2 = addPlaceholderTiles(createEmptyStripState(), [
      { item: makeItem({ clientItemId: "x1" }), previewUrl: "blob:https://hub.local/x1" },
      { item: makeItem({ clientItemId: "x2" }), previewUrl: "blob:https://hub.local/x2" }
    ]).state;
    s2 = removeTile(s2, "x1").state;
    const cleared = clearStrip(s2);
    expect(cleared.revokedUrls.sort()).toEqual([
      "blob:https://hub.local/x1",
      "blob:https://hub.local/x2"
    ]);
  });

  it("preserves existing previews when syncing server draft items and cleans up viewer state", () => {
    let state = addPlaceholderTiles(createEmptyStripState(), [
      {
        item: makeItem({ clientItemId: "s1", filename: "a.png", state: "uploading" }),
        previewUrl: "blob:https://hub.local/s1"
      },
      {
        item: makeItem({ clientItemId: "s2", filename: "b.png", state: "ready" }),
        previewUrl: "blob:https://hub.local/s2"
      }
    ]).state;
    state = openTileViewer(state, "s2");
    expect(state.viewerItemId).toBe("s2");

    const synced = syncStripWithServerDraft(state, [
      makeItem({
        clientItemId: "s1",
        attachmentId: "att_s1",
        filename: "a.png",
        state: "ready",
        acknowledgedBytes: 1000
      })
    ]);
    expect(synced.state.tiles).toHaveLength(1);
    expect(synced.state.tiles[0]?.previewUrl).toBe("blob:https://hub.local/s1");
    expect(synced.state.tiles[0]?.hasEntered).toBe(true);
    expect(synced.state.viewerItemId).toBeNull();
    expect(synced.revokedUrls).toEqual(["blob:https://hub.local/s2"]);
    expect(closeTileViewer(synced.state).viewerItemId).toBeNull();
  });

  it("renders accessible AttachmentTileStrip markup with progress ring, separate prep badge, 44pt targets, and empty-when-idle", () => {
    const noop = vi.fn();
    const emptyHtml = renderToStaticMarkup(
      createElement(AttachmentTileStrip, {
        state: createEmptyStripState(),
        onRemove: noop,
        onUndo: noop,
        onDismissUndo: noop,
        onReorder: noop,
        onMoveDelta: noop,
        onCancel: noop,
        onRetry: noop,
        onOpenViewer: noop,
        onCloseViewer: noop
      })
    );
    expect(emptyHtml).toBe("");

    let fixtureState = createAttachmentStripFixtures();
    fixtureState = removeTile(fixtureState, "fix_warn_3").state;

    const html = renderToStaticMarkup(
      createElement(AttachmentTileStrip, {
        state: fixtureState,
        placement: "card",
        onRemove: noop,
        onUndo: noop,
        onDismissUndo: noop,
        onReorder: noop,
        onMoveDelta: noop,
        onCancel: noop,
        onRetry: noop,
        onOpenViewer: noop,
        onCloseViewer: noop
      })
    );

    expect(html).toContain('data-attachment-strip="true"');
    expect(html).toContain('aria-label="Attached files"');
    expect(html).toContain('data-attachment-tile="fix_img_1"');
    expect(html).toContain('data-attachment-tile="fix_pdf_2"');
    expect(html).toContain('data-progress-ring="true"');
    expect(html).toContain('data-tile-prep="true"');
    expect(html).toContain("Extracting pages…");
    expect(html).toContain("Also add to workspace");
    expect(html).toContain("docs/architecture-spec.pdf");
    expect(html).toContain('data-keeps-typing="true"');
    expect(html).toContain("hit-44");
    expect(html).toContain("Move error-screenshot.png earlier");
    expect(html).toContain("Move error-screenshot.png later");
    expect(html).toContain("Cancel upload for architecture-spec.pdf");
    expect(html).toContain("Retry whiteboard.heic");
    expect(html).toContain('data-attachment-undo="true"');
    expect(html).toContain("Removed");
    expect(html).toContain("staging.env.example");
  });
});
