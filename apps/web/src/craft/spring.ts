/**
 * A spring as a CSS `linear()` easing (ADR 0048 A6), in SwiftUI's terms: `bounce` 0 is
 * critically damped (no overshoot), 0.16 is the hub's light spring, 0.4 is clearly bouncy.
 * The spring's natural period equals the animation duration, so it settles inside it.
 */
export function springPoint(bounce: number, t: number): number {
  const zeta = 1 - Math.min(Math.max(bounce, 0), 0.9);
  const w0 = 2 * Math.PI;
  if (zeta >= 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const wd = w0 * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
}

export function springEasing(bounce: number, samples = 32): string {
  const points: string[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const value = i === samples ? 1 : springPoint(bounce, i / samples);
    points.push(String(Math.round(value * 1000) / 1000));
  }
  return `linear(${points.join(", ")})`;
}
