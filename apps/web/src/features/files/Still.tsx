import { useEffect, useState, type ReactNode } from "react";
import { getOutputStillUrl, outputAvailable } from "../../shared/api/outputs.ts";
import type { RunOutputRecord } from "../../shared/types/messages.ts";

/** A poster that was not there yet is asked for again after 2, 4, 8, 16 and 32 s. */
const FIRST_WAIT_MS = 2_000;
const MAX_TRIES = 5;

/**
 * The small picture of a file on a tile (ADR 0082). `children` stand in for one that does not
 * load; without them the browser shows that itself. The viewer draws the original, never this.
 */
export function Still({ output, alt, className, loading = "lazy", children }: { output: RunOutputRecord; alt: string; className: string; loading?: "lazy" | "eager"; children?: ReactNode }) {
  const url = getOutputStillUrl(output);
  const [last, setLast] = useState({ url, tries: 0, waiting: false });
  // Another version, or the small copy taking the original's place, starts over.
  const now = last.url === url ? last : { url, tries: 0, waiting: false };
  const comes = output.kind === "mockup" && output.still === undefined && now.tries <= MAX_TRIES;

  useEffect(() => {
    if (!now.waiting || !comes) return;
    const timer = setTimeout(() => setLast({ url: now.url, tries: now.tries, waiting: false }), FIRST_WAIT_MS * 2 ** (now.tries - 1));
    return () => clearTimeout(timer);
  }, [comes, now.waiting, now.tries, now.url]);

  if (!url || (now.waiting && children)) return children;
  // While it waits, the address stays the one that failed: a new one would be asked for at once.
  const attempt = now.waiting ? now.tries - 1 : now.tries;
  return (
    <img
      alt={alt}
      loading={loading}
      src={attempt ? `${url}&try=${attempt}` : url}
      className={className}
      onError={() => {
        setLast({ url, tries: now.tries + 1, waiting: true });
        if (output.kind !== "mockup") void outputAvailable(output.id);
      }}
    />
  );
}
