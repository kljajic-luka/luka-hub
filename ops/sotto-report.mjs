#!/usr/bin/env node
/* global console */
/**
 * Sotto's report (the plan, "The log and the gate"): what the local log says about the last
 * 14 days, as counts and times. It reads the rows Sotto keeps beside its takes and never
 * prints a take's words. App names are printed only when asked for.
 *
 *   npm run sotto:report              the last 14 days
 *   npm run sotto:report -- --days 7  another window
 *   npm run sotto:report -- --apps    also: insert methods by app (names stay in the terminal)
 *   npm run sotto:report -- --json    the same numbers as JSON
 *   npm run sotto:report -- --from <folder>   another takes folder
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** The gate of the plan: at least this many takes with a direction a day, and this share landed. */
export const GATE = { perDay: 5, landed: 0.7, days: 14 };
/** A card dropped this soon after the take is a false trigger, like an undo. */
export const FALSE_TRIGGER_MS = 5000;
/** The slice's stop rule: false triggers above 1 in 10 takes with a direction. */
export const FALSE_TRIGGER_LIMIT = 0.1;

export function takesFolder(home = os.homedir()) {
  return path.join(home, "Library", "Application Support", "Sotto", "takes");
}

/** The rows of a takes folder. Only the fields the report counts are kept: the words never leave this function. */
export function readRows(folder) {
  if (!fs.existsSync(folder)) return [];
  const rows = [];
  for (const name of fs.readdirSync(folder)) {
    if (!name.endsWith(".json")) continue;
    try {
      rows.push(numbers(JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"))));
    } catch {
      // A row that is half written is skipped; the next run reads it.
    }
  }
  return rows;
}

const FIELDS = [
  "createdAt", "seconds", "mode", "outcome", "words", "landMs", "insertedBy", "app", "directions", "engine", "engineModel", "runMs", "inputTokens",
  "outputTokens", "undoUsed", "failedDirections", "guardLosses", "usedOriginal", "runFailure", "readyMs", "runs", "web", "searches", "pagesRead",
  "extras", "linksRemoved", "dropMs"
];

/** A row without its words. `text` and `error` are dropped here, whatever the file holds. */
export function numbers(row) {
  const out = {};
  for (const field of FIELDS) if (row[field] !== undefined && row[field] !== null) out[field] = row[field];
  return out;
}

const day = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};
const slowest = (values) => {
  const found = values.filter(Number.isFinite);
  return found.length ? Math.max(...found) : null;
};
const sum = (rows, field) => rows.reduce((total, row) => total + (Number.isFinite(row[field]) ? row[field] : 0), 0);
const share = (part, whole) => (whole ? Math.round((part / whole) * 100) / 100 : null);

/** A take with a direction: code found one, whether or not it was sent. */
const hasDirection = (row) => (row.directions ?? 0) > 0;
/** Undo used, or the card dropped within five seconds: Sotto heard a direction that was none. */
export const isFalseTrigger = (row) => hasDirection(row) && (row.undoUsed === true || (row.outcome === "dropped" && Number.isFinite(row.dropMs) && row.dropMs <= FALSE_TRIGGER_MS));
/** Landed with what was asked for: not the undo, which lands a plain take. */
const landedWithDirection = (row) => hasDirection(row) && row.outcome === "landed" && row.undoUsed !== true;

/** Every number the report prints, from rows that hold no words. */
export function report(rows, { now = new Date(), days = GATE.days, apps = false } = {}) {
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const inWindow = rows.filter((row) => row.createdAt && new Date(row.createdAt) >= since && new Date(row.createdAt) <= now);
  const perDay = [];
  for (let back = days - 1; back >= 0; back -= 1) {
    const date = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back));
    const of = inWindow.filter((row) => day(new Date(row.createdAt)) === date);
    const directed = of.filter(hasDirection);
    const sent = directed.filter((row) => row.engine);
    perDay.push({
      day: date,
      takes: of.length,
      withDirection: directed.length,
      landed: directed.filter(landedWithDirection).length,
      falseTriggers: directed.filter(isFalseTrigger).length,
      sent: sent.length,
      runMs: sum(sent, "runMs"),
      inputTokens: sum(sent, "inputTokens"),
      outputTokens: sum(sent, "outputTokens"),
      webRuns: sent.filter((row) => row.web).length
    });
  }
  const directed = inWindow.filter(hasDirection);
  const landed = directed.filter(landedWithDirection).length;
  const falseTriggers = directed.filter(isFalseTrigger).length;
  const plainLanded = inWindow.filter((row) => !hasDirection(row) && row.outcome === "landed");
  const sent = directed.filter((row) => row.engine);
  const daysWithEnough = perDay.filter((d) => d.withDirection >= GATE.perDay).length;
  const methods = {};
  for (const row of inWindow.filter((r) => r.insertedBy)) {
    const key = apps ? `${row.app ?? "unknown"} · ${row.insertedBy}` : row.insertedBy;
    methods[key] = (methods[key] ?? 0) + 1;
  }
  return {
    days,
    from: perDay[0]?.day,
    to: perDay[perDay.length - 1]?.day,
    takes: inWindow.length,
    perDay,
    gate: {
      withDirection: directed.length,
      landed,
      landedShare: share(landed, directed.length),
      daysWithEnough,
      passes: daysWithEnough === days && days >= GATE.days && (share(landed, directed.length) ?? 0) >= GATE.landed
    },
    falseTriggers: { count: falseTriggers, share: share(falseTriggers, directed.length), aboveLimit: (share(falseTriggers, directed.length) ?? 0) > FALSE_TRIGGER_LIMIT },
    plain: { landed: plainLanded.length, medianLandMs: median(plainLanded.map((r) => r.landMs)), slowestLandMs: slowest(plainLanded.map((r) => r.landMs)) },
    cards: {
      sent: sent.length,
      medianReadyMs: median(sent.map((r) => r.readyMs)),
      slowestReadyMs: slowest(sent.map((r) => r.readyMs)),
      medianRunMs: median(sent.map((r) => r.runMs)),
      slowestRunMs: slowest(sent.map((r) => r.runMs)),
      inputTokens: sum(sent, "inputTokens"),
      outputTokens: sum(sent, "outputTokens"),
      failedRuns: sent.filter((r) => r.runFailure).length,
      failedDirections: sum(sent, "failedDirections"),
      guardLosses: sum(sent, "guardLosses"),
      usedOriginal: sent.filter((r) => r.usedOriginal).length,
      dropped: directed.filter((r) => r.outcome === "dropped").length,
      folded: directed.filter((r) => r.outcome === "folded").length,
      webRuns: sent.filter((r) => r.web).length,
      searches: sum(sent, "searches"),
      pagesRead: sum(sent, "pagesRead"),
      linksRemoved: sum(sent, "linksRemoved")
    },
    accidental: inWindow.filter((r) => r.mode === "handsFree" && (r.outcome === "silent" || r.outcome === "cancelled")).length,
    nowhereToType: inWindow.filter((r) => r.outcome === "nowhereToType").length,
    insertMethods: methods
  };
}

