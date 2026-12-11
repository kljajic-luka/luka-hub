/** Pure helpers for running a thread's code block (ADR 0054). */

const SHELL_LANGUAGES = new Set(["bash", "sh", "zsh", "shell", "console", "terminal", "shell-session", "shellsession"]);

/**
 * The command in a fenced block, or null when the block is not one. Blocks written as a
 * session ("$ npm test" and then its output) run only their prompt lines.
 */
export function runnableCommand(language: string, code: string): string | null {
  if (!SHELL_LANGUAGES.has(language.toLowerCase())) return null;
  const lines = code.split("\n");
  let body = code;
  if (lines.some((l) => /^\s*[$%] \S/.test(l))) {
    const out: string[] = [];
    let continued = false;
    for (const line of lines) {
      const prompt = /^\s*[$%] (.*)$/.exec(line);
      if (!prompt && !continued) continue;
      const text = prompt ? prompt[1]! : line.replace(/^\s*> /, "");
      out.push(text);
      continued = text.endsWith("\\");
    }
    body = out.join("\n");
  }
  body = body.trim();
  return body.split("\n").some((l) => l.trim() && !l.trim().startsWith("#")) ? body : null;
}

export interface AnsiSpan {
  text: string;
  color?: "red" | "green" | "yellow" | "blue" | "dim";
  bold?: boolean;
}

const COLORS: Record<number, AnsiSpan["color"]> = { 31: "red", 32: "green", 33: "yellow", 34: "blue", 35: "blue", 36: "blue", 90: "dim", 91: "red", 92: "green", 93: "yellow", 94: "blue", 95: "blue", 96: "blue" };

// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b(?:\[([0-9;?]*)([ -/]*[@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)|[()][A-Z0-9]|[=>78cDEHMNOZ])/g;

/** A progress line that redraws itself (`\r`) shows only its last state, as in a terminal. */
function settleRedraws(text: string): string {
  if (!text.includes("\r")) return text;
  return text
    .replace(/\r+\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\r+$/, "").split("\r").pop()!)
    .join("\n");
}

/** Terminal colours as spans. Cursor moves and other control codes are dropped. */
export function ansiSpans(raw: string): AnsiSpan[] {
  const text = settleRedraws(raw);
  const spans: AnsiSpan[] = [];
  let color: AnsiSpan["color"];
  let bold = false;
  let dim = false;
  let last = 0;
  const push = (piece: string) => {
    // A half-arrived escape code at the very end is held back until the rest comes.
    // eslint-disable-next-line no-control-regex
    const clean = piece.replace(/\x1b[^\x1b]{0,40}$/, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
    if (!clean) return;
    const shade = color ?? (dim ? "dim" : undefined);
    const prev = spans[spans.length - 1];
    if (prev && prev.color === shade && Boolean(prev.bold) === bold) prev.text += clean;
    else spans.push({ text: clean, ...(shade ? { color: shade } : {}), ...(bold ? { bold } : {}) });
  };
  for (const m of text.matchAll(ESCAPES)) {
    push(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[2] !== "m") continue;
    const codes = (m[1] || "0").split(";").map(Number);
    for (let i = 0; i < codes.length; i += 1) {
      const c = codes[i]!;
      if (c === 0) [color, bold, dim] = [undefined, false, false];
      else if (c === 1) bold = true;
      else if (c === 2) dim = true;
      else if (c === 22) [bold, dim] = [false, false];
      else if (c === 39) color = undefined;
      else if (c === 38 || c === 48) i += codes[i + 1] === 5 ? 2 : 4;
      else if (COLORS[c]) color = COLORS[c];
    }
  }
  push(text.slice(last));
  return spans;
}

export function plainOutput(raw: string): string {
  return ansiSpans(raw).map((s) => s.text).join("");
}

export function durationText(ms: number): string {
  const s = Math.max(100, ms) / 1000;
  if (s < 10) return `${s.toFixed(1)} s`;
  if (s < 60) return `${Math.floor(s)} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${Math.floor(s % 60)} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

const SHARE_LINES = 120;
const SHARE_CHARS = 8_000;

/** What goes into the message box: the command, how it ended, and the end of its output. */
export function outputMessage(run: { command: string; status: string; exitCode: number | null; error?: string }, raw: string): string {
  const failed = run.status === "failed" || (run.status === "exited" && run.exitCode !== 0);
  const lines = plainOutput(raw).trimEnd().split("\n");
  let tail = lines.slice(-SHARE_LINES).join("\n");
  if (tail.length > SHARE_CHARS) tail = tail.slice(-SHARE_CHARS);
  const cut = lines.length > SHARE_LINES || tail.length === SHARE_CHARS;
  const longest = Math.max(2, ...[...`${tail}\n${run.command}`.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const how = failed
    ? run.exitCode === null ? `It did not start: ${run.error ?? "unknown error"}.` : `It failed with exit code ${run.exitCode}.`
    : run.status === "stopped" ? "I stopped it." : run.status === "running" ? "It is still running." : "It worked.";
  return [
    ...(failed ? ["Find out why this failed and fix it."] : []),
    `I ran this:\n\n${fence}bash\n${run.command}\n${fence}`,
    tail.trim() ? `${how} ${cut ? "The end of its output" : "Its output"}:\n\n${fence}text\n${tail}\n${fence}` : `${how} It printed nothing.`
  ].join("\n\n");
}
