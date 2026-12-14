// ADR 0066 decision 1: what joins the calm message bar's five resting controls, and when.

/** Context shows in the bar from 70% of the window. Below that it is a row of the + menu. */
export const CALM_CONTEXT_FROM = 0.7;
/** Tidy up shows from 40 characters, or as soon as the draft has a second line. */
export const CALM_TIDY_FROM = 40;

export function showCalmContext(fraction: number): boolean {
  return fraction >= CALM_CONTEXT_FROM;
}

/** `tidyOpen`: a tidy is running or its row is open, so its button stays whatever the text is now. */
export function showCalmTidy(draft: string, tidyOpen: boolean): boolean {
  return tidyOpen || draft.trim().length >= CALM_TIDY_FROM || draft.trim().includes("\n");
}
