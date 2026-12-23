#!/usr/bin/env node
/* global console */
/**
 * Sotto's report (the plan, "The log and the gate"): what the local log says about the last
 * 14 full days, as counts and times. It reads the rows Sotto keeps beside its takes and never
 * prints a take's words. App names are printed only when asked for.
 *
 * The gate reads full days only: the 14 days that ended yesterday. Today is still running, so
 * it is shown beside them as "today so far" and is never a thin day. The other numbers (the
 * false-trigger stop rule, land times, cards, web, tokens) are no verdict on a day, so they
 * cover everything shown: the full days and today so far.
 *
 *   npm run sotto:report              the last 14 full days, and today so far
 *   npm run sotto:report -- --days 7  another number of full days
 *   npm run sotto:report -- --apps    also: a row per app (names stay in the terminal)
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

/**
 * The rows of a takes folder, and how many row files could not be read. Only the fields the
 * report counts are kept: the words never leave this function.
 */
export function readFolder(folder) {
  const rows = [];
  let unreadable = 0;
  if (!fs.existsSync(folder)) return { rows, unreadable };
  for (const name of fs.readdirSync(folder)) {
    if (!name.endsWith(".json")) continue;
    try {
      const row = JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("not a row");
      rows.push(numbers(row));
    } catch {
      // A row that is half written is skipped, and counted: a day must not read thin in silence.
      unreadable += 1;
    }
  }
  return { rows, unreadable };
}

export const readRows = (folder) => readFolder(folder).rows;

const INSERT_METHODS = ["accessibility", "paste", "typed"];
const FIELDS = [
  "createdAt", "seconds", "mode", "outcome", "words", "landMs", "insertedBy", "app", "directions", "engine", "engineModel", "runMs", "inputTokens",
  "outputTokens", "undoUsed", "failedDirections", "guardLosses", "usedOriginal", "fromEngine", "runFailure", "readyMs", "runs", "web", "searches", "pagesRead",
  "takenBack", "takeBackMs",
  "extras", "linksRemoved", "dropMs"
];
// A take that asked Sotto to do something (ADR 0085): fixed words and a time, like the rest.
FIELDS.push("action", "actionOutcome", "actionMs", "actionFailure", "actionReads", "actionRefused", "actionAmber");

/**
 * Takes that asked Sotto to do something (ADR 0085): each opened a card that waits for
 * Shift plus the key. Only a pressed card started anything.
 */
export function actionNumbers(rows) {
  const asked = rows.filter((row) => row.action === "agent");
  const started = asked.filter((row) => row.actionOutcome === "started");
  const times = started.map((row) => row.actionMs).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    cards: asked.length,
    started: started.length,
    medianPressMs: times.length ? times[Math.floor(times.length / 2)] : null,
    dropped: asked.filter((row) => row.actionOutcome === "dropped").length,
    expired: asked.filter((row) => row.actionOutcome === "expired").length,
    failedStarts: asked.filter((row) => row.actionFailure).length
  };
}

/**
 * Takes that asked for his mail, calendar or files (ADR 0085). An answer needs no press. A
 * mail, a draft or an event ran only after Shift plus the key, and `unclear` counts the ones
 * where Sotto could not tell whether it ran: those were never tried again.
 */
export function connectorNumbers(rows) {
  const asked = rows.filter((row) => row.action === "connector");
  const count = (...ends) => asked.filter((row) => ends.includes(row.actionOutcome)).length;
  const pressed = asked.filter((row) => ["sent", "drafted", "added"].includes(row.actionOutcome));
  const times = pressed.map((row) => row.actionMs).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    cards: asked.length,
    answered: count("answered", "landed"),
    sent: count("sent"),
    drafted: count("drafted"),
    added: count("added"),
    medianDoneMs: times.length ? times[Math.floor(times.length / 2)] : null,
    keptLocal: count("kept"),
    dropped: count("dropped"),
    expired: count("expired"),
    failed: asked.filter((row) => row.actionFailure).length,
    unclear: asked.filter((row) => String(row.actionFailure ?? "").startsWith("unclear")).length,
    withAmber: asked.filter((row) => row.actionAmber === true).length,
    reads: asked.reduce((sum, row) => sum + (row.actionReads ?? 0), 0),
    refusedCalls: asked.reduce((sum, row) => sum + (row.actionRefused ?? 0), 0)
  };
}

