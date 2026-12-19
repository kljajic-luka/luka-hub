import { ChevronRight } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { prefersReducedMotion, watchDecorationHold } from "../../motion/governor.ts";
import { WAIT_RIB_CYCLES, WAIT_RIB_CYCLE_MS, waitingLine, waitingPlaceholder, type WaitingInput } from "../../utils/waitingTimeline.ts";
import { CalmStatusHostsContext } from "../calm/CalmStatus.tsx";
import { ciPhrase } from "@luka-ai-hub/core/ciEvidence";
import type { MessageMetadata } from "../../types.ts";
import { ageScene, earlierEvents, type SootScene } from "../../utils/sootScene.ts";
import { ActionScene, useSootScenes } from "./ActionScene.tsx";
import { useHubReach } from "../../hooks/useHubReach.ts";

/** The words beside a scene. The line above the message bar says the same when this is scrolled away. */
function sceneWords(scene: SootScene, meta: MessageMetadata, props: Pick<WaitingInput, "heldStep" | "lastAction">, action: string | undefined) {
  const { ci } = meta;
  if (scene.kind === "lost") return { label: "Connection lost", note: props.lastAction && `Last seen · ${props.lastAction}` };
  if (scene.kind === "quiet") return { label: "No recent update", note: action };
  if (scene.kind === "ci") {
    const { action: label, note } = ciPhrase(scene.ci!);
    return { label: props.lastAction ?? label, note, tone: scene.ci!.state === "failed" ? "danger" as const : null };
  }
  // A failed CI stays in sight while the work goes on.
  const open = ci?.state === "failed" ? ciPhrase(ci).action : undefined;
  const aged = scene.kind === "background" && action?.startsWith("Last update ") ? action.split(" · ")[0] : undefined;
  return { label: (aged ? props.lastAction : action) ?? props.heldStep ?? "Working", note: aged ?? open };
}

