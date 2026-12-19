import { ArrowDown, RotateCw } from "lucide-react";
import { createContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { CalmStatus as Status } from "../../utils/calmStatus.ts";

/**
 * Where the running turn puts its one live step (ADR 0066 decision 2). The turn in the
 * transcript owns the clock and moves the action here when it scrolls out of view.
 * Only the stall announcement goes into the live region.
 */
export interface CalmStatusHosts {
  step: HTMLElement | null;
  stall: HTMLElement | null;
}
export const CalmStatusHostsContext = createContext<CalmStatusHosts | null>(null);

interface CalmStatusProps {
  status: Status;
  /** Tells the app where the running turn may draw its step. */
  onHosts: (hosts: CalmStatusHosts) => void;
  /** What a click on a finished status does (go to the question, to the latest reply, accept the offer). */
  action?: (() => void) | null;
  /** The action goes down the page. */
  down?: boolean;
  /** Opens the thread behind `status.extra`. */
  onExtra?: (() => void) | null;
  /** What ended while Luka was away, read out once per return. */
  returned?: { id: string; announce: string } | null;
  /** A run was sent a moment ago: until this time the slot shows nothing new (ADR 0066 decision 5). */
  quietUntil?: number | null;
  /** The hub does not answer: Try again checks the connection and nothing else (F64). */
  retry?: { run: () => void; checking: boolean } | null;
}

/**
 * The text half of the status slot: one line, and the only live region of the thread's status.
 * It says a status once, when the status becomes it; the clock is never read out. Results from
 * a time away have a region of their own, so they never make the thread's status repeat itself.
 */
export function CalmStatus({ status, onHosts, action, down, onExtra, returned, quietUntil, retry }: CalmStatusProps) {
  const [step, setStep] = useState<HTMLElement | null>(null);
  const [stall, setStall] = useState<HTMLElement | null>(null);
  const [tick, setTick] = useState(0);
  // The running turn draws its own step and keeps its own 400 ms. This is for the stand-in.
  const quiet = status.kind === "working" && quietUntil != null && Date.now() < quietUntil;
  useEffect(() => {
    if (!quiet || quietUntil == null) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(0, quietUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [quiet, quietUntil, tick]);
  const hostsRef = useRef(onHosts);
  hostsRef.current = onHosts;
  useEffect(() => {
    hostsRef.current({ step, stall });
  }, [step, stall]);

  // The words of a return are fixed when it happens: the line shortens as results are seen, and
  // that is no news.
  const toldRef = useRef<string | null>(null);
  const [told, setTold] = useState("");
  useEffect(() => {
    if (toldRef.current === (returned?.id ?? null)) return;
    toldRef.current = returned?.id ?? null;
    setTold(returned?.announce ?? "");
  }, [returned]);

  let line: ReactNode = null;
  if (status.kind === "working") {
    line = (
      <>
        <span ref={setStep} className="calm-step" />
        {!quiet && <span className="calm-step-fallback" aria-hidden>{status.text}</span>}
        {status.extra && (
          <button type="button" className="calm-status-line calm-status-extra pointer-events-auto" onClick={onExtra ?? undefined}>
            <span className="truncate">{status.extra}</span>
          </button>
        )}
      </>
    );
  } else if (status.kind === "unreachable") {
    line = (
      <>
        <span className="calm-status-line" data-hub-reach>
          <span className="truncate">{status.text}</span>
        </span>
        {retry && (
          <button type="button" className="calm-status-retry pointer-events-auto" disabled={retry.checking}
            aria-label={retry.checking ? "Checking the connection" : "Try again: check the connection"}
            onClick={retry.run}>
            <RotateCw className="calm-status-retry-icon h-4 w-4 shrink-0" strokeWidth={2.25} aria-hidden />
            <span className="calm-status-retry-text">{retry.checking ? "Checking…" : "Try again"}</span>
          </button>
        )}
      </>
    );
  } else if (status.kind !== "idle") {
    line = action ? (
      <button type="button" className="calm-status-line pointer-events-auto" onClick={action}>
        <span className="truncate">{status.text}</span>
        {down && <ArrowDown className="h-3 w-3 shrink-0" strokeWidth={2.25} aria-hidden />}
      </button>
    ) : (
      <span className="calm-status-line">
        <span className="truncate">{status.text}</span>
      </span>
    );
  }

  return (
    <span className="calm-status" data-calm-status={status.kind}>
      {line}
      <span className="sr-only" role="status">
        {status.announce}
        <span ref={setStall} />
      </span>
      <span className="sr-only" role="status" data-calm-return>
        {told}
      </span>
    </span>
  );
}
