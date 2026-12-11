import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";
import { installBeepGuard } from "./utils/macKeys.ts";
import { postFirstPaint } from "./utils/firstPaint.ts";

// Before any other key listener: a stray key press outside a field must not beep (ADR 0048 A3).
installBeepGuard();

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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

postFirstPaint();
