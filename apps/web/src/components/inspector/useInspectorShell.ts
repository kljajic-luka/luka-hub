import { useCallback, useEffect, useRef, useState } from "react";
import {
  INSPECTOR_PANEL_MIN,
  INSPECTOR_PUSH_MIN,
  inspectorLayout,
  readInspectorPrefs,
  writeInspectorPrefs,
  type InspectorLayout,
  type InspectorPrefs,
  type InspectorView
} from "../../utils/inspectorPrefs.ts";

/** How a toggle was asked for: only the toolbar button (a pointer click) animates. */
export type InspectorToggleSource = "pointer" | "keyboard";

/**
 * Inspector state for the active project (ADR 0048 D1): `{open, width, view}` read and written
 * per project, a live width while dragging, and whether the last open/close should animate.
 */
export function useInspectorShell(projectId: string) {
  const [prefs, setPrefs] = useState<InspectorPrefs>(() => readInspectorPrefs(projectId));
  const [liveWidth, setLiveWidth] = useState<number | null>(null);
  const [animate, setAnimate] = useState(false);
  const projectRef = useRef(projectId);

  useEffect(() => {
    projectRef.current = projectId;
    setPrefs(readInspectorPrefs(projectId));
    setLiveWidth(null);
    setAnimate(false);
  }, [projectId]);

  const update = useCallback((patch: Partial<InspectorPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      writeInspectorPrefs(projectRef.current, next);
      return next;
    });
  }, []);

  const setOpen = useCallback(
    (open: boolean, source: InspectorToggleSource = "keyboard") => {
      setAnimate(source === "pointer");
      update({ open });
    },
    [update]
  );

  const toggle = useCallback(
    (source: InspectorToggleSource = "keyboard") => {
      setAnimate(source === "pointer");
      setPrefs((prev) => {
        const next = { ...prev, open: !prev.open };
        writeInspectorPrefs(projectRef.current, next);
        return next;
      });
    },
    []
  );

  // The Mac View menu says Show or Hide Inspector to match.
  useEffect(() => {
    const handlers = (window as Window & {
      webkit?: { messageHandlers?: Record<string, { postMessage: (m: unknown) => unknown } | undefined> };
    }).webkit?.messageHandlers;
    try {
      void handlers?.lukaMac?.postMessage({ cmd: "inspector", open: prefs.open });
    } catch {
      // A shell without this command ignores it.
    }
  }, [prefs.open]);

  const setView = useCallback((view: InspectorView) => update({ view }), [update]);

  const resize = useCallback((px: number) => setLiveWidth(px), []);
  const resizeEnd = useCallback(
    (px: number) => {
      setLiveWidth(null);
      setAnimate(false);
      update({ width: px });
    },
    [update]
  );

  return {
    open: prefs.open,
    view: prefs.view,
    width: liveWidth ?? prefs.width,
    animate,
    setOpen,
    toggle,
    setView,
    resize,
    resizeEnd
  };
}

/** Push, overlay or sheet for the current window width; follows resizes. */
export function useInspectorLayout(): InspectorLayout {
  const read = () => (typeof window === "undefined" ? "push" : inspectorLayout(window.innerWidth));
  const [layout, setLayout] = useState<InspectorLayout>(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const queries = [INSPECTOR_PUSH_MIN, INSPECTOR_PANEL_MIN].map((px) =>
      window.matchMedia(`(min-width: ${px}px)`)
    );
    const follow = () => setLayout(inspectorLayout(window.innerWidth));
    for (const q of queries) q.addEventListener("change", follow);
    follow();
    return () => {
      for (const q of queries) q.removeEventListener("change", follow);
    };
  }, []);
  return layout;
}
