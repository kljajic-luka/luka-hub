import { reduceMotion } from "./a11yFlags.ts";

// 0067 §5 / M04. One real editor and one real bubble. The WebKit viewport itself
// follows the keyboard: do not add a second keyboard animation or scroll the reader.
let cancelTravel: (() => void) | undefined;

export function phoneSendOrigin(travel: boolean) {
  cancelTravel?.();
  if (!travel || reduceMotion() || document.hidden) return;
  const editor = document.querySelector<HTMLElement>("[data-phone-editor=home], [data-native-composer-space]");
  if (!editor) return;
  const from = editor.getBoundingClientRect();
  const width = window.innerWidth;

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
