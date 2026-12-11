/**
 * Swipe-down-to-close for phone bottom sheets (ADR 0023). Pure maths so the feel is
 * tested: the sheet follows the finger 1:1 downwards, rubber-bands upwards, and closes
 * once dragged past a quarter of its height or on a quick flick.
 */

/** Upward drags move the sheet a little, with resistance, then spring back. */
export function rubberBand(dy: number, resistance = 0.55, limit = 60): number {
  if (dy >= 0) return dy;
  const d = -dy;
  return -((d * resistance * limit) / (limit + d * resistance));
}

/**
 * Whether a released drag closes the sheet.
 * @param dy downward distance in px
 * @param velocity downward speed in px per ms at release
 * @param sheetHeight the sheet's height in px
 */
export function shouldDismissSheet(dy: number, velocity: number, sheetHeight: number): boolean {
  if (dy <= 0) return false;
  // A quarter of the sheet (report 4.6, Vaul's constant); never less than a thumb's travel.
  const distance = Math.max(72, sheetHeight * 0.25);
  if (dy >= distance) return true;
  return velocity > 0.5 && dy >= 24;
}
