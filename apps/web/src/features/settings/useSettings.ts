import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getInitialTheme, THEME_KEY } from "./theme.ts";
import { hapticFor } from "../../utils/haptics.ts";
import { installSoundsBridge, playSound, setSoundsEnabled, soundsEnabled } from "../../utils/sounds.ts";

export function useSettings() {
  const [theme, setTheme] = useState<"dark" | "light">(getInitialTheme);
  const mascotLabAllowed = useMemo(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      return import.meta.env.DEV || qs.get("lab") === "mascot" || qs.get("mascotLab") === "1";
    } catch {
      return import.meta.env.DEV;
    }
  }, []);
  /** Craft Lab (ADR 0048 A6): hidden; ⌥⌘⇧L on the Mac, a long press on the title on iPhone. */
  const [craftLabOpen, setCraftLabOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyL" && e.altKey && e.metaKey && e.shiftKey && !e.ctrlKey) {
        e.preventDefault();
        setCraftLabOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const titleLongPressFired = useRef(false);
  const titleLongPressTimer = useRef<number | null>(null);
  const titleLongPress = useMemo(() => {
    const cancel = () => {
      if (titleLongPressTimer.current !== null) window.clearTimeout(titleLongPressTimer.current);
      titleLongPressTimer.current = null;
    };
    return {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType !== "touch") return;
        cancel();
        titleLongPressFired.current = false;
        titleLongPressTimer.current = window.setTimeout(() => {
          titleLongPressFired.current = true;
          hapticFor("long-press");
          setCraftLabOpen(true);
        }, 650);
      },
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      onContextMenu: (e: React.MouseEvent) => {
        if (titleLongPressTimer.current !== null || titleLongPressFired.current) e.preventDefault();
      }
    };
  }, []);
  const [mascotLabOpen, setMascotLabOpen] = useState(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      return qs.get("lab") === "mascot" || qs.get("mascotLab") === "1";
    } catch {
      return false;
    }
  });
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => soundsEnabled());
  // The iPhone app's Settings → Sounds switch, and this page's own switch, in one state.
  useEffect(() => installSoundsBridge(setSoundEnabledState), []);
  const toggleSound = useCallback(() => {
    const next = !soundsEnabled();
    setSoundsEnabled(next);
    // Turning them on plays one, so the switch says what it does.
    if (next) playSound("sent", { force: true });
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      // The canvas token as the browser resolves it (theme-color takes any CSS colour).
      const canvas = getComputedStyle(document.documentElement).getPropertyValue("--color-surface-canvas").trim();
      if (canvas) metaTheme.setAttribute("content", canvas);
    }
  }, [theme]);

  // With no saved choice the app follows the system, live (a saved theme only comes from the toggle).
  useEffect(() => {
    let media: MediaQueryList;
    try {
      media = window.matchMedia("(prefers-color-scheme: light)");
    } catch {
      return;
    }
    const follow = () => {
      try {
        const saved = localStorage.getItem(THEME_KEY);
        if (saved === "light" || saved === "dark") return;
      } catch {
        // Storage unavailable: still follow the system.
      }
      setTheme(media.matches ? "light" : "dark");
    };
    media.addEventListener("change", follow);
    return () => media.removeEventListener("change", follow);
  }, []);
  const toggleTheme = useCallback(
    () =>
      setTheme((t) => {
        const next = t === "dark" ? "light" : "dark";
        try {
          // Only the toggle saves a theme; until then the app follows the system.
          localStorage.setItem(THEME_KEY, next);
        } catch {
          // Ignore storage errors
        }
        return next;
      }),
    []
  );
  const openMascotLab = useCallback(() => {
    if (mascotLabAllowed) setMascotLabOpen(true);
  }, [mascotLabAllowed]);
  return { theme, soundEnabled, mascotLabAllowed, toggleTheme, toggleSound, setMascotLabOpen, openMascotLab, setCraftLabOpen, titleLongPress, titleLongPressFired, craftLabOpen, mascotLabOpen };
}
