/** Where a prompt rests after a jump (matches `scroll-margin-top` on `[data-user-prompt]`). */
const REST_TOP = 16;
const SLACK = 4;

/**
 * The prompt that ⌥↑ / ⌥↓ should land on. `tops` are each prompt's distance from the
 * top of the thread viewport, in thread order. -1 means there is none in that direction.
 */
export function adjacentPrompt(tops: number[], direction: "previous" | "next"): number {
  if (direction === "next") return tops.findIndex((top) => top > REST_TOP + SLACK);
  for (let i = tops.length - 1; i >= 0; i -= 1) if (tops[i]! < REST_TOP - SLACK) return i;
  return -1;
}

/** The prompt being read: the last one above the upper third of the viewport. */
export function currentPrompt(tops: number[], viewportHeight: number): number {
  let current = 0;
  for (let i = 0; i < tops.length; i += 1) if (tops[i]! <= viewportHeight / 3) current = i;
  return current;
}

export function promptPreview(content: string, max = 90): string {
  const line = content.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

// Mounted prompts need not be contiguous. Step from the neighbour on the
// opposite side of the resting line so a gap never skips an unmounted prompt.
export function historyStep(tops: number[], indices: number[], direction: "previous" | "next", count: number) {
  const local = adjacentPrompt(tops, direction);
  const neighbour = direction === "previous" ? local + 1 : local < 0 ? indices.length - 1 : local - 1;
  const from = indices[neighbour];
  const index = from === undefined ? indices[local] : from + (direction === "previous" ? -1 : 1);
  return index !== undefined && index >= 0 && index < count ? index : -1;
}
