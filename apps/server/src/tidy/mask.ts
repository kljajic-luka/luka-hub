/**
 * Secret masking for Tidy up v3 (ADR 0061, approved default 4). A secret-shaped string in
 * Luka's text is swapped for a placeholder before the model call and put back after it, so
 * the cloud engine never sees the value and cannot garble it either.
 */

const TAG = "HUB_SECRET";

interface SecretPattern {
  re: RegExp;
  /** Which capture group holds the value; 0 (the default) is the whole match. */
  group?: number;
}

const SECRET_NAME = "(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?header)";

/** Shapes that are a secret wherever they appear. The first pattern that matches a span wins. */
const SECRET_PATTERNS: SecretPattern[] = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
  { re: /\bsk-ant-[\w-]{20,}/g },
  { re: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}/g },
  { re: /\bgh[pousr]_[A-Za-z0-9]{30,}/g },
  { re: /\bgithub_pat_\w{40,}/g },
  { re: /\bAIza[\w-]{30,}/g },
  { re: /\bxai-[A-Za-z0-9]{30,}/g },
  { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { re: /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  // The user:password part of a URL.
  { re: /\b[a-z][a-z0-9+.-]*:\/\/([^\s/:@]+:[^\s/@]+)@/gi, group: 1 },
  { re: /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/g, group: 1 },
  // KEY=value, and "key": "value" in JSON, where the name says it is a secret.
  { re: new RegExp(String.raw`\b[\w.-]*${SECRET_NAME}[\w.-]*\s*=\s*["']?([^\s"',;]{6,})`, "gi"), group: 1 },
  { re: new RegExp(String.raw`["'][\w.-]*${SECRET_NAME}[\w.-]*["']\s*:\s*["']([^"'\s]{6,})["']`, "gi"), group: 1 },
  // Long random strings: 32 or more hex characters, or 40 or more mixed letters and digits.
  { re: /\b[A-Fa-f0-9]{32,}\b/g },
  { re: /\b(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*\d)[A-Za-z0-9+/_-]{40,}={0,2}/g }
];

export interface MaskedText {
  /** The text with every secret replaced by its placeholder. */
  masked: string;
  /** Placeholder to original value, in order of first appearance. */
  values: Map<string, string>;
  /** The tag used in this text's placeholders (longer than the default if his text contained it). */
  tag: string;
}

function placeholder(tag: string, n: number): string {
  return `__${tag}_${n}__`;
}

/**
 * Masks secret-shaped strings, plus any `protect` literals (text that would break the call's
 * own framing, such as its sentinel line). The same value always gets the same placeholder.
 */
export function maskSecrets(text: string, protect: readonly string[] = []): MaskedText {
  return createMasker([text], protect)(text);
}

/**
 * One table of placeholders for several texts, so the same value gets the same placeholder in
 * each: Restructure sends one text to the model and checks its reply against another.
 */
export function createMasker(texts: readonly string[], protect: readonly string[] = []): (text: string) => MaskedText {
  let tag = TAG;
  while (texts.some((t) => t.includes(tag))) tag += "X";
  const values = new Map<string, string>();
  const byValue = new Map<string, string>();
  return (text) => maskWith(text, tag, values, byValue, protect);
}

function maskWith(text: string, tag: string, values: Map<string, string>, byValue: Map<string, string>, protect: readonly string[]): MaskedText {
  const spans: { start: number; end: number }[] = [];
  const claim = (start: number, end: number) => {
    if (end <= start) return;
    if (spans.some((s) => start < s.end && end > s.start)) return;
    spans.push({ start, end });
  };
  for (const { re, group = 0 } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const value = m[group];
      if (!value) continue;
      const start = (m.index ?? 0) + m[0].indexOf(value);
      claim(start, start + value.length);
    }
  }
  for (const literal of protect) {
    if (!literal) continue;
    for (let at = text.indexOf(literal); at >= 0; at = text.indexOf(literal, at + literal.length)) {
      claim(at, at + literal.length);
    }
  }
  spans.sort((a, b) => a.start - b.start);
  let masked = "";
  let cursor = 0;
  for (const span of spans) {
    const value = text.slice(span.start, span.end);
    let key = byValue.get(value);
    if (!key) {
      key = placeholder(tag, byValue.size + 1);
      byValue.set(value, key);
      values.set(key, value);
    }
    masked += text.slice(cursor, span.start) + key;
    cursor = span.end;
  }
  masked += text.slice(cursor);
  return { masked, values, tag };
}

/**
 * Puts the values back. A model sometimes drops or doubles the underscores around a
 * placeholder, so those forms are restored too; a number that was never handed out stays.
 */
export function unmaskSecrets(text: string, mask: Pick<MaskedText, "values" | "tag">): string {
  if (mask.values.size === 0) return text;
  const re = new RegExp(`_{0,3}${mask.tag}_(\\d+)_{0,3}`, "g");
  return text.replace(re, (whole, n: string) => mask.values.get(placeholder(mask.tag, Number(n))) ?? whole);
}

/** Placeholders the model's text no longer contains (in any underscore form). */
export function missingPlaceholders(text: string, mask: Pick<MaskedText, "values" | "tag">): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(new RegExp(`${mask.tag}_(\\d+)(?!\\d)`, "g"))) seen.add(placeholder(mask.tag, Number(m[1])));
  return [...mask.values.keys()].filter((key) => !seen.has(key));
}

/**
 * How many characters at the end of `text` could be the start of a placeholder that has not
 * finished arriving. The stream holds them back, so half a placeholder is never shown.
 */
export function partialPlaceholderTail(text: string, tag: string): number {
  const head = `__${tag}_`;
  // A placeholder that has fully arrived ends in "__", which is not the start of another one.
  let settled = 0;
  for (const m of text.matchAll(new RegExp(`__${tag}_\\d+__`, "g"))) settled = (m.index ?? 0) + m[0].length;
  const from = Math.max(settled, text.length - (head.length + 12));
  for (let i = from; i < text.length; i++) {
    const tail = text.slice(i);
    if (tail.length <= head.length ? head.startsWith(tail) : tail.startsWith(head) && /^\d+_?$/.test(tail.slice(head.length))) {
      return text.length - i;
    }
  }
  return 0;
}

/** One-way masking for text that is only read by the model (the thread excerpt). */
export function hideSecrets(text: string): string {
  const { masked, values, tag } = maskSecrets(text);
  if (values.size === 0) return text;
  return masked.replace(new RegExp(`__${tag}_\\d+__`, "g"), "[secret hidden]");
}
