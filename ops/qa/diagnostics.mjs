import path from "node:path";
import process from "node:process";

/**
 * What failed, in a few lines (engineering audit slice 2): file, line, name and the first line of
 * the reason. `checks.mjs` prints these instead of the end of a log, and writes them with --json.
 * An empty list means the output had no shape we know; the caller then shows the log's last lines.
 */

const MAX_SHOWN = 10;
const MAX_TEXT = 240;
// eslint-disable-next-line no-control-regex
export const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, "");
const short = (text) => {
  const line = plain(String(text ?? "")).trim().split("\n")[0].trim();
  return line.length > MAX_TEXT ? `${line.slice(0, MAX_TEXT - 1)}…` : line;
};
const relative = (root, file) => (path.isAbsolute(file) ? path.relative(root, file) : file).split(path.sep).join("/");

function fromTypeScript(out) {
  return [...plain(out).matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+): (.+)$/gm)].map(([, file, line, name, message]) => ({ file, line: Number(line), name, message: short(message) }));
}

function fromEslint(out, root) {
  const found = [];
  let file = null;
  for (const line of plain(out).split("\n")) {
    if (/^\/.+\.\w+$/.test(line.trim())) file = relative(root, line.trim());
    const m = /^\s+(\d+):\d+\s+error\s+(.+?)(?:\s{2,}(\S+))?\s*$/.exec(line);
    if (m && file) found.push({ file, line: Number(m[1]), name: m[3] ?? "error", message: short(m[2]) });
  }
  return found;
}

/** Vitest's JSON reporter. A file that never loaded has no tests, only a message. */
function fromVitest(report, root) {
  const found = [];
  for (const suite of report?.testResults ?? []) {
    const file = relative(root, suite.name);
    const failed = (suite.assertionResults ?? []).filter((t) => t.status === "failed");
    for (const t of failed) {
      const text = plain(t.failureMessages?.[0] ?? "");
      const at = text.split("\n").find((l) => l.includes(path.basename(file)) && /:\d+:\d+/.test(l));
      const line = t.location?.line ?? Number(/:(\d+):\d+/.exec(at ?? "")?.[1] ?? 0);
      found.push({ file, ...(line ? { line } : {}), name: t.fullName?.trim() || t.title, message: short(text) });
    }
    if (!failed.length && suite.status === "failed") found.push({ file, name: "did not load", message: short(suite.message) });
  }
  return found;
}

function fromCraft(report) {
  return (report?.results ?? []).filter((r) => r.status === "failed").map((r) => ({ name: r.id, kind: r.failureKind, message: short([r.summary, r.details?.[0]].filter(Boolean).join(": ")) }));
}

function fromPreflight(out) {
  return [...plain(out).matchAll(/^FAIL\s+(\S+)\s+(.+)$/gm)].map(([, name, message]) => ({ name, message: short(message) }));
}

function fromArch(out) {
  const found = [];
  let section = null;
  for (const line of plain(out).split("\n")) {
    const header = /^FAIL\s+(\S+)\s+[\d.]+ s/.exec(line);
    if (header) {
      section = header[1];
      continue;
    }
    if (/^ok\s+/.test(line)) {
      section = null;
      continue;
    }
    if (section && line.startsWith("  ") && line.trim()) {
      found.push({ name: section, message: short(line) });
    }
  }
  return found;
}

export function diagnose(id, { out = "", report = null, root = process.cwd() } = {}) {
  if (id === "test") return fromVitest(report, root);
  if (id === "craft") return fromCraft(report);
  if (id === "lint") return fromEslint(out, root);
  if (id === "preflight") return fromPreflight(out);
  if (id === "check:arch") return fromArch(out);
  return fromTypeScript(out);
}

export function diagnosticLines(found, max = MAX_SHOWN) {
  const lines = found.slice(0, max).map((d) => `  ${[d.file ? `${d.file}${d.line ? `:${d.line}` : ""}` : null, d.name].filter(Boolean).join("  ")}: ${d.message}`);
  return found.length > max ? [...lines, `  +${found.length - max} more in the log`] : lines;
}
