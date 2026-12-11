import { flushSync } from "react-dom";
import { pointerTriggered } from "./governor.ts";

type TransitionDocument = Document & { startViewTransition?: (update: () => void) => { finished: Promise<void> } };

/**
 * Thread switch (ADR 0048 E1, report 4.6): the thread header settles over 250 ms as a View
 * Transition; nothing else on the page takes part (`view-transition-name: none` on the root).
 * Only a click or tap gets it. A key press, a deep link or a notification switches at once
 * (principle P7), and so does a browser without View Transitions. Under Reduce Motion the
 * header cross-fades (styles.css).
 */
export function withHeaderTransition(update: () => void, doc: TransitionDocument | undefined = typeof document === "undefined" ? undefined : document): void {
  if (!doc || typeof doc.startViewTransition !== "function" || doc.visibilityState !== "visible" || !pointerTriggered()) {
    update();
    return;
  }
  let ran = false;
  const run = () => {
    ran = true;
    flushSync(update);
  };
  try {
    const t = doc.startViewTransition(run);
    t.finished.catch(() => undefined);
  } catch {
    if (!ran) update();
  }
}
