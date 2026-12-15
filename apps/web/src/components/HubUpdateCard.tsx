import { ArrowDownToLine, ArrowUpRight, LoaderCircle, RotateCw, TriangleAlert } from "lucide-react";
import { createContext, useContext, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, applyHubUpdate, fetchHealthBoot, fetchHubUpdate } from "../api.ts";
import type { HubUpdateState } from "../types.ts";
import { changeLabel, hubUpdateView, pollDelay } from "../utils/hubUpdate.ts";

/**
 * One-tap hub update (ADR 0028). Shown on Home when main has moved past the build the
 * hub runs: what merged, and "Update now". The server pulls, builds and restarts under
 * its supervisor (the Mac app or launchd); this page waits for the new boot and reloads.
 * The iPhone app is a web view of the same page, so it updates the same way.
 */

const VISIBLE_CHANGES = 3;
const REPO_PULL = "https://github.com/kljajic-luka/luka-hub/pull/";
/** The commit the server ran when this page loaded: the code this page was built from. */
let loadedRunning: string | null | undefined;

function rememberLoaded(s: HubUpdateState | null) {
  if (loadedRunning === undefined && s) loadedRunning = s.running;
}

/** Waits for a new boot id after a restart, then reloads; gives up after three minutes. */
export async function reloadAfterRestart(oldBoot: string, onTimeout: () => void) {
  const end = Date.now() + 3 * 60_000;
  while (Date.now() < end) {
    await new Promise((r) => window.setTimeout(r, 1_000));
    try {
      const boot = await fetchHealthBoot();
      if (boot && boot !== oldBoot) {
        window.location.reload();
        return;
      }
    } catch {
      // Still restarting.
    }
  }
  onTimeout();
}

/**
 * Reloads a page left open on an old build (another device updated the hub, or the
 * Mac restarted it) at the moment it comes back into view, before anything is typed.
 */
