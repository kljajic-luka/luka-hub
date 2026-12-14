import type { AttachmentPreviewBlock } from "@luka-ai-hub/core/attachments";
import { parsePageRange } from "@luka-ai-hub/core/attachments";

/**
 * Two shortcuts for a screenshot that shows an error. They only put words into the box: he
 * edits them and sends. They rest on the text the hub read in the picture, so nothing is
 * guessed by a model, and anything doubtful shows no chip at all.
 */
export interface ScreenshotChip {
  id: "fix" | "explain";
  label: string;
  /** What a tap writes after his own words. */
  words: string;
}

/** Text that stands almost only where something really went wrong. */
const CLEAR_SIGNS: readonly RegExp[] = [
  /\b[A-Z]\w*(?:Error|Exception)\b\s*[:(]/,
  /\bTraceback \(most recent call last\)/i,
  /\b(?:uncaught|unhandled) (?:\w+ )?(?:error|exception|rejection)\b/i,
  /^\W*(?:fatal(?: error)?|panic|error(?:\[\w+\])?)\s*:/i,
  /\berror (?:TS|CS|C)\d{3,}\b/,
  /\bnpm (?:ERR!|error)/,
  /\bsegmentation fault\b/i,
  /\bcommand not found\b/i,
  /\b(?:build|compilation|deployment|deploy) failed\b/i,
  /\bexit(?:ed)?(?: with)?(?: exit)? (?:code|status) [1-9]\d*\b/i,
  /\b(?:500 internal server error|502 bad gateway|503 service unavailable|504 gateway time-?out)\b/i,
  /\b(?:something went wrong|an (?:unexpected |unknown )?error (?:has )?occurred)\b/i
];
/** Each of these also stands in harmless text. A failure next to a place in code does not. */
const FAILURE_WORD = /\b(?:failed|failure|crashed|error|exception|cannot|could not|undefined is not)\b/i;
const CODE_PLACE = /(?:\b[\w./-]+\.(?:[cm]?[jt]sx?|py|rb|go|rs|swift|java|kt|cs?|cpp|php|vue)[:(]\d+)|(?:^\W*at [\w.$<>]+ ?\()/;
const ALL_WELL = /\b(?:no|0|zero|without(?: any)?) (?:errors?|failures?|exceptions?)\b/i;

/** At least this share of the lines must have been easy to read. */
const SURE_SHARE = 0.75;

/** Whether the text read from this picture clearly shows an error. */
export function showsAnError(block: Pick<AttachmentPreviewBlock, "kind" | "deliveryMode" | "text" | "image">): boolean {
  if (block.kind !== "image" || block.deliveryMode !== "inline_text" || !block.text || !block.image) return false;
  const lines = block.text.split("\n");
  const unsure = new Set(block.image.unsureLines ? parsePageRange(block.image.unsureLines) : []);
  if ((lines.length - unsure.size) / lines.length < SURE_SHARE) return false;
  const sure = lines.filter((line, index) => !unsure.has(index + 1) && !ALL_WELL.test(line));
  if (sure.some((line) => CLEAR_SIGNS.some((sign) => sign.test(line)))) return true;
  return sure.some((line) => FAILURE_WORD.test(line)) && sure.some((line) => CODE_PLACE.test(line));
}

/** A name that can stand in a sentence. Others could read like instructions, or call an agent. */
const PLAIN_NAME = /^[\w() .-]{1,60}$/;

export function screenshotChips(blocks: readonly AttachmentPreviewBlock[], draft: string): ScreenshotChip[] {
  const pictures = blocks.filter((block) => block.kind === "image");
  const errors = pictures.filter(showsAnError);
  const [first] = errors;
  if (!first) return [];
  const many = errors.length > 1;
  const where = many
    ? "in these screenshots"
    : pictures.length === 1
      ? "in this screenshot"
      : PLAIN_NAME.test(first.filename)
        ? `in ${first.filename}`
        : "in the screenshot";
  const what = `the error${many ? "s" : ""} ${where}`;
  const chips: ScreenshotChip[] = [
    { id: "fix", label: "Fix this", words: `Fix ${what}.` },
    { id: "explain", label: "Explain this", words: `Explain ${what}.` }
  ];
  // One of them is in the box already: he has said what he wants.
  return chips.some((chip) => draft.includes(chip.words)) ? [] : chips;
}

/** His words stay as they are. The new ones come after them, with the cursor at the end. */
export function appendWords(draft: string, words: string): { text: string; caret: number } {
  const gap = !draft || /\s$/.test(draft) ? "" : draft.includes("\n") ? "\n" : " ";
  const text = `${draft}${gap}${words}`;
  return { text, caret: text.length };
}
