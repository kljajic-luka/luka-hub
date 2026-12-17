/** Reasoning effort levels shared by `claude --effort` and `agy --effort`. */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === "string" && (EFFORT_LEVELS as readonly string[]).includes(value);
}

/** Highest supported level at or below `wanted`, else the lowest supported. */
export function fitEffort(wanted: EffortLevel | null | undefined, supported: EffortLevel[]): EffortLevel | null {
  if (supported.length === 0) return null;
  if (!wanted) return null;
  if (supported.includes(wanted)) return wanted;
  const order = EFFORT_LEVELS as readonly EffortLevel[];
  for (let i = order.indexOf(wanted); i >= 0; i--) {
    if (supported.includes(order[i])) return order[i];
  }
  return supported[0];
}
