import { useId, useLayoutEffect, useRef, useState } from "react";
import type { settlePair } from "../utils/wheelSelection.ts";

interface Props {
  label: string;
  options: string[];
  index: number;
  locked: boolean;
  simple: boolean;
  reset: number;
  gate: ReturnType<typeof settlePair>;
  cancel: () => void;
  choose: (index: number) => void;
}

function reduced() {
  return document.documentElement.hasAttribute("data-reduce-motion") ||
    matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function ChoiceWheel({ label, options, index, locked, simple, reset, gate, cancel, choose }: Props) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);
  const drag = useRef<{ id: number; y: number; time: number; speed: number; distance: number } | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const raw = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const center = Math.max(0, index);
  const disabled = locked || !options.length || (options.length === 1 && index === 0);
  const clamp = (n: number) => Math.max(0, Math.min(options.length - 1, n));
  const height = () => (box.current?.clientHeight || 220) / 5;

  function snap() {
    clearTimeout(timer.current);
    raw.current = null;
    setPosition(null);
  }
  function move(delta: number) {
    const value = clamp((raw.current ?? center) + delta / height());
    raw.current = value;
    if (!reduced()) setPosition(value);
    choose(Math.round(value));
  }
  const catalog = JSON.stringify(options);
  useLayoutEffect(() => {
    snap();
    return () => {
      if (drag.current) gate.release(drag.current.id);
      drag.current = null;
      clearTimeout(timer.current);
    };
  }, [catalog, reset, gate]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || disabled) return;
    function scroll(event: WheelEvent) {
      if (event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY) || drag.current) return;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height() * 5 : 1);
      if (raw.current === null && clamp(center + delta) === center) return;
      event.preventDefault();
      move(delta);
      clearTimeout(timer.current);
      timer.current = setTimeout(snap, 80);
    }
    el.addEventListener("wheel", scroll, { passive: false });
    return () => el.removeEventListener("wheel", scroll);
  });

  return (
    <div className="pair-column">
      <label>{label}
        {simple && <span aria-hidden>{options[index] ?? "None"} ▾</span>}
        <select aria-label={label + " choices"} value={index} disabled={disabled}
          onChange={e => { snap(); choose(Number(e.target.value)); }}>
          {index < 0 && <option value={-1} disabled>{options.length ? "Choose" : "None"}</option>}
          {options.map((name, i) => <option key={i} value={i}>{name}</option>)}
        </select>
      </label>
      {!simple && <div className="pair-wheel" ref={box} role="listbox" aria-label={label} tabIndex={disabled ? -1 : 0}
        aria-activedescendant={index >= 0 ? id + index : undefined} aria-disabled={disabled}
        data-moving={position !== null || undefined}
        onKeyDown={e => {
          if (disabled) return;
          const keys: Record<string, number> = { ArrowUp: center - 1, ArrowDown: index + 1,
            Home: 0, End: options.length - 1, PageUp: center - 3, PageDown: center + 3 };
          if (Object.hasOwn(keys, e.key)) {
            e.preventDefault();
            snap();
            choose(clamp(keys[e.key]));
          }
        }}
        onPointerDown={e => {
          if (disabled || e.button || drag.current) return;
          clearTimeout(timer.current);
          dragged.current = false;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          gate.hold(e.pointerId);
          drag.current = { id: e.pointerId, y: e.clientY, time: e.timeStamp, speed: 0, distance: 0 };
        }}
        onPointerMove={e => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          const dy = d.y - e.clientY;
          if (!d.distance && Math.abs(dy) < 4) return;
          dragged.current = true;
          d.distance += Math.abs(dy);
          d.speed = dy / Math.max(8, e.timeStamp - d.time);
          d.time = e.timeStamp;
          d.y = e.clientY;
          move(dy);
        }}
        onPointerUp={e => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          drag.current = null;
          if (d.distance && e.timeStamp - d.time < 70 && !reduced()) move(Math.max(-100, Math.min(100, d.speed * 85)));
          snap();
          gate.release(e.pointerId);
        }}
        onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) cancel(); }}
        onPointerCancel={cancel}>
        {options.length === 0 && <div role="option" aria-disabled="true" aria-selected="false">None</div>}
        {options.map((name, i) => {
          const offset = i - (position ?? center);
          const depth = Math.min(2, Math.abs(offset));
          return <div role="option" key={i} id={id + i} aria-selected={i === index}
            data-far={depth > 1.5 || undefined}
            onClick={e => { if (!disabled && (!dragged.current || !e.detail)) { snap(); choose(i); } }}
            style={{ transform: `translateY(${offset * 100}%)` }}>
            <span style={{ transform: `perspective(18rem) rotateX(${offset * -18}deg) scale(${1 - depth * .06})` }}>{name}</span>
          </div>;
        })}
      </div>}
    </div>
  );
}
