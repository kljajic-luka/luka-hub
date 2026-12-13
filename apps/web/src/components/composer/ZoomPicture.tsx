import { Maximize2, ZoomIn } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fitIn, maxZoom, scrollAfterZoom, zoomStart, zoomStep, type Size } from "../../utils/zoom.ts";

const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;

/**
 * A picture that zooms where it stands. Moving it is the browser's own scrolling, so it has the
 * momentum of the system; pinch, double tap, a trackpad and the keyboard only change its size.
 */
export function ZoomPicture({ url, alt, onError }: { url: string; alt: string; onError?: () => void }) {
  const box = useRef<HTMLDivElement | null>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const natural = useRef<Size | null>(null);
  const zoom = useRef(1);
  const [zoomed, setZoomed] = useState(false);

  const room = (): Size => ({ width: box.current!.clientWidth, height: box.current!.clientHeight });
  const shown = (scale: number): Size => {
    const fit = fitIn(natural.current!, room());
    return { width: fit.width * scale, height: fit.height * scale };
  };
  const paint = (size: Size) => {
    image.current!.style.width = `${size.width}px`;
    image.current!.style.height = `${size.height}px`;
  };
  const middle = () => ({ x: room().width / 2, y: room().height / 2 });
  const zoomTo = (wanted: number, at = middle(), to = at) => {
    const el = box.current;
    if (!el || !image.current || !natural.current) return;
    const next = Math.max(1, Math.min(maxZoom(natural.current, room()), wanted));
    const scroll = scrollAfterZoom({ left: el.scrollLeft, top: el.scrollTop }, at, room(), shown(zoom.current), shown(next), to);
    zoom.current = next;
    paint(shown(next));
    el.scrollLeft = scroll.left;
    el.scrollTop = scroll.top;
    setZoomed(next > 1.01);
  };
  const toggle = (at?: { x: number; y: number }) => {
    if (!natural.current || !box.current) return;
    zoomTo(zoom.current > 1.01 ? 1 : zoomStep(natural.current, room()), at ?? zoomStart(natural.current, room()));
  };
  const actions = useRef({ zoomTo, toggle });
  useLayoutEffect(() => {
    actions.current = { zoomTo, toggle };
  });

  // A turned phone or a resized window fits it again.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (natural.current) paint(shown(zoom.current));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // React listens passively, and a pinch has to hold back the browser's own zoom.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = (x: number, y: number) => {
      const rect = el.getBoundingClientRect();
      return { x: x - rect.left, y: y - rect.top };
    };
    const fingers = (e: TouchEvent) => {
      const [a, b] = [e.touches[0]!, e.touches[1]!];
      return {
        apart: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
        at: place((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)
      };
    };
    let pinch: ReturnType<typeof fingers> | null = null;
    let down: { x: number; y: number; moved: boolean } | null = null;
    let lastTap: { x: number; y: number; time: number } | null = null;
    const start = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        pinch = fingers(e);
        down = null;
        lastTap = null;
      } else if (e.touches.length === 1) {
        down = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY, moved: false };
      }
    };
    const move = (e: TouchEvent) => {
      const one = e.touches[0]!;
      if (down && Math.hypot(one.clientX - down.x, one.clientY - down.y) > 10) down.moved = true;
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const now = fingers(e);
      actions.current.zoomTo((zoom.current * now.apart) / pinch.apart, pinch.at, now.at);
      pinch = now;
    };
    const end = (e: TouchEvent) => {
      if (pinch) {
        if (e.touches.length < 2) pinch = null;
        return;
      }
      const tap = down;
      down = null;
      if (!tap || tap.moved || e.touches.length > 0) return;
      const time = e.timeStamp;
      if (lastTap && time - lastTap.time < DOUBLE_TAP_MS && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < DOUBLE_TAP_PX) {
        // Otherwise the browser sends a double click after it, and it would zoom twice.
        e.preventDefault();
        lastTap = null;
        actions.current.toggle(place(tap.x, tap.y));
      } else {
        lastTap = { x: tap.x, y: tap.y, time };
      }
    };
    const twice = (e: MouseEvent) => actions.current.toggle(place(e.clientX, e.clientY));
    // A pinch on a trackpad arrives as a wheel with ctrl.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      actions.current.zoomTo(zoom.current * Math.exp(-e.deltaY / 100), place(e.clientX, e.clientY));
    };
    el.addEventListener("touchstart", start, { passive: false });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end, { passive: false });
    el.addEventListener("touchcancel", end);
    el.addEventListener("dblclick", twice);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
      el.removeEventListener("dblclick", twice);
      el.removeEventListener("wheel", wheel);
    };
  }, []);

  return (
    <div className="att-zoom" data-zoomed={zoomed || undefined}>
      <div
        ref={box}
        data-zoom-box
        role="group"
        aria-label={`${alt}. Press plus to zoom in and minus to zoom out.`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          if (e.key === "+" || e.key === "=") zoomTo(zoom.current * 1.5);
          else if (e.key === "-") zoomTo(zoom.current / 1.5);
          else if (e.key === "0") zoomTo(1);
          else return;
          e.preventDefault();
        }}
        className="att-zoom-box"
      >
        <img
          ref={image}
          src={url}
          alt={alt}
          decoding="async"
          draggable={false}
          onLoad={(e) => {
            const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
            natural.current = width && height ? { width, height } : null;
            if (natural.current && box.current) paint(shown(zoom.current));
            e.currentTarget.dataset.ready = "true";
          }}
          onError={onError}
          className="att-zoom-image"
        />
      </div>
      <button type="button" data-zoom-toggle onClick={() => toggle()} className="btn btn-sm hit-44 att-zoom-button">
        {zoomed ? <Maximize2 aria-hidden className="h-3.5 w-3.5" /> : <ZoomIn aria-hidden className="h-3.5 w-3.5" />}
        {zoomed ? "Fit" : "Zoom in"}
      </button>
    </div>
  );
}