const ms = (value) => (value === null || value === undefined ? "none" : value >= 10_000 ? `${(value / 1000).toFixed(1)} s` : `${value} ms`);
const percent = (value) => (value === null ? "none" : `${Math.round(value * 100)}%`);

export function lines(r) {
  const out = [`Sotto, ${r.from} to ${r.to} (${r.days} days, ${r.takes} takes)`, ""];
  out.push("Day          takes  direction  landed  false  sent  run time  tokens in/out");
  for (const d of r.perDay) {
    out.push(`${d.day}  ${String(d.takes).padStart(5)}  ${String(d.withDirection).padStart(9)}  ${String(d.landed).padStart(6)}  ${String(d.falseTriggers).padStart(5)}  ${String(d.sent).padStart(4)}  ${ms(d.runMs).padStart(8)}  ${d.inputTokens}/${d.outputTokens}`);
  }
  out.push("");
  out.push(`Gate (at least ${GATE.perDay} a day and ${percent(GATE.landed)} landed, over ${GATE.days} days): ${r.gate.withDirection} takes with a direction, ${r.gate.landed} landed (${percent(r.gate.landedShare)}), ${r.gate.daysWithEnough} of ${r.days} days with ${GATE.perDay} or more. ${r.gate.passes ? "Passes." : "Not there yet."}`);
  out.push(`False triggers (undo used, or dropped within 5 s): ${r.falseTriggers.count} (${percent(r.falseTriggers.share)} of takes with a direction).${r.falseTriggers.aboveLimit ? " Above 1 in 10: the stop rule of slice 03." : ""}`);
  out.push(`Plain takes: ${r.plain.landed} landed, median ${ms(r.plain.medianLandMs)}, slowest ${ms(r.plain.slowestLandMs)} from stop to landed.`);
  out.push(`Cards: ${r.cards.sent} sent to Claude, ready in median ${ms(r.cards.medianReadyMs)}, slowest ${ms(r.cards.slowestReadyMs)}. Run time median ${ms(r.cards.medianRunMs)}, slowest ${ms(r.cards.slowestRunMs)}. Tokens ${r.cards.inputTokens} in, ${r.cards.outputTokens} out.`);
  out.push(`        ${r.cards.failedRuns} failed runs, ${r.cards.failedDirections} failed directions, ${r.cards.guardLosses} guard losses, ${r.cards.usedOriginal} landed as his own words, ${r.cards.dropped} dropped, ${r.cards.folded} folded.`);
  out.push(`Web: ${r.cards.webRuns} runs, ${r.cards.searches} searches, ${r.cards.pagesRead} pages read, ${r.cards.linksRemoved} links removed by the source guard.`);
  out.push(`Accidental takes (hands-free, no words): ${r.accidental}. Nowhere to type: ${r.nowhereToType}.`);
  const methods = Object.entries(r.insertMethods).sort((a, b) => b[1] - a[1]);
  out.push(`Inserted by: ${methods.length ? methods.map(([name, count]) => `${name} ${count}`).join(", ") : "nothing yet"}.`);
  return out;
}

function main(args) {
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const days = Number(value("--days") ?? GATE.days);
  if (!Number.isInteger(days) || days < 1 || days > 60) throw new Error("--days takes a whole number from 1 to 60.");
  const result = report(readRows(value("--from") ?? takesFolder()), { days, apps: args.includes("--apps") });
  console.log(args.includes("--json") ? JSON.stringify(result, null, 2) : lines(result).join("\n"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
