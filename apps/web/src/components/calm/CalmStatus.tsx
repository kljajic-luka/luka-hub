import { ArrowDown } from "lucide-react";
import { createContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { CalmStatus as Status } from "../../utils/calmStatus.ts";

/**
 * Where the running turn puts its one live step (ADR 0066 decision 2). The turn in the
 * transcript knows its step and clock; it renders them into `step`, and a stall into `stall`,
 * instead of drawing its own waiting line.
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
}

/**
 * The text half of the status slot: one line, and the only live region of the thread's status.
 * It says a status once, when the status becomes it; the clock is never read out.
 */
export function CalmStatus({ status, onHosts, action, down }: CalmStatusProps) {
  const [step, setStep] = useState<HTMLElement | null>(null);
  const [stall, setStall] = useState<HTMLElement | null>(null);
  const hostsRef = useRef(onHosts);
  hostsRef.current = onHosts;
  useEffect(() => {
    hostsRef.current({ step, stall });
  }, [step, stall]);

  let line: ReactNode = null;
  if (status.kind === "working") {
    line = (
      <>
        <span ref={setStep} className="calm-step" />
        <span className="calm-step-fallback" aria-hidden>{status.text}</span>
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
    </span>
  );
}
