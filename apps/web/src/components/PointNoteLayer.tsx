import { useCallback, useEffect, useRef, useState } from "react";
import { reportCraftNote } from "../api.ts";
import { captureElement, componentName, pickTarget, rectOf, type NoteRect } from "../craft/pointNote.ts";
import { hapticFor } from "../utils/haptics.ts";

/**
 * Point-and-note (ADR 0048 A7). Hold ⌥ and click any element (on iPhone: a two-finger long
 * press). The hub captures a PNG of its area and its component name (`data-craft`), Luka types
 * a note, and it becomes a finding tagged `craft` that the next design session reads first.
 */

interface Picked {
  name: string;
  rect: NoteRect;
  image: string | null;
}

type Phase = { kind: "idle" } | { kind: "sending" } | { kind: "done"; text: string } | { kind: "error"; text: string };

const LONG_PRESS_MS = 600;
const MOVE_SLOP = 12;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

export function PointNoteLayer({ view }: { view: string }) {
  const [altHeld, setAltHeld] = useState(false);
  const [hover, setHover] = useState<NoteRect | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [note, setNote] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const busy = useRef(false);

  const pick = useCallback(async (el: Element | null) => {
    const target = pickTarget(el);
    if (!target || busy.current) return;
    busy.current = true;
    setHover(null);
    setAltHeld(false);
    // The highlight must be gone before the shell snapshots the window.
    await nextFrame();
    const rect = rectOf(target);
    const image = await captureElement(target, rect);
    hapticFor("select");
    setPicked({ name: componentName(target), rect, image });
    setNote("");
    setPhase({ kind: "idle" });
    busy.current = false;
  }, []);

  // ⌥ + hover highlights, ⌥ + click picks (Mac and desktop browsers).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltHeld(e.type === "keydown");
    };
    const onBlur = () => {
      setAltHeld(false);
      setHover(null);
    };
    const onMove = (e: MouseEvent) => {
      if (!e.altKey) {
        if (hover) setHover(null);
        return;
      }
      const t = pickTarget(e.target instanceof Element ? e.target : null);
      setHover(t ? rectOf(t, 2) : null);
    };
    const swallow = (e: MouseEvent) => {
      if (!e.altKey || e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest("[data-point-note-ui]")) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "click") void pick(e.target instanceof Element ? e.target : null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("mousedown", swallow, true);
    window.addEventListener("click", swallow, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mousedown", swallow, true);
      window.removeEventListener("click", swallow, true);
    };
  }, [hover, pick]);

  // Two-finger long press picks (iPhone).
  useEffect(() => {
    let timer: number | null = null;
    let start: { x: number; y: number } | null = null;
    const cancel = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      start = null;
    };
    const mid = (t: TouchList) => ({ x: (t[0]!.clientX + t[1]!.clientX) / 2, y: (t[0]!.clientY + t[1]!.clientY) / 2 });
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return cancel();
      start = mid(e.touches);
      const at = start;
      timer = window.setTimeout(() => {
        timer = null;
        void pick(document.elementFromPoint(at.x, at.y));
      }, LONG_PRESS_MS);
    };
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return cancel();
      const m = mid(e.touches);
      if (Math.hypot(m.x - start.x, m.y - start.y) > MOVE_SLOP) cancel();
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", cancel, { passive: true });
    window.addEventListener("touchcancel", cancel, { passive: true });
    return () => {
      cancel();
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", cancel);
      window.removeEventListener("touchcancel", cancel);
    };
  }, [pick]);

  const close = () => {
    setPicked(null);
    setPhase({ kind: "idle" });
  };

  const send = () => {
    if (!picked || note.trim().length < 3 || phase.kind === "sending") return;
    setPhase({ kind: "sending" });
    const theme = document.documentElement.getAttribute("data-theme") ?? undefined;
    reportCraftNote({
      note: note.trim(),
      route: `${window.location.pathname}${window.location.search}`,
      component: picked.name,
      view,
      width: window.innerWidth,
      ...(theme ? { theme } : {}),
      rect: picked.rect,
      ...(picked.image ? { image: picked.image } : {})
    })
      .then((res) => {
        setPhase({ kind: "done", text: `Saved as F${res.finding.id} for the next design session.` });
        window.setTimeout(close, 1800);
      })
      .catch((err: unknown) => setPhase({ kind: "error", text: err instanceof Error ? err.message : String(err) }));
  };

  // Place the card under the element, or above it when there is no room.
  const card = picked
    ? (() => {
        const w = Math.min(340, window.innerWidth - 24);
        const left = Math.min(Math.max(12, picked.rect.x), window.innerWidth - w - 12);
        const below = picked.rect.y + picked.rect.height + 8;
        const top = below + 260 < window.innerHeight ? below : Math.max(12, picked.rect.y - 268);
        return { left, top, width: w };
      })()
    : null;

  return (
    <>
      {altHeld && hover && !picked && (
        <div
          data-point-note-ui
          aria-hidden
          className="pointer-events-none fixed z-[95] rounded-sm outline outline-2 outline-accent"
          style={{ left: hover.x, top: hover.y, width: hover.width, height: hover.height }}
        />
      )}
      {picked && card && (
        <div
          data-point-note-ui
          data-craft="point-note"
          role="dialog"
          aria-label="Craft note"
          className="fixed z-[96] flex flex-col gap-2 rounded-lg border border-hairline-strong bg-surface-overlay p-3 shadow-[var(--shadow-pill)]"
          style={card}
        >
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-mono text-caption text-fg-2" title={picked.name}>
              {picked.name}
            </span>
            <span className="text-caption text-fg-3">craft note</span>
          </div>
          {picked.image ? (
            <img src={picked.image} alt="" className="max-h-24 w-full rounded-sm border border-hairline object-contain object-left-top" />
          ) : (
            <p className="text-caption text-fg-3">No screenshot here; the note keeps the element's place.</p>
          )}
          {phase.kind === "done" ? (
            <p role="status" className="text-ui text-fg">
              {phase.text}
            </p>
          ) : (
            <>
              <textarea
                autoFocus
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
                  if (e.key === "Escape") close();
                }}
                rows={3}
                placeholder="What should change here?"
                className="w-full resize-none rounded-sm border border-hairline bg-surface-raised px-2 py-1.5 text-input text-fg placeholder:text-fg-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent md:text-ui"
              />
              {phase.kind === "error" && <p className="text-meta text-danger-fg">{phase.text}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" className="btn btn-sm" onClick={close}>
                  Cancel
                </button>
                <button type="button" className="btn-primary btn-sm" disabled={note.trim().length < 3 || phase.kind === "sending"} onClick={send}>
                  {phase.kind === "sending" ? "Saving…" : "Save note"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
