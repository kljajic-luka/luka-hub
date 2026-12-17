import type { HubUpdateState } from "../types.ts";

/**
 * The one-tap hub update (ADR 0028), as words. Auto-runs merge improvements into main
 * while Luka is away; this card says what merged since the build he is running and puts
 * it live in one tap. The server does the work; these helpers only decide what to say.
 */

export type HubUpdateView =
  | { kind: "hidden" }
  | { kind: "available"; title: string; detail: string | null; blocked: boolean }
  | { kind: "updating"; title: string }
  | { kind: "restarting"; title: string }
  | { kind: "failed"; title: string; detail: string }
  | { kind: "reload"; title: string; detail: string };

/**
 * `loadedRunning` is the commit the server ran when this page loaded. When the server
 * now runs another one, the page's own code is out of date and should reload.
 */
export function hubUpdateView(s: HubUpdateState | null, loadedRunning: string | null): HubUpdateView {
  if (!s) return { kind: "hidden" };
  if (loadedRunning && s.running && s.running !== loadedRunning && s.status === "idle") {
    return { kind: "reload", title: "The hub is updated", detail: "Reload to use the new version." };
  }
  if (s.status === "updating") return { kind: "updating", title: `${s.step ?? "Updating"}…` };
  if (s.status === "restarting") return { kind: "restarting", title: "Restarting on the new version…" };
  if (s.status === "failed") return { kind: "failed", title: "The update didn't finish", detail: s.error ?? "Nothing changed." };
  if (s.behind === 0) return { kind: "hidden" };
  const title = `${s.behind} ${s.behind === 1 ? "improvement" : "improvements"} merged since this version`;
  const blocked = !s.canApply;
  return { kind: "available", title, detail: blocked ? (s.blockers[0] ?? null) : (takenBackNote(s) ?? nativeNote(s)), blocked };
}

/** The newest commit on main already failed its self-check here: say so before it is tried again. */
export function takenBackNote(s: Pick<HubUpdateState, "last" | "latest">): string | null {
  const last = s.last;
  if (!last || last.kind !== "update" || !s.latest || !last.to.startsWith(s.latest)) return null;
  if (last.status !== "rolled-back" && last.status !== "rollback-failed") return null;
  return `Taken back after the last try. ${last.reason ?? ""}`.trim();
}

/** The Mac and iPhone apps are separate builds: say so when an update touches them. */
export function nativeNote(s: Pick<HubUpdateState, "native">): string | null {
  const { mac, ios } = s.native;
  if (mac && ios) return "The Mac and iPhone apps changed too: rebuild them after this.";
  if (mac) return "The Mac app changed too: run npm run build:mac after this.";
  if (ios) return "The iPhone app changed too: reinstall it from Xcode after this.";
  return null;
}

/** "Unclip 320 px headers" plus " (#40)": squash subjects read as plain sentences. */
export function changeLabel(c: { subject: string; pr?: number }): string {
  const subject = c.subject.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, "");
  return subject.charAt(0).toUpperCase() + subject.slice(1);
}

/** How long to wait between checks: fast while it works, slow otherwise. */
export function pollDelay(s: HubUpdateState | null): number {
  if (s?.status === "updating") return 1_200;
  return 5 * 60_000;
}

/** The one line iPhone Settings shows for a ready update (ADR 0075 F18): what, not how. */
export function hubUpdateLine(s: Pick<HubUpdateState, "behind"> | null | undefined): string {
  const n = s?.behind ?? 0;
  return n > 0 ? `${n} ${n === 1 ? "improvement" : "improvements"} ready` : "Update ready";
}
