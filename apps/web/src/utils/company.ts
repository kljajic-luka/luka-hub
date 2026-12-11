import type { ProjectCompany, ProjectRun } from "../types.ts";

/** The project card's words (ADR 0045). The server does the work. */

export function ago(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 36) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function sweepLine(sweep: ProjectCompany["sweep"], now = Date.now()): string {
  if (!sweep) return "No sweep has run yet.";
  const on = sweep.sha ? ` of ${sweep.sha.slice(0, 7)}` : "";
  if (sweep.status === "running") return `Sweeping main${on}…`;
  if (sweep.status === "failed") return `The last sweep failed ${ago(sweep.at, now)}: ${sweep.reason ?? "no reason recorded"}`;
  return `Swept main${on} ${ago(sweep.at, now)}`;
}

export function runLabel(run: ProjectRun): string {
  switch (run.status) {
    case "working":
      return run.step ?? "Working";
    case "ready":
      return "Ready for your merge";
    case "merged":
      return "Merged";
    case "failed":
      return "Didn't pass";
    case "closed":
      return "Closed";
    case "resolved":
      return "Already fixed";
  }
}

/** "Checks passed · 3 of 53 screens changed". */
export function checksLine(checks: NonNullable<ProjectRun["checks"]>): string {
  const { screens } = checks;
  const passed = checks.gate === "passed" && checks.tests === "passed";
  const parts = [passed ? "Checks passed" : checks.gate === "failed" ? "The project's gate failed" : "Tests failed"];
  if (screens.compared) {
    parts.push(screens.changed.length ? `${screens.changed.length} of ${screens.compared} screens changed` : `${screens.compared} screens unchanged`);
  } else if (checks.gate === "passed") parts.push("no screens to compare");
  if (screens.missing) parts.push(`${screens.missing} missing`);
  if (checks.stillFailing) parts.push(`${checks.stillFailing} already failing on main`);
  if (checks.retried) parts.push("a flaky check needed a second try");
  return parts.join(" · ");
}

/** Poll quickly only while something moves. */
export function companyPollDelay(projects: ProjectCompany[]): number {
  const moving = projects.some((p) => p.queued.length || p.sweep?.status === "running" || p.runs.some((r) => r.status === "working"));
  return moving ? 10_000 : 5 * 60_000;
}

/** `?project=maliritam`: a push or a link opened this project's card. */
export function projectFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get("project");
  return id && /^[a-z0-9-]{1,40}$/i.test(id) ? id : null;
}

let pending: string | null = projectFromSearch(typeof window === "undefined" ? "" : window.location.search);

/** The iPhone app routed `lukahub://project/<id>` here: the card scrolls into view when it can. */
export function requestProjectFocus(id: string): void {
  pending = id;
  window.dispatchEvent(new Event("luka:project-focus"));
}

export function takeProjectFocus(id: string): boolean {
  if (pending !== id) return false;
  pending = null;
  return true;
}
