// Low Power Mode and heat, from the Mac and iPhone shells (ADR 0066 slice 03). A web page can't
// read either, so the shell sets `window.__lukaNativePower` before the page loads and calls
// `window.__lukaSetNativePower(power)` on every change. In a browser neither exists and the
// power is never "saving".
import { setPowerSaving } from "../motion/governor.ts";

export interface NativePower {
  lowPower?: boolean;
  /** `ProcessInfo.ThermalState`. */
  thermal?: "nominal" | "fair" | "serious" | "critical";
}

type PowerWindow = Window & {
  __lukaNativePower?: NativePower;
  __lukaSetNativePower?: (power: NativePower) => void;
};

/**
 * Must decoration stop for the battery or the heat? "Fair" is a warm Mac during a build and
 * happens daily; from "serious" on, Apple asks apps to cut what they can.
 */
export function powerIsSaving(power: NativePower | undefined): boolean {
  return power?.lowPower === true || power?.thermal === "serious" || power?.thermal === "critical";
}

/** Call once, before the first render. Returns a function that stops listening. */
export function installNativePower(win: Window = window): () => void {
  const w = win as PowerWindow;
  w.__lukaSetNativePower = (power) => {
    w.__lukaNativePower = power;
    setPowerSaving(powerIsSaving(power));
  };
  setPowerSaving(powerIsSaving(w.__lukaNativePower));
  return () => {
    delete w.__lukaSetNativePower;
  };
}
