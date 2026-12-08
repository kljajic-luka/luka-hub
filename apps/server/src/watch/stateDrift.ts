import { createHash } from "node:crypto";
import type { PrStatus } from "./github.js";
import type { ObservationInput } from "./store.js";

/**
 * STATE.md drift (ADR 0024 Phase 1): "In flight" items whose pull requests are
 * already merged, so Luka can move them to Done. Plain text matching, no LLM.
 */

/** A PR reference; `repo: null` is a bare `#N`, meaning the repo that owns STATE.md. */
export interface PrRef {
  repo: string | null;
  number: number;
}

export interface StateItem {
  /** The item's text, continuation lines joined, list marker removed. */
  text: string;
  prRefs: PrRef[];
  branches: string[];
}

export interface DriftItem {
  text: string;
  prs: Array<{ repo: string; number: number; title: string; mergedAt: string | null; url: string | null }>;
}

/** Top-level list items of one `## <heading>` section (nested bullets stay with their parent). */
export function parseStateSection(markdown: string, heading: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const want = heading.trim().toLowerCase();
  const start = lines.findIndex((l) => /^##\s+/.test(l) && l.replace(/^##\s+/, "").trim().toLowerCase() === want);
  if (start < 0) return [];
  const items: string[] = [];
  let current: string[] | null = null;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s+/.test(line)) break;
    const top = line.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (top) {
      if (current) items.push(current.join(" "));
      current = [top[1].trim()];
    } else if (current && line.trim()) {
      current.push(line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, ""));
    }
  }
  if (current) items.push(current.join(" "));
  return items.filter(Boolean);
}

const BRANCH_TYPES = "feat|fix|docs|chore|refactor|test|perf|ci|build|style|revert|hotfix|release";

/**
 * PR refs and `<type>/<slug>` branch names. In STATE.md a bare `#N` is a PR of the
 * repo that owns STATE.md (`PR #24`, `(#21, #22)`), `#2-#8` is a range (capped at 50),
 * `repo#N` / `owner/repo#N` name another repo, and `github.com/owner/repo/pull/N` is a link.
 */
export function extractRefs(text: string): { prRefs: PrRef[]; branches: string[] } {
  const refs = new Map<string, PrRef>();
  const add = (repo: string | null, number: number) => refs.set(`${repo ?? ""}#${number}`, { repo, number });
  for (const m of text.matchAll(/(?<![\w&/])#(\d{1,6})(?:\s*[-–]\s*#?(\d{1,6}))?\b/g)) {
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (to >= from && to - from <= 50) {
      for (let n = from; n <= to; n++) add(null, n);
    } else {
      add(null, from);
    }
  }
  for (const m of text.matchAll(/(?<![\w./-])((?:[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]*[A-Za-z0-9_])#(\d{1,6})\b/g)) {
    add(m[1], Number(m[2]));
  }
  for (const m of text.matchAll(/(?:github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?\/pull\/(\d+)\b/g)) {
    add(m[1] ?? null, Number(m[2]));
  }
  const branches = new Set<string>();
  const branchRe = new RegExp(`\\b((?:${BRANCH_TYPES})\\/[A-Za-z0-9._-]+[A-Za-z0-9])`, "g");
  for (const m of text.matchAll(branchRe)) branches.add(m[1]);
  return {
    prRefs: [...refs.values()].sort((a, b) => (a.repo ?? "").localeCompare(b.repo ?? "") || a.number - b.number),
    branches: [...branches].sort()
  };
}

export function parseInFlight(markdown: string): StateItem[] {
  return parseStateSection(markdown, "In flight").map((text) => ({ text, ...extractRefs(text) }));
}

/** `repo` matches `owner/repo` either as the full slug or as the bare repo name. */
function sameRepo(ref: string, slug: string): boolean {
  const a = ref.toLowerCase();
  const b = slug.toLowerCase();
  return a === b || (!a.includes("/") && b.endsWith(`/${a}`));
}

/**
 * An item has drifted when at least one of its PR refs is merged and none of its
 * refs points at a PR that is still open. Refs GitHub doesn't know are ignored.
 * Bare `#N` refs and branch names only match PRs of `stateRepo` (the repo that
 * owns STATE.md), so another watched repo's PR with the same number never counts.
 */
export function findMergedInFlight(items: StateItem[], open: PrStatus[], merged: PrStatus[], stateRepo: string): DriftItem[] {
  const out: DriftItem[] = [];
  for (const item of items) {
    const matches = (pr: PrStatus) =>
      item.prRefs.some((r) => r.number === pr.number && sameRepo(r.repo ?? stateRepo, pr.repo)) ||
      (pr.headRef !== null && sameRepo(stateRepo, pr.repo) && item.branches.includes(pr.headRef));
    if (open.some(matches)) continue;
    const hits = merged.filter(matches);
    if (hits.length === 0) continue;
    const seen = new Set<string>();
    out.push({
      text: item.text.length > 240 ? `${item.text.slice(0, 237)}...` : item.text,
      prs: hits
        .filter((p) => {
          const k = `${p.repo}#${p.number}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .map((p) => ({ repo: p.repo, number: p.number, title: p.title, mergedAt: p.mergedAt, url: p.url }))
    });
  }
  return out;
}

/** `source` names where STATE.md came from, e.g. `kljajic-luka/luka-hub:STATE.md`. */
export function stateDriftObservation(source: string, drift: DriftItem[]): ObservationInput {
  const digest = createHash("sha256")
    .update(JSON.stringify(drift.map((d) => [d.text, d.prs.map((p) => `${p.repo}#${p.number}`)])))
    .digest("hex")
    .slice(0, 16);
  return {
    collector: "state_drift",
    subject: `state:${source}`,
    idempotencyKey: `state_drift:${source}:${digest}`,
    status: drift.length > 0 ? "warn" : "ok",
    data: { source, drift }
  };
}
