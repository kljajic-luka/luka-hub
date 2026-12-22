import type { FamilyCounts, OutputFamily } from "@luka-ai-hub/core/runOutputs";

/** How a file is called out loud, and by the last line. */
export const FAMILY: Record<OutputFamily, string> = { design: "design", picture: "picture", clip: "clip", document: "document", other: "other file" };
export const FAMILIES = Object.keys(FAMILY) as OutputFamily[];
export const number = (n: number) => n.toLocaleString("en-US");
/** "3 pictures", or "3 more pictures". */
export const counted = (n: number, family: OutputFamily, more = "") => `${number(n)} ${more}${FAMILY[family]}${n === 1 ? "" : "s"}`;

export function familyWords(kinds: FamilyCounts): string {
  return FAMILIES.flatMap((family) => (kinds[family] ? [counted(kinds[family], family)] : [])).join(", ");
}
