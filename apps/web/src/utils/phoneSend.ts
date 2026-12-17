import { reduceMotion } from "./a11yFlags.ts";

// 0067 §5 / M04. One real editor and one real bubble. The WebKit viewport itself
// follows the keyboard: do not add a second keyboard animation or scroll the reader.
let cancelTravel: (() => void) | undefined;

type HomeBounds = { editor: HTMLElement; from: DOMRect; width: number };
let lastBounds: HomeBounds | undefined;

/** Measure while Home is at rest, never force a layout on the way to dispatch. During
 * an interactive keyboard/viewport change with no fresh sample, omit the flourish. */
export function observePhoneHome(editor: HTMLElement | null) {
  if (!editor || !window.ResizeObserver) return;
  const events = new AbortController();
  let frame = 0;
  function sample() {
    frame = 0;
    if (editor?.isConnected && !document.hidden) {
      lastBounds = { editor, from: editor.getBoundingClientRect(), width: window.innerWidth };
    }
  }
  function invalidate() {
    lastBounds = undefined;
    if (!frame) frame = requestAnimationFrame(sample);
  }
  const observer = new ResizeObserver(invalidate);
  observer.observe(editor);
  window.addEventListener("resize", invalidate, { passive: true, signal: events.signal });
  window.visualViewport?.addEventListener("resize", invalidate, { passive: true, signal: events.signal });
  invalidate();
  return () => {
    events.abort(); observer.disconnect(); cancelAnimationFrame(frame);
    if (lastBounds?.editor === editor) lastBounds = undefined;
  };
}

export function phoneSendOrigin(travel: boolean) {
  cancelTravel?.();
  if (!travel || reduceMotion() || document.hidden) return;
  if (!lastBounds) return;
  const { editor, from, width } = lastBounds;

  // Called after dispatch, never awaited by the send. Only this turn's bubble may travel.
  return (id: string) => {
    const motion: Animation[] = [];
    const events = new AbortController();
    let frame = 0;
    function finish() {
      events.abort();
      cancelAnimationFrame(frame);
      for (const animation of motion) animation.cancel();
      if (cancelTravel === finish) cancelTravel = undefined;
    }
    cancelTravel?.();
    cancelTravel = finish;
    for (const name of ["resize", "pagehide", "pointerdown", "keydown", "focusin"]) {
      window.addEventListener(name, finish, { once: true, signal: events.signal });
    }
    document.addEventListener("visibilitychange", finish, { once: true, signal: events.signal });
    frame = requestAnimationFrame(() => {
      const node = document.querySelector<HTMLElement>('[data-prompt-key="' + CSS.escape(id) + '"] [data-message-text]');
      if (reduceMotion() || document.hidden || !editor.isConnected || width !== window.innerWidth) return finish();
      const to = editor.getBoundingClientRect();
      const end = node?.getBoundingClientRect();
      const timing = { duration: 260, easing: "cubic-bezier(.22,.8,.24,1)" };
      // Siblings: both deltas are in viewport coordinates. The native shell interpolates
      // its own measured bounds; only the fallback needs a web effect.
      if (editor.matches("[data-phone-editor=thread]") && to.height) {
        motion.push(editor.animate([
          { transformOrigin: "top left", transform: "translateY(" + (from.top - to.top) + "px) scaleY(" + from.height / to.height + ")" },
          { transformOrigin: "top left", transform: "none" }
        ], timing));
      }
      if (node && end && end.height) {
        motion.push(node.animate([
          { transform: "translate(" + (from.right - end.right) + "px," + (from.top - end.top) + "px)" },
          { transform: "none" }
        ], timing));
      }
      void Promise.allSettled(motion.map(a => a.finished)).then(finish);
    });
  };
}
