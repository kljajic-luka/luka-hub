/**
 * Selection, error classification, and summary reporting for `ops/qa/craft.mjs`.
 * Kept pure so unit tests can verify unknown ids, empty selections, unavailable
 * checks, and infra vs app failure reporting without launching Chrome.
 */

const VALUE_FLAGS = new Set(["--only", "--calm-out", "--json", "--stream-seconds"]);
const BOOL_FLAGS = new Set(["--static", "--matrix", "--update-baseline", "--allow-raise", "--help", "-h"]);

export function parseCraftArgs(argv, checkIds, groups = {}) {
  const validSet = new Set(checkIds);
  const o = {
    help: false,
    staticOnly: false,
    matrix: false,
    updateBaseline: false,
    allowRaise: false,
    only: null,
    calmOut: undefined,
    jsonOut: undefined,
    streamSeconds: 20
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      o.help = true;
    } else if (arg === "--static") {
      o.staticOnly = true;
    } else if (arg === "--matrix") {
      o.matrix = true;
    } else if (arg === "--update-baseline") {
      o.updateBaseline = true;
    } else if (arg === "--allow-raise") {
      o.allowRaise = true;
    } else if (VALUE_FLAGS.has(arg)) {
      const val = argv[++i];
      if (val === undefined || val.startsWith("--")) {
        throw new Error(`${arg} requires a value`);
      }
      if (arg === "--only") {
        const rawParts = val.split(",").map((s) => s.trim());
        if (rawParts.length === 0 || rawParts.some((p) => p.length === 0)) {
          throw new Error(`--only received an empty check id in "${val}"`);
        }
        const resolved = [];
        const unknown = [];
        for (const token of rawParts) {
          if (groups[token]) resolved.push(...groups[token]);
          else if (validSet.has(token)) resolved.push(token);
          else unknown.push(token);
        }
        if (unknown.length > 0) {
          const validList = [...checkIds, ...Object.keys(groups)].join(", ");
          throw new Error(`Unknown craft check id(s): ${unknown.join(", ")}. Valid ids: ${validList}`);
        }
        o.only = [...new Set(resolved)];
      } else if (arg === "--calm-out") {
        o.calmOut = val;
      } else if (arg === "--json") {
        o.jsonOut = val;
      } else if (arg === "--stream-seconds") {
        const n = Number(val);
        if (!Number.isFinite(n) || n <= 0) throw new Error(`--stream-seconds must be a positive number, got "${val}"`);
        o.streamSeconds = n;
      }
    } else if (!BOOL_FLAGS.has(arg)) {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return o;
}

const INFRA_PATTERNS = [
  /no Chrome found/i,
  /Chrome did not start/i,
  /Chrome exited/i,
  /Failed to launch Chrome/i,
  /QA hub (?:failed|did not start|exited)/i,
  /bootHub failed/i,
  /ensureBuild/i,
  /WebSocket/i,
  /Target closed/i,
  /Browser closed/i,
  /\bECONNREFUSED\b/,
  /\bEADDRINUSE\b/,
  /\bENOENT\b/
];

export function infraError(message, cause) {
  const err = new Error(message);
  err.isInfra = true;
  if (cause !== undefined) err.cause = cause;
  return err;
}

export function classifyCraftError(err) {
  if (err && typeof err === "object" && err.isInfra === true) return "infra";
  const text = err instanceof Error ? err.message : String(err ?? "");
  if (INFRA_PATTERNS.some((re) => re.test(text))) return "infra";
  return "app";
}

export function summarizeCraftResults(results) {
  let passed = 0;
  let failed = 0;
  let appFailed = 0;
  let infraFailed = 0;
  let skipped = 0;
  let unavailable = 0;
  let advisory = 0;

  for (const r of results) {
    if (r.status === "skipped") {
      skipped += 1;
    } else if (r.status === "unavailable") {
      unavailable += 1;
    } else if (r.status === "advisory") {
      advisory += 1;
    } else if (r.status === "failed") {
      failed += 1;
      if (r.failureKind === "infra") infraFailed += 1;
      else appFailed += 1;
    } else if (r.status === "passed") {
      passed += 1;
    }
  }

  const executed = passed + failed + advisory;
  const zeroExecuted = executed === 0;
  const ok = failed === 0 && !zeroExecuted;
  const advisoryNote = advisory > 0 ? `, ${advisory} advisory` : "";
  const summaryLine = `Summary: ${passed} passed, ${failed} failed (${appFailed} app, ${infraFailed} infra), ${skipped} skipped, ${unavailable} unavailable${advisoryNote}`;
  const verdictLine = ok
    ? unavailable > 0
      ? `craft: passed with ${unavailable} unavailable check(s)`
      : "craft: passed"
    : zeroExecuted
      ? `craft: FAILED (zero checks executed; ${unavailable} unavailable, ${skipped} skipped)`
      : `craft: FAILED (${appFailed} app, ${infraFailed} infra)`;

  return {
    ok,
    zeroExecuted,
    executed,
    passed,
    failed,
    appFailed,
    infraFailed,
    skipped,
    unavailable,
    advisory,
    summaryLine,
    verdictLine
  };
}

/**
 * Three openings of the long thread, each in a fresh page (ADR 0069). One of them can be slow
 * because the machine was busy, so the two timings are judged on the middle one: slow code is slow
 * in all three. Anything wrong with the content or the reading position fails in any of them.
 */
export function judgeThreadOpen(samples) {
  const middle = (key) => samples.map((s) => s[key]).sort((a, b) => a - b)[samples.length >> 1];
  const [ms, longest] = [middle("ms"), middle("longest")];
  return {
    ms, longest,
    problems: [
      ...samples.flatMap((s, i) => [...s.problems, ...(s.atBottom ? [] : ["did not open at the newest turn"])].map((p) => `opening ${i + 1}: ${p}`)),
      ...(longest <= 50 ? [] : [`longest task ${samples.map((s) => s.longest).join(", ")} ms, middle ${longest} (max 50)`]),
      ...(ms <= 500 ? [] : [`took ${samples.map((s) => s.ms).join(", ")} ms, middle ${ms} (max 500)`])
    ]
  };
}
