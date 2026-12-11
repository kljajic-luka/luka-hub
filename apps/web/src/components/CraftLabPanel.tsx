// craft-allow-file color-fn: the Craft Lab edits colour tokens, which are oklch() values.
import { X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { saveCraftLab } from "../api.ts";
import {
  contrastRatio,
  EMPTY_LAB,
  formatOklch,
  LAB_COLORS,
  LAB_CONTRAST_PAIRS,
  labHasEdits,
  labLiveCss,
  labSaveBody,
  parseOklch,
  type LabColor,
  LAB_SPRING_MAX_MS,
  type LabMotion,
  type LabSpring,
  type LabState,
  type LabTheme,
  type Oklch
} from "../craft/lab.ts";
import { SPRING_VARS, springToken, type SpringName } from "../motion/tokens.ts";
import { haptic, HAPTIC_EVENTS, hapticKindFor, setHapticOverrides, type HapticKind } from "../utils/haptics.ts";

/**
 * Craft Lab (ADR 0048 A6): a hidden panel for tuning tokens live. ⌥⌘⇧L on the Mac, a long
 * press on the title on iPhone. Edits apply through one injected stylesheet and an in-memory
 * haptic map; closing without Save removes both. Save opens a token PR through the hub.
 */

const STYLE_ID = "craft-lab-live";
const KINDS: HapticKind[] = ["light", "medium", "selection", "success", "warning", "error"];
const DEFAULT_MOTION: LabMotion = { pressScale: 0.97, springs: {} };
const SPRINGS: Array<{ name: SpringName; label: string; used: string }> = [
  { name: "release", label: "Release", used: "A button springing back after a press." },
  { name: "select", label: "Select", used: "Selection, toggles and the sheet springing back." },
  { name: "appear", label: "Appear", used: "Dialogs, sheets, cards and messages arriving." },
  { name: "slide", label: "Slide", used: "The inspector and the sidebar opening from a click." },
  { name: "header", label: "Header", used: "The thread title when you switch threads." },
  { name: "hop", label: "Hop", used: "Soot's hop when a long run finishes." }
];

function readVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function currentTheme(): LabTheme {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

/** Any CSS colour → sRGB, through a 1×1 canvas (the browser does the colour maths). */
function toRgb(color: string): [number, number, number] | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || !color) return null;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

function readPressScale(): number {
  const v = Number.parseFloat(readVar("--press-scale"));
  return Number.isFinite(v) ? v : DEFAULT_MOTION.pressScale;
}

/** The spring as it is right now: the Lab's edit, else the token in the page. */
function readSpring(name: SpringName): LabSpring {
  const t = springToken(name);
  return { ms: Math.round(t.visualDuration * 1000), bounce: t.bounce };
}

function Slider(props: { label: string; value: number; min: number; max: number; step: number; format?: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-meta text-fg-2">
      <span className="w-6 shrink-0 font-mono text-caption text-fg-3">{props.label}</span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="h-1 min-w-0 flex-1 accent-accent"
      />
      <span className="w-12 shrink-0 text-right font-mono text-caption tabular-nums">{props.format ? props.format(props.value) : props.value}</span>
    </label>
  );
}

export function CraftLabPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<"colours" | "motion" | "haptics">("colours");
  const [state, setState] = useState<LabState>(EMPTY_LAB);
  const [selected, setSelected] = useState<LabColor>("--color-fg-3");
  const [theme, setTheme] = useState<LabTheme>(() => (typeof document === "undefined" ? "dark" : currentTheme()));
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; url?: string | null } | null>(null);
  const [tick, setTick] = useState(0);
  const [springName, setSpringName] = useState<SpringName>("appear");
  const [replay, setReplay] = useState(0);

  // Apply live; remove everything when the Lab closes.
  useEffect(() => {
    if (!open) return;
    let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = labLiveCss(state);
    setHapticOverrides(Object.keys(state.haptics).length ? state.haptics : null);
    setTick((t) => t + 1);
  }, [open, state]);

  useEffect(() => {
    if (open) {
      setTheme(currentTheme());
      return;
    }
    document.getElementById(STYLE_ID)?.remove();
    setHapticOverrides(null);
    setState(EMPTY_LAB);
    setResult(null);
  }, [open]);

  // Closing unmounts the panel: nothing the Lab set may outlive it.
  useEffect(
    () => () => {
      document.getElementById(STYLE_ID)?.remove();
      setHapticOverrides(null);
    },
    []
  );

  // Follow theme switches while the Lab is open.
  useEffect(() => {
    if (!open) return;
    const obs = new MutationObserver(() => setTheme(currentTheme()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, [open]);

  const value: Oklch | null = useMemo(() => {
    if (!open) return null;
    return state.colors[theme][selected] ?? parseOklch(readVar(selected));
  }, [open, state, theme, selected, tick]);

  const contrasts = useMemo(() => {
    if (!open) return [];
    return LAB_CONTRAST_PAIRS.map((p) => {
      const fg = toRgb(readVar(p.fg));
      const bg = toRgb(readVar(p.bg));
      const ratio = fg && bg ? contrastRatio(fg, bg) : 0;
      return { ...p, ratio };
    });
  }, [open, tick, theme]);

  const motion: LabMotion = state.motion ?? { pressScale: open ? readPressScale() : DEFAULT_MOTION.pressScale, springs: {} };
  // `tick` moves after the live stylesheet is written, so this reads the value now in force.
  const spring = useMemo(() => (open ? (motion.springs[springName] ?? readSpring(springName)) : { ms: 300, bounce: 0 }), [open, motion, springName, tick]);

  if (!open) return null;

  const setColor = (patch: Partial<Oklch>) => {
    if (!value) return;
    setState((s) => ({ ...s, colors: { ...s.colors, [theme]: { ...s.colors[theme], [selected]: { ...value, ...patch } } } }));
  };
  const setMotion = (patch: Partial<LabMotion>) => setState((s) => ({ ...s, motion: { ...motion, ...patch } }));
  const setSpring = (patch: Partial<LabSpring>) => {
    setMotion({ springs: { ...motion.springs, [springName]: { ...spring, ...patch } } });
    setReplay((n) => n + 1);
  };

  const save = async () => {
    setSaving(true);
    setResult(null);
    try {
      const res = await saveCraftLab(labSaveBody(state));
      setResult({ ok: true, text: res.url ? "Token PR opened" : `Pushed ${res.branch}`, url: res.url });
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : "Save failed" });
    } finally {
      setSaving(false);
    }
  };

  const edited = labHasEdits(state);

  return (
    <aside
      data-craft="craft-lab"
      aria-label="Craft Lab"
      className="fixed bottom-3 right-3 z-[90] flex max-h-[min(640px,calc(100dvh-24px))] w-[320px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-hairline-strong bg-surface-overlay shadow-[var(--shadow-pill)]"
    >
      <header className="flex items-center gap-2 border-b border-hairline px-3 py-2">
        <span className="text-ui font-semibold text-fg">Craft Lab</span>
        <span className="text-caption text-fg-3">{theme}</span>
        <span className="flex-1" />
        <button type="button" onClick={onClose} aria-label="Close Craft Lab without saving" className="rounded-sm p-1 text-fg-3 hover:bg-surface-hover hover:text-fg">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </header>

      <nav className="flex gap-1 px-3 pt-2" role="tablist">
        {(["colours", "motion", "haptics"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-sm px-2 py-1 text-meta capitalize ${tab === t ? "bg-surface-selected text-fg" : "text-fg-3 hover:text-fg"}`}
          >
            {t}
          </button>
        ))}
      </nav>

      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {tab === "colours" && (
          <div className="flex flex-col gap-2">
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value as LabColor)}
              className="rounded-sm border border-hairline bg-surface-raised px-2 py-1 font-mono text-meta text-fg"
            >
              {LAB_COLORS.map((name) => (
                <option key={name} value={name}>
                  {state.colors[theme][name] ? "• " : ""}
                  {name.replace("--color-", "")}
                </option>
              ))}
            </select>
            {value ? (
              <>
                <div className="flex items-center gap-2">
                  <span aria-hidden className="h-6 w-6 shrink-0 rounded-sm border border-hairline" style={{ background: formatOklch(value) }} />
                  <code className="min-w-0 truncate text-caption text-fg-2">{formatOklch(value)}</code>
                </div>
                <Slider label="L" value={value.l} min={0} max={100} step={0.5} format={(v) => `${v}%`} onChange={(l) => setColor({ l })} />
                <Slider label="C" value={value.c} min={0} max={0.3} step={0.002} onChange={(c) => setColor({ c })} />
                <Slider label="H" value={value.h} min={0} max={360} step={1} onChange={(h) => setColor({ h })} />
              </>
            ) : (
              <p className="text-meta text-fg-3">This token is not an oklch() value here.</p>
            )}
            <ul className="mt-1 flex flex-col gap-0.5 border-t border-hairline pt-2">
              {contrasts.map((p) => (
                <li key={`${p.fg}-${p.bg}`} className="flex items-center gap-2 text-caption">
                  <span className="min-w-0 flex-1 truncate font-mono text-fg-3">
                    {p.fg.replace("--color-", "")} / {p.bg.replace("--color-", "")}
                  </span>
                  <span className={`tabular-nums ${p.ratio >= p.min ? "text-fg-2" : "text-danger-fg"}`}>
                    {p.ratio.toFixed(1)}:1 {p.ratio >= p.min ? "" : `< ${p.min}`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {tab === "motion" && (
          <div className="flex flex-col gap-3">
            <Slider label="⇣" value={motion.pressScale} min={0.85} max={1} step={0.005} onChange={(pressScale) => setMotion({ pressScale })} />
            <p className="-mt-2 text-caption text-fg-3">Press scale. Press any button to feel it.</p>
            <select
              value={springName}
              onChange={(e) => setSpringName(e.target.value as SpringName)}
              aria-label="Spring"
              className="rounded-sm border border-hairline bg-surface-raised px-2 py-1 text-meta text-fg"
            >
              {SPRINGS.map((sp) => (
                <option key={sp.name} value={sp.name}>
                  {motion.springs[sp.name] ? "• " : ""}
                  {sp.label}
                </option>
              ))}
            </select>
            <Slider label="ms" value={spring.ms} min={80} max={LAB_SPRING_MAX_MS[springName]} step={10} onChange={(ms) => setSpring({ ms })} />
            <Slider label="↝" value={spring.bounce} min={0} max={0.4} step={0.01} onChange={(bounce) => setSpring({ bounce })} />
            <p className="-mt-2 text-caption text-fg-3">{SPRINGS.find((sp) => sp.name === springName)?.used} Duration and bounce; live everywhere.</p>
            <button type="button" className="btn btn-sm self-start" onClick={() => setReplay((n) => n + 1)}>
              Replay
            </button>
            <div
              key={replay}
              data-motion="ambient"
              className="rounded-md border border-hairline bg-surface-raised px-3 py-2 text-meta text-fg-2"
              style={{ animation: `appear-in var(${SPRING_VARS[springName].dur}) var(${SPRING_VARS[springName].easing}) both` }}
            >
              Moves on the {springName} spring.
            </div>
          </div>
        )}

        {tab === "haptics" && (
          <ul className="flex flex-col gap-1">
            {HAPTIC_EVENTS.map((event) => (
              <li key={event} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-meta text-fg-2">{event}</span>
                <select
                  value={hapticKindFor(event)}
                  onChange={(e) => {
                    const kind = e.target.value as HapticKind;
                    haptic(kind);
                    setState((s) => ({ ...s, haptics: { ...s.haptics, [event]: kind } }));
                  }}
                  className="rounded-sm border border-hairline bg-surface-raised px-1.5 py-0.5 text-meta text-fg"
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </li>
            ))}
            <li className="pt-1 text-caption text-fg-3">Plays on iPhone; the Mac has no haptics here.</li>
          </ul>
        )}
      </div>

      <footer className="flex items-center gap-2 border-t border-hairline px-3 py-2">
        {result ? (
          result.url ? (
            <a href={result.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-meta text-accent-fg underline">
              {result.text}
            </a>
          ) : (
            <span className={`min-w-0 flex-1 truncate text-meta ${result.ok ? "text-fg-2" : "text-danger-fg"}`}>{result.text}</span>
          )
        ) : (
          <span className="min-w-0 flex-1 truncate text-caption text-fg-3">{edited ? "Live only until you Save" : "Nothing changed"}</span>
        )}
        <button type="button" className="btn btn-sm" disabled={!edited || saving} onClick={() => setState(EMPTY_LAB)}>
          Reset
        </button>
        <button type="button" className="btn-primary btn-sm" disabled={!edited || saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save"}
        </button>
      </footer>
    </aside>
  );
}