/** One deadline drives both the inline action and the composer portal. */
export function WaitingLine({ expanded, onToggle, scene: confirmed, meta, ...props }: Omit<WaitingInput, "now" | "calm"> & {
  expanded: boolean;
  onToggle?: () => void;
  /** The confirmed action as Soot's scene (ADR 0078), or null before the first one. */
  scene: SootScene | null;
  meta: MessageMetadata;
}) {
  const hosts = useContext(CalmStatusHostsContext);
  const [, setTick] = useState(0);
  const line = waitingLine({ ...props, calm: Boolean(hosts), now: Date.now() });

  useEffect(() => {
    if (line.nextAt === null) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(0, line.nextAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [line.nextAt, line.text]);

  const inline = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [held, setHeld] = useState(false);
  const stalled = line.kind === "stalled";
  const showInline = Boolean(hosts && props.progressVisible);
  useEffect(() => {
    const el = inline.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible((entry?.intersectionRatio ?? 0) >= 0.5), {
      root: el.closest(".thread-scroller"), threshold: 0.5
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [showInline, hosts?.step]);
  // A hub that stopped answering is a lost connection too, before the stream's own 45 s gives up
  // (F64): the turn stops looking busy. The bar's line is the one that is read out.
  const hubLost = useHubReach().kind === "lost";
  const lost = meta.lostAt !== undefined || hubLost;
  const [earlier] = useState(() => earlierEvents(meta, confirmed));
  const scenes = useSootScenes();
  const scene = showInline && scenes && confirmed ? ageScene(confirmed, { lost, stalled }) : null;
  const pulse = showInline && !scene && props.active && !stalled && !prefersReducedMotion();
  useEffect(() => {
    setHeld(false);
    if (pulse) return watchDecorationHold(hold => { if (hold) setHeld(true); });
  }, [pulse, props.step]);

  const fullClock = line.text.match(/ · \d+:\d\d(?::\d\d)?$/)?.[0] ?? "";
  // The calm slot counts seconds the way the mock does: "· 12s", then "· 1:05".
  const clock = hosts ? fullClock.replace(/^ · 0:(\d\d)$/, (_, s: string) => ` · ${Number(s)}s`) : fullClock;
  const label = line.text.slice(0, line.text.length - fullClock.length);
  const action = showInline ? (lost && !scene ? "Connection lost" : line.action) : undefined;
  const generic = lost ? "Reconnecting" : stalled ? "Waiting for update" : "Working";
  const compact = (action || scene) && visible ? generic : lost ? "Connection lost" : label;
  // One announcement each: a lost connection is said by the app's own "Reconnecting" message.
  const news = lost ? "" : meta.ci?.state === "failed" ? ciPhrase(meta.ci).action : stalled ? "No update" : "";
  const content = (
    <>
      <span className={`min-w-0 truncate ${line.shimmer ? "shimmer-text" : ""}`}>{compact}</span>
      {clock && <span aria-hidden className="shrink-0">{clock}</span>}
      {onToggle && <ChevronRight aria-hidden className={`ml-1 size-3 shrink-0 ${expanded ? "rotate-90" : ""}`} />}
    </>
  );
  if (hosts) {
    if (!hosts.step) return null;
    return (
      <>
        {showInline && (
          <div ref={inline} data-live-action data-live-scene={scene?.kind} className={`mt-[14px] flex min-w-0 items-center gap-2 text-meta text-fg-3 ${scene ? "" : "min-h-[34px]"}`}>
            {scene ? <ActionScene scene={scene} still={earlier.has(scene.event)} {...sceneWords(scene, meta, props, line.action)} expanded={expanded} onToggle={onToggle} /> : action ? <>
              {props.active && !stalled && <span key={props.step} aria-hidden className="reply-rib" data-rib={pulse && !held ? "moving" : "still"}>
                <span style={{ animationDuration: `${WAIT_RIB_CYCLE_MS}ms`, animationIterationCount: WAIT_RIB_CYCLES }} />
              </span>}
              <span className="truncate" title={action}>{action}</span>
            </> : label === "Working" && <span aria-hidden className="reply-edge" />}
          </div>
        )}
        {createPortal(
          !label ? <span data-waiting-line="none" hidden /> : onToggle ? (
            <button type="button" data-waiting-line={line.kind} aria-expanded={expanded} onClick={onToggle} title="Activity"
              className="calm-status-line pointer-events-auto tabular-nums">
              {content}
            </button>
          ) : (
            <span data-waiting-line={line.kind} className="calm-status-line tabular-nums">{content}</span>
          ),
          hosts.step
        )}
        {hosts.stall && news && createPortal(news, hosts.stall)}
      </>
    );
  }
  return (
    <div data-waiting-line={line.kind} className="mt-3 min-h-8 text-meta tabular-nums text-fg-3 pointer-coarse:min-h-11">
      <span role="status" className="sr-only">{stalled ? "No update" : label}</span>
      {onToggle && label ? (
        <button type="button" aria-expanded={expanded} onClick={onToggle} title={line.text} aria-label={label}
          className="flex min-h-8 max-w-full items-center rounded-sm hover:text-fg pointer-coarse:min-h-11">
          {content}
        </button>
      ) : <span aria-hidden className="flex min-h-8 items-center">{content}</span>}
    </div>
  );
}

/**
 * Calm UI, Board 1 Wait A (ADR 0066 decision 5): where the reply's first line will be. The box
 * is one line of prose tall from the send on and empty for three seconds; then it holds one
 * faint ribbed line. So the line coming, and the first words taking its place, move nothing.
 *
 * The ribs run backwards and slow down, for four 1.2 s cycles, then rest. They also rest, for
 * good, as soon as Luka types, reads, selects or looks away (the decoration hold), and under
 * Reduce Motion they never move. Only the running turn of the calm thread mounts it.
 */
export function ReplyPlaceholder({ sentAt }: { sentAt: number }) {
  const hosts = useContext(CalmStatusHostsContext);
  const [, setTick] = useState(0);
  const [held, setHeld] = useState(false);
  const calm = Boolean(hosts);
  const scene = waitingPlaceholder(sentAt, Date.now());

  useEffect(() => {
    if (!calm || scene.nextAt === null) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(0, scene.nextAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [calm, scene.nextAt]);

  // Watched only while the ribs move (the send's own keys are long over by 3 s). A burst that
  // is stopped is over: it is never picked up again.
  const moving = calm && scene.moving && !held && !prefersReducedMotion();
  useEffect(() => (moving ? watchDecorationHold((hold) => { if (hold) setHeld(true); }) : undefined), [moving]);

  if (!calm) return null;
  return (
    <div className="reply-space" data-reply-space aria-hidden>
      {scene.show && (
        <span className="reply-rib" data-rib={moving ? "moving" : "still"}>
          <span style={{ animationDuration: `${WAIT_RIB_CYCLE_MS}ms`, animationIterationCount: WAIT_RIB_CYCLES }} />
        </span>
      )}
    </div>
  );
}
