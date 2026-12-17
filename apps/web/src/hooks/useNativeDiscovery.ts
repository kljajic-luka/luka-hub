import { fuzzyMatch, parsePaletteMode } from "../utils/paletteModes.ts";
import { useLayoutEffect, useRef, useState } from "react";

type Row = { id: string; label: string; hint?: string; snippet?: { text: string }; group: string; shortcut?: string; run: () => void };
type Reply = { session: string; kind: "query" | "choose" | "cancel" | "fallback"; revision: number; query?: string; id?: string };
type Host = Window & {
  __lukaNativeDiscovery?: boolean;
  __lukaDiscoveryReply?: (reply: Reply) => void;
  webkit?: { messageHandlers?: { lukaApp?: { postMessage: (v: unknown) => void } } };
};

/** Same rows, same authorization and handlers as ⌘K; native owns only presentation.
 * Every edit invalidates the previous snapshot, even when the new text matches an old query. */
export function useNativeDiscovery(open: boolean, query: string, rows: readonly Row[],
  status: string, change: (q: string) => void, close: () => void, capture: () => void, restore: () => void, attempt: number) {
  const host = window as Host;
  const bridge = host.__lukaNativeDiscovery && host.webkit?.messageHandlers?.lukaApp;
  const [fallback, setFallback] = useState(false);
  const [generation, setGeneration] = useState(0);
  const active = !!(open && bridge && !fallback);
  const live = useRef({ rows, query, change, close, capture, restore });
  live.current = { rows, query, change, close, capture, restore };
  const session = useRef("");
  const revision = useRef(0);
  const requested = useRef("");
  useLayoutEffect(() => {
    if (!open) setFallback(false);
    if (!active || !bridge) return;
    const key = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2, "0")).join("");
    session.current = key;
    requested.current = live.current.query;
    revision.current = 0;
    live.current.capture();
    host.__lukaDiscoveryReply = reply => {
      if (!reply || reply.session !== key || session.current !== key) return;
      if (reply.kind === "fallback") { setFallback(true); return; }
      if (reply.kind === "cancel") {
        live.current.close();
        requestAnimationFrame(() => live.current.restore());
      } else if (reply.kind === "query" && typeof reply.query === "string" && Number.isSafeInteger(reply.revision) && reply.revision > revision.current) {
        revision.current = reply.revision;
        requested.current = reply.query;
        live.current.change(reply.query);
        setGeneration(reply.revision);
      } else if (reply.kind === "choose" && reply.revision === revision.current && requested.current === live.current.query) {
        const row = live.current.rows.find(r => r.id === reply.id);
        if (row) row.run();
        else live.current.close(); // The item was withdrawn before the tap.
      }
    };
    try { bridge.postMessage({ cmd: "discovery", op: "open", session: key, query: requested.current }); }
    catch { setFallback(true); }
    return () => {
      session.current = "";
      delete host.__lukaDiscoveryReply;
      try { bridge.postMessage({ cmd: "discovery", op: "close", session: key }); } catch { /* shell navigated */ }
    };
  }, [open, active, bridge, host, attempt]);
  useLayoutEffect(() => {
    if (!active || !bridge || !session.current || query !== requested.current) return;
    // Don't send callbacks or source records across the bridge.
    try { bridge.postMessage({ cmd: "discovery", op: "rows", session: session.current, revision: revision.current,
      status, rows: rows.map(r => ({ ranges: fuzzyMatch(r.label, parsePaletteMode(query).text)?.ranges ?? [], id: r.id, title: r.label, group: r.group, detail: r.snippet?.text ?? r.hint ?? "", shortcut: r.shortcut ?? "" })) }); }
    catch { setFallback(true); }
  }, [active, bridge, query, rows, generation, status, attempt]);
  return active;
}
