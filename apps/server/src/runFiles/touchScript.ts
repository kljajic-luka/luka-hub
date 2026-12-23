import { createHash } from "node:crypto";

/**
 * Runs after an agent's page on a touch screen (ADR 0082 slice 07). The page sits in a frame, and a
 * finger that starts there never reaches the hub around it. This tells the hub about a drag that the
 * page has no use for: sideways, or down when nothing can scroll up any more.
 *
 * It gives the page no new right: a sandboxed page may always post to the window around it. The hub
 * takes only a finger's place from it (`apps/web/src/features/files/useTouch.ts`), so a page that
 * makes one up can close itself or go to the next file, and nothing else.
 */
const SCRIPT = `(function () {
  var from = null, ours = false;
  document.currentScript.remove();
  function tell(phase, t) {
    parent.postMessage({ hubTouch: phase, x: t ? t.screenX : 0, y: t ? t.screenY : 0, left: t ? t.clientX : 0 }, "*");
  }
  function scrolls(style, side) { return /auto|scroll/.test(side === "x" ? style.overflowX : style.overflowY); }
  /** The page has its own plan for this finger: it scrolls, slides or draws there. */
  function taken(el, side) {
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (e.matches("input, textarea, select")) return true;
      var style = getComputedStyle(e), root = e === document.documentElement || e === document.body;
      if (!/^(auto|manipulation)$/.test(style.touchAction)) return true;
      if (side === "x" && !root && scrolls(style, "x") && e.scrollWidth > e.clientWidth + 1) return true;
      if (side === "y" && e.scrollTop > 0 && (root || scrolls(style, "y"))) return true;
    }
    return side === "x" ? document.scrollingElement.scrollWidth > innerWidth + 1 : scrollY > 0;
  }
  function end(phase) {
    if (ours) tell(phase);
    from = null; ours = false;
  }
  addEventListener("touchstart", function (e) {
    if (e.touches.length > 1) return end("cancel");
    from = { t: e.touches[0], el: e.target };
  }, { passive: true });
  addEventListener("touchmove", function (e) {
    if (!from) return;
    var t = e.touches[0];
    if (!ours) {
      var x = t.screenX - from.t.screenX, y = t.screenY - from.t.screenY;
      if (e.defaultPrevented) { from = null; return; }
      if (Math.hypot(x, y) < 6) return;
      var side = Math.abs(x) > Math.abs(y) ? "x" : "y";
      if (!e.cancelable || (side === "y" && y < 0) || taken(from.el, side)) { from = null; return; }
      ours = true;
      tell("down", from.t);
    }
    if (e.cancelable) e.preventDefault();
    tell("move", t);
  }, { passive: false });
  addEventListener("touchend", function () { end("up"); });
  addEventListener("touchcancel", function () { end("cancel"); });
})();`;

export const TOUCH_TAIL = Buffer.from(`\n<script>${SCRIPT}</script>\n`);
/** In the page's tag, so that a browser never keeps a page with an older script. */
export const TOUCH_TAG = createHash("sha256").update(TOUCH_TAIL).digest("hex").slice(0, 12);
