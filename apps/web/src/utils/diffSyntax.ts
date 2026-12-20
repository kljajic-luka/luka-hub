/**
 * Lightweight, zero-dependency per-line syntax tokenizer for unified diffs (iPhone audit 21, S13).
 * Keeps the web bundle lean and virtualized blocks stateless: every line tokenizes independently
 * in O(n) with lossless reconstruction (concatenating token texts always equals the source line).
 */
import { LONG_LINE } from "./reviewRows.ts";

type SyntaxKind = "plain" | "keyword" | "string" | "comment" | "number" | "type";

export interface SyntaxToken {
  kind: SyntaxKind;
  text: string;
}

export type DiffLanguage = "js" | "swift" | "py" | "json" | "css" | "sh" | "rs" | "go" | "sql" | "yaml" | "markup";

const words = (list: string): ReadonlySet<string> => new Set(list.split(" "));

const EXT_PAIRS: ReadonlyArray<[DiffLanguage, string]> = [
  ["js", "ts tsx js jsx mjs cjs mts cts"],
  ["swift", "swift"],
  ["py", "py pyi"],
  ["json", "json jsonc"],
  ["css", "css scss"],
  ["sh", "sh bash zsh"],
  ["rs", "rs"],
  ["go", "go"],
  ["sql", "sql"],
  ["yaml", "yml yaml toml"],
  ["markup", "html xml svg"]
];
const EXT_MAP = new Map<string, DiffLanguage>(
  EXT_PAIRS.flatMap(([lang, exts]) => exts.split(" ").map((ext) => [ext, lang] as const))
);

const KEYWORDS: Record<DiffLanguage, ReadonlySet<string>> = {
  js: words("async await break case catch class const continue default delete do else enum export extends false finally for from function if import in instanceof interface let new null of readonly return static super switch this throw true try type typeof undefined var void while with yield"),
  swift: words("actor as async await break case catch class continue default defer do else enum extension false for func guard if import in init internal is let mutating nil override private protocol public repeat return self Self static struct super switch throw throws true try typealias var where while"),
  py: words("and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield"),
  json: words("true false null"),
  css: words("from to not and or only layer media supports import keyframes container important"),
  sh: words("if then else elif fi for in do done while case esac function return export local exit true false"),
  rs: words("as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while"),
  go: words("break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var"),
  sql: words("SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE ALTER DROP INDEX JOIN LEFT RIGHT INNER ON AND OR NOT NULL AS ORDER BY GROUP LIMIT DISTINCT PRIMARY KEY DEFAULT select from where insert into values update set delete create table alter drop index join left right inner on and or not null as order by group limit distinct primary key default"),
  yaml: words("true false null yes no"),
  markup: new Set()
};

const SLASH_COMMENT = words("js swift json css rs go");
const HASH_COMMENT = words("py sh yaml");
const BLOCK_COMMENT = words("js swift css rs go");
const NUMBER_RE = /^(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?:px|rem|em|dvh|vh|vw|ms|s|%)?/;
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*/;
const PRIMITIVE_TYPES = words("string number boolean unknown never any object void String Int Double Float Bool Array Dictionary Optional Result Error str int float bool dict list tuple i32 i64 u32 u64 usize f64");

export function detectLanguage(filePath: string): DiffLanguage | null {
  const base = filePath.split("/").pop() ?? filePath;
  const dot = base.lastIndexOf(".");
  if (dot < 0 || dot === base.length - 1) return null;
  return EXT_MAP.get(base.slice(dot + 1).toLowerCase()) ?? null;
}

function push(out: SyntaxToken[], kind: SyntaxKind, text: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) last.text += text;
  else out.push({ kind, text });
}

function consumeMatch(text: string, i: number, re: RegExp, kind: SyntaxKind, out: SyntaxToken[]): number | null {
  const m = re.exec(text.slice(i));
  if (!m) return null;
  push(out, kind, m[0]);
  return i + m[0].length;
}

function consumeUntil(text: string, i: number, openLen: number, close: string, kind: SyntaxKind, out: SyntaxToken[]): number {
  const end = text.indexOf(close, i + openLen);
  const stop = end < 0 ? text.length : end + close.length;
  push(out, kind, text.slice(i, stop));
  return stop;
}

export function tokenizeDiffLine(text: string, lang: DiffLanguage | null): SyntaxToken[] {
  if (!lang || !text || text.length > LONG_LINE) {
    return text ? [{ kind: "plain", text }] : [];
  }
  const out: SyntaxToken[] = [];
  const kws = KEYWORDS[lang];
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];

    if (SLASH_COMMENT.has(lang) && ch === "/" && next === "/") {
      push(out, "comment", text.slice(i));
      break;
    }
    if (BLOCK_COMMENT.has(lang) && ch === "/" && next === "*") {
      i = consumeUntil(text, i, 2, "*/", "comment", out);
      continue;
    }
    if (lang === "sql" && ch === "-" && next === "-") {
      push(out, "comment", text.slice(i));
      break;
    }
    if (lang === "markup" && text.startsWith("<!--", i)) {
      i = consumeUntil(text, i, 4, "-->", "comment", out);
      continue;
    }
    if (HASH_COMMENT.has(lang) && ch === "#" && (i === 0 || /\s/.test(text[i - 1]!))) {
      push(out, "comment", text.slice(i));
      break;
    }

    if (lang === "css" && ch === "@") {
      const nextIdx = consumeMatch(text, i, /^@[A-Za-z-]+/, "keyword", out);
      if (nextIdx !== null) { i = nextIdx; continue; }
    }
    if (lang === "markup" && ch === "<") {
      const nextIdx = consumeMatch(text, i, /^<\/?[A-Za-z][A-Za-z0-9:_-]*/, "keyword", out);
      if (nextIdx !== null) { i = nextIdx; continue; }
    }

    if (ch === '"' || ch === "'" || (ch === "`" && (lang === "js" || lang === "sh" || lang === "sql"))) {
      let j = i + 1;
      while (j < text.length) {
        const c = text[j]!;
        if (c === "\\" && j + 1 < text.length) { j += 2; continue; }
        j += 1;
        if (c === ch) break;
      }
      push(out, "string", text.slice(i, j));
      i = j;
      continue;
    }

    if (ch >= "0" && ch <= "9" && (i === 0 || !/[A-Za-z0-9_$]/.test(text[i - 1]!))) {
      const nextIdx = consumeMatch(text, i, NUMBER_RE, "number", out);
      if (nextIdx !== null) { i = nextIdx; continue; }
    }

    if (/[A-Za-z_$]/.test(ch)) {
      const m = IDENT_RE.exec(text.slice(i));
      if (m) {
        const word = m[0];
        if (kws.has(word)) push(out, "keyword", word);
        else if (lang !== "json" && lang !== "yaml" && lang !== "sh" && (PRIMITIVE_TYPES.has(word) || /^[A-Z][a-z]+[A-Za-z0-9]*$/.test(word))) {
          push(out, "type", word);
        } else {
          push(out, "plain", word);
        }
        i += word.length;
        continue;
      }
    }

    push(out, "plain", ch);
    i += 1;
  }

  return out;
}