/** A row without its words. `text` and `error` are dropped here, whatever the file holds. */
export function numbers(row) {
  const out = {};
  for (const field of FIELDS) if (row[field] !== undefined && row[field] !== null) out[field] = row[field];
  // The one free string the output would print as it is. Anything but the app's three words
  // is named "other", so a damaged row cannot put a sentence into the report.
  if (out.insertedBy !== undefined && !INSERT_METHODS.includes(out.insertedBy)) out.insertedBy = "other";
  return out;
}

const day = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};
const slowest = (values) => {
  const found = values.filter(Number.isFinite);
  return found.length ? Math.max(...found) : null;
};
const sum = (rows, field) => rows.reduce((total, row) => total + (Number.isFinite(row[field]) ? row[field] : 0), 0);
/** The exact share. It is compared as it is and rounded only where it is printed: 69.5% is not 70%. */
const share = (part, whole) => (whole ? part / whole : null);

/** A take with a direction: code found one, whether or not it was sent. */
const hasDirection = (row) => (row.directions ?? 0) > 0;
/** Undo used, or the card dropped within five seconds: Sotto heard a direction that was none. */
export const isFalseTrigger = (row) => hasDirection(row) && (row.undoUsed === true || (row.outcome === "dropped" && Number.isFinite(row.dropMs) && row.dropMs <= FALSE_TRIGGER_MS));
/**
 * What a landed take with a direction put down. The gate counts a take only when at least one
 * direction was carried out and its result landed. A failed card can still land his own words,
 * and that is no direction that landed.
 *
 * - "direction": the result of a direction landed.
 * - "ownWords": only his own words landed.
 * - "untold": the row cannot say which, so the gate does not count it. Only a row from before
 *   the app wrote `fromEngine` (something of the engine's was in what landed) can be one.
 * - null: no direction, not landed, or the undo, which lands a plain take.
 */
const landing = (row) => {
  if (!hasDirection(row) || row.outcome !== "landed" || row.undoUsed === true) return null;
  // Nothing was sent, or the run gave no answer: only his words were there to land.
  if (!row.engine || row.runFailure) return "ownWords";
  // The app says it itself. A direction that was done and left his words as they were (grammar
  // with no mistake in it) was still carried out, unless a direction failed or he chose his own.
  if (row.fromEngine === true) return "direction";
  if (row.fromEngine === false) return row.failedDirections === 0 && row.usedOriginal !== true ? "direction" : "ownWords";
  // The run's numbers never reached the row.
  if (!Number.isFinite(row.failedDirections)) return "untold";
  if (row.failedDirections >= row.directions) return "ownWords";
  // A block under his words lands with either text, his own or the rewrite.
  if ((row.extras ?? 0) > 0) return "direction";
  if (row.usedOriginal === true) return "ownWords";
  // Every direction was done and none left a block: the run's text is what landed.
  if (row.failedDirections === 0) return "direction";
  // Some directions failed and no block was added. A rewrite may have landed, or the one
  // direction that was done was a look-up whose block did not survive.
  return "untold";
};
const landedWithDirection = (row) => landing(row) === "direction";

/** A hands-free take the 4 second rule can have ended is at most this long. */
const ACCIDENTAL_SECONDS = 5;
/**
 * An accidental tap (the plan, "Control as the key"): a hands-free take the 4 second rule
 * ended. The row has no field for the rule, so its length stands in: silent and about four
 * seconds long. A take he cancelled with Esc is his own choice, and a long one held speech.
 */
const isAccidental = (row) => row.mode === "handsFree" && row.outcome === "silent" && Number.isFinite(row.seconds) && row.seconds <= ACCIDENTAL_SECONDS && !isNoSound(row);
/**
 * The microphone sent nothing: muted, or gone. Before the app wrote this down such a take was
 * "silent" with next to no audio in it, which is no accidental tap: that one holds four seconds
 * of the room.
 */
