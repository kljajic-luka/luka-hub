import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createNavBridge, hasNativeNav, type NavBridge, type NavGo, type NavReport, type NavWindow } from "../utils/nativeNav.ts";

let shared: NavBridge | null = null;

/** The page's one bridge to the app's bar, made on first use. */
function bridge(): NavBridge {
  if (shared) return shared;
  const win = window as unknown as NavWindow;
  shared = createNavBridge({
    post: (message) => void win.webkit?.messageHandlers?.lukaApp?.postMessage(message),
    flush: (apply) => flushSync(apply),
    frame: (cb) => void window.requestAnimationFrame(() => cb()),
    wait: (cb, ms) => window.setTimeout(cb, ms),
    cancel: (handle) => window.clearTimeout(handle as number),
    hidden: () => document.hidden
  });
  win.__lukaNav = (message) => shared?.receive(message);
  return shared;
}

/**
 * The iPhone app's bar (ADR 0073 NavA). `report` is null when the bar is off: in a browser, the
 * Mac app, an older iPhone app or with Calm UI off. `transition` wraps a change of destination
 * the page starts itself (a row, Back, a link), so the app can slide the old screen away.
 */
export function useNativeNav(report: NavReport | null, onGo: (to: NavGo) => void) {
  const [available] = useState(() => hasNativeNav());
  const go = useRef(onGo);
  go.current = onGo;
  const active = available && report !== null;

  useLayoutEffect(() => {
    if (!active) return;
    const b = bridge();
    b.setHandler((to) => go.current(to));
    return () => b.setHandler(null);
  }, [active]);

  const key = report ? `${report.destination}|${report.thread}|${report.back}|${report.bar}|${report.file}` : "";
  useLayoutEffect(() => {
    if (!available) return;
    // Off (Calm UI switched off): the app hides the bar.
    bridge().report(report ?? { destination: "home", thread: false, back: "home", bar: false });
  }, [available, key]);

  return {
    available,
    transition: (apply: () => void) => {
      if (active) bridge().transition(apply);
      else apply();
    }
  };
}

/**
 * True while a page dialog is modal: Radix then turns off pointer events on <body>. The app's
 * bar steps aside so it does not lie over the dialog's own bottom.
 */
export function useBodyModal(watch: boolean): boolean {
  const [modal, setModal] = useState(false);
  useEffect(() => {
    if (!watch) return;
    const read = () => setModal(document.body.style.pointerEvents === "none");
    const observer = new MutationObserver(read);
    observer.observe(document.body, { attributes: true, attributeFilter: ["style"] });
    read();
    return () => observer.disconnect();
  }, [watch]);
  return watch && modal;
}
