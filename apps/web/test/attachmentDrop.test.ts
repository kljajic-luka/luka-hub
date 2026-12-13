import { describe, expect, it } from "vitest";
import {
  countDraggedFilesHint,
  createDropEventDeduper,
  createDropZoneState,
  dropZoneReducer,
  extractDroppedFiles,
  hasFileDragPayload,
  shouldAcceptDrop,
  type DropDataTransferLike
} from "../src/utils/attachmentDrop.ts";

describe("attachment drag-and-drop helpers (PR 7)", () => {
  it("distinguishes file drags from plain text/HTML selection drags", () => {
    const textDrag: DropDataTransferLike = {
      types: ["text/plain", "text/html"],
      items: [{ kind: "string", type: "text/plain" }],
      files: []
    };
    expect(hasFileDragPayload(textDrag)).toBe(false);
    expect(countDraggedFilesHint(textDrag)).toBeNull();

    const fileTypesOnly: DropDataTransferLike = {
      types: ["Files"],
      items: [],
      files: []
    };
    expect(hasFileDragPayload(fileTypesOnly)).toBe(true);
    expect(countDraggedFilesHint(fileTypesOnly)).toBeNull();

    const f1 = new File([new Uint8Array([1, 2])], "a.png", { type: "image/png" });
    const f2 = new File([new Uint8Array([3, 4])], "b.ts", { type: "text/typescript" });
    const multiDrag: DropDataTransferLike = {
      types: ["Files"],
      items: [
        { kind: "file", type: "image/png", getAsFile: () => f1 },
        { kind: "file", type: "text/typescript", getAsFile: () => f2 }
      ],
      files: [f1, f2]
    };
    expect(hasFileDragPayload(multiDrag)).toBe(true);
    expect(countDraggedFilesHint(multiDrag)).toBe(2);
  });

  it("tracks nested enter/leave without flicker and supports Escape cancellation", () => {
    let state = createDropZoneState();
    expect(state.active).toBe(false);
    expect(shouldAcceptDrop(state)).toBe(true);

    // Entering outer thread then inner message bubble keeps single highlight active
    state = dropZoneReducer(state, { type: "drag_enter", fileCountHint: 3 });
    state = dropZoneReducer(state, { type: "drag_enter", fileCountHint: 3 });
    expect(state).toEqual({
      depth: 2,
      active: true,
      cancelledByEscape: false,
      fileCountHint: 3
    });

    // Leaving inner child keeps overlay up (depth 1)
    state = dropZoneReducer(state, { type: "drag_leave" });
    expect(state.active).toBe(true);
    expect(state.depth).toBe(1);

    // Pressing Escape cancels highlight and rejects subsequent drop during this drag
    state = dropZoneReducer(state, { type: "escape_cancel" });
    expect(state.active).toBe(false);
    expect(state.cancelledByEscape).toBe(true);
    expect(shouldAcceptDrop(state)).toBe(false);

    // DragOver after Escape does not re-enable highlight
    state = dropZoneReducer(state, { type: "drag_over", fileCountHint: 3 });
    expect(state.active).toBe(false);
    expect(shouldAcceptDrop(state)).toBe(false);

    // Drop resets state cleanly so the next fresh drag activates again
    state = dropZoneReducer(state, { type: "drop" });
    expect(state).toEqual(createDropZoneState());
    expect(shouldAcceptDrop(state)).toBe(true);

    state = dropZoneReducer(state, { type: "drag_enter", fileCountHint: 1 });
    expect(state.active).toBe(true);
    state = dropZoneReducer(state, { type: "leave_window" });
    expect(state.active).toBe(false);
  });

  it("extracts ordered batches, deduplicates mirrored entries, detects folders, and claims bubbling events once", () => {
    const img = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    const code = new File([new Uint8Array([99, 111, 100, 101])], "app.ts", { type: "text/typescript" });
    const dt: DropDataTransferLike = {
      items: [
        {
          kind: "file",
          type: "",
          webkitGetAsEntry: () => ({ isDirectory: true, name: "src-folder" }),
          getAsFile: () => new File([], "src-folder")
        },
        {
          kind: "file",
          type: "image/png",
          webkitGetAsEntry: () => ({ isDirectory: false, name: "shot.png" }),
          getAsFile: () => img
        },
        {
          kind: "file",
          type: "image/png",
          getAsFile: () => img
        },
        {
          kind: "file",
          type: "text/plain",
          getAsFile: () => null
        },
        {
          kind: "file",
          type: "text/typescript",
          getAsFile: () => code
        }
      ]
    };

    const extracted = extractDroppedFiles(dt);
    expect(extracted.files.map((f) => f.name)).toEqual(["shot.png", "app.ts"]);
    expect(extracted.skippedDirectories).toEqual(["src-folder"]);
    expect(extracted.unreadableCount).toBe(1);

    const deduper = createDropEventDeduper();
    const ev = { type: "drop" };
    expect(deduper.claim(ev)).toBe(true);
    expect(deduper.claim(ev)).toBe(false);
    expect(deduper.claim({ type: "drop" })).toBe(true);
  });
});