const NO_AUDIO_SECONDS = 0.25;
const isNoSound = (row) => row.outcome === "noSound" || (row.mode === "handsFree" && row.outcome === "silent" && Number.isFinite(row.seconds) && row.seconds < NO_AUDIO_SECONDS);
/** A take that was sent and has no token count: dropped or stopped before the run's result line. */
const hasNoTokenCount = (row) => !Number.isFinite(row.inputTokens) && !Number.isFinite(row.outputTokens);

/** One line per app: where he dictates, how the text got in, and where it did not. */
function appNumbers(rows) {
  const names = new Map();
  for (const row of rows.filter((r) => r.insertedBy || r.outcome === "nowhereToType")) {
    const name = row.app ?? "unknown (older than seven days, or not told)";
    names.set(name, [...(names.get(name) ?? []), row]);
  }
  return [...names]
    .map(([app, of]) => {
      const landed = of.filter((r) => r.outcome === "landed");
      const methods = {};
      for (const row of of.filter((r) => r.insertedBy)) methods[row.insertedBy] = (methods[row.insertedBy] ?? 0) + 1;
      return { app, landed: landed.length, nowhere: of.filter((r) => r.outcome === "nowhereToType").length, methods, medianLandMs: median(landed.filter((r) => !hasDirection(r)).map((r) => r.landMs)) };
    })
    .sort((a, b) => b.landed + b.nowhere - (a.landed + a.nowhere) || a.app.localeCompare(b.app));
}

/** One line of the table: a day's takes, from rows of that day only. */
function dayNumbers(date, rows) {
  const of = rows.filter((row) => day(new Date(row.createdAt)) === date);
  const directed = of.filter(hasDirection);
  const sent = directed.filter((row) => row.engine);
  return {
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
  };
}

/**
 * Every number the report prints, from rows that hold no words.
 *
 * `perDay` and `gate` are the `days` full days that ended yesterday. `today` is today so far.
 * Everything else counts both.
 */
export function report(rows, { now = new Date(), days = GATE.days, apps = false } = {}) {
  const midnight = (back) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
  const shown = rows.filter((row) => row.createdAt && new Date(row.createdAt) >= midnight(days) && new Date(row.createdAt) <= now);
  const full = shown.filter((row) => new Date(row.createdAt) < midnight(0));
  const perDay = [];
  for (let back = days; back >= 1; back -= 1) perDay.push(dayNumbers(day(midnight(back)), full));

  // The gate: full days only.
  const gateDirected = full.filter(hasDirection);
  const landed = gateDirected.filter(landedWithDirection).length;
  const landedShare = share(landed, gateDirected.length);
  // A false trigger is a direction that was none, so it does not help a day to its five. It
  // stays in the share's whole, where it counts as not landed.
  const daysWithEnough = perDay.filter((d) => d.withDirection - d.falseTriggers >= GATE.perDay).length;

  // The rest: the full days and today so far.
  const directed = shown.filter(hasDirection);
  const falseTriggers = directed.filter(isFalseTrigger).length;
  const falseShare = share(falseTriggers, directed.length);
  const plainLanded = shown.filter((row) => !hasDirection(row) && row.outcome === "landed");
  const sent = directed.filter((row) => row.engine);
  const methods = {};
  for (const row of shown.filter((r) => r.insertedBy)) {
    methods[row.insertedBy] = (methods[row.insertedBy] ?? 0) + 1;
  }
  return {
    days,
    from: perDay[0]?.day,
    to: perDay[perDay.length - 1]?.day,
    takes: shown.length,
    perDay,
    today: dayNumbers(day(midnight(0)), shown),
    gate: {
      withDirection: gateDirected.length,
      landed,
      landedShare,
      couldNotTell: gateDirected.filter((row) => landing(row) === "untold").length,
      daysWithEnough,
      // The gate is 14 full days. A shorter or longer window shows its numbers and never passes.
      passes: daysWithEnough === days && days === GATE.days && (landedShare ?? 0) >= GATE.landed
    },
    falseTriggers: { count: falseTriggers, withDirection: directed.length, share: falseShare, shareOfAllTakes: share(falseTriggers, shown.length), aboveLimit: (falseShare ?? 0) > FALSE_TRIGGER_LIMIT },
    takenBack: { count: shown.filter((r) => r.takenBack === 1).length, medianMs: median(shown.map((r) => r.takeBackMs)) },
    plain: { landed: plainLanded.length, medianLandMs: median(plainLanded.map((r) => r.landMs)), slowestLandMs: slowest(plainLanded.map((r) => r.landMs)) },
    cards: {
      sent: sent.length,
      medianReadyMs: median(sent.map((r) => r.readyMs)),
      slowestReadyMs: slowest(sent.map((r) => r.readyMs)),
      medianRunMs: median(sent.map((r) => r.runMs)),
      slowestRunMs: slowest(sent.map((r) => r.runMs)),
      inputTokens: sum(sent, "inputTokens"),
      outputTokens: sum(sent, "outputTokens"),
      noTokenCount: sent.filter(hasNoTokenCount).length,
      // A run that never started is a failed run too, and its take was never sent.
      failedRuns: directed.filter((r) => r.runFailure).length,
      failedDirections: sum(sent, "failedDirections"),
      guardLosses: sum(sent, "guardLosses"),
      ownWords: directed.filter((r) => landing(r) === "ownWords").length,
      usedOriginal: sent.filter((r) => r.usedOriginal).length,
      dropped: directed.filter((r) => r.outcome === "dropped").length,
      folded: directed.filter((r) => r.outcome === "folded").length,
      webRuns: sent.filter((r) => r.web).length,
      searches: sum(sent, "searches"),
      pagesRead: sum(sent, "pagesRead"),
      linksRemoved: sum(sent, "linksRemoved")
    },
    actions: actionNumbers(shown),
    connectors: connectorNumbers(shown),
    accidental: shown.filter(isAccidental).length,
    nowhereToType: shown.filter((r) => r.outcome === "nowhereToType").length,
    noSound: shown.filter(isNoSound).length,
    failed: shown.filter((r) => r.outcome === "failed").length,
    insertMethods: methods,
    ...(apps ? { apps: appNumbers(shown) } : {})
  };
}

