/**
 * Launch without a flash (ADR 0048 A4, report 6 item 7): the Mac and iPhone shells keep the
 * web view hidden until the page says it has painted. Two animation frames after the first
 * render, the page tells whichever native bridge exists (`lukaMac` on the Mac, `lukaApp` on
 * the iPhone). In a plain browser it does nothing.
 */

type Handler = { postMessage(body: unknown): void };
type BridgeWindow = Window & { webkit?: { messageHandlers?: Record<string, Handler | undefined> } };

export function postFirstPaint(win: BridgeWindow = window as BridgeWindow, reveal?: number): () => void {
  const handlers = win.webkit?.messageHandlers;
  let cancelled = false;
  const cancel = () => { cancelled = true; };
  if (!handlers) return cancel;
  win.requestAnimationFrame(() =>
    win.requestAnimationFrame(() => {
      if (cancelled) return;
      for (const name of ["lukaMac", "lukaApp"]) {
        try {
          handlers[name]?.postMessage(reveal === undefined ? { cmd: "firstPaint" } : { cmd: "firstPaint", reveal });
        } catch {
          // A missing or detached bridge is not an error in a browser.
        }
      }
    })
  );
  return cancel;
}
