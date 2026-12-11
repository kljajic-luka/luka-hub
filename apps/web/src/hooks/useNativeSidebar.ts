import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { hasNativeSidebar, openNativeSidebar, postSidebar, type SidebarWindow } from "../utils/nativeSidebar.ts";
import { keyboardTriggered } from "../motion/governor.ts";

/**
 * Runs the Mac app's native sidebar (ADR 0048 F3). `root` is where the sidebar renders, null
 * until it is open; `native` is false in a browser, on the iPhone and in an older Mac app, and
 * then the page draws its own sidebar.
 */
export function useNativeSidebar(opts: {
  collapsed: boolean;
  width: number;
  /** The divider was dragged, or the sidebar closed with it. */
  onChange: (collapsed: boolean, width: number) => void;
}): { native: boolean; root: HTMLElement | null } {
  const [native, setNative] = useState(() => hasNativeSidebar());
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const onChange = useRef(opts.onChange);
  onChange.current = opts.onChange;

  useLayoutEffect(() => {
    if (!native) return;
    const win = window as unknown as SidebarWindow;
    win.__lukaNativeSidebarChanged = (collapsed, width) => onChange.current(collapsed, width);
    const opened = openNativeSidebar();
    if (!opened) {
      setNative(false);
      return;
    }
    setRoot(opened.root);
    return () => {
      delete win.__lukaNativeSidebarChanged;
      setRoot(null);
      opened.close();
    };
  }, [native]);

  // What the sidebar covers of this page, for sheets and dialogs placed by the window's width.
  useLayoutEffect(() => {
    const html = document.documentElement;
    if (!native) return;
    html.dataset.nativeSidebar = "true";
    html.style.setProperty("--content-left", `${opts.collapsed ? 0 : opts.width}px`);
    return () => {
      delete html.dataset.nativeSidebar;
      html.style.removeProperty("--content-left");
    };
  }, [native, opts.collapsed, opts.width]);

  const shown = useRef<boolean | null>(null);
  useEffect(() => {
    if (!root) return;
    // The first state is simply there, and so is the result of a key press.
    const toggled = shown.current !== null && shown.current !== opts.collapsed;
    shown.current = opts.collapsed;
    postSidebar({ collapsed: opts.collapsed, width: opts.width, animated: toggled && !keyboardTriggered() });
  }, [root, opts.collapsed, opts.width]);

  return { native, root };
}
