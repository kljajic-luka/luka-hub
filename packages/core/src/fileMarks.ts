/**
 * What Luka points at in a file goes along with his next message (ADR 0082): "Go with Lagoon" is a
 * pick, and a numbered pin is a spot on a picture. The page sends which file, which version and
 * where. The hub looks the file up, cuts the crop and writes the lines here, so a client can point
 * at a file but never write what the agent reads about it. No Node imports: the web app loads this
 * file too (`@luka-ai-hub/core/fileMarks`).
 */

export interface FilePick {
  kind: "pick";
  /** The file's record in the hub, and the version he was looking at. */
  id: string;
  version: number;
  title: string;
}

export interface FilePin {
  kind: "pin";
  /** Its number in this message, from 1. */
  n: number;
  id: string;
  version: number;
  title: string;
  /** The spot, in percent of the picture from its left and top edge. */
  x: number;
  y: number;
  note: string;
}

export type FileMark = FilePick | FilePin;

/** What the hub knows about a marked file when the message goes out. */
export interface FileMarkFacts {
  filename?: string;
  /** A copy of exactly the version he saw, under the file's own name. */
  copy?: string;
  /** Where the run saved it. That file may have changed since. */
  savedAs?: string;
  /** The version the file is at now, when it is another one. */
  now?: number;
  /** The hub no longer has the version. */
  gone?: boolean;
  /** The crop around a pin: a picture of this message, or a file. */
  crop?: { picture: number } | { path: string };
}

export const MAX_PINS = 8;
export const MAX_PIN_NOTE = 500;
const MAX_TITLE = 120;
const FILE_ID = /^[A-Za-z0-9_-]{1,100}$/;

const oneLine = (text: string) => text.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "").replace(/\s+/g, " ").trim();
const plain = (text: string) => oneLine(text.replace(/[<>]/g, ""));
/** A title comes from a file: one line, short, and nothing that reads as a tag. */
const short = (text: string) => {
  const line = plain(text);
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line;
};

/** One decimal: finer than a finger or a pointer on any screen. */
export const roundSpot = (percent: number) => Math.round(percent * 10) / 10;

export function fileMarkLabel(mark: FileMark): string {
  return mark.kind === "pick" ? `Go with ${mark.title}` : `${mark.title}, point ${mark.n}`;
}

/** Two messages with the same key say the same about the same files. */
export function fileMarksKey(marks: readonly FileMark[]): string {
  return JSON.stringify(marks.map((m) => (m.kind === "pick" ? [m.id, m.version] : [m.id, m.version, m.n, m.x, m.y, m.note])));
}

/** The lines the agent gets about the marks, or "" when there are none. */
export function composeFileMarks(marks: readonly FileMark[], factsOf: (mark: FileMark) => FileMarkFacts | undefined): string {
  if (!marks.length) return "";
  const lines: string[] = [];
  const files = new Map<string, string>();
  let ringed = false;
  for (const mark of marks) {
    const facts = factsOf(mark) ?? {};
    const name = facts.filename ? short(facts.filename) : "";
    const file = `"${short(mark.title)}" (${name ? `${name}, ` : ""}version ${mark.version})`;
    if (mark.kind === "pick") {
      lines.push(`I picked ${file}. Go with this one.`);
    } else {
      // His own words, so nothing of them goes away. Only a tag cannot end the block.
      const note = oneLine(mark.note).replaceAll("<", "&lt;");
      lines.push(`Point ${mark.n} is on ${file}, ${mark.x}% from its left edge and ${mark.y}% from its top edge${note ? `: ${note}` : ""}`);
      if (!facts.crop) lines.push(`There is no crop of point ${mark.n}.`);
      else {
        ringed = true;
        lines.push("picture" in facts.crop
          ? `Picture ${facts.crop.picture} of this message is a crop around point ${mark.n}.`
          : `A crop around point ${mark.n}, open it to see the spot: ${facts.crop.path}`);
      }
    }
    if (facts.gone) lines.push("The hub no longer has this version.");
    else if (facts.now) lines.push(`The file has changed since and is at version ${facts.now} now.`);
    if (facts.copy) {
      const saved = facts.savedAs ? ` (saved by its run as ${plain(facts.savedAs)})` : "";
      files.set(`${mark.id}/${mark.version}`, `- ${name || short(mark.title)}, version ${mark.version}: ${plain(facts.copy)}${saved}`);
    }
  }
  if (ringed) lines.push("The ring in a crop marks the spot. The hub drew it, it is not in the file.");
  if (files.size) lines.push("", "The files as I saw them:", ...files.values());
  return `<marked_files>\n${lines.join("\n")}\n</marked_files>`;
}

/** His words, then what he marked. Without words the marks are the message. */
export function withFileMarks(prompt: string, text: string): string {
  if (!text) return prompt;
  return prompt.trim() ? `${prompt.trimEnd()}\n\n${text}` : text;
}

function readMark(value: unknown): FileMark | null {
  if (!value || typeof value !== "object") return null;
  const { kind, id, version, title, n, x, y, note } = value as Record<string, unknown>;
  if (typeof id !== "string" || !FILE_ID.test(id) || typeof title !== "string") return null;
  if (!Number.isSafeInteger(version) || (version as number) < 1) return null;
  const file = { id, version: version as number, title: short(title) || "File" };
  if (kind === "pick") return { kind, ...file };
  const inside = (at: unknown): at is number => typeof at === "number" && at >= 0 && at <= 100;
  if (kind !== "pin" || !Number.isSafeInteger(n) || (n as number) < 1 || (n as number) > 99 || !inside(x) || !inside(y)) return null;
  return { kind, n: n as number, ...file, x: roundSpot(x), y: roundSpot(y), note: typeof note === "string" ? note.slice(0, MAX_PIN_NOTE) : "" };
}

/**
 * Reads marks from untrusted JSON: a list, or what a saved message keeps. None is an empty list.
 * Null: something in it is not a mark, and then none of it counts, so nothing is lost in silence.
 */
export function coerceFileMarks(value: unknown): FileMark[] | null {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : (value as { marks?: unknown }).marks;
  if (!Array.isArray(list) || list.length > MAX_PINS + 1) return null;
  const marks = list.map(readMark);
  if (marks.some((mark) => !mark)) return null;
  const good = marks as FileMark[];
  const pins = good.flatMap((mark) => (mark.kind === "pin" ? [mark.n] : []));
  if (good.length - pins.length > 1 || pins.length > MAX_PINS || new Set(pins).size !== pins.length) return null;
  return good;
}
