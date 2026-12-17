import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { postFirstPaint } from "../utils/firstPaint.ts";
import { reopenLimitMs, reopensOnHome } from "../utils/reopenRule.ts";

type Request = { id: number; awayMs: number | null; received: number };
type PhonePage = Window & {
  __lukaNativeReveal?: number;
  __lukaReveal?: (id: number, awayMs: number | null) => void;
};

let request: Request | null = null;
let receive: ((request: Request) => void) | null = null;

/** Install before React mounts. didFinish may arrive before the first effect. */
export function installPhoneReveal(): boolean {
  const page = window as PhonePage;
  if (page.__lukaNativeReveal !== 1) return false;
  page.__lukaReveal = (id, awayMs) => {
    request = { id, awayMs, received: Date.now() };
    receive?.(request);
  };
  return true;
}

export function usePhoneReveal(
  ready: boolean,
  calmPhone: boolean,
  deepLink: { current: number | null },
  home: { current: (options: { instant: boolean }) => void }
) {
  const [paint, setPaint] = useState<number | null>(null);
  const calm = useRef(calmPhone);
  calm.current = calmPhone;
  useEffect(() => {
    if (!(window as PhonePage).__lukaReveal) return;
    let timer: number | undefined;
    receive = (next) => {
      window.clearTimeout(timer);
      setPaint(null);
      // Let a notification delivered with activation take priority. Use the duration at
      // activation, not the end of this grace period, for the exact ten-minute boundary.
      timer = window.setTimeout(() => {
        const { awayMs, received } = next;
        if (awayMs !== null && calm.current &&
          reopensOnHome(received - awayMs, received, reopenLimitMs(), deepLink.current, true)) {
          home.current({ instant: true });
        }
        setPaint(next.id);
      }, next.awayMs === null ? 0 : 250);
    };
    if (request) receive(request);
    return () => {
      window.clearTimeout(timer);
      receive = null;
    };
  }, [deepLink, home]);

  useLayoutEffect(() => {
    if (!ready || paint === null || request?.id !== paint) return;
    return postFirstPaint(window, paint);
  }, [ready, paint]);
}
