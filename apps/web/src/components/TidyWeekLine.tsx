import { useEffect, useState } from "react";
import { fetchTidyWeek } from "../api.ts";

/** One quiet line on Home: how Tidy up did in the last seven days, from its local log (ADR 0061). */
export function TidyWeekLine() {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    // Home is complete without it.
    fetchTidyWeek().then((next) => !gone && setLine(next), () => undefined);
    return () => {
      gone = true;
    };
  }, []);
  if (!line) return null;
  return (
    <p data-craft="tidy-week" className="mt-1 px-1 text-meta tabular-nums text-fg-3">
      Tidy up, 7 days · {line}
    </p>
  );
}
