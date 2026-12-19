/**
 * Plain words on daily screens, the precise text behind Details (ADR 0075 F43). Pure, so the
 * recovery card, Health, the engine menu and Home say the same thing.
 */

const DETAIL_MAX = 1_200;

/** Token-like values: provider keys, GitHub and Slack tokens, bearer values, JWTs, long secrets. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:sk|pk|rk)-(?:ant-)?[A-Za-z0-9_-]{12,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g,
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|APIKEY|AUTH)[A-Z0-9_]*)=("[^"]*"|'[^']*'|\S+)/gi,
  /\b[A-Fa-f0-9]{40,}\b/g,
  /\b[A-Za-z0-9+/]{48,}={0,2}/g
];

/**
 * The engine's own words, safe to show behind Details: no home folder, user name, token or
 * stack frames, and no wall of text. The meaning a maker needs (the command, the exit code,
 * a setting's name) stays.
 */
export function sanitizeDetail(raw: string | null | undefined): string {
  let text = (raw ?? "").replace(/\r\n?/g, "\n");
  // Stack frames say where in the hub's code, not what happened.
  text = text
    .split("\n")
    .filter((line) => !/^\s+at\s+\S/.test(line) && !/^\s*at (?:async )?[\w.<>$]+ \(/.test(line))
    .join("\n");
  text = text
    .replace(/(?:\/Users|\/home)\/[^/\s"'`)]+/g, "~")
    .replace(/[A-Z]:\\Users\\[^\\\s"'`)]+/gi, "~")
    .replace(/\/(?:private\/)?var\/folders\/[^\s"'`)]+/g, "<temp>");
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, (match, name: string | undefined) =>
      typeof name === "string" && match.includes("=") ? `${name}=•••` : /^(Bearer|Basic)\s/i.test(match) ? `${match.split(/\s+/)[0]} •••` : "•••"
    );
  }
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1)}…` : text;
}

const NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", grok: "Grok", "grok-model": "Grok" };

/** "Claude", "Codex": an engine's name as a sentence starts it. */
export function engineName(id: string | null | undefined, displayName?: string | null): string {
  if (id && NAMES[id]) return NAMES[id]!;
  if (displayName) return displayName.replace(/ Code$/, "");
  return id ? id.charAt(0).toUpperCase() + id.slice(1) : "The engine";
}

/**
 * Why an engine cannot run, in one plain sentence for anyone, from the hub's precise reason.
 * Never invents a cause: an unknown reason says only that it is not available.
 */
export function plainEngineReason(id: string, raw?: string | null, displayName?: string | null): string {
  const who = engineName(id, displayName);
  const low = (raw ?? "").toLowerCase();
  if (!low.trim()) return `${who} is not available on the Mac.`;
  if (/claude_config_dir|personal (?:config|account)|host default/.test(low)) return `${who} is not set up for your personal account on the Mac.`;
  if (/enoent|not found on path|not installed|command not found|no such file/.test(low)) return `${who} is not installed on the Mac.`;
  if (/not (?:logged|signed) in|sign[ -]?in|log ?in|unauthori[sz]ed|\b401\b|expired/.test(low)) return `${who} needs you to sign in on the Mac.`;
  if (/exited|crashed|stopped|app-server|code \d+/.test(low)) return `${who} stopped on the Mac.`;
  if (/quota|usage|limit/.test(low)) return `${who} has no usage reading right now.`;
  return `${who} is not available on the Mac.`;
}

/** "Claude, Codex or Antigravity": the engines a reply may name as the way on. */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}