export function useReloadOnNewBuild(canReload?: () => boolean) {
  const canReloadRef = useRef(canReload);
  canReloadRef.current = canReload;

  useEffect(() => {
    let cancelled = false;
    let boot: string | null = null;
    void fetchHealthBoot()
      .then((b) => (boot = b))
      .catch(() => undefined);
    const onVisible = async () => {
      if (document.visibilityState !== "visible" || !boot || !loadedRunning) return;
      if (canReloadRef.current && !canReloadRef.current()) return;
      try {
        const now = await fetchHealthBoot();
        if (cancelled || !now || now === boot) return;
        const s = await fetchHubUpdate();
        if (!cancelled && s.enabled && s.running && s.running !== loadedRunning) {
          if (!canReloadRef.current || canReloadRef.current()) window.location.reload();
        } else {
          boot = now;
        }
      } catch {
        // Offline or restarting: try again next time.
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}

function useHubUpdate() {
  const [state, setState] = useState<HubUpdateState | null>(null);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const last = useRef<HubUpdateState | null>(null);
  const waiting = useRef(false);
  const kick = useRef<() => void>(() => undefined);

  const show = useCallback((s: HubUpdateState | null) => {
    rememberLoaded(s);
    last.current = s;
    setState(s);
  }, []);

  // One poll loop: every 5 minutes, every 1.2 s while it updates, and on coming back into view.
  useEffect(() => {
    let timer = 0;
    let cancelled = false;
    const tick = async () => {
      window.clearTimeout(timer);
      const before = last.current;
      let s: HubUpdateState | null = null;
      let reached = true;
      try {
        const res = await fetchHubUpdate();
        s = res.enabled ? res : null;
      } catch {
        reached = false;
      }
      if (cancelled) return;
      if (reached) show(s);
      const restarting = s?.status === "restarting" ? s.boot : !reached && before?.status === "updating" ? before.boot : null;
      if (restarting && !waiting.current) {
        // A failed poll while it updated means the server is already restarting.
        waiting.current = true;
        void reloadAfterRestart(restarting, () => setLost(true));
      }
      timer = window.setTimeout(() => void tick(), pollDelay(reached ? s : before));
    };
    kick.current = () => void tick();
    void tick();
    const onVisible = () => document.visibilityState === "visible" && void tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [show]);

  const apply = async (onError?: (message: string) => void) => {
    setApplying(true);
    setError(null);
    try {
      show(await applyHubUpdate());
    } catch (err) {
      const message = err instanceof ApiError || err instanceof Error ? err.message : String(err);
      setError(message);
      onError?.(message);
    } finally {
      setApplying(false);
      kick.current();
    }
  };

  return { state, applying, apply, error, lost };
}

const UpdateContext = createContext<ReturnType<typeof useHubUpdate> | null>(null);

export function HubUpdateProvider({ children }: { children: ReactNode }) {
  const update = useHubUpdate();
  return <UpdateContext.Provider value={update}>{children}</UpdateContext.Provider>;
}

export function useSharedHubUpdate() {
  return useContext(UpdateContext);
}

export function HubUpdateCard({ explicit = false }: { explicit?: boolean }) {
  const update = useSharedHubUpdate();
  const [showAll, setShowAll] = useState(false);
  if (!update) return null;
  const { state, applying, apply, error, lost } = update;
  const view = hubUpdateView(state, loadedRunning ?? null);
  if (view.kind === "hidden" || !state) return explicit ? <p>{state?.running ? "Running " + state.running + ". No update available." : "Update information unavailable."}</p> : null;

  const busy = view.kind === "updating" || view.kind === "restarting";
  const changes = showAll ? state.changes : state.changes.slice(0, VISIBLE_CHANGES);
  const more = Math.max(0, state.behind - VISIBLE_CHANGES);

  return (
    <section aria-labelledby="hub-update-heading" className="rounded-xl bg-surface-raised p-4 hairline sm:p-5">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
            view.kind === "failed" ? "bg-danger/12 text-danger-fg" : "bg-accent-tint text-accent-fg"
          }`}
        >
          {busy ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : view.kind === "failed" ? (
            <TriangleAlert className="h-4 w-4" />
          ) : view.kind === "reload" ? (
            <RotateCw className="h-4 w-4" />
          ) : (
            <ArrowDownToLine className="h-4 w-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          {explicit && view.kind !== "available" && state.running && <p className="text-meta text-fg-2">Running {state.running}</p>}
          <h2 id="hub-update-heading" className="text-title font-semibold leading-snug text-fg" aria-live="polite">
            {view.title}
          </h2>
          {view.kind === "available" && (
            <p className="mt-0.5 text-meta text-fg-3">
              Running {state.running} · main is at {state.latest}
            </p>
          )}
          {(view.kind === "failed" || view.kind === "reload" || (view.kind === "available" && view.detail)) && (
            <p className={`mt-1 text-ui leading-[1.5] ${view.kind === "failed" ? "text-fg" : "text-fg-2"}`}>
              {view.detail}
            </p>
          )}
          {busy && (
            <p className="mt-1 text-ui leading-[1.5] text-fg-2">
              {lost
                ? "The hub hasn't come back yet. Check .hub/server.log on the Mac."
                : "This page reloads by itself when the new version is up."}
            </p>
          )}
        </div>
      </div>

      {view.kind === "available" && state.changes.length > 0 && (
        <ul className="mt-3 space-y-1.5 border-t border-hairline pt-3">
          {changes.map((c) => (
            <li key={c.sha} className="flex items-baseline gap-2 text-ui leading-snug">
              <span aria-hidden className="dot mt-[5px] shrink-0 bg-fg-3" />
              <span className="min-w-0 flex-1 text-fg">{changeLabel(c)}</span>
              {c.pr && (
                <a
                  href={`${REPO_PULL}${c.pr}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hit-44 inline-flex shrink-0 items-center gap-0.5 rounded-sm text-meta tabular-nums text-fg-3 hover:text-fg"
                  aria-label={`Open PR ${c.pr} on GitHub`}
                >
                  #{c.pr}
                  <ArrowUpRight className="h-3 w-3" aria-hidden />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}

      {view.kind !== "updating" && view.kind !== "restarting" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {view.kind === "reload" ? (
            <button type="button" className="btn btn-primary btn-sm hit-44" onClick={() => window.location.reload()}>
              <RotateCw className="h-3.5 w-3.5" aria-hidden />
              Reload
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm hit-44"
              onClick={() => void apply()}
              disabled={applying || (view.kind === "available" && view.blocked)}
              title={view.kind === "available" && view.blocked ? (view.detail ?? undefined) : undefined}
            >
              {applying ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden />}
              {view.kind === "failed" ? "Try again" : "Update now"}
            </button>
          )}
          {view.kind === "available" && more > 0 && (
            <button type="button" className="btn btn-ghost btn-sm hit-44" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show fewer" : `Show ${Math.min(more, state.changes.length - VISIBLE_CHANGES)} more`}
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-meta text-danger-fg">
          {error}
        </p>
      )}
    </section>
  );
}
