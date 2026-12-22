import { countFamilies, unnamedPictures, type FamilyCounts, type OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { marked, type Token, type Tokens } from "marked";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { splitMarkdownBlocks } from "../../utils/markdownBlocks.ts";
import { isOutputHref, isOutputPathText, outputTarget, type OutputTarget } from "../../utils/outputLinks.ts";

/**
 * Where the files of a reply appear (ADR 0082, "Where it appears" in the plan). Links in the text,
 * the folder and the file type decide, never a model, so the same reply always gets the same list.
 * Everything on the page only draws what this file returns.
 */

/** `elsewhere`: a file of another run, or one this reply does not know. A click asks the hub. */
type NameState = "ready" | "making" | "missing" | "elsewhere";
export interface NamedFile {
  state: NameState;
  file: Output | null;
  target: OutputTarget | null;
}
export interface QueueItem {
  file: Output;
  label: string;
  /** The words after the name. */
  note: string;
}

/** `at` is the reply's block a file belongs to. END is after the last one. */
export type Placement =
  | ({ draw: "name"; at: number; label: string } & NamedFile)
  | { draw: "figure"; at: number; shape: "one" | "row" | "strip"; files: Output[] }
  | { draw: "report"; at: number; file: Output }
  | { draw: "queue"; at: number; first: number; items: QueueItem[] }
  | { draw: "rest"; total: number; saved: number; kinds: FamilyCounts };

export interface ReplyFiles {
  files: Output[];
  /** Set when the reply keeps only some of its run's files. */
  totals?: OutputTotals;
}

export const END = Infinity;
const MAX_DRAWN = 4;
/** One word that ends like a file, or a path without a space before its last part. */
const BARE_NAME = /^[^\s`*<>{}$|":\\][^`*<>{}$|":\\\n]*\.[a-z0-9]{1,8}$/i;

/** What a link leads to when it may be a file of a run, else null. */
export function linkedPath(href: string): string | null {
  if (!isOutputHref(href)) return null;
  const path = href.replace(/^file:\/\//, "").replace(/#.*$/, "");
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Inline code that may be a file: a whole path, or only its name. */
export function codedPath(code: string): string | null {
  const text = code.trim();
  return isOutputPathText(text) || BARE_NAME.test(text) ? text.replace(/^file:\/\//, "") : null;
}

const lastPart = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The words a name shows: the link's own, or the file's when the link is its bare path. */
export function nameLabel(text: string, path: string): string {
  const label = text.trim();
  const target = outputTarget(path);
  return !label || (target && (outputTarget(label.replace(/^file:\/\//, "")) || label === path)) ? lastPart(target?.relPath ?? path) : label;
}

/** The file a path in the words stands for. Null: it is no file of a run, only text. */
export function namedFile(path: string, { files, totals }: ReplyFiles): NamedFile | null {
  const target = outputTarget(path);
  if (!target) {
    if (totals?.cut) return null;
    const bare = path.replace(/^\.\//, "");
    const exact = files.filter((f) => f.relPath === bare);
    const hits = exact.length ? exact : files.filter((f) => f.filename === bare);
    return hits.length === 1 ? known(hits[0]!, null) : null;
  }
  const file = files.find((f) => f.runId === target.runId && f.relPath === target.relPath);
  if (file) return known(file, target);
  // Gone only when this reply knows its run whole. An older large reply kept a few files.
  const whole = totals?.runId === target.runId ? Boolean(totals.atEnd) && !totals.cut : files.some((f) => f.runId === target.runId);
  return { state: whole ? "missing" : "elsewhere", file: null, target };
}

const known = (file: Output, target: OutputTarget | null): NamedFile => ({
  state: file.missing ? "missing" : file.generating ? "making" : "ready",
  file,
  target: target ?? { runId: file.runId, relPath: file.relPath }
});

interface Mention extends NamedFile {
  label: string;
}

function textOf(tokens: Token[]): string {
  return tokens.map((t) => ("tokens" in t && t.tokens?.length ? textOf(t.tokens) : "text" in t ? String(t.text) : t.type === "br" ? " " : "")).join("");
}

/** What is inside a token, table cells and list items included. Nothing inside a code block. */
function inside(token: Token): Token[] {
  if (token.type === "table") return [...(token as Tokens.Table).header, ...(token as Tokens.Table).rows.flat()].flatMap((cell) => cell.tokens);
  if (token.type === "list") return (token as Tokens.List).items;
  return "tokens" in token && token.tokens ? token.tokens : [];
}

/** The file a token is the name of. A link inside a link is no second one. */
function mentionOf(token: Token, run: ReplyFiles): Mention | null {
  const link = token.type === "link" || token.type === "image" ? (token as Tokens.Link | Tokens.Image) : null;
  const path = link ? linkedPath(link.href) : token.type === "codespan" ? codedPath((token as Tokens.Codespan).text) : null;
  const named = path === null ? null : namedFile(path, run);
  if (!named) return null;
  const text = link ? (link.type === "link" ? textOf(link.tokens ?? []) : link.text) : (token as Tokens.Codespan).text;
  return { ...named, label: nameLabel(text, path!) };
}

function mentions(tokens: Token[], run: ReplyFiles): Mention[] {
  return tokens.flatMap((token) => {
    const own = mentionOf(token, run);
    if (own) return [own];
    return token.type === "link" ? [] : mentions(inside(token), run);
  });
}

const isMarkdown = (file: Output) => file.kind === "report" && file.mimeType.startsWith("text/markdown");
const isPicture = (file: Output) => file.kind === "image" || file.kind === "mockup";
const isThere = (file: Output) => !file.missing && !file.generating;

/** Rule 3: every item starts with a Markdown file of the run and names no other. */
function queueOf(token: Token | undefined, run: ReplyFiles): Omit<Extract<Placement, { draw: "queue" }>, "at" | "draw"> | null {
  if (token?.type !== "list") return null;
  const list = token as Tokens.List;
  const items = list.items.flatMap((item): QueueItem[] => {
    const [line, ...more] = item.tokens.filter((t) => t.type !== "space");
    const found = mentions(item.tokens, run);
    const words = line && "tokens" in line ? (line.tokens ?? []) : [];
    const [name] = words;
    const file = found[0]?.file;
    if (more.length || item.task || found.length !== 1 || !file || file.generating || !isMarkdown(file) || !name || !mentions([name], run).length) return [];
    return [{ file, label: found[0]!.label, note: textOf(words.slice(1)).replace(/^[\s:.,–—-]+/, "").trim() }];
  });
  return items.length > 1 && items.length === list.items.length ? { first: Number(list.start) || 1, items } : null;
}

const figure = (at: number, files: Output[]): Placement =>
  ({ draw: "figure", at, shape: files.length === 1 ? "one" : files.length <= 3 ? "row" : "strip", files });

/** The reply's text and its run's files in, a list of placements out, in reading order. */
export function placeFiles({ text, files, totals }: ReplyFiles & { text: string }): Placement[] {
  const run = { files, totals };
  const total = totals?.found ?? files.length;
  const blocks = splitMarkdownBlocks(text, false).map((block) => marked.lexer(block, { gfm: true }).find((t) => t.type !== "space"));
  const placed: Placement[] = [];
  const shown = new Set<Output>();
  let blocksDrawn = 0;
  const draw = (placement: Placement, drawnFiles: Output[]) => {
    drawnFiles.forEach((file) => shown.add(file));
    if (blocksDrawn === MAX_DRAWN) return;
    blocksDrawn += 1;
    placed.push(placement);
  };
  const alone = total === 1 && files[0] && isMarkdown(files[0]) && isThere(files[0]) && files[0].previewText ? files[0] : null;
  const named = new Set<Output>();

  blocks.forEach((token, at) => {
    const found = token ? mentions([token], run) : [];
    for (const mention of found) placed.push({ draw: "name", at, ...mention });
    // Rule 2: once, under the first block that names it.
    const first = found.flatMap(({ file }) => (file && !named.has(file) ? [file] : [])).filter((file, i, all) => all.indexOf(file) === i);
    first.forEach((file) => named.add(file));
    const queue = queueOf(token, run);
    if (queue) return draw({ draw: "queue", at, ...queue }, queue.items.map((item) => item.file));
    // A heading belongs to the words after it.
    const next = blocks[at + 1]?.type;
    const under = token?.type === "heading" && next && !["heading", "hr", "def"].includes(next) ? at + 1 : at;
    if (alone && first.includes(alone)) return draw({ draw: "report", at: under, file: alone }, [alone]);
    const pictures = first.filter((file) => isPicture(file) && isThere(file));
    if (pictures.length) draw(figure(under, pictures), pictures);
  });

  if (alone && !named.has(alone)) draw({ draw: "report", at: END, file: alone }, [alone]);
  const atEnd = totals?.atEnd ? files.filter((file) => totals.atEnd!.includes(file.id) && !named.has(file) && isThere(file))
    : totals?.view === "visual" ? [] : unnamedPictures(files, new Set(files.filter((file) => named.has(file) || !isThere(file))));
  if (atEnd.length && blocksDrawn < MAX_DRAWN) draw(figure(END, atEnd), atEnd);

  const seen = files.filter((file) => named.has(file) || shown.has(file)).length;
  if (seen < total) placed.push({ draw: "rest", total, saved: totals?.saved ?? files.length, kinds: totals ? (totals.kinds ?? {}) : countFamilies(files) });
  return placed;
}
