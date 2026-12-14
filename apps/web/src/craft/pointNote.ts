/**
 * Point-and-note (ADR 0048 A7): pick an element, name it, and capture a PNG of its area.
 * Inside the Mac and iPhone apps the shell snapshots the web view (WebKit's own pixels); in a
 * browser the element is drawn through an SVG `foreignObject`, which is close but not exact.
 */

export interface NoteRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The nearest named surface (`data-craft`), else a short tag-and-class summary. */
export function componentName(el: Element): string {
  const named = el.closest("[data-craft]");
  const name = named?.getAttribute("data-craft");
  const own = describe(el);
  if (name) return named === el ? name : `${name} > ${own}`;
  return own;
}

function describe(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute("role");
  const label = el.getAttribute("aria-label");
  if (label) return `${tag} "${label.slice(0, 40)}"`;
  if (role) return `${tag}[role=${role}]`;
  const cls = (el.getAttribute("class") ?? "")
    .split(/\s+/)
    .filter((c) => c && !c.includes(":") && !c.includes("["))
    .slice(0, 2)
    .join(".");
  return cls ? `${tag}.${cls}` : tag;
}

/** The element worth noting under a point: the element itself unless it is tiny text inside a control. */
export function pickTarget(el: Element | null): Element | null {
  if (!el || el === document.documentElement || el === document.body) return null;
  if (el.closest("[data-point-note-ui]")) return null;
  const control = el.closest("button, a, [role=button], input, textarea, select, label");
  return control ?? el;
}

export function rectOf(el: Element, pad = 6): NoteRect {
  const r = el.getBoundingClientRect();
  const x = Math.max(0, r.left - pad);
  const y = Math.max(0, r.top - pad);
  return {
    x,
    y,
    width: Math.min(window.innerWidth - x, r.width + pad * 2),
    height: Math.min(window.innerHeight - y, r.height + pad * 2)
  };
}

type Handler = { postMessage(body: unknown): void };
type BridgeWindow = Window & {
  webkit?: { messageHandlers?: Record<string, Handler | undefined> };
  __lukaCraftSnapshot?: (id: number, dataUrl: string) => void;
};

const pending = new Map<number, (dataUrl: string | null) => void>();
let nextId = 1;

/** Asks the Mac or iPhone shell for a snapshot of the area; null without a shell or on failure. */
export function nativeSnapshot(rect: NoteRect, win: BridgeWindow = window as BridgeWindow, timeoutMs = 2500): Promise<string | null> {
  const handler = win.webkit?.messageHandlers?.lukaMac ?? win.webkit?.messageHandlers?.lukaApp;
  if (!handler) return Promise.resolve(null);
  win.__lukaCraftSnapshot ??= (id, dataUrl) => {
    pending.get(id)?.(dataUrl.startsWith("data:image/png") ? dataUrl : null);
    pending.delete(id);
  };
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    win.setTimeout(() => {
      if (pending.delete(id)) resolve(null);
    }, timeoutMs);
    try {
      handler.postMessage({ cmd: "craftSnapshot", id, x: rect.x, y: rect.y, w: rect.width, h: rect.height });
    } catch {
      pending.delete(id);
      resolve(null);
    }
  });
}

const MAX_NODES = 800;

/** Copies computed styles inline so the clone renders the same inside an SVG image. */
function inlineStyles(source: Element, clone: Element, budget: { left: number }): void {
  if (budget.left-- <= 0) return;
  const cs = getComputedStyle(source);
  const style = (clone as HTMLElement).style;
  if (style) {
    for (let i = 0; i < cs.length; i += 1) {
      const prop = cs[i]!;
      style.setProperty(prop, cs.getPropertyValue(prop), cs.getPropertyPriority(prop));
    }
  }
  const kids = source.children;
  const cloneKids = clone.children;
  for (let i = 0; i < kids.length && i < cloneKids.length; i += 1) inlineStyles(kids[i]!, cloneKids[i]!, budget);
}

/** Browser fallback: the element (not what overlaps it) as a PNG, through SVG foreignObject. */
export async function domSnapshot(el: Element, rect: NoteRect): Promise<string | null> {
  try {
    const r = el.getBoundingClientRect();
    const clone = el.cloneNode(true) as HTMLElement;
    inlineStyles(el, clone, { left: MAX_NODES });
    clone.style.margin = "0";
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--color-surface-canvas").trim();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const offX = r.left - rect.x;
    const offY = r.top - rect.y;
    const xml = new XMLSerializer().serializeToString(clone);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${rect.width}" height="${rect.height}">` +
      `<foreignObject x="${offX}" y="${offY}" width="${r.width}" height="${r.height}">${xml}</foreignObject></svg>`;
    const img = new Image();
    img.decoding = "sync";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("render failed"));
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(rect.width * scale);
    canvas.height = Math.round(rect.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(scale, scale);
    ctx.fillStyle = bg || "black";
    ctx.fillRect(0, 0, rect.width, rect.height);
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

export async function captureElement(el: Element, rect: NoteRect = rectOf(el)): Promise<string | null> {
  return (await nativeSnapshot(rect)) ?? (await domSnapshot(el, rect));
}

/** Two fingers on the screen: the point between them, and how far they are apart. */
export interface TwoFingers {
  x: number;
  y: number;
  apart: number;
}

type Finger = Pick<Touch, "clientX" | "clientY">;
export const twoFingers = (a: Finger, b: Finger): TwoFingers => ({
  x: (a.clientX + b.clientX) / 2,
  y: (a.clientY + b.clientY) / 2,
  apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
});

const MOVE_SLOP = 12;
/** A pinch leaves the point between the fingers where it is, so only their distance gives it away. */
export const heldStill = (from: TwoFingers, to: TwoFingers): boolean =>
  Math.hypot(to.x - from.x, to.y - from.y) <= MOVE_SLOP && Math.abs(to.apart - from.apart) <= MOVE_SLOP;
