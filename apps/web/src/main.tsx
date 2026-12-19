import { HubUpdateProvider } from "./components/HubUpdateCard.tsx";
import { ClaudeProvider } from "./components/ClaudeConnection.tsx";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";
import "./home.css";
import { installBeepGuard } from "./utils/macKeys.ts";
import { installPhoneReveal } from "./hooks/usePhoneReveal.ts";
import { postFirstPaint } from "./utils/firstPaint.ts";
import { installA11yFlags } from "./utils/a11yFlags.ts";
import { installTypeSize, watchBarRoom } from "./utils/typeSize.ts";
import { installNativePower } from "./utils/powerState.ts";
import { installWindowDrag } from "./utils/windowDrag.ts";
import { installFocusUnobscured } from "./utils/focusUnobscured.ts";
import { installMotionGovernor } from "./motion/governor.ts";
import { migrateCalmUi } from "./utils/calmUi.ts";

// A Mac rollback to the legacy layout, which is gone, is cleared once (Calm slice 20b).
migrateCalmUi();
// Before any other key listener: a stray key press outside a field must not beep (ADR 0048 A3).
installBeepGuard();
// Nothing animates when a key press caused it (ADR 0048 E1, principle P7).
installMotionGovernor();

// Reduce Motion, Reduce Transparency, Increase Contrast and cross-fade flags on <html>,
// from the media queries and the native shells (ADR 0048 E2).
installA11yFlags();
// The iPhone's text size from the app, so the page's words grow with it (ADR 0075 F68).
installTypeSize();
watchBarRoom();
// Low Power Mode and heat from the native shells (ADR 0066 slice 03).
installNativePower();
// Keyboard focus is never fully hidden behind sticky UI (SC 2.4.11).
installFocusUnobscured();
// In the Mac app, empty pixels in the title bar's height move the window (ADR 0048 F2).
installWindowDrag();

// Recover once if a freshly deployed build invalidated a lazy chunk URL.
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  try {
    const key = "luka-preload-reload-at";
    const last = Number(window.sessionStorage.getItem(key) ?? "0");
    if (Date.now() - last > 15_000) {
      window.sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  } catch {
    // Ignore storage restriction errors.
  }
});

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

const waitsForRoute = installPhoneReveal();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ClaudeProvider><HubUpdateProvider><App /></HubUpdateProvider></ClaudeProvider>
  </StrictMode>
);

if (!waitsForRoute) postFirstPaint();
