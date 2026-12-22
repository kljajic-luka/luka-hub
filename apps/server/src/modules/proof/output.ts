import { stripVTControlCharacters } from "node:util";

/** The end of the output, kept with the result. */
const LOG_CHARS = 16 * 1024;
const FAILURE_LINES = 24;
const FAILURE_CHARS = 2_000;
/** How test runners, compilers and shells start a line that says what went wrong. */
const BAD = /^\s*(?:FAIL(?:ED|URE)?\b|not ok\b|[✗✘×✖❌]|error(?:\[\w+\])?[ :]|(?:\w+)?(?:Error|Exception)\b:?|Assertion|Traceback|fatal:)|(?::\d+(?::\d+)?:?\s+(?:-\s+)?error\b)|(?:: (?:command not found|No such file or directory))/i;

/** What a person or an engine reads: no control characters, and no sign-in inside an address. */
export const plain = (text: string) => stripVTControlCharacters(text).replace(/\r(?!\n)/g, "\n").replaceAll("\0", "").replaceAll("\b", "")
  .replace(/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/@:]{1,200}:[^\s/@]{1,500}@/gi, "$1***@");

/** The newest part of a text, from a whole line. */
export function tail(text: string, max = LOG_CHARS): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  return cut.slice(cut.indexOf("\n") + 1 || 0);
}

/** The first failing lines, or the end when no line says so. */
export function firstFailure(text: string): string {
  const lines = text.split("\n").map((line) => line.trimEnd());
  const at = lines.findIndex((line) => BAD.test(line));
  const from = at < 0 ? lines.filter(Boolean).slice(-FAILURE_LINES) : lines.slice(at, at + FAILURE_LINES);
  const found = from.join("\n").trim();
  return found.length > FAILURE_CHARS ? `${found.slice(0, FAILURE_CHARS)}…` : found;
}
