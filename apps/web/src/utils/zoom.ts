/** The arithmetic of a picture that zooms in a scrolling box (ADR 0064 decision 11). */

export interface Size {
  width: number;
  height: number;
}

/** The picture, whole, in the box. Never larger than it is. */
export function fitIn(picture: Size, box: Size): Size {
  const scale = Math.min(1, box.width / picture.width, box.height / picture.height);
  return { width: Math.max(1, picture.width * scale), height: Math.max(1, picture.height * scale) };
}

/** How far it zooms: twice its own pixels, and always far enough to be worth a pinch. */
export function maxZoom(picture: Size, box: Size): number {
  return Math.max(4, (2 * picture.width) / fitIn(picture, box).width);
}

/** One tap on Zoom: a tall screenshot fills the width, others become two and a half times as large. */
export function zoomStep(picture: Size, box: Size): number {
  const fill = box.width / fitIn(picture, box).width;
  return Math.min(maxZoom(picture, box), fill >= 1.5 ? fill : 2.5);
}

/** Where the Zoom button looks: a tall screenshot is read from its top, others from the middle. */
export function zoomStart(picture: Size, box: Size): { x: number; y: number } {
  return { x: box.width / 2, y: picture.height > picture.width * 1.5 ? 0 : box.height / 2 };
}

/**
 * Where to scroll so that the same spot of the picture stays under the finger. `at` is the
 * place of the finger in the box, `before` and `after` the size of the picture on the screen.
 */
export function scrollAfterZoom(
  scroll: { left: number; top: number },
  at: { x: number; y: number },
  box: Size,
  before: Size,
  after: Size,
  /** Where the finger is now. Two fingers move while they pinch. */
  to: { x: number; y: number } = at
): { left: number; top: number } {
  const along = (offset: number, point: number, target: number, room: number, was: number, is: number) => {
    // A picture smaller than the box stands in its middle.
    const gap = Math.max(0, (room - was) / 2);
    const share = Math.max(0, Math.min(1, (offset + point - gap) / was));
    return Math.max(0, Math.min(Math.max(0, is - room), share * is + Math.max(0, (room - is) / 2) - target));
  };
  return {
    left: along(scroll.left, at.x, to.x, box.width, before.width, after.width),
    top: along(scroll.top, at.y, to.y, box.height, before.height, after.height)
  };
}
