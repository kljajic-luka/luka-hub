import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { drawScene, SCENE_HEIGHT, type SceneTint } from "../../mascot/scenes/draw.ts";
import { ScenePlayer } from "../../mascot/scenes/player.ts";
import { enterStage } from "../../mascot/scenes/stage.ts";
import { usePrefersReducedMotion } from "../../mascot/PixelBuddyCanvas.tsx";
import { loadRigAtlas } from "../../mascot/rig/renderer.ts";
import { rigClock } from "../../mascot/rig/scheduler.ts";
import { askFlourish, watchDecorationHold } from "../../motion/governor.ts";
import { useCalmUi } from "../../utils/calmUi.ts";
import { useCompanionPrefs } from "../../utils/companionMode.ts";
import type { SootScene, TurnVerdict } from "../../utils/sootScene.ts";

/** A scene that ends a turn holds the stage for its one movement, not for as long as it shows. */
const CURTAIN_MS = 5000;

/** Work scenes belong to Calm UI with the companion On. Quiet, Off and the old layout keep the plain line. */
export function useSootScenes(): boolean {
  const calm = useCalmUi();
  const { mode, hiddenThisSession } = useCompanionPrefs();
  return calm && mode === "on" && !hiddenThisSession;
}

function readTint(el: Element): SceneTint {
  const css = getComputedStyle(el);
  const token = (name: string) => css.getPropertyValue(`--color-${name}`).trim();
  return { accent: token("accent-fg"), quiet: token("fg-3"), line: token("hairline-strong"), good: token("success-fg"), bad: token("danger-fg"), page: token("surface-canvas") };
}

function SceneCanvas({ scene, still, final }: { scene: SootScene; still: boolean; final: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<ScenePlayer | null>(null);
  const reduced = usePrefersReducedMotion();
  const latest = useRef({ scene, still: still || reduced });
  latest.current = { scene, still: still || reduced };
  const [onScreen, setOnScreen] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    let atlas: HTMLImageElement | null = null;
    let tint = readTint(canvas);
    let width = 0;
    let draws = 0;
    let visible: boolean | null = null;
    let hold: "still" | "unseen" | null = null;
    const player = new ScenePlayer(rigClock(), (frame) => {
      if (!atlas || !width) return;
      drawScene(g, atlas, tint, width, frame);
      // For the checks: what a canvas shows can't be read from the page.
      canvas.dataset.draws = String((draws += 1));
      canvas.dataset.moving = String(frame.at !== null);
    }, "unseen");

    const size = () => {
      const scale = window.devicePixelRatio || 1;
      const box = canvas.clientWidth;
      if (!box || (box === width && canvas.width === Math.round(box * scale))) return;
      width = box;
      canvas.width = Math.round(box * scale);
      canvas.height = Math.round(SCENE_HEIGHT * scale);
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.imageSmoothingEnabled = false;
      player.redraw();
    };
    // The first scene waits for the art and for the first word on whether it is in view (a few
    // frames), so the action that opened the slot is played too, and one out of view is not.
    const gate = () => {
      if (!atlas || visible === null) return;
      player.setHold(visible ? hold : "unseen");
      if (playerRef.current) return;
      playerRef.current = player;
      player.show(latest.current.scene, latest.current.still);
    };
    const sizes = new ResizeObserver(size);
    sizes.observe(canvas);
    size();
    const views = new IntersectionObserver((entries) => {
      visible = (entries.at(-1)?.intersectionRatio ?? 0) >= 0.5;
      setOnScreen(visible);
      gate();
    }, { threshold: 0.5 });
    views.observe(canvas);
    const unhold = watchDecorationHold((why) => {
      hold = why === null ? null : why === "hidden" ? "unseen" : "still";
      gate();
    });
    const theme = new MutationObserver(() => {
      tint = readTint(canvas);
      player.redraw();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "data-increase-contrast"] });
    let gone = false;
    void loadRigAtlas().then((image) => {
      if (gone) return;
      atlas = image;
      gate();
    }, () => undefined);
    return () => {
      gone = true;
      unhold();
      sizes.disconnect();
      views.disconnect();
      theme.disconnect();
      player.dispose();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => playerRef.current?.show(scene, latest.current.still), [scene]);
  useEffect(() => {
    if (!onScreen) return;
    const leave = enterStage();
    const timer = final ? window.setTimeout(leave, CURTAIN_MS) : undefined;
    return () => {
      window.clearTimeout(timer);
      leave();
    };
  }, [onScreen, final]);

  return <canvas ref={ref} aria-hidden className="action-scene-art" data-scene={scene.kind} data-craft-allow-color="companion art" data-motion="ambient" />;
}

/**
 * One action under the reply (ADR 0078): Soot doing it, what it is in words, and one tap to the
 * turn's Activity. The words are the whole message; the picture is hidden from a screen reader.
 */
export function ActionScene({ scene, label, note, tone, still = false, final = false, expanded, onToggle }: {
  scene: SootScene;
  label: string;
  note?: string;
  tone?: "success" | "danger" | null;
  /** This was already so when the slot opened: show it, don't play it. */
  still?: boolean;
  /** The turn is over. */
  final?: boolean;
  expanded: boolean;
  onToggle?: () => void;
}) {
  const words = [label, note].filter(Boolean).join(" · ");
  const content = (
    <>
      <SceneCanvas scene={scene} still={still} final={final} />
      <span className="min-w-0 flex-1">
        <span className={`action-scene-label ${tone === "danger" ? "text-danger-fg" : tone === "success" ? "text-success-fg" : "text-fg-2"}`}>{label}</span>
        {note && <span className="action-scene-note">{note}</span>}
      </span>
    </>
  );
  return onToggle ? (
    <button type="button" className="action-scene" aria-expanded={expanded} title={`Activity · ${words}`} onClick={onToggle}>{content}</button>
  ) : <div className="action-scene">{content}</div>;
}

/**
 * The scene a finished turn ends on. One finish per run: the flag asks for the same effect as the
 * hop on the message bar, so whoever asks first plays it and the other stays still.
 */
export function VerdictScene({ verdict, witnessed, ...rest }: {
  verdict: TurnVerdict;
  /** The turn ended on this page, in view of this row. */
  witnessed: boolean;
  expanded: boolean;
  onToggle?: () => void;
}) {
  const { scene, label, note, tone } = verdict;
  const [still, setStill] = useState(!witnessed || scene.kind === "success");
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    if (witnessed && scene.kind === "success") setStill(!askFlourish("finish-hop", { event: scene.event }).granted);
    setReady(true);
    // Asked once, for the verdict it opened with.
  }, []);
  return ready ? <div data-turn-verdict={scene.kind} className="mt-2"><ActionScene scene={scene} label={label} note={note} tone={tone} still={still} final {...rest} /></div> : null;
}
