import {
  imageCopySize,
  type AttachmentImageSize,
  type AttachmentPreviewBlock,
  type AttachmentSendPreview
} from "@luka-ai-hub/core/attachments";

/** A file the hub opens as a picture. SVG is text here and is never drawn. */
export function isPictureFile(mimeType: string): boolean {
  const mime = mimeType.toLowerCase();
  return mime.startsWith("image/") && mime !== "image/svg+xml";
}

/** The hub answers before a slow text reader is done. Then it is asked again after this pause. */
export const PICTURE_READING_RETRY_MS = 1_500;
/** Two minutes. After that the preview says what it knows, and the next change asks again. */
export const PICTURE_READING_MAX_RETRIES = 80;

export const isReadingPictures = (preview: AttachmentSendPreview | null): boolean =>
  Boolean(preview?.blocks.some((block) => block.image?.reading));

export interface PictureSizeChoice {
  size: AttachmentImageSize;
  label: string;
  width: number;
  height: number;
}

export const PICTURE_SIZE_LABELS: Record<AttachmentImageSize, string> = { original: "Full", balanced: "Standard", compact: "Small" };

/** The sizes that differ for this picture, largest first. Empty when there is nothing to choose. */
export function pictureSizeChoices(picture: { width?: number; height?: number } | undefined, chosen: AttachmentImageSize): PictureSizeChoice[] {
  if (!picture?.width || !picture.height) return [];
  const all = (["original", "balanced", "compact"] as const).map((size) => ({
    size,
    label: PICTURE_SIZE_LABELS[size],
    ...imageCopySize({ width: picture.width!, height: picture.height! }, size)
  }));
  const same = (a: PictureSizeChoice, b: PictureSizeChoice) => a.width === b.width && a.height === b.height;
  // Of two sizes that come out the same, the one he chose stays, or else the usual one.
  const rank = (choice: PictureSizeChoice) => (choice.size === chosen ? 0 : choice.size === "balanced" ? 1 : 2);
  const kept = all.filter((one) => !all.some((other) => other !== one && same(one, other) && rank(other) < rank(one)));
  return kept.length > 1 ? kept : [];
}

export interface PictureNote {
  text: string;
  tone: "attention" | "neutral";
}

/** What the agent gets of a picture. This line must never sound as if it sees the picture. */
export function pictureTruth(block: AttachmentPreviewBlock, engineLabel: string): string {
  return block.image?.reading
    ? `The hub is reading the text in this picture. ${engineLabel} will get that text, not the picture.`
    : `${engineLabel} gets only the text below, not the picture itself.`;
}

const plural = (lines: string) => /[,-]/.test(lines);

/** What to know about the text of a picture before Send. */
export function pictureNotes(block: AttachmentPreviewBlock): PictureNote[] {
  if (block.deliveryMode !== "inline_text" || !block.image) return [];
  const notes: PictureNote[] = [];
  if (block.truncated) notes.push({ tone: "attention", text: "The text limit is reached. The rest of the text is left out." });
  const { unsureLines } = block.image;
  if (unsureLines) {
    notes.push({
      tone: "attention",
      text: `Line${plural(unsureLines) ? "s" : ""} ${unsureLines} ${plural(unsureLines) ? "were" : "was"} hard to read. Check ${plural(unsureLines) ? "them" : "it"} against the picture.`
    });
  }
  if (block.note) notes.push({ tone: "neutral", text: block.note });
  return notes;
}

export interface HubPicture {
  url: string;
  width: number;
  height: number;
  bytes: number;
  type: "PNG" | "JPEG";
}

/** The picture before it stays this long, until the new one has taken its place. */
export const PICTURE_RELEASE_MS = 1_000;

async function decodePicture(url: string): Promise<{ width: number; height: number }> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return { width: image.naturalWidth, height: image.naturalHeight };
}

/**
 * Fetches a picture of the hub and decodes it before it is shown, so it appears whole and does
 * not hold up his typing. Returns what ends it: nothing is reported after that, and its address
 * is released.
 */
export function openHubPicture(
  fetchBlob: (signal: AbortSignal) => Promise<Blob>,
  onReady: (picture: HubPicture) => void,
  onError: (message: string, hopeless?: boolean) => void,
  decode: (url: string) => Promise<{ width: number; height: number }> = decodePicture
): () => void {
  const ac = new AbortController();
  let url: string | null = null;
  void (async () => {
    const blob = await fetchBlob(ac.signal);
    if (ac.signal.aborted) return;
    // The hub answers with nothing when this picture cannot be opened at all.
    if (blob.size === 0) return onError("This picture could not be opened.", true);
    url = URL.createObjectURL(blob);
    const size = await decode(url);
    if (!ac.signal.aborted) onReady({ url, ...size, bytes: blob.size, type: blob.type === "image/png" ? "PNG" : "JPEG" });
  })().catch((err: unknown) => {
    if (!ac.signal.aborted) onError(err instanceof Error ? err.message : "Could not open this picture");
  });
  return () => {
    ac.abort();
    const old = url;
    if (old) setTimeout(() => URL.revokeObjectURL(old), PICTURE_RELEASE_MS);
  };
}
