import { useSyncExternalStore } from "react";

/**
 * Soot is one character (ADR 0078): while his work scene is on screen under the reply, the Soot on
 * the message bar stands still.
 */
const stage = new Set<object>();
const watchers = new Set<() => void>();
const tell = () => watchers.forEach((watch) => watch());

/** A scene is on screen. Returns its exit. */
export function enterStage(): () => void {
  const member = {};
  stage.add(member);
  tell();
  return () => {
    if (stage.delete(member)) tell();
  };
}

const watch = (fn: () => void) => {
  watchers.add(fn);
  return () => void watchers.delete(fn);
};

export function useSceneOnStage(): boolean {
  return useSyncExternalStore(watch, () => stage.size > 0);
}
