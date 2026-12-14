import {
  formatPageRange,
  parsePageRange,
  selectedImageMode,
  selectedImageSize,
  selectedPages,
  type AttachmentDraftSelection,
  type AttachmentPreviewBlock
} from "@luka-ai-hub/core/attachments";

/** Above this many pages the numbers are typed: a row of hundreds of buttons helps nobody. */
export const PAGE_BUTTONS_MAX = 60;

export type PagesInput = { ok: true; pages: number[] | null } | { ok: false; message: string };

/** What he typed as pages. Nothing, or every page, means the whole document. */
export function readPagesInput(text: string, pageCount: number): PagesInput {
  if (!text.trim()) return { ok: true, pages: null };
  const pages = parsePageRange(text);
  if (!pages) return { ok: false, message: "Write pages like 2, 4-6." };
  if (pages[pages.length - 1]! > pageCount) return { ok: false, message: `The last page is ${pageCount}.` };
  return { ok: true, pages: pages.length === pageCount ? null : pages };
}

/** One tap on a page. With nothing picked, the first tap picks only that page. */
export function togglePage(picked: readonly number[] | null, page: number, pageCount: number): number[] | null {
  const next = new Set(picked ?? []);
  if (!next.delete(page)) next.add(page);
  return next.size === 0 || next.size === pageCount ? null : [...next].sort((a, b) => a - b);
}

export const pagesText = (selection: AttachmentDraftSelection | null | undefined): string =>
  formatPageRange(selectedPages(selection) ?? []);

/** The preview still shows the earlier choice of pages, size, or mode: it is about to change. */
export function isPreviewBlockStale(
  block: Pick<AttachmentPreviewBlock, "selection"> | null,
  selection: AttachmentDraftSelection | null | undefined
): boolean {
  if (!block) return false;
  return (
    pagesText(block.selection) !== pagesText(selection) ||
    selectedImageSize(block.selection) !== selectedImageSize(selection) ||
    selectedImageMode(block.selection) !== selectedImageMode(selection)
  );
}

/** Whether choosing pages can change anything: not for one page, and not when no page has text. */
export function canPickPages(block: AttachmentPreviewBlock | null): boolean {
  const { pageCount, emptyPages } = block?.document ?? {};
  if (!pageCount || pageCount < 2) return false;
  return !emptyPages || (parsePageRange(emptyPages)?.length ?? 0) < pageCount;
}

const plural = (pages: string) => /[,-]/.test(pages);

/** What to know about a document's text before Send, in at most two short sentences. */
export function documentNotes(block: AttachmentPreviewBlock): { text: string; tone: "attention" | "neutral" }[] {
  if (block.deliveryMode !== "inline_text" || !block.document) return [];
  const notes: { text: string; tone: "attention" | "neutral" }[] = [];
  if (block.truncated) {
    const cut = block.parts?.findLast((part) => part.type === "text");
    const where = cut?.type === "text" && cut.page ? ` on page ${cut.page}` : "";
    notes.push({
      tone: "attention",
      text: `The text limit is reached${where}. ${block.document.pageCount && block.document.pageCount > 1 ? "Pick the pages that matter to fit them in." : "The rest is left out."}`
    });
  }
  const { emptyPages } = block.document;
  if (emptyPages) {
    notes.push({
      tone: "neutral",
      text: `Page${plural(emptyPages) ? "s" : ""} ${emptyPages} ${plural(emptyPages) ? "have" : "has"} no readable text, probably a scan or a picture.`
    });
  }
  if (block.note) notes.push({ tone: "neutral", text: block.note });
  return notes;
}
