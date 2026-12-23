import { keyboardTriggered, prefersReducedMotion } from "../../motion/governor.ts";
import { durationToken } from "../../motion/tokens.ts";

type Rect = Pick<DOMRect, "left" | "top" | "width" | "height">;

/** The part of a box that its row does not cut off. */
export function partIn(box: Rect, row: Rect): Rect {
  const left = Math.max(box.left, row.left);
  const top = Math.max(box.top, row.top);
  return { left, top, width: Math.min(box.left + box.width, row.left + row.width) - left, height: Math.min(box.top + box.height, row.top + row.height) - top };
}

/** One end of a move. `origin` is what the moving element is placed in. */
export const sides = (box: Rect, origin: Pick<Rect, "left" | "top">) =>
  ({ left: `${box.left - origin.left}px`, top: `${box.top - origin.top}px`, width: `${box.width}px`, height: `${box.height}px` });

interface Leaving {
  tile: Rect;
  tint: string;
  /** The picture itself. It is loaded, so it goes on the way without a blank frame. */
  picture: HTMLImageElement | null;
  pictureRect: Rect;
}
export interface LeftRow {
  article: Element;
  boxes: Map<string, Leaving>;
  /** The file that had the keyboard focus. */
  focused: string | null;
}

export const meets = (a: Rect, b: Rect) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

/** The row as the reader sees it, asked right before the page changes. */
export function leaveRow(row: HTMLElement): LeftRow | null {
  const article = row.closest("article");
  if (!article) return null;
  const strip = row.querySelector(".file-figure-row")!.getBoundingClientRect();
  const inView = [strip, ...[row.closest(".thread-scroller")].flatMap((el) => (el ? [el.getBoundingClientRect()] : []))];
  const boxes = new Map<string, Leaving>();
  for (const tile of row.querySelectorAll<HTMLElement>("[data-file-tile]")) {
    const rect = tile.getBoundingClientRect();
    if (!inView.every((view) => meets(rect, view))) continue;
    const picture = tile.querySelector("img");
    boxes.set(tile.dataset.fileTile!, { tile: partIn(rect, strip), tint: tile.style.getPropertyValue("--tint"), picture, pictureRect: (picture ?? tile).getBoundingClientRect() });
  }
  const active = document.activeElement;
  return { article, boxes, focused: row.contains(active) ? (active?.closest<HTMLElement>("[data-file-tile]")?.dataset.fileTile ?? null) : null };
}

/** Where a picture stands in a tile, before the tile has loaded its own. */
function placeIn(tile: HTMLElement, picture: HTMLImageElement): Rect {
  const box = tile.getBoundingClientRect();
  const pad = Number.parseFloat(getComputedStyle(tile).paddingTop);
  const scale = Math.min(1, (box.width - pad * 2) / picture.naturalWidth, (box.height - pad * 2) / picture.naturalHeight);
  const [width, height] = [picture.naturalWidth * scale, picture.naturalHeight * scale];
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height };
}

/**
 * The pictures of a row that is gone move to their places in the reply. The place stays empty
 * until its picture is there, so a file is never in both. Without motion they are simply there.
 *
 * Call the returned function after each later change of the reply. A failed run is stored without
 * its words, so its files get other places a moment later: the focus follows, and the motion ends.
 */
export function landInReply({ article, boxes, focused }: LeftRow): () => void {
  const placesNow = () => new Map([...article.querySelectorAll<HTMLElement>("[data-file-tile]")].map((tile) => [tile.dataset.fileTile!, tile]));
  const places = placesNow();
  let holder: HTMLElement | null = null;
  const focus = (now: Map<string, HTMLElement>) => {
    if (focused === null) return;
    holder = now.get(focused) ?? article.querySelector<HTMLElement>("[data-files-line]");
    holder?.focus({ preventScroll: true });
  };
  focus(places);
  let end = () => {};
  if (boxes.size && !document.hidden && !prefersReducedMotion() && !keyboardTriggered()) {
    // The thread keeps the reader's line in its own observer, which is older and so comes first.
    // Then every place is final, and this frame has not been painted yet.
    const settled = new ResizeObserver(() => {
      settled.disconnect();
      end = fly(article, boxes, places);
    });
    end = () => settled.disconnect();
    settled.observe(article);
  }
  return () => {
    if ([...boxes.keys()].some((path) => places.get(path)?.isConnected === false)) end();
    // Only a focus that went with its place. The reader may have moved it since.
    if (holder && !holder.isConnected && document.activeElement === document.body) focus(placesNow());
  };
}

function fly(article: Element, boxes: Map<string, Leaving>, places: Map<string, HTMLElement>): () => void {
  const layer = document.createElement("div");
  layer.className = "file-flight";
  layer.ariaHidden = "true";
  article.append(layer);
  const origin = layer.getBoundingClientRect();
  const style = getComputedStyle(document.documentElement);
  const timing = { duration: durationToken("--dur-slide", 300) * 1000, easing: style.getPropertyValue("--spring-slide").trim() || "ease-out", fill: "both" as const };
  const moves: Animation[] = [];
  const hidden: Animation[] = [];
  for (const [path, from] of boxes) {
    const tile = places.get(path);
    const strip = tile?.closest(".file-figure-row")?.getBoundingClientRect();
    // Out of sight in a strip that scrolls: it is there when the reader gets to it.
    if (!tile || !strip || !meets(tile.getBoundingClientRect(), strip)) continue;
    const to = partIn(tile.getBoundingClientRect(), strip);
    const surface = document.createElement("div");
    surface.className = "file-flight-surface";
    surface.dataset.fileFlight = path;
    if (from.tint) surface.style.setProperty("--tint", from.tint);
    layer.append(surface);
    // Sides and no transform: a transform may run a frame ahead of what is drawn around it.
    moves.push(surface.animate([sides(from.tile, origin), sides(to, origin)], timing));
    if (from.picture?.naturalWidth) {
      from.picture.className = "file-flight-picture";
      surface.append(from.picture);
      moves.push(from.picture.animate([sides(from.pictureRect, from.tile), sides(placeIn(tile, from.picture), to)], timing));
    }
    hidden.push(tile.animate({ opacity: [0, 0] }, timing));
  }
  const end = () => {
    // Both in one step, so there is no frame with two of them or with none.
    layer.remove();
    for (const place of hidden) place.cancel();
  };
  void Promise.allSettled(moves.map((move) => move.finished)).then(end);
  return end;
}