const ms = (value) => (value === null || value === undefined ? "none" : value >= 10_000 ? `${(value / 1000).toFixed(1)} s` : `${value} ms`);
const percent = (value) => (value === null ? "none" : `${Math.round(value * 100)}%`);
/** A share printed next to its limit. A share on one side of the limit never prints as the limit. */
const percentBeside = (value, limit) => {
  const rounded = percent(value);
  if (value === null || value === limit || rounded !== percent(limit)) return rounded;
  return `just ${value < limit ? "under" : "over"} ${rounded}`;
};

const TODAY = "today so far";
const columns = (label, cells) => [label.padEnd(TODAY.length), cells[0].padStart(5), cells[1].padStart(9), cells[2].padStart(6), cells[3].padStart(5), cells[4].padStart(4), cells[5].padStart(8), cells[6]].join("  ");
const dayLine = (label, d) => columns(label, [d.takes, d.withDirection, d.landed, d.falseTriggers, d.sent, ms(d.runMs), `${d.inputTokens}/${d.outputTokens}`].map(String));

export function lines(r) {
  const out = [`Sotto, ${r.from} to ${r.to} and today so far (${r.days} full days, ${r.takes} takes)`, ""];
  out.push(columns("Day", ["takes", "direction", "landed", "false", "sent", "run time", "tokens in/out"]));
  for (const d of r.perDay) out.push(dayLine(d.day, d));
  out.push(dayLine(TODAY, r.today));
  out.push("");
  out.push(
    `Gate (at least ${GATE.perDay} a day and ${percent(GATE.landed)} landed, over ${GATE.days} full days, today not counted): ${r.gate.withDirection} takes with a direction, ${r.gate.landed} landed with a direction carried out (${percentBeside(r.gate.landedShare, GATE.landed)}), ${r.gate.daysWithEnough} of ${r.days} full days with ${GATE.perDay} or more that were no false trigger. ${r.gate.passes ? "Passes." : r.days === GATE.days ? "Not there yet." : `Not read: the gate is ${GATE.days} full days.`}`
  );
  out.push(`        ${r.gate.couldNotTell} more landed and their rows cannot say what landed: counted as not landed.`);
  out.push("The numbers below count the full days and today so far.");
  if (r.takenBack.count) out.push(`Taken back: ${r.takenBack.count}, median ${ms(r.takenBack.medianMs)}.`);
  out.push(
    `False triggers (undo used, or dropped within 5 s): ${r.falseTriggers.count} of ${r.falseTriggers.withDirection} takes with a direction (${percentBeside(r.falseTriggers.share, FALSE_TRIGGER_LIMIT)}), ${percent(r.falseTriggers.shareOfAllTakes)} of all ${r.takes} takes.${r.falseTriggers.aboveLimit ? " Above 1 in 10: the stop rule of slice 03." : ""}`
  );
  out.push(`Plain takes: ${r.plain.landed} landed, median ${ms(r.plain.medianLandMs)}, slowest ${ms(r.plain.slowestLandMs)} from stop to landed.`);
  out.push(`Cards: ${r.cards.sent} sent to Claude, ready in median ${ms(r.cards.medianReadyMs)}, slowest ${ms(r.cards.slowestReadyMs)}. Run time median ${ms(r.cards.medianRunMs)}, slowest ${ms(r.cards.slowestRunMs)}. Tokens ${r.cards.inputTokens} in, ${r.cards.outputTokens} out; ${r.cards.noTokenCount} of the ${r.cards.sent} have no token count.`);
  out.push(`        ${r.cards.failedRuns} failed runs, ${r.cards.failedDirections} failed directions, ${r.cards.guardLosses} guard losses, ${r.cards.ownWords} landed as his own words, ${r.cards.dropped} dropped, ${r.cards.folded} folded.`);
  out.push(`Web: ${r.cards.webRuns} runs, ${r.cards.searches} searches, ${r.cards.pagesRead} pages read, ${r.cards.linksRemoved} links removed by the source guard.`);
  if (r.actions?.cards) {
    out.push(`Actions: ${r.actions.cards} cards, ${r.actions.started} started a Claude session (median ${ms(r.actions.medianPressMs)} to the press), ${r.actions.dropped} dropped, ${r.actions.expired} never pressed, ${r.actions.failedStarts} with a failed start.`);
  }
  if (r.connectors?.cards) {
    const c = r.connectors;
    out.push(`Mail and calendar: ${c.cards} cards, ${c.answered} answered, ${c.sent} sent, ${c.drafted} drafts, ${c.added} events (median ${ms(c.medianDoneMs)} to done), ${c.keptLocal} undone, ${c.dropped} dropped, ${c.expired} never pressed, ${c.failed} failed (${c.unclear} unclear, never tried again).`);
    out.push(`        ${c.reads} reading calls, ${c.refusedCalls} calls refused, ${c.withAmber} cards with an amber line.`);
  }
  out.push(`Accidental takes (hands-free, ended by the 4 second rule): ${r.accidental}. Nowhere to type: ${r.nowhereToType}. No sound from the microphone: ${r.noSound}. Not written down: ${r.failed}.`);
  const methods = Object.entries(r.insertMethods).sort((a, b) => b[1] - a[1]);
  out.push(`Inserted by: ${methods.length ? methods.map(([name, count]) => `${name} ${count}`).join(", ") : "nothing yet"}.`);
  for (const a of r.apps ?? []) {
    const how = Object.entries(a.methods).sort((x, y) => y[1] - x[1]).map(([name, count]) => `${name} ${count}`).join(", ");
    out.push(`  ${a.app}: ${a.landed} landed${how ? ` (${how})` : ""}, plain takes in median ${ms(a.medianLandMs)}, ${a.nowhere} with nowhere to type.`);
  }
  return out;
}

function main(args) {
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const days = Number(value("--days") ?? GATE.days);
  if (!Number.isInteger(days) || days < 1 || days > 60) throw new Error("--days takes a whole number from 1 to 60.");
  if (args.includes("--from") && (!value("--from") || value("--from").startsWith("--"))) throw new Error("--from takes a folder.");
  const { rows, unreadable } = readFolder(value("--from") ?? takesFolder());
  const result = { ...report(rows, { days, apps: args.includes("--apps") }), unreadableRows: unreadable };
  const text = lines(result);
  if (unreadable > 0) text.push(`${unreadable} row file${unreadable === 1 ? "" : "s"} could not be read and ${unreadable === 1 ? "is" : "are"} not counted.`);
  console.log(args.includes("--json") ? JSON.stringify(result, null, 2) : text.join("\n"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
